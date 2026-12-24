'use strict';

// content_isolated.js — Relays postMessage between page (including blob: iframe) and MV3 background.js
function isRuntimeAlive() {
  return typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.sendMessage === 'function';
}

function notifyReady() {
  if (!isRuntimeAlive()) return;
  window.postMessage({ source: 'wibecoder-ext-ready' }, '*');
}

notifyReady();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', notifyReady);
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data) return;

  if (data.source === 'wibecoder-page-ping') {
    notifyReady();
    return;
  }

  if (data.source !== 'wibecoder-page-bridge' || !data.requestId) return;

  if (!isRuntimeAlive()) {
    window.postMessage({
      source: 'wibecoder-ext-bridge',
      requestId: data.requestId,
      response: { ok: false, bridgeError: true, error: 'Extension context invalidated — reload the page (F5).' }
    }, '*');
    return;
  }

  try {
    chrome.runtime.sendMessage(
      { type: 'wibecoder_bridge_invoke', tool: data.tool, args: data.args || {} },
      (response) => {
        const err = (typeof chrome !== 'undefined' && chrome.runtime) ? chrome.runtime.lastError : null;
        window.postMessage({
          source: 'wibecoder-ext-bridge',
          requestId: data.requestId,
          response: err ? { ok: false, bridgeError: true, error: err.message } : response
        }, '*');
      }
    );
  } catch (err) {
    window.postMessage({
      source: 'wibecoder-ext-bridge',
      requestId: data.requestId,
      response: { ok: false, bridgeError: true, error: err?.message || 'Extension context invalidated — reload the page (F5).' }
    }, '*');
  }
});
