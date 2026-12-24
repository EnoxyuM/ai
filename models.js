const AVAILABLE_MODELS = [
{ id: 'antigravity-preview-09-2026', name: 'Antigravity (Agent)', api: 'gemini', search: false, vision: false, agent: true },
{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', api: 'gemini', search: false, vision: true },
{ id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash', api: 'gemini', search: false, vision: true },
{ id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', api: 'gemini', search: true, vision: true },
{ id: 'gemini-robotics-er-2-preview', name: 'Gemini Robotics ER 2 Preview', api: 'gemini', search: true, vision: true },
{ id: 'gemma-4-31b-it', name: 'Gemma 4 31B', api: 'gemini', search: true, vision: true },
{ id: 'gemma-4-26b-a4b-it', name: 'Gemma 4 26B', api: 'gemini', search: true, vision: true },
{ id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Groq)', api: 'grok', search: false, vision: true },
{ id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)', api: 'grok', search: false, vision: false },
{ id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (Groq)', api: 'grok', search: false, vision: false },
{ id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL (OpenRouter)', api: 'openrouter', search: false, vision: true },
{ id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (OpenRouter)', api: 'openrouter', search: false, vision: false },
{ id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra 550B (OpenRouter)', api: 'openrouter', search: false, vision: false },
{ id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni 30B (OpenRouter)', api: 'openrouter', search: false, vision: true },
{ id: '@cf/openai/gpt-oss-120b', name: 'GPT-OSS 120B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/meta/llama-4-scout-17b-16e-instruct', name: 'Llama 4 Scout 17B (Cloudflare)', api: 'cloudflare', search: false, vision: true },
{ id: '@cf/mistralai/mistral-small-3.1-24b-instruct', name: 'Mistral Small 3.1 24B (Cloudflare)', api: 'cloudflare', search: false, vision: true },
{ id: '@cf/qwen/qwen2.5-coder-32b-instruct', name: 'Qwen2.5 Coder 32B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', name: 'Llama 3.3 70B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/meta/llama-3.2-3b-instruct', name: 'Llama 3.2 3B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/mistral/mistral-7b-instruct-v0.2-lora', name: 'Mistral 7B v0.2 LoRA (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B A4B (Cloudflare)', api: 'cloudflare', search: false, vision: true },
{ id: '@cf/zai-org/glm-4.7-flash', name: 'GLM 4.7 Flash (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/ibm-granite/granite-4.0-h-micro', name: 'Granite 4.0 H Micro (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/aisingapore/gemma-sea-lion-v4-27b-it', name: 'Gemma SEA-LION v4 27B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/openai/gpt-oss-20b', name: 'GPT-OSS 20B (Cloudflare)', api: 'cloudflare', search: false, vision: false },
{ id: '@cf/qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Cloudflare)', api: 'cloudflare', search: false, vision: true },
{ id: 'glm-4.7-flash', name: 'GLM 4.7 Flash (Z.ai)', api: 'zai', search: false, vision: false },
{ id: 'glm-4.5-flash', name: 'GLM 4.5 Flash (Z.ai)', api: 'zai', search: false, vision: false },
{ id: 'glm-4.6v-flash', name: 'GLM 4.6V Flash (Z.ai)', api: 'zai', search: false, vision: true },
{ id: 'gpt-oss-120b', name: 'GPT-OSS 120B (OVH)', api: 'ovh', search: false, vision: false },
{ id: 'gpt-oss-20b', name: 'GPT-OSS 20B (OVH)', api: 'ovh', search: false, vision: false },
{ id: 'DeepSeek-V4.1-Flash-1017', name: 'DeepSeek V4.1 Flash 1M (OVH)', api: 'ovh', search: false, vision: true },
{ id: 'Qwen3.8-27B', name: 'Qwen 3.8 27B (OVH)', api: 'ovh', search: false, vision: true },
{ id: 'qwen3.6-35b-a3b', name: 'Qwen 3.6 35B A3B (OVH)', api: 'ovh', search: false, vision: false },
{ id: 'gemma-4-26b-a4b', name: 'Gemma 4 26B A4B (OVH)', api: 'ovh', search: false, vision: true },
{ id: 'Mistral-Small-3.2-24B-Instruct-2506', name: 'Mistral Small 3.2 24B (OVH)', api: 'ovh', search: false, vision: true },
{ id: 'Meta-Llama-3_3-70B-Instruct', name: 'Llama 3.3 70B (OVH)', api: 'ovh', search: false, vision: false },
{ id: 'qwen3-vl-30b-a3b', name: 'Qwen3 VL 30B A3B (OVH)', api: 'ovh', search: false, vision: true },
{ id: 'Olala-v1.0-mini-7A1B', name: 'Olala v1.0 mini 7A1B (OVH)', api: 'ovh', search: false, vision: false },
{ id: 'command-a-plus-05-2026', name: 'Command A+ (Cohere)', api: 'cohere', search: false, vision: true },
{ id: 'command-a-reasoning-08-2025', name: 'Command A Reasoning (Cohere)', api: 'cohere', search: false, vision: false },
{ id: 'command-a-vision-07-2025', name: 'Command A Vision (Cohere)', api: 'cohere', search: false, vision: true },
{ id: 'command-a-03-2025', name: 'Command A (Cohere)', api: 'cohere', search: false, vision: false },
{ id: 'north-mini-code-1.0', name: 'North Mini Code (Cohere)', api: 'cohere', search: false, vision: false },
{ id: 'command-r7b-12-2024', name: 'Command R7B (Cohere)', api: 'cohere', search: false, vision: false },
{ id: 'deepseek-v4.1-flash:free', name: 'DeepSeek V4.1 Flash (TokenHarbor)', api: 'tokenharbor', search: false, vision: true },
{ id: 'mimo-v2.6-flash:free', name: 'MiMo V2.6 Flash (TokenHarbor)', api: 'tokenharbor', search: false, vision: true },
{ id: 'kilo-auto/free', name: 'Auto Free (Kilo)', api: 'kilo', search: false, vision: false },
{ id: 'prime-intellect/intellect-4:free', name: 'INTELLECT-4 (Kilo)', api: 'kilo', search: false, vision: false },
{ id: 'recursive/flint-v1.1:free', name: 'Flint 1.1 (Kilo)', api: 'kilo', search: false, vision: false },
{ id: 'kilo:nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL (Kilo)', api: 'kilo', search: false, vision: true },
{ id: 'kilo:nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (Kilo)', api: 'kilo', search: false, vision: false },
{ id: 'kilo:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni 30B (Kilo)', api: 'kilo', search: false, vision: true },
{ id: 'upstage/solar-mini-4-5-free', name: 'Solar Mini 4.5 (Kilo)', api: 'kilo', search: false, vision: false },
{ id: 'liquid/lfm-3-1.7b:free', name: 'LFM3-1.7B (Kilo)', api: 'kilo', search: false, vision: false },
// GigaChat (AI Studio — official free chat models)
{ id: 'GigaChat-4-708B-A41B', name: 'GigaChat 4 708B (GigaChat)', api: 'gigachat', search: false, vision: false },
{ id: 'GigaChat-4-37B-A4B', name: 'GigaChat 4 37B (GigaChat)', api: 'gigachat', search: false, vision: false },
{ id: 'GigaChat-3.5-Omni-435B-A28B', name: 'GigaChat 3.5 Omni 435B (GigaChat)', api: 'gigachat', search: false, vision: true },
// NaraRouter (free plan; :online web search supported)
{ id: 'glm-5.3-flash-free', name: 'GLM 5.3 Flash Free (NaraRouter)', api: 'nararouter', search: true, vision: true },
{ id: 'lfm3-1.7b', name: 'LFM3-1.7B (NaraRouter)', api: 'nararouter', search: true, vision: false },
{ id: 'mistral-medium-free', name: 'Mistral Medium Free (NaraRouter)', api: 'nararouter', search: true, vision: true },
{ id: 'subq-savant-1.4', name: 'SubQ Savant 1.4 (NaraRouter)', api: 'nararouter', search: true, vision: true },
// Mixlayer ($0/$0 free model)
{ id: 'qwen/qwen3.5-4b-free', name: 'Qwen 3.5 4B Free (Mixlayer)', api: 'mixlayer', search: false, vision: true },
// OrcaRouter (free models)
{ id: 'orcarouter/free', name: 'Auto Free (OrcaRouter)', api: 'orcarouter', search: false, vision: false },
{ id: 'deepseek/deepseek-v4.1-flash-1214-free', name: 'DeepSeek V4.1 Flash 1214 Free (OrcaRouter)', api: 'orcarouter', search: false, vision: false },
{ id: 'z-ai/glm-5.3-flash-free', name: 'GLM 5.3 Flash Free (OrcaRouter)', api: 'orcarouter', search: false, vision: false },
// CLōD (2 free models)
{ id: 'clod/gemma-4-31b-it', name: 'Gemma 4 31B IT (CLōD)', api: 'clod', search: false, vision: true },
{ id: 'clod/qwen3p5-9b', name: 'Qwen 3.5 9B (CLōD)', api: 'clod', search: false, vision: false },
// AI Horde (free crowdsourced workers; anonymous key 0000000000 allowed)
{ id: 'Qwen/Qwen3.8-Flash-Next', name: 'Qwen 3.8 Flash Next (AI Horde)', api: 'aihorde', search: false, vision: false },
{ id: 'Qwen/Qwen4-35B-A3B', name: 'Qwen 4 35B A3B (AI Horde)', api: 'aihorde', search: false, vision: false },
{ id: 'koboldcpp/Qwen3-Coder-Next', name: 'Qwen 3 Coder Next (AI Horde)', api: 'aihorde', search: false, vision: false },
{ id: 'koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic', name: 'G4 MeroMero 26B A4B (AI Horde)', api: 'aihorde', search: false, vision: true },
{ id: 'koboldcpp/L3-8B-Stheno-v3.2', name: 'L3 8B Stheno v3.2 (AI Horde)', api: 'aihorde', search: false, vision: false },
{ id: 'koboldcpp/Llama-3.2-3B-Instruct', name: 'Llama 3.2 3B (AI Horde)', api: 'aihorde', search: false, vision: false },
{ id: 'koboldcpp/gemma-4-E4B-it', name: 'Gemma 4 E4B (AI Horde)', api: 'aihorde', search: false, vision: false }
];
const API_TYPES = {
gemini:      { label: 'Gemini',       placeholder: 'Paste Gemini API key',                     sharePrefix: 'gem' },
grok:        { label: 'Groq',         placeholder: 'Paste Groq API key (gsk_...)',               sharePrefix: 'grk' },
openrouter:  { label: 'OpenRouter',   placeholder: 'Paste OpenRouter API key (sk-or-...)',     sharePrefix: 'opr' },
cloudflare:  { label: 'Cloudflare',   placeholder: 'Paste Cloudflare API token',               sharePrefix: 'cfw', needsAccountId: true },
zai:         { label: 'Z.ai (GLM)',   placeholder: 'Paste Z.ai API key',                       sharePrefix: 'zai' },
cohere:      { label: 'Cohere',       placeholder: 'Paste Cohere API key (trial works)',       sharePrefix: 'coh' },
tokenharbor: { label: 'TokenHarbor',  placeholder: 'Paste TokenHarbor API key (thk_live_...)', sharePrefix: 'thk' },
kilo:        { label: 'Kilo',         placeholder: 'Paste Kilo API key (app.kilo.ai)',         sharePrefix: 'klo' },
gigachat:    { label: 'GigaChat',     placeholder: 'Paste GigaChat Bearer token',              sharePrefix: 'gch' },
nararouter:  { label: 'NaraRouter',   placeholder: 'Paste NaraRouter API key (sk-nry-...)',    sharePrefix: 'nra' },
mixlayer:    { label: 'Mixlayer',     placeholder: 'Paste Mixlayer API key',                   sharePrefix: 'mxl' },
orcarouter:  { label: 'OrcaRouter',   placeholder: 'Paste OrcaRouter API key',                 sharePrefix: 'orc' },
clod:        { label: 'CLōD',         placeholder: 'Paste CLōD API key',                       sharePrefix: 'cld' },
aihorde:     { label: 'AI Horde',     placeholder: 'Paste AI Horde key (or 0000000000)',       sharePrefix: 'aih' },
tavily:      { label: 'Tavily (Search)', placeholder: 'Paste Tavily API key (tvly-...)',       sharePrefix: 'tvl' },
you:         { label: 'You.com (Search)', placeholder: 'Paste You.com API key (ydc-...)',      sharePrefix: 'you' },
firecrawl:   { label: 'Firecrawl (Search)', placeholder: 'Paste Firecrawl API key (fc-...)',   sharePrefix: 'fcr' },
// Anonymous only: no key is ever stored or sent, 2 requests/min per IP per model.
ovh:         { label: 'OVHcloud',     keyless: true }
};
const API_TYPE_ORDER = ['gemini', 'grok', 'openrouter', 'cloudflare', 'zai', 'cohere', 'tokenharbor', 'kilo', 'gigachat', 'nararouter', 'mixlayer', 'orcarouter', 'clod', 'aihorde', 'tavily', 'you', 'firecrawl'];
const MODEL_ORDER_KEY = 'model_order';
const DRAG_THRESHOLD = 5;
const TOUCH_HOLD_MS = 260;
let selectedModel = 'gemini-3.5-flash';
let savedApis = [];
let selectedApiId = null;
let editingApiId = null;
let newApiType = 'gemini';
let modelDrag = null;
let suppressModelClick = false;
const SVG_ICONS = {
share: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
edit: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
delete: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
web: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
image: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`
};
function applySavedModelOrder() {
let saved = [];
try { saved = JSON.parse(localStorage.getItem(MODEL_ORDER_KEY)) || []; } catch (e) { saved = []; }
if (!Array.isArray(saved) || !saved.length) return;
const byId = new Map(AVAILABLE_MODELS.map(m => [m.id, m]));
const ordered = [];
saved.forEach(id => {
const m = byId.get(id);
if (m) { ordered.push(m); byId.delete(id); }
});
byId.forEach(m => ordered.push(m));
AVAILABLE_MODELS.length = 0;
ordered.forEach(m => AVAILABLE_MODELS.push(m));
}
function saveModelOrder() {
localStorage.setItem(MODEL_ORDER_KEY, JSON.stringify(AVAILABLE_MODELS.map(m => m.id)));
}
function commitModelOrderFromDom(container) {
const ids = Array.from(container.querySelectorAll('.model-option')).map(el => el.getAttribute('data-value'));
const byId = new Map(AVAILABLE_MODELS.map(m => [m.id, m]));
const next = ids.map(id => byId.get(id)).filter(Boolean);
if (next.length !== AVAILABLE_MODELS.length) return;
AVAILABLE_MODELS.length = 0;
next.forEach(m => AVAILABLE_MODELS.push(m));
saveModelOrder();
}
function positionDraggedModel(container, clientY) {
if (!modelDrag) return;
const item = modelDrag.item;
const others = Array.from(container.querySelectorAll('.model-option')).filter(el => el !== item);
let target = null;
for (const el of others) {
const r = el.getBoundingClientRect();
if (clientY < r.top + r.height / 2) { target = el; break; }
}
if (target) {
if (item.nextElementSibling !== target) container.insertBefore(item, target);
} else if (others.length) {
const last = others[others.length - 1];
if (last.nextElementSibling !== item) container.appendChild(item);
}
}
function modelDragAutoScroll() {
if (!modelDrag || !modelDrag.active) return;
const container = modelDrag.container;
const rect = container.getBoundingClientRect();
const y = modelDrag.lastY;
const edge = 44;
let delta = 0;
if (y < rect.top + edge) delta = -Math.min(16, Math.ceil((rect.top + edge - y) / 3));
else if (y > rect.bottom - edge) delta = Math.min(16, Math.ceil((y - (rect.bottom - edge)) / 3));
if (delta !== 0) {
const before = container.scrollTop;
container.scrollTop += delta;
if (container.scrollTop !== before) positionDraggedModel(container, y);
}
modelDrag.raf = requestAnimationFrame(modelDragAutoScroll);
}
function beginModelDrag(clientY) {
if (!modelDrag || modelDrag.active) return;
modelDrag.active = true;
modelDrag.lastY = clientY;
modelDrag.item.classList.add('dragging');
modelDrag.container.classList.add('reordering');
try { modelDrag.container.setPointerCapture(modelDrag.pointerId); } catch (e) {}
modelDrag.raf = requestAnimationFrame(modelDragAutoScroll);
}
function endModelDrag(e) {
if (!modelDrag || (e && e.pointerId !== modelDrag.pointerId)) return;
const drag = modelDrag;
modelDrag = null;
if (drag.holdTimer) clearTimeout(drag.holdTimer);
if (drag.raf) cancelAnimationFrame(drag.raf);
drag.item.classList.remove('dragging');
drag.container.classList.remove('reordering');
try { drag.container.releasePointerCapture(drag.pointerId); } catch (err) {}
if (drag.active) {
suppressModelClick = true;
commitModelOrderFromDom(drag.container);
}
}
function initModelDrag(container) {
container.addEventListener('pointerdown', (e) => {
const item = e.target.closest('.model-option');
if (!item) return;
if (e.pointerType === 'mouse' && e.button !== 0) return;
if (modelDrag) endModelDrag();
suppressModelClick = false;
const isTouch = e.pointerType !== 'mouse';
modelDrag = {
item,
container,
pointerId: e.pointerId,
startX: e.clientX,
startY: e.clientY,
lastY: e.clientY,
active: false,
raf: 0,
holdTimer: 0,
isTouch
};
if (isTouch) {
// Hold to lift; a moving finger before the hold expires stays a normal scroll.
modelDrag.holdTimer = setTimeout(() => {
if (modelDrag) beginModelDrag(modelDrag.lastY);
}, TOUCH_HOLD_MS);
} else {
e.preventDefault();
}
});
container.addEventListener('pointermove', (e) => {
if (!modelDrag || e.pointerId !== modelDrag.pointerId) return;
modelDrag.lastY = e.clientY;
if (!modelDrag.active) {
const dx = e.clientX - modelDrag.startX;
const dy = e.clientY - modelDrag.startY;
if (modelDrag.isTouch) {
if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
clearTimeout(modelDrag.holdTimer);
modelDrag = null;
}
return;
}
if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
beginModelDrag(e.clientY);
}
e.preventDefault();
positionDraggedModel(container, e.clientY);
});
container.addEventListener('touchmove', (e) => {
if (modelDrag && modelDrag.active) e.preventDefault();
}, { passive: false });
container.addEventListener('contextmenu', (e) => {
if (modelDrag) e.preventDefault();
});
container.addEventListener('pointerup', endModelDrag);
container.addEventListener('pointercancel', endModelDrag);
}
function getRequiredApiTypeForModel(modelId) {
const entry = AVAILABLE_MODELS.find(m => m.id === modelId);
return entry ? entry.api : 'gemini';
}
/* A keyless provider is usable with no stored key at all. */
function hasUsableApi(api) {
if (!api) return false;
return !!api.key || !!API_TYPES[api.type || 'gemini']?.keyless;
}
function syncApiSelectionWithModel() {
const requiredType = getRequiredApiTypeForModel(selectedModel);
const current = selectedApiId ? savedApis.find(a => a.id === selectedApiId) : null;
if (current && (current.type || 'gemini') === requiredType) return;
const match = savedApis.find(a => (a.type || 'gemini') === requiredType);
if (match) {
selectedApiId = match.id;
saveApisToStorage();
document.querySelectorAll('.api-item').forEach(el => el.classList.toggle('active', el.dataset.id === selectedApiId));
}
}
function renderModelSelector() {
const container = document.getElementById('modelSelectContainer');
if (!container) return;
const agentOn = typeof AgentRuntime !== 'undefined' && AgentRuntime.isAgentModeEnabled();
container.innerHTML = `<div class="right-panel-title">Models</div>` +
AVAILABLE_MODELS.map(m => `
<div class="model-option ${!agentOn && m.id === selectedModel ? 'active' : ''}" data-value="${m.id}" title="${escapeHTML(m.name)}">
<div class="model-option-name">${escapeHTML(m.name)}</div>
${m.vision ? `<span class="model-vision-badge">${SVG_ICONS.image}</span>` : ''}
${m.search ? `<span class="model-search-badge">${SVG_ICONS.web}</span>` : ''}
</div>
`).join('');
}
function selectModel(modelValue) {
if (typeof AgentRuntime !== 'undefined' && AgentRuntime.isAgentModeEnabled()) {
AgentRuntime.setAgentModeEnabled(false);
if (typeof updateAgentModeUi === 'function') updateAgentModeUi();
}
selectedModel = modelValue;
localStorage.setItem('selectedModel', modelValue);
const agentOn = typeof AgentRuntime !== 'undefined' && AgentRuntime.isAgentModeEnabled();
document.querySelectorAll('.model-option').forEach(opt => {
opt.classList.toggle('active', !agentOn && opt.getAttribute('data-value') === modelValue);
});
syncApiSelectionWithModel();
if (typeof updateAgentOptions === 'function') updateAgentOptions();
}
function loadApisFromStorage() {
try {
savedApis = (JSON.parse(localStorage.getItem('saved_apis')) || []).filter(a => {
const cfg = API_TYPES[a.type || 'gemini'];
return cfg && !cfg.keyless;
});
selectedApiId = localStorage.getItem('selected_api_id') || null;
if (selectedApiId && !savedApis.some(a => a.id === selectedApiId)) selectedApiId = null;
} catch(e) {
savedApis = []; selectedApiId = null;
}
}
function saveApisToStorage() {
localStorage.setItem('saved_apis', JSON.stringify(savedApis));
selectedApiId ? localStorage.setItem('selected_api_id', selectedApiId) : localStorage.removeItem('selected_api_id');
}
function parseUrlKey() {
const kVal = new URLSearchParams(window.location.search).get('k');
if (!kVal) return;
const prefix = kVal.substring(0, 3);
const type = Object.keys(API_TYPES).find(t => API_TYPES[t].sharePrefix === prefix) || 'gemini';
let pos = 3;
const nameLen = parseInt(kVal.substring(pos, pos + 2), 10);
if (!isNaN(nameLen)) {
pos += 2;
const name = kVal.substring(pos, pos + nameLen); pos += nameLen;
let accountId = '';
if (API_TYPES[type].needsAccountId) {
const accLen = parseInt(kVal.substring(pos, pos + 2), 10);
if (!isNaN(accLen)) { pos += 2; accountId = kVal.substring(pos, pos + accLen); pos += accLen; }
}
const key = kVal.substring(pos);
if (key) addOrUpdateApi(name || `${API_TYPES[type].label} API`, key, type, accountId);
}
window.history.replaceState({}, document.title, window.location.pathname);
}
function addOrUpdateApi(name, key, type = 'gemini', accountId = '') {
const trimmedKey = key.trim();
const exists = savedApis.find(item => item.key === trimmedKey && (item.type || 'gemini') === type);
if (!exists) {
const newId = Date.now().toString();
const entry = { id: newId, type, name: name.trim(), key: trimmedKey };
if (API_TYPES[type]?.needsAccountId && accountId) entry.accountId = accountId.trim();
savedApis.push(entry);
selectedApiId = newId;
} else {
selectedApiId = exists.id;
if (API_TYPES[type]?.needsAccountId && accountId) exists.accountId = accountId.trim();
}
saveApisToStorage();
renderApiManager();
}
function renderApiManager(showForm = false, prefillName = '', prefillKey = '', prefillAccountId = '') {
const apiList = document.getElementById('apiList');
if (!apiList) return;
if (!savedApis.length && !showForm) showForm = true;
if (showForm) {
const cfg = API_TYPES[newApiType] || API_TYPES.gemini;
const isBlinking = !savedApis.length ? 'pulse-highlight' : '';
const accountField = cfg.needsAccountId
? `<input type="text" class="api-input" id="apiFormAccountId" placeholder="Cloudflare Account ID (required)" value="${escapeHTML(prefillAccountId)}">`
: '';
apiList.innerHTML = `
<div class="api-form">
<input type="text" class="api-input ${isBlinking}" id="apiFormKey" placeholder="${cfg.placeholder}" value="${escapeHTML(prefillKey)}">
${accountField}
<input type="text" class="api-input" id="apiFormName" placeholder="API name(optional)" value="${escapeHTML(prefillName)}">
<button class="api-submit-btn" id="apiFormSubmit">${editingApiId ? 'Save' : 'Add'}</button>
</div>`;
} else {
let html = '';
API_TYPE_ORDER.forEach(type => {
const groupApis = savedApis.filter(a => (a.type || 'gemini') === type);
if (groupApis.length > 0) {
html += `<div class="api-group-title">${API_TYPES[type].label}</div>`;
groupApis.forEach(item => {
html += `
<div class="api-item ${item.id === selectedApiId ? 'active' : ''}" data-id="${item.id}">
<button class="api-item-btn" title="${escapeHTML(item.name)}">${escapeHTML(item.name)}</button>
<button class="api-action-btn share" title="Copy share link">${SVG_ICONS.share}</button>
<button class="api-action-btn edit" title="Edit API">${SVG_ICONS.edit}</button>
<button class="api-action-btn delete" title="Delete API">${SVG_ICONS.delete}</button>
</div>`;
});
}
});
apiList.innerHTML = html;
}
}
function getActiveApiObject() {
const requiredType = getRequiredApiTypeForModel(selectedModel);
const cfg = API_TYPES[requiredType];
// A keyless provider never has a stored entry: it is always anonymous.
if (cfg?.keyless) return { id: `keyless-${requiredType}`, type: requiredType, name: `${cfg.label} (anonymous)`, key: '' };
const selected = selectedApiId ? savedApis.find(a => a.id === selectedApiId) : null;
if (selected && (selected.type || 'gemini') === requiredType) return selected;
return savedApis.find(a => (a.type || 'gemini') === requiredType) || selected || savedApis[0] || null;
}
function initEventsAndDelegation() {
const modelContainer = document.getElementById('modelSelectContainer');
if (modelContainer) {
modelContainer.onclick = (e) => {
if (suppressModelClick) { suppressModelClick = false; return; }
const opt = e.target.closest('.model-option');
if (opt) selectModel(opt.getAttribute('data-value'));
};
initModelDrag(modelContainer);
}
const apiList = document.getElementById('apiList');
if (apiList) {
apiList.onclick = async (e) => {
const submitBtn = e.target.closest('#apiFormSubmit');
if (submitBtn) {
const form = submitBtn.closest('.api-form');
const keyVal = form.querySelector('#apiFormKey').value.trim();
const accInput = form.querySelector('#apiFormAccountId');
const accountIdVal = accInput ? accInput.value.trim() : '';
let nameVal = form.querySelector('#apiFormName').value.trim();
if (!keyVal) return;
const cfg = API_TYPES[newApiType] || API_TYPES.gemini;
if (cfg.needsAccountId && !accountIdVal) {
if (accInput) { accInput.classList.add('pulse-highlight'); accInput.focus(); }
return;
}
if (!nameVal) {
const original = editingApiId ? savedApis.find(a => a.id === editingApiId) : null;
nameVal = original ? original.name : `${newApiType.toUpperCase()}_API_${savedApis.length + 1}`;
}
if (editingApiId) {
const target = savedApis.find(a => a.id === editingApiId);
if (target) {
target.name = nameVal; target.key = keyVal;
if (cfg.needsAccountId) target.accountId = accountIdVal;
}
editingApiId = null;
} else {
const newId = Date.now().toString();
const entry = { id: newId, type: newApiType, name: nameVal, key: keyVal };
if (cfg.needsAccountId) entry.accountId = accountIdVal;
savedApis.push(entry);
selectedApiId = newId;
}
saveApisToStorage();
renderApiManager();
return;
}
const item = e.target.closest('.api-item');
if (!item) return;
const id = item.dataset.id;
const api = savedApis.find(a => a.id === id);
if (!api) return;
if (e.target.closest('.share')) {
const cfg = API_TYPES[api.type] || API_TYPES.gemini;
let param = `${cfg.sharePrefix}${String(api.name.length).padStart(2, '0')}${api.name}`;
if (cfg.needsAccountId) param += `${String((api.accountId || '').length).padStart(2, '0')}${api.accountId || ''}`;
param += api.key;
try {
await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}?k=${param}`);
const shareBtn = item.querySelector('.share');
shareBtn.style.color = 'var(--accent-color)';
setTimeout(() => shareBtn.style.color = '', 1500);
} catch (err) {}
} else if (e.target.closest('.edit')) {
editingApiId = id;
newApiType = api.type || 'gemini';
renderApiManager(true, api.name, api.key, api.accountId || '');
} else if (e.target.closest('.delete')) {
savedApis = savedApis.filter(a => a.id !== id);
if (selectedApiId === id) selectedApiId = savedApis[0]?.id || null;
saveApisToStorage();
renderApiManager();
} else {
selectedApiId = id;
saveApisToStorage();
renderApiManager();
}
};
}
const apiAddTriggerBtn = document.getElementById('apiAddTriggerBtn');
const apiDropdownMenu = document.getElementById('apiDropdownMenu');
if (apiAddTriggerBtn && apiDropdownMenu) {
apiAddTriggerBtn.onclick = (e) => { e.stopPropagation(); apiDropdownMenu.classList.toggle('show'); };
document.addEventListener('click', () => apiDropdownMenu.classList.remove('show'));
}
const ADD_API_BUTTONS = {
addGeminiBtn: 'gemini',
addGrokBtn: 'grok',
addOpenRouterBtn: 'openrouter',
addCloudflareBtn: 'cloudflare',
addZaiBtn: 'zai',
addCohereBtn: 'cohere',
addTokenHarborBtn: 'tokenharbor',
addKiloBtn: 'kilo',
addGigaChatBtn: 'gigachat',
addNaraRouterBtn: 'nararouter',
addMixlayerBtn: 'mixlayer',
addOrcaRouterBtn: 'orcarouter',
addClodBtn: 'clod',
addAiHordeBtn: 'aihorde',
addTavilyBtn: 'tavily',
addYouBtn: 'you',
addFirecrawlBtn: 'firecrawl'
};
Object.entries(ADD_API_BUTTONS).forEach(([id, type]) => {
const btn = document.getElementById(id);
if (btn) {
btn.onclick = (e) => {
e.stopPropagation();
if (apiDropdownMenu) apiDropdownMenu.classList.remove('show');
editingApiId = null;
newApiType = type;
renderApiManager(true);
};
}
});
}
function initModelsAndApi() {
loadApisFromStorage();
parseUrlKey();
applySavedModelOrder();
const savedModel = localStorage.getItem('selectedModel');
selectedModel = (savedModel && AVAILABLE_MODELS.some(m => m.id === savedModel)) ? savedModel : AVAILABLE_MODELS[0].id;
syncApiSelectionWithModel();
renderModelSelector();
renderApiManager();
initEventsAndDelegation();
}

/* Lightweight Agent Mode preferences & placeholder state (harness removed) */
(function (global) {
  'use strict';
  const AGENT_MODE_KEY = 'agent_mode_enabled';
  const AGENT_MODELS_KEY = 'agent_selected_models';
  const AGENT_MODEL_ORDER_KEY = 'agent_model_order_v1';
  const AGENT_SEARCH_PROVIDERS_KEY = 'agent_search_providers';
  const ALL_SEARCH_PROVIDERS = ['you', 'firecrawl', 'tavily'];

  const SMART_MODEL_ORDER = [
    'gemini-4-hydrogen',
    'deepseek-v4.1-flash:free',
    'deepseek/deepseek-v4.1-flash-1214-free',
    'DeepSeek-V4.1-Flash-1017',
    'glm-5.3-flash-free',
    'z-ai/glm-5.3-flash-free',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'Qwen3.8-27B',
    '@cf/qwen/qwen3.8-27b',
    'qwen3.6-35b-a3b',
    'mimo-v2.6-flash:free',
    '@cf/zai-org/glm-4.7-flash',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'prime-intellect/intellect-4:free',
    'recursive/flint-v1.1:free',
    'Qwen/Qwen3.8-Flash-Next',
    'Qwen/Qwen4-35B-A3B',
    'koboldcpp/Qwen3-Coder-Next',
    'subq-savant-1.4',
    'mistral-medium-free'
  ];

  // Shared-pool Smart models that are weaker than the best model from the same provider
  // (stay visible in SMART_MODEL_ORDER so user can toggle them on, but off by default).
  const SMART_DISABLED_BY_DEFAULT = new Set([
    'mimo-v2.6-flash:free',      // TokenHarbor (shares 7d pool with deepseek-v4.1-flash:free)
    'z-ai/glm-5.3-flash-free',   // OrcaRouter (lower priority than deepseek/deepseek-v4.1-flash-1214-free)
    '@cf/zai-org/glm-4.7-flash', // Cloudflare (shares 10k Neurons/day with @cf/qwen/qwen3.8-27b)
    'recursive/flint-v1.1:free', // Kilo (shares 200 req/hr IP pool with prime-intellect/intellect-4:free)
    'Qwen/Qwen4-35B-A3B',        // AI Horde (shares queue with Qwen/Qwen3.8-Flash-Next)
    'koboldcpp/Qwen3-Coder-Next',// AI Horde (shares queue with Qwen/Qwen3.8-Flash-Next)
    'subq-savant-1.4',           // NaraRouter (weaker than glm-5.3-flash-free)
    'mistral-medium-free'        // NaraRouter (weaker than glm-5.3-flash-free)
  ]);

  const FAST_MODEL_ORDER = [
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'upstage/solar-mini-4-5-free',
    'GigaChat-4-708B-A41B',
    'glm-4.7-flash',
    'glm-4.5-flash',
    'glm-4.6v-flash',
    'gemini-robotics-er-2-preview',
    'nvidia/nemotron-3.5-lightning:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'GigaChat-4-37B-A4B',
    'command-a-reasoning-08-2025',
    'kilo:nvidia/nemotron-3.5-lightning:free',
    'kilo:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'kilo:nvidia/nemotron-3.5-super-vl:free',
    '@cf/openai/gpt-oss-120b',
    '@cf/openai/gpt-oss-20b',
    'gpt-oss-120b',
    'gpt-oss-20b',
    'qwen3-vl-30b-a3b',
    '@cf/qwen/qwen2.5-coder-32b-instruct',
    'Mistral-Small-3.2-24B-Instruct-2506',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/google/gemma-4-26b-a4b-it',
    'gemma-4-26b-a4b',
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    'Meta-Llama-3_3-70B-Instruct',
    'Olala-v1.0-mini-7A1B',
    'command-a-plus-05-2026',
    'command-a-vision-07-2025',
    'command-r7b-12-2024',
    '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
    '@cf/ibm-granite/granite-4.0-h-micro',
    '@cf/meta/llama-3.2-3b-instruct',
    '@cf/mistral/mistral-7b-instruct-v0.2-lora',
    'gemma-4-31b-it',
    'gemma-4-26b-a4b-it',
    'koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic',
    'koboldcpp/L3-8B-Stheno-v3.2',
    'koboldcpp/Llama-3.2-3B-Instruct',
    'koboldcpp/gemma-4-E4B-it',
    'lfm3-1.7b',
    'GigaChat-3.5-Omni-435B-A28B',
    'clod/qwen3p5-9b',
    'qwen/qwen3.5-4b-free',
    'clod/gemma-4-31b-it',
    'command-a-03-2025',
    'north-mini-code-1.0',
    'liquid/lfm-3-1.7b:free'
  ];

  const DEFAULT_AGENT_MODELS = Array.from(new Set([
    ...SMART_MODEL_ORDER.filter(id => !SMART_DISABLED_BY_DEFAULT.has(id)),
    ...FAST_MODEL_ORDER
  ]));

  function getDefaultAgentModels() {
    return DEFAULT_AGENT_MODELS.filter(id => AVAILABLE_MODELS.some(m => m.id === id));
  }

  function isAgentModeEnabled() {
    try {
      let tabVal = sessionStorage.getItem(AGENT_MODE_KEY);
      if (tabVal === null) {
        tabVal = localStorage.getItem(AGENT_MODE_KEY) === 'true' ? 'true' : 'false';
        sessionStorage.setItem(AGENT_MODE_KEY, tabVal);
      }
      return tabVal === 'true';
    } catch (e) {
      return false;
    }
  }

  function setAgentModeEnabled(enabled) {
    const val = enabled ? 'true' : 'false';
    try { sessionStorage.setItem(AGENT_MODE_KEY, val); } catch (e) {}
    try { localStorage.setItem(AGENT_MODE_KEY, val); } catch (e) {}
  }

  function getAgentSelectedModels() {
    try {
      const raw = localStorage.getItem(AGENT_MODELS_KEY);
      if (!raw) return getDefaultAgentModels();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = new Set(AVAILABLE_MODELS.map(m => m.id));
        const list = parsed.filter(id => valid.has(id));
        if (!localStorage.getItem('agent_models_schema_v2')) {
          const existing = new Set(list);
          for (const id of getDefaultAgentModels()) {
            if (!existing.has(id)) list.push(id);
          }
          localStorage.setItem(AGENT_MODELS_KEY, JSON.stringify(list));
          localStorage.setItem('agent_models_schema_v2', '1');
        }
        return list;
      }
    } catch (e) {}
    return getDefaultAgentModels();
  }

  function setAgentSelectedModels(ids) {
    localStorage.setItem(AGENT_MODELS_KEY, JSON.stringify(Array.from(new Set(ids))));
  }

  function resetAgentSelectedModels() {
    localStorage.removeItem(AGENT_MODELS_KEY);
    return getDefaultAgentModels();
  }

  function getDefaultAgentModelOrder() {
    const valid = new Set(AVAILABLE_MODELS.map(m => m.id));
    const smart = SMART_MODEL_ORDER.filter(id => valid.has(id));
    const fast = FAST_MODEL_ORDER.filter(id => valid.has(id));
    const used = new Set([...smart, ...fast]);
    const other = AVAILABLE_MODELS.map(m => m.id).filter(id => !used.has(id));
    return { smart, fast, other };
  }

  function normalizeAgentModelOrder(rawOrder) {
    const valid = new Set(AVAILABLE_MODELS.map(m => m.id));
    const seen = new Set();
    const pick = (arr) => {
      const out = [];
      if (!Array.isArray(arr)) return out;
      for (const id of arr) {
        if (valid.has(id) && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    };
    const smart = pick(rawOrder?.smart);
    const fast = pick(rawOrder?.fast);
    const other = pick(rawOrder?.other);

    const smartDefaultSet = new Set(SMART_MODEL_ORDER);
    const fastDefaultSet = new Set(FAST_MODEL_ORDER);
    for (const id of SMART_MODEL_ORDER) {
      if (valid.has(id) && !seen.has(id)) { seen.add(id); smart.push(id); }
    }
    for (const id of FAST_MODEL_ORDER) {
      if (valid.has(id) && !seen.has(id)) { seen.add(id); fast.push(id); }
    }
    for (const m of AVAILABLE_MODELS) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        if (smartDefaultSet.has(m.id)) smart.push(m.id);
        else if (fastDefaultSet.has(m.id)) fast.push(m.id);
        else other.push(m.id);
      }
    }
    return { smart, fast, other };
  }

  function getAgentModelOrder() {
    try {
      const raw = localStorage.getItem(AGENT_MODEL_ORDER_KEY);
      if (!raw) return getDefaultAgentModelOrder();
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return normalizeAgentModelOrder(parsed);
      }
    } catch (e) {}
    return getDefaultAgentModelOrder();
  }

  function setAgentModelOrder(orderObj) {
    const normalized = normalizeAgentModelOrder(orderObj);
    localStorage.setItem(AGENT_MODEL_ORDER_KEY, JSON.stringify(normalized));
    return normalized;
  }

  function resetAgentModelOrder() {
    localStorage.removeItem(AGENT_MODEL_ORDER_KEY);
    return getDefaultAgentModelOrder();
  }

  function getAgentSearchProviders() {
    try {
      const raw = localStorage.getItem(AGENT_SEARCH_PROVIDERS_KEY);
      if (raw === null) return [...ALL_SEARCH_PROVIDERS];
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(p => ALL_SEARCH_PROVIDERS.includes(p));
      }
    } catch (e) {}
    return [...ALL_SEARCH_PROVIDERS];
  }

  function setAgentSearchProviders(providers) {
    const clean = Array.from(new Set((Array.isArray(providers) ? providers : []).filter(p => ALL_SEARCH_PROVIDERS.includes(p))));
    localStorage.setItem(AGENT_SEARCH_PROVIDERS_KEY, JSON.stringify(clean));
  }

  function resetAgentSearchProviders() {
    localStorage.removeItem(AGENT_SEARCH_PROVIDERS_KEY);
    return [...ALL_SEARCH_PROVIDERS];
  }

  global.AgentRuntime = {
    ALL_SEARCH_PROVIDERS,
    isAgentModeEnabled,
    setAgentModeEnabled,
    getAgentSelectedModels,
    setAgentSelectedModels,
    resetAgentSelectedModels,
    getAgentModelOrder,
    setAgentModelOrder,
    resetAgentModelOrder,
    getAgentSearchProviders,
    setAgentSearchProviders,
    resetAgentSearchProviders,
    getDefaultAgentModels
  };
})(window);