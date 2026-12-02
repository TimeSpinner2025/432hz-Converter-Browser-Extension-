(function() {
  'use strict';

  let currentRatio = 432 / 440;
  let isEnabled = true;
  let audioContext = null;
  let workletPromise = null;

  const FLUSH_EVENTS = ['pause', 'seeking', 'emptied', 'playing'];

  chrome.storage.sync.get(['enabled', 'frequency'], result => {
    isEnabled = result.enabled !== false;
    currentRatio = (result.frequency || 432) / 440;
    refreshAll();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled !== undefined) isEnabled = changes.enabled.newValue !== false;
    if (changes.frequency !== undefined) {
      currentRatio = (changes.frequency.newValue || 432) / 440;
    }
    if (changes.enabled !== undefined || changes.frequency !== undefined) refreshAll();
  });

  function refreshAll() {
    document.querySelectorAll('audio, video').forEach(el => {
      if (el._432hz_nodes) applyState(el);
      else if (isEnabled) patchMediaElement(el);
    });
  }

  async function getAudioContext() {
    if (!audioContext) {
      audioContext = new AudioContext({ latencyHint: 'playback' });
    }
    if (audioContext.state === 'suspended') await audioContext.resume();
    return audioContext;
  }

  function registerWorklet(ctx) {
    if (!workletPromise) {
      workletPromise = ctx.audioWorklet
        .addModule(chrome.runtime.getURL('resampler-worklet.js'))
        .then(() => true)
        .catch(e => {
          console.error('[432Hz] Worklet error:', e);
          workletPromise = null;
          return false;
        });
    }
    return workletPromise;
  }

  async function patchMediaElement(media) {
    if (media._432hz_patched) return;
    media._432hz_patched = true;

    const doConnect = async () => {
      try {
        const ctx = await getAudioContext();
        if (!(await registerWorklet(ctx))) { media._432hz_patched = false; return; }

        await new Promise(resolve => {
          if (media.readyState >= 1) return resolve();
          media.addEventListener('loadedmetadata', resolve, { once: true });
          setTimeout(resolve, 3000);
        });

        const source    = ctx.createMediaElementSource(media);
        const resampler = new AudioWorkletNode(ctx, 'resampler-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',   // Surround → Stereo-Downmix
          outputChannelCount: [2],
          parameterData: { ratio: isEnabled ? currentRatio : 1.0 }
        });
        const gain = ctx.createGain();
        gain.gain.value = 1.0;

        source.connect(resampler);
        resampler.connect(gain);
        gain.connect(ctx.destination);

        media._432hz_nodes = { source, resampler, gain };

        // Pause / Seek / Quellenwechsel: aufgelaufene Latenz im Worklet verwerfen,
        // sonst läuft nach Pause/Seek noch bis zu ~2 s alter Ton weiter.
        const flush = () => resampler.port.postMessage({ type: 'flush' });
        FLUSH_EVENTS.forEach(ev => media.addEventListener(ev, flush));

        // playbackRate wird NICHT angefasst (YouTube setzt es ständig zurück).
        applyState(media);

        media.addEventListener('play', async () => {
          if (ctx.state === 'suspended') await ctx.resume();
        });

        console.log('[432Hz] Patched — ratio:', currentRatio.toFixed(6));
      } catch (e) {
        console.error('[432Hz] Patch failed:', e);
        media._432hz_patched = false;
      }
    };

    if (!media.paused) {
      await doConnect();
    } else {
      media.addEventListener('play', doConnect, { once: true });
    }
  }

  function applyState(media) {
    const nodes = media._432hz_nodes;
    if (!nodes || !audioContext) return;
    const param = nodes.resampler.parameters.get('ratio');
    if (!param) return;
    const now = audioContext.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(isEnabled ? currentRatio : 1.0, now + 0.04);
  }

  function observe() {
    document.querySelectorAll('audio, video').forEach(patchMediaElement);
    new MutationObserver(muts => {
      muts.forEach(mut => mut.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.tagName === 'AUDIO' || node.tagName === 'VIDEO') patchMediaElement(node);
        node.querySelectorAll?.('audio, video').forEach(patchMediaElement);
      }));
    }).observe(document.documentElement, { childList: true, subtree: true });
    [500, 1500, 3000].forEach(d => setTimeout(() =>
      document.querySelectorAll('audio, video').forEach(el => {
        if (!el._432hz_patched) patchMediaElement(el);
      }), d));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', observe);
  } else {
    observe();
  }

  // Sofortiges Update aus dem Popup (storage.onChanged folgt zusätzlich)
  chrome.runtime.onMessage.addListener((req) => {
    if (req.action === 'toggle') {
      isEnabled = req.enabled !== false;
      refreshAll();
    }
    if (req.action === 'setFrequency') {
      currentRatio = (req.frequency || 432) / 440;
      isEnabled    = req.enabled !== false;
      refreshAll();
    }
  });
})();
