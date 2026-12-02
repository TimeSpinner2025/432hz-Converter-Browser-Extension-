let currentFreq = 432;
let RATIO = 432 / 440;

let audioContext = null;
let workletPromise = null;
let isEnabled = true;
let nodes = null;           // einmal pro Seite — createMediaElementSource geht nur 1x je <audio>

const dropzone   = document.getElementById('dropzone');
const fileInput  = document.getElementById('fileInput');
const playerDiv  = document.getElementById('player');
const audioEl    = document.getElementById('audioEl');
const filenameEl = document.getElementById('filename');
const statusEl   = document.getElementById('status');
const otherBtn   = document.getElementById('otherFile');

const settingsReady = new Promise(resolve => {
  chrome.storage.sync.get(['enabled', 'frequency'], result => {
    isEnabled = result.enabled !== false;
    currentFreq = result.frequency || 432;
    RATIO = currentFreq / 440;
    resolve();
  });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.enabled !== undefined) isEnabled = changes.enabled.newValue !== false;
  if (changes.frequency !== undefined) {
    currentFreq = changes.frequency.newValue || 432;
    RATIO = currentFreq / 440;
  }
  if (nodes) applyState();
});

dropzone.addEventListener('click', () => fileInput.click());
otherBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) loadFile(fileInput.files[0]);
  fileInput.value = '';
});
dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
// Drag & Drop auf die ganze Seite (auch wenn der Player schon sichtbar ist)
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => {
  e.preventDefault(); dropzone.classList.remove('drag');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});

function loadFile(file) {
  if (audioEl.src) URL.revokeObjectURL(audioEl.src);
  filenameEl.textContent = file.name;
  audioEl.src = URL.createObjectURL(file);
  dropzone.classList.add('hidden');
  playerDiv.classList.remove('hidden');
  statusEl.textContent = 'Verbinde...';
  patchAudio();
}

async function patchAudio() {
  await settingsReady;
  // AudioContext direkt in der User-Geste anlegen (Autoplay-Policy)
  if (!audioContext) audioContext = new AudioContext({ latencyHint: 'playback' });

  if (nodes) {                       // zweite Datei: Graph existiert schon
    nodes.resampler.port.postMessage({ type: 'flush' });
    applyState();
    audioEl.play().catch(() => {});
    return;
  }

  if (!workletPromise) {
    workletPromise = audioContext.audioWorklet
      .addModule(chrome.runtime.getURL('resampler-worklet.js'));
  }
  try { await workletPromise; }
  catch (e) { workletPromise = null; statusEl.textContent = 'Worklet-Fehler: ' + e.message; return; }

  try {
    if (audioContext.state === 'suspended') await audioContext.resume();
    const source = audioContext.createMediaElementSource(audioEl);
    const resampler = new AudioWorkletNode(audioContext, 'resampler-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2],
      parameterData: { ratio: isEnabled ? RATIO : 1.0 }
    });
    const gain = audioContext.createGain();
    gain.gain.value = 1.0;
    source.connect(resampler); resampler.connect(gain); gain.connect(audioContext.destination);
    nodes = { source, resampler, gain };

    const flush = () => resampler.port.postMessage({ type: 'flush' });
    ['pause', 'seeking', 'emptied', 'playing'].forEach(ev => audioEl.addEventListener(ev, flush));
    audioEl.addEventListener('play', async () => {
      if (audioContext.state === 'suspended') await audioContext.resume();
    });

    applyState();
    audioEl.play().catch(() => {});
  } catch (e) { statusEl.textContent = 'Fehler: ' + e.message; }
}

function applyState() {
  if (!nodes) return;
  const param = nodes.resampler.parameters.get('ratio');
  const now = audioContext.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(isEnabled ? RATIO : 1.0, now + 0.04);
  statusEl.textContent = isEnabled ? `✓ ${currentFreq} Hz aktiv` : '○ 440 Hz (deaktiviert)';
}
