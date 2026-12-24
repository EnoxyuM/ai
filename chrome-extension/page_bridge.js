// page_bridge.js — Runs in MAIN world to expose window.WibecoderBridge (including blob: iframes)
(function () {
  if (window.WibecoderBridge) return;

  const pending = new Map();
  let seq = 0;

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'wibecoder-ext-bridge' || !data.requestId) return;
    const entry = pending.get(data.requestId);
    if (!entry) return;
    pending.delete(data.requestId);
    clearTimeout(entry.timer);
    entry.resolve(data.response);
  });

  function invoke(tool, args = {}) {
    return new Promise((resolve) => {
      const requestId = `wb_${Date.now()}_${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(requestId);
        resolve({ ok: false, bridgeError: true, error: 'Bridge request timed out' });
      }, 120000);

      pending.set(requestId, { resolve, timer });
      window.postMessage({
        source: 'wibecoder-page-bridge',
        requestId,
        tool,
        args
      }, '*');
    });
  }

  window.WibecoderBridge = {
    via: 'extension',
    invoke
  };
})();
