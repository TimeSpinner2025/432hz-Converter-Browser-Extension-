// Eigenständiger Binaural-Generator — teilt keinen Code und keinen AudioContext
// mit dem 432-Hz-Konverter (content.js / player.js). Eigene Storage-Schlüssel: binaural_*.
const KEYS = ['binaural_beat', 'binaural_carrier', 'binaural_volume', 'binaural_timer'];
const MAX_GAIN = 0.5;       // harte Obergrenze (Regler 100 % = 0.5)
const FADE = 0.6;           // s Ein-/Ausblenden

const $ = id => document.getElementById(id);
const beatEl = $('beat'), carrierEl = $('carrier'), volumeEl = $('volume'), timerEl = $('timer');
const toggleBtn = $('toggle'), statusEl = $('status');
const presetBtns = document.querySelectorAll('.preset-btn');

let ctx = null, oscL = null, oscR = null, master = null, running = false, timerId = null;

const num = el => parseFloat(el.value);

function updateLabels() {
  $('beatVal').textContent = num(beatEl).toFixed(1) + ' Hz';
  $('carrierVal').textContent = num(carrierEl).toFixed(0) + ' Hz';
  $('volumeVal').textContent = num(volumeEl).toFixed(0) + ' %';
  presetBtns.forEach(b => b.classList.toggle('active', parseFloat(b.dataset.beat) === num(beatEl)));
  if (running) {
    statusEl.textContent = `Läuft: links ${num(carrierEl).toFixed(1)} Hz · rechts ${(num(carrierEl) + num(beatEl)).toFixed(1)} Hz`;
  }
}

function save() {
  chrome.storage.local.set({
    binaural_beat: num(beatEl), binaural_carrier: num(carrierEl),
    binaural_volume: num(volumeEl), binaural_timer: parseInt(timerEl.value, 10)
  });
}

function applyParams() {
  if (!running) return;
  const t = ctx.currentTime;
  oscL.frequency.setTargetAtTime(num(carrierEl), t, 0.03);
  oscR.frequency.setTargetAtTime(num(carrierEl) + num(beatEl), t, 0.03);
  master.gain.setTargetAtTime(num(volumeEl) / 100 * MAX_GAIN, t, 0.05);
}

async function start() {
  if (running) return;
  ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const merger = ctx.createChannelMerger(2);
  oscL = ctx.createOscillator(); oscR = ctx.createOscillator();
  oscL.type = oscR.type = 'sine';
  oscL.frequency.value = num(carrierEl);
  oscR.frequency.value = num(carrierEl) + num(beatEl);
  master = ctx.createGain();
  master.gain.value = 0;
  oscL.connect(merger, 0, 0);   // nur linker Kanal
  oscR.connect(merger, 0, 1);   // nur rechter Kanal
  merger.connect(master);
  master.connect(ctx.destination);
  oscL.start(); oscR.start();
  master.gain.setTargetAtTime(num(volumeEl) / 100 * MAX_GAIN, ctx.currentTime, FADE / 3);
  running = true;
  toggleBtn.textContent = '■ Stopp';
  toggleBtn.classList.add('running');
  updateLabels();
  setTimer();
}

function stop(message) {
  if (!running) return;
  running = false;
  clearTimeout(timerId); timerId = null;
  const c = ctx, l = oscL, r = oscR;
  master.gain.setTargetAtTime(0, c.currentTime, FADE / 3);
  setTimeout(() => { try { l.stop(); r.stop(); } catch (e) {} c.close(); }, FADE * 1000 + 100);
  ctx = oscL = oscR = master = null;
  toggleBtn.textContent = '▶ Start';
  toggleBtn.classList.remove('running');
  statusEl.textContent = message || 'Gestoppt';
}

function setTimer() {
  clearTimeout(timerId); timerId = null;
  const min = parseInt(timerEl.value, 10);
  if (running && min > 0) timerId = setTimeout(() => stop('Timer abgelaufen — gestoppt'), min * 60000);
}

toggleBtn.addEventListener('click', () => running ? stop() : start());
[beatEl, carrierEl, volumeEl].forEach(el => el.addEventListener('input', () => { updateLabels(); applyParams(); save(); }));
timerEl.addEventListener('change', () => { setTimer(); save(); });
presetBtns.forEach(b => b.addEventListener('click', () => {
  beatEl.value = b.dataset.beat; updateLabels(); applyParams(); save();
}));

chrome.storage.local.get(KEYS, r => {
  if (r.binaural_beat)    beatEl.value = r.binaural_beat;
  if (r.binaural_carrier) carrierEl.value = r.binaural_carrier;
  if (r.binaural_volume !== undefined) volumeEl.value = r.binaural_volume;
  if (r.binaural_timer !== undefined)  timerEl.value = String(r.binaural_timer);
  updateLabels();
});
updateLabels();
