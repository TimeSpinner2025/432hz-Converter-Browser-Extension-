document.addEventListener('DOMContentLoaded', function() {
  const mainToggle   = document.getElementById('mainToggle');
  const customToggle = document.getElementById('customToggle');
  const customSlider = document.getElementById('customSlider');
  const customValue  = document.getElementById('customValue');
  const statusEl     = document.getElementById('status');
  const presetBtns   = document.querySelectorAll('.preset-btn');
  const openFileBtn  = document.getElementById('openFileBtn');

  let presetFreq = 432;   // zuletzt gewähltes Preset
  let customFreq = 432;   // Sliderwert (getrennt vom Preset!)

  const effectiveFreq = () => customToggle.checked ? customFreq : presetFreq;

  chrome.storage.sync.get(['enabled', 'frequency', 'useCustom', 'customFreq'], function(result) {
    mainToggle.checked   = result.enabled !== false;
    customToggle.checked = !!result.useCustom;
    customFreq = result.customFreq || 432;
    presetFreq = result.useCustom ? 432 : (result.frequency || 432);
    customSlider.value = customFreq;
    customValue.textContent = customFreq.toFixed(1) + ' Hz';
    updateActivePreset();
    updateStatus();
  });

  function updateStatus() {
    const f = effectiveFreq();
    if (!mainToggle.checked) {
      statusEl.textContent = 'Status: Aus';
      statusEl.style.color = '#888';
    } else if (customToggle.checked) {
      statusEl.textContent = `Custom: ${f.toFixed(1)} Hz aktiv`;
      statusEl.style.color = '#a78bfa';
    } else {
      statusEl.textContent = `${f} Hz aktiv`;
      statusEl.style.color = '#a78bfa';
    }
  }

  function updateActivePreset() {
    presetBtns.forEach(btn => {
      btn.classList.toggle('active',
        parseFloat(btn.dataset.freq) === presetFreq && !customToggle.checked);
    });
  }

  // Storage-Schreibzugriffe entprellen (chrome.storage.sync: max. ~120 Schreibvorgänge/min)
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      chrome.storage.sync.set({
        enabled:    mainToggle.checked,
        frequency:  effectiveFreq(),
        useCustom:  customToggle.checked,
        customFreq: customFreq
      });
    }, 200);
  }

  function sendUpdate() {
    const enabled = mainToggle.checked;
    const freq    = effectiveFreq();

    save();

    // Live-Update an alle http/https-Tabs; der Player hört selbst auf storage.onChanged.
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }, function(tabs) {
      tabs.forEach(tab => {
        chrome.tabs.sendMessage(tab.id, {
          action: 'setFrequency', enabled: enabled, frequency: freq
        }).catch(() => {});
      });
    });

    updateStatus();
    updateActivePreset();
  }

  mainToggle.addEventListener('change', sendUpdate);
  customToggle.addEventListener('change', sendUpdate);

  customSlider.addEventListener('input', () => {
    customFreq = parseFloat(customSlider.value);
    customValue.textContent = customFreq.toFixed(1) + ' Hz';
    if (customToggle.checked) sendUpdate();
    else save();
  });

  presetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      presetFreq = parseFloat(btn.dataset.freq);
      customToggle.checked = false;
      sendUpdate();
    });
  });

  document.getElementById('openBinauralBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('binaural.html') });
  });

  openFileBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('player.html') });
  });
});
