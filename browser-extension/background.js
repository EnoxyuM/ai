// background.js — Brave/Chromium MV3 Service Worker relaying tool calls to 127.0.0.1:47821
const BRIDGE_URL = 'http://127.0.0.1:47821';

let cachedToken = '';

async function getToken(forceRefresh = false) {
  if (cachedToken && !forceRefresh) return cachedToken;
  try {
    const r = await fetch(`${BRIDGE_URL}/token`);
    const json = await r.json().catch(() => ({}));
    if (r.ok && json?.token) {
      cachedToken = String(json.token).trim();
      return cachedToken;
    }
  } catch (e) {}
  const data = await chrome.storage.local.get(['bridgeToken']);
  return data.bridgeToken || '';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'wibecoder_bridge_invoke') return false;

  (async () => {
    try {
      if (msg.tool === 'health_check') {
        const r = await fetch(`${BRIDGE_URL}/health`);
        const json = await r.json();
        sendResponse({ ok: r.ok, ...json });
        return;
      }

      let token = await getToken(false);
      let r = await fetch(`${BRIDGE_URL}/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': token
        },
        body: JSON.stringify({ tool: msg.tool, args: msg.args || {} })
      });
      if (r.status === 401) {
        token = await getToken(true);
        r = await fetch(`${BRIDGE_URL}/invoke`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bridge-Token': token
          },
          body: JSON.stringify({ tool: msg.tool, args: msg.args || {} })
        });
      }
      const json = await r.json();
      sendResponse(json);
    } catch (err) {
      sendResponse({ ok: false, bridgeError: true, error: err?.message || 'Bridge daemon not running on 127.0.0.1:47821' });
    }
  })();

  return true; // keep async message channel open
});
