/**
 * ResamplerProcessor — Windowed-Sinc Polyphase Interpolator v4.3
 *
 * ARCHITEKTUR (unverändert zu v4.2):
 *   ratio = freq/440 im Worklet (Pitch-Shift im AudioContext, YouTube-unabhängig)
 *   playbackRate wird NICHT angefasst.
 *   Tempo = ratio (432 Hz → -1.8 %). Kein SoundTouch/WSOLA-Tempoausgleich.
 *
 * NEU in v4.3:
 *   1) ratio > 1 (528 Hz, Custom > 440 Hz) funktioniert jetzt.
 *      Vorher: Puffer lief leer → Underrun-Pfad gab das Eingangssignal 1:1 durch
 *      (= gar kein Pitch-Shift). Jetzt: kurzer Rücksprung mit Crossfade.
 *   2) 'flush'-Nachricht (Pause / Seek / Quellenwechsel): Der angesammelte
 *      Latenz-Puffer (bis ~2 s bei ratio < 1) wird verworfen, sonst läuft nach
 *      Pause oder Seek noch bis zu 2 s alter Ton weiter.
 *   3) Alle Sprünge (Drift-Reset, Flush, Rücksprung) landen auf der Position mit
 *      der besten Wellenform-Übereinstimmung (±128 Samples, Kreuzkorrelation)
 *      statt blind → deutlich weniger Phasen-Artefakte.
 *   4) Bei ratio ≈ 1 (440 Hz / Extension aus) wird aufgelaufene Latenz einmalig
 *      abgebaut → Ton wieder synchron zum Bild.
 *
 * BUFFER-DRIFT (architektonisch, bei ratio < 1):
 *   fill wächst mit (1-ratio) pro Sample. Bei 75 % Füllung (≈ 2 s Latenz) springt
 *   der Lesezeiger per Crossfade nach vorn.
 */

const PHASES = 64;
const TAPS   = 16;

const SIZE = 131072;
const MASK = SIZE - 1;

const CROSSFADE_LEN       = 256;      // 5.3 ms @ 48 kHz
const CROSSFADE_THRESHOLD = 98304;    // 75 % Füllung → Vorwärtssprung (ratio < 1)
const SEARCH              = 128;      // Suchfenster ± Samples für Alignment
const CORR_WIN            = 256;      // Länge des Korrelationsfensters
const MIN_FILL            = TAPS + 8 + SEARCH + 8; // Ziel-Füllstand nach Vorwärtssprung (~3 ms)
const BACK_FILL           = 1536;     // Ziel-Füllstand nach Rücksprung (ratio > 1), ~32 ms
const CATCHUP_FILL        = 4096;     // bei ratio ≈ 1 darüber → Latenz abbauen

function buildInterpolationTable(phases, taps) {
  const total = phases * taps;
  const proto = new Float64Array(total);
  for (let n = 0; n < total; n++) {
    const x    = (n - (total - 1) / 2) / phases;
    const sinc = Math.abs(x) < 1e-10 ? 1.0 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w    = 0.42
               - 0.50 * Math.cos(2 * Math.PI * n / (total - 1))
               + 0.08 * Math.cos(4 * Math.PI * n / (total - 1));
    proto[n] = sinc * w;
  }
  let sum0 = 0;
  for (let t = 0; t < taps; t++) sum0 += proto[t * phases];
  for (let n = 0; n < total; n++) proto[n] /= sum0;
  const table = new Array(phases);
  for (let p = 0; p < phases; p++) {
    table[p] = new Float32Array(taps);
    for (let t = 0; t < taps; t++) table[p][t] = proto[t * phases + p];
  }
  return table;
}

const POLY = buildInterpolationTable(PHASES, TAPS);

class ResamplerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: 'ratio',
      defaultValue: 1.0,
      minValue: 0.5,
      maxValue: 2.0,
      automationRate: 'k-rate'
    }];
  }

  constructor() {
    super();
    this.bufL         = new Float32Array(SIZE);
    this.bufR         = new Float32Array(SIZE);
    this.writePos     = 0;
    this.readPhase    = 0.0;
    this.smoothRatio  = -1;
    this.primed       = false;
    this.flushPending = false;
    // Crossfade state
    this.cfActive     = false;
    this.cfProgress   = 0;
    this.cfOldPhase   = 0;
    this.cfNewPhase   = 0;

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'flush') this.flushPending = true;
    };
  }

  firSample(buf, idx, frac) {
    const phaseIdx = frac * PHASES;
    const p0       = phaseIdx | 0;
    const p1       = (p0 + 1) % PHASES;
    const blend    = phaseIdx - p0;
    const c0 = POLY[p0], c1 = POLY[p1];
    let acc = 0;
    for (let t = 0; t < TAPS; t++) {
      acc += buf[(idx - t) & MASK] * (c0[t] + (c1[t] - c0[t]) * blend);
    }
    return acc;
  }

  /**
   * Sucht um `target` herum (±SEARCH) die Position q, deren Vorgeschichte
   * (die CORR_WIN Samples davor) der Vorgeschichte des aktuellen Lesezeigers
   * am ähnlichsten ist → Wellenform läuft nach dem Sprung phasenrichtig weiter.
   */
  alignedTarget(refEnd, target) {
    const buf = this.bufL;
    let best = target, bestScore = -Infinity;
    for (let d = 0; d <= SEARCH; d++) {
      for (let sgn = 0; sgn < (d === 0 ? 1 : 2); sgn++) {
        const q = target + (sgn === 0 ? d : -d);
        let dot = 0, e = 0;
        for (let k = 1; k <= CORR_WIN; k += 2) {
          const a = buf[(refEnd - k) & MASK];
          const b = buf[(q - k) & MASK];
          dot += a * b;
          e   += b * b;
        }
        const score = dot / Math.sqrt(e + 1e-9);
        if (score > bestScore) { bestScore = score; best = q; }
      }
    }
    return best;
  }

  startJump(landingFill) {
    const refEnd = Math.floor(this.readPhase);
    const frac   = this.readPhase - refEnd;
    const q      = this.alignedTarget(refEnd, this.writePos - landingFill);
    this.cfOldPhase = this.readPhase;
    this.cfNewPhase = q + frac;
    this.cfProgress = 0;
    this.cfActive   = true;
  }

  process(inputs, outputs, params) {
    const input  = inputs[0];
    const output = outputs[0];

    if (!input || !input[0]) {
      if (output[0]) output[0].fill(0);
      if (output[1]) output[1].fill(0);
      return true;
    }

    const inL  = input[0];
    const inR  = input[1] || inL;
    const outL = output[0];
    const outR = output[1] || outL;
    const N    = inL.length;

    const targetRatio = params.ratio[0] ?? 1.0;
    if (this.smoothRatio < 0) this.smoothRatio = targetRatio;

    if (!this.primed) {
      const head = TAPS * 2;
      for (let k = 0; k < head; k++) {
        this.bufL[k] = inL[0];
        this.bufR[k] = inR[0];
      }
      this.writePos  = head;
      this.readPhase = TAPS;
      this.primed    = true;
    }

    for (let i = 0; i < N; i++) {
      this.bufL[this.writePos & MASK] = inL[i];
      this.bufR[this.writePos & MASK] = inR[i];
      this.writePos++;

      this.smoothRatio += (targetRatio - this.smoothRatio) * 0.002;
      const ratio = this.smoothRatio;

      const fill = this.writePos - this.readPhase;

      // ── Sprünge auslösen ────────────────────────────────────────────
      if (!this.cfActive) {
        if (this.flushPending) {
          // Pause / Seek / Quellenwechsel: Latenz-Puffer verwerfen
          this.flushPending = false;
          if (fill > MIN_FILL + SEARCH + 16) this.startJump(MIN_FILL);
        } else if (fill > CROSSFADE_THRESHOLD) {
          // ratio < 1: Drift-Reset
          this.startJump(MIN_FILL);
        } else if (Math.abs(ratio - 1) < 1e-4 && fill > CATCHUP_FILL) {
          // ratio ≈ 1: aufgelaufene Latenz abbauen
          this.startJump(MIN_FILL);
        } else if (ratio > 1) {
          // ratio > 1: Puffer läuft leer → kurzer Rücksprung (wiederholt ein Stück)
          const lowFill = TAPS + 8 + CROSSFADE_LEN * (ratio - 1) + 4;
          const haveHistory = this.writePos > BACK_FILL + SEARCH + CORR_WIN + TAPS;
          if (fill < lowFill && haveHistory) this.startJump(BACK_FILL);
        }
      }

      // Underrun (nur Start): letzten Wert halten
      if (!this.cfActive && fill < TAPS + 1) {
        const last = (this.writePos - 1) & MASK;
        outL[i] = this.bufL[last];
        outR[i] = this.bufR[last];
        this.readPhase += ratio;
        continue;
      }

      let sL, sR;

      if (this.cfActive) {
        const t    = this.cfProgress / CROSSFADE_LEN;
        const fade = 0.5 - 0.5 * Math.cos(Math.PI * t); // 0→1, S-Kurve

        const oldIdx  = Math.floor(this.cfOldPhase);
        const oldFrac = this.cfOldPhase - oldIdx;
        const newIdx  = Math.floor(this.cfNewPhase);
        const newFrac = this.cfNewPhase - newIdx;

        const oldL = this.firSample(this.bufL, oldIdx, oldFrac);
        const oldR = this.firSample(this.bufR, oldIdx, oldFrac);
        const newL = this.firSample(this.bufL, newIdx, newFrac);
        const newR = this.firSample(this.bufR, newIdx, newFrac);

        sL = oldL * (1 - fade) + newL * fade;
        sR = oldR * (1 - fade) + newR * fade;

        this.cfOldPhase += ratio;
        this.cfNewPhase += ratio;
        this.cfProgress++;

        if (this.cfProgress >= CROSSFADE_LEN) {
          this.readPhase = this.cfNewPhase;
          this.cfActive  = false;
        }
      } else {
        const idx  = Math.floor(this.readPhase);
        const frac = this.readPhase - idx;
        sL = this.firSample(this.bufL, idx, frac);
        sR = this.firSample(this.bufR, idx, frac);
        this.readPhase += ratio;
      }

      outL[i] = sL;
      outR[i] = sR;
    }

    return true;
  }
}

registerProcessor('resampler-processor', ResamplerProcessor);
