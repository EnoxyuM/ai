const WORKER_URL = 'https://ai.enoxy.workers.dev';
const NETLIFY_URL = 'https://enoxy-ai.netlify.app/.netlify/functions/chat';
const VERCEL_URL = 'https://vercel-proxy-lilac-seven.vercel.app/api/proxy';
const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const ENVIRONMENTS_URL = 'https://generativelanguage.googleapis.com/v1beta/environments';
const ENV_UPLOAD_URL = 'https://generativelanguage.googleapis.com/upload/v1beta/environments';
const SETTLED_BAD = new Set(['failed', 'cancelled']);
const RUNNING_STATES = new Set(['queued', 'in_progress']);
const proxyFetch = (spec, signal, baseUrl = WORKER_URL) => fetch(baseUrl, {
method: 'POST',
headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
body: JSON.stringify(spec),
signal
});
const proxyBinary = (url, { method = 'PUT', headers = {}, body, signal }, baseUrl = WORKER_URL) => fetch(baseUrl, {
method: 'POST',
headers: {
'Content-Type': 'application/octet-stream',
'X-Target-Url': url,
'X-Target-Method': method,
'X-Proxy-Headers': JSON.stringify(headers)
},
body,
signal
});
const getGeminiApi = () => savedApis.find(a => (a.type || 'gemini') === 'gemini');
const extractApiError = (data, status) => {
const err = data && data.error;
return (typeof err === 'string' ? err : err?.message)
|| (data && data.message)
|| (Array.isArray(data?.errors) && data.errors[0]?.message)
|| `HTTP ${status}`;
};
const isSettled = (status) => !status || SETTLED_OK.has(status) || SETTLED_BAD.has(status);
const unwrapInteraction = (data) => (data && typeof data === 'object' && data.interaction && typeof data.interaction === 'object') ? data.interaction : (data || {});
function interactionText(data) {
const it = unwrapInteraction(data);
const steps = Array.isArray(it.steps) ? it.steps : [];
let out = '';
for (const step of steps) {
if (!step || step.type !== 'model_output') continue;
for (const part of (Array.isArray(step.content) ? step.content : [])) {
if (part && part.type === 'text' && typeof part.text === 'string') out += part.text;
}
}
if (out) return out;
return (typeof it.output_text === 'string' && it.output_text) ? it.output_text : '';
}
function interactionThoughtText(data) {
const it = unwrapInteraction(data);
const steps = Array.isArray(it.steps) ? it.steps : [];
const chunks = [];
const grab = (node, acc) => {
if (!node) return;
if (typeof node === 'string') { acc.text += node; return; }
if (Array.isArray(node)) { node.forEach(n => grab(n, acc)); return; }
if (typeof node.text === 'string') { acc.text += node.text; return; }
if (node.content) grab(node.content, acc);
};
for (const step of steps) {
if (!step || step.type !== 'thought') continue;
const acc = { text: '' };
if (step.summary) grab(step.summary, acc);
else if (Array.isArray(step.content)) {
for (const part of step.content) {
if (part && (part.type === 'thought_summary' || part.type === 'text')) grab(part.content ?? part.text, acc);
}
}
if (acc.text) chunks.push(acc.text);
}
return chunks.join('\n\n');
}
function interactionErrorText(data) {
const it = unwrapInteraction(data);
const err = it.error;
let message = (typeof err === 'string' ? err : err?.message) || '';
if (!message && Array.isArray(it.errors)) {
for (const e of it.errors) {
const m = typeof e === 'string' ? e : (e && e.message) || '';
if (m) { message = m; break; }
}
}
return message;
}
function interactionDiag(data) {
const it = unwrapInteraction(data);
const keys = Object.keys(it).join(',');
const steps = Array.isArray(it.steps) ? it.steps : [];
const counts = {};
steps.forEach(s => { const t = (s && s.type) || '?'; counts[t] = (counts[t] || 0) + 1; });
const types = Object.keys(counts).map(t => `${t}:${counts[t]}`).join(' ');
const outTokens = it.usage?.total_output_tokens;
return `keys=[${keys}] steps=${steps.length}${types ? ` (${types})` : ''}${outTokens !== undefined ? ` output_tokens=${outTokens}` : ''}`;
}
function sseFromSteps(data) {
const it = unwrapInteraction(data);
const steps = Array.isArray(it.steps) ? it.steps : [];
const enc = new TextEncoder();
const parts = [];
const emit = (obj) => parts.push(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
emit({ event_type: 'interaction.created', interaction: { id: it.id, status: it.status || 'in_progress', environment_id: it.environment_id } });
steps.forEach((step, index) => {
if (!step) return;
emit({ event_type: 'step.start', index, step: { type: step.type, name: step.name, id: step.id } });
if (step.type === 'model_output' && Array.isArray(step.content)) {
for (const c of step.content) {
if (c && c.type === 'text' && typeof c.text === 'string' && c.text) emit({ event_type: 'step.delta', index, delta: { type: 'text', text: c.text } });
}
} else if (step.type === 'thought') {
const acc = { text: '' };
const grab = (node) => {
if (!node) return;
if (typeof node === 'string') { acc.text += node; return; }
if (Array.isArray(node)) { node.forEach(grab); return; }
if (typeof node.text === 'string') { acc.text += node.text; return; }
if (node.content) grab(node.content);
};
grab(step.summary);
if (acc.text) emit({ event_type: 'step.delta', index, delta: { type: 'thought_summary', content: { type: 'text', text: acc.text } } });
}
emit({ event_type: 'step.stop', index });
});
const err = interactionErrorText(it);
if (err) emit({ event_type: 'error', error: { message: err } });
if (isSettled(it.status)) emit({ event_type: 'interaction.completed', interaction: { id: it.id, status: it.status || 'completed', environment_id: it.environment_id, usage: it.usage } });
parts.push(enc.encode('data: [DONE]\n\n'));
let total = 0;
parts.forEach(p => { total += p.length; });
const body = new Uint8Array(total);
let off = 0;
parts.forEach(p => { body.set(p, off); off += p.length; });
return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}
async function antigravityPreconditionReport(key, resumeId, envId, upstreamStatus, upstreamBody) {
const lines = [`upstream ${upstreamStatus}: ${upstreamBody || 'Precondition check failed.'}`];
let verdict, envReset = false, busy = false;
if (resumeId) {
let probeStatus = 0, probeState = '', probeErr = '';
try {
const probe = await proxyFetch({ url: `${INTERACTIONS_URL}/${encodeURIComponent(resumeId)}`, method: 'GET', headers: { 'x-goog-api-key': key } });
probeStatus = probe.status;
const raw = await probe.text();
try {
const it = unwrapInteraction(JSON.parse(raw));
probeState = it.status || '';
const err = it.error;
probeErr = (typeof err === 'string' ? err : err?.message) || it.message || '';
} catch (e) { probeErr = raw.slice(0, 200); }
} catch (e) { probeErr = e.message; }
lines.push(`interaction ${resumeId}: HTTP ${probeStatus}${probeState ? ` status=${probeState}` : ''}${probeErr ? ` err=${probeErr}` : ''}`);
lines.push(`env: ${envId || 'remote (new)'}`);
if (probeStatus !== 200) verdict = 'VERDICT: previous_interaction_id — интеракция недоступна';
else if (RUNNING_STATES.has(probeState)) { verdict = `VERDICT: previous_interaction_id — status=${probeState}, прогон ещё идёт: надо дождаться его завершения, а не начинать новый ход`; busy = true; }
else if (probeState && !SETTLED_OK.has(probeState)) verdict = `VERDICT: previous_interaction_id — status=${probeState}, продолжать нельзя`;
else if (envId) { verdict = 'VERDICT: environment — интеракция жива, песочница недоступна'; envReset = true; }
else verdict = 'VERDICT: ссылки целы, причина в другом (смотри текст апстрима)';
} else if (envId) {
lines.push(`env: ${envId}`);
verdict = 'VERDICT: environment — единственная серверная ссылка в запросе';
envReset = true;
} else verdict = 'VERDICT: серверных ссылок не было, причина в другом';
lines.push(verdict);
return { report: lines.join(' | '), envReset, busy };
}
async function packAndUploadSandbox(entries, plainFiles, targetPath, envId, apiKey, onStatus) {
const collected = [];
if (entries.length) {
for (const entry of entries) await walkEntry(entry, entry.name, collected);
} else {
plainFiles.forEach(f => collected.push({ path: f.webkitRelativePath || f.name, file: f }));
}
const tarEntries = [];
let rawSize = 0;
for (const item of collected) {
const rel = sandboxRelPath(item.path);
if (!rel) continue;
const data = new Uint8Array(await item.file.arrayBuffer());
rawSize += data.length;
tarEntries.push({ path: rel, data, mtime: Math.floor((item.file.lastModified || Date.now()) / 1000) });
if (onStatus) onStatus(`Reading files… ${tarEntries.length}`);
}
if (!tarEntries.length) return { empty: true };
if (onStatus) onStatus(`Packing ${tarEntries.length} files (${formatBytes(rawSize)})…`);
const payload = await gzipBytes(buildTar(tarEntries));
if (onStatus) onStatus(`Uploading ${formatBytes(payload.length)}…`);
const cleanTarget = String(targetPath || 'workspace').replace(/^\/+|\/+$/g, '') || 'workspace';
const pathPart = cleanTarget.split('/').map(encodeURIComponent).join('/');
let res = null, data = null, curEnv = envId || '';
for (let attempt = 0; attempt < 2; attempt++) {
if (!curEnv) {
const created = await proxyFetch({ url: ENVIRONMENTS_URL, method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, body: '{}' });
const createdData = await created.json().catch(() => null);
if (!created.ok) return { res: created, data: createdData, envId: '', fileCount: tarEntries.length };
curEnv = createdData?.id || String(createdData?.name || '').split('/').pop() || '';
if (!curEnv) return { res: new Response(JSON.stringify({ error: 'Environment created without an id' }), { status: 502 }), data: { error: 'Environment created without an id' }, envId: '', fileCount: tarEntries.length };
}
res = await proxyBinary(`${ENV_UPLOAD_URL}/${encodeURIComponent(curEnv)}/files/${pathPart}/?extract=true&overwrite=true`, {
method: 'PUT',
headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/x-tar' },
body: payload
});
data = await res.json().catch(() => null);
if (res.ok) { data = { ...(data || {}), environmentId: curEnv }; break; }
if (res.status === 404 && curEnv) { curEnv = ''; continue; }
break;
}
return { res, data, envId: curEnv, fileCount: tarEntries.length };
}
const OVH_DIRECT_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions';
const SYSTEM_PROMPT_DEFAULT = 'Никогда не упрощай, не ищи лёгких альтернатив, не заменяй решения эвристиками.\nЕсли задача сложная - создай пошаговый план её полного выполнения, выводи план и один или несколько шагов, но не всё сразу.\n\nПиши только полные измененные файлы в формате:\n### filename\n```\ncode\n```';
const SYSTEM_PROMPT_KEY = 'global';
const RENDER_INTERVAL = 150;
const HL_HARD_LIMIT = 1500000;
const HL_STREAM_DEFER = 40000;
const AUTO_LIMIT = 8000;
const HL_CACHE_MAX = 60;
const HL_CACHE_VALUE_MAX = 200000;
const POLL_INTERVAL = 5000;
const POLL_MAX_MS = 4 * 60 * 60 * 1000;
const STREAM_RECONNECT_DELAY = 3000;
const STREAM_EMPTY_LIMIT = 5;
const STREAM_STALL_LIMIT = 60;
const SETTLED_OK = new Set(['completed', 'incomplete', 'budget_exceeded', 'requires_continuation']);
const THINKING_LEVELS = ['auto', 'off', 'low', 'medium', 'high'];
const hlCache = new Map();
const resumingRuns = new Set();
let autoSubset = null;
window.__lastAgentEnvId = '';
const EXT_LANGS = {
js: ['javascript'], mjs: ['javascript'], cjs: ['javascript'], jsx: ['javascript'],
ts: ['typescript'], tsx: ['typescript'], mts: ['typescript'], cts: ['typescript'],
html: ['html', 'xml'], htm: ['html', 'xml'], xhtml: ['xml'], vue: ['html', 'xml'], svelte: ['html', 'xml'],
xml: ['xml'], svg: ['xml'], rss: ['xml'], atom: ['xml'],
css: ['css'], scss: ['scss', 'css'], sass: ['scss', 'css'], less: ['less', 'css'],
json: ['json'], jsonc: ['json'], webmanifest: ['json'], map: ['json'],
md: ['markdown'], markdown: ['markdown'], mdx: ['markdown'],
py: ['python'], pyw: ['python'], rb: ['ruby'],
sh: ['bash'], bash: ['bash'], zsh: ['bash'], ps1: ['powershell'],
yml: ['yaml'], yaml: ['yaml'], toml: ['ini'], ini: ['ini'], cfg: ['ini'], conf: ['ini'], env: ['ini'],
sql: ['sql'], c: ['c'], h: ['c'], cpp: ['cpp'], cc: ['cpp'], cxx: ['cpp'], hpp: ['cpp'],
cs: ['csharp'], java: ['java'], kt: ['kotlin'], kts: ['kotlin'], go: ['go'], rs: ['rust'],
php: ['php'], swift: ['swift'], dart: ['dart'], lua: ['lua'], r: ['r'], pl: ['perl'],
diff: ['diff'], patch: ['diff'], graphql: ['graphql'], gql: ['graphql']
};
const DB_NAME = 'aichats', DB_VERSION = 2, STORE_NAME = 'chats', SP_STORE_NAME = 'system_prompts';
let db = null, attachedFiles = [], dragCounter = 0, currentChatId = null, isSearchEnabled = false, currentAbortController = null, isGenerating = false;
let currentAgentRun = null;
let proxyMode = localStorage.getItem('proxy_mode');
if (!['off', 'vercel', 'netlify'].includes(proxyMode)) {
proxyMode = localStorage.getItem('use_netlify_proxy') === 'false' ? 'off' : 'netlify';
}
let useNetlifyProxy = proxyMode === 'netlify';
let ovhViaWorker = localStorage.getItem('ovh_via_worker') === 'true';
let thinkingLevel = THINKING_LEVELS.includes(localStorage.getItem('thinking_level')) ? localStorage.getItem('thinking_level') : 'auto';
let systemPromptEnabled = localStorage.getItem('system_prompt') !== 'false';
let systemPromptText = SYSTEM_PROMPT_DEFAULT;
let archiveBusy = false;
let uploadBusy = false, pendingEnvId = '';
const chatContainer = document.getElementById('chatContainer'), promptInput = document.getElementById('promptInput'), sendBtn = document.getElementById('sendBtn'), searchBtn = document.getElementById('searchBtn'), fileInput = document.getElementById('fileInput'), attachBtn = document.getElementById('attachBtn'), attachmentsPreview = document.getElementById('attachmentsPreview'), dragOverlay = document.getElementById('dragOverlay'), newChatBtn = document.getElementById('newChatBtn'), historyList = document.getElementById('historyList'), lightbox = document.getElementById('lightbox'), lightboxImg = document.getElementById('lightboxImg'), mobileMenuBtn = document.getElementById('mobileMenuBtn'), mobileSettingsBtn = document.getElementById('mobileSettingsBtn'), mobileOverlay = document.getElementById('mobileOverlay'), sidebar = document.querySelector('.sidebar'), rightPanel = document.getElementById('rightPanel'), scrollUpBtn = document.getElementById('scrollUpBtn'), scrollDownBtn = document.getElementById('scrollDownBtn'), proxyGroup = document.getElementById('proxyGroup'), routeToggle = document.getElementById('routeToggle'), viaWorkerToggle = document.getElementById('viaWorkerToggle'), thinkingLevelBtn = document.getElementById('thinkingLevelBtn'), thinkingLevelMenu = document.getElementById('thinkingLevelMenu'), systemPromptToggle = document.getElementById('systemPromptToggle'), systemPromptBtn = document.getElementById('systemPromptBtn'), spOverlay = document.getElementById('spOverlay'), spTextarea = document.getElementById('spTextarea'), envArchiveBtn = document.getElementById('envArchiveBtn'), envUploadBtn = document.getElementById('envUploadBtn'), envExplorerBtn = document.getElementById('envExplorerBtn'), envUploadOverlay = document.getElementById('envUploadOverlay'), envUploadStatus = document.getElementById('envUploadStatus');
function updateAgentOptions() {
const entry = AVAILABLE_MODELS.find(m => m.id === selectedModel);
const isAgent = !!entry?.agent;
envExplorerBtn.hidden = !isAgent;
envUploadBtn.hidden = !isAgent;
envArchiveBtn.hidden = !isAgent;
routeToggle.hidden = entry?.api !== 'ovh';
viaWorkerToggle.checked = ovhViaWorker;
updateSearchButton();
}
function updateSearchButton() {
const entry = AVAILABLE_MODELS.find(m => m.id === selectedModel);
const canSearch = !!entry?.search;
searchBtn.disabled = !canSearch;
searchBtn.classList.toggle('active', canSearch && isSearchEnabled);
searchBtn.title = canSearch
? `Search the Web (${isSearchEnabled ? 'Enabled' : 'Disabled'})`
: 'Web search is not supported by this model';
}
function updateThinkingLevelUi() {
const label = thinkingLevel.charAt(0).toUpperCase() + thinkingLevel.slice(1);
thinkingLevelBtn.title = `Thinking level: ${label}`;
thinkingLevelBtn.classList.toggle('active', thinkingLevel !== 'auto');
thinkingLevelMenu.querySelectorAll('.thinking-level-item').forEach(el => {
el.classList.toggle('active', el.dataset.level === thinkingLevel);
});
}
function pickLang(list) {
if (typeof hljs === 'undefined') return null;
for (const name of list) { if (name && hljs.getLanguage(name)) return name; }
return null;
}
function resolveLang(info) {
const token = String(info || '').trim().split(/\s+/)[0];
if (!token) return null;
const lower = token.toLowerCase();
const base = lower.split('/').pop();
if (base === 'dockerfile') return pickLang(['dockerfile']);
if (base === 'makefile') return pickLang(['makefile']);
const dot = base.lastIndexOf('.');
const ext = dot > 0 ? base.slice(dot + 1) : '';
if (ext && EXT_LANGS[ext]) {
const byExt = pickLang(EXT_LANGS[ext]);
if (byExt) return byExt;
}
return pickLang([lower]);
}
function autoLanguageList() {
if (autoSubset) return autoSubset;
const wanted = ['javascript', 'typescript', 'xml', 'css', 'scss', 'less', 'json', 'markdown',
'python', 'bash', 'powershell', 'yaml', 'ini', 'sql', 'c', 'cpp', 'csharp', 'java',
'kotlin', 'go', 'rust', 'php', 'ruby', 'swift', 'dart', 'lua', 'r', 'perl', 'diff'];
autoSubset = (typeof hljs === 'undefined') ? [] : wanted.filter(n => hljs.getLanguage(n));
return autoSubset;
}
function cacheHighlight(key, html) {
if (html.length > HL_CACHE_VALUE_MAX) return;
if (hlCache.size > HL_CACHE_MAX) hlCache.clear();
hlCache.set(key, html);
}
function highlightBlock(wrapper, mode) {
if (!wrapper || wrapper.classList.contains('collapsed')) return;
const codeEl = wrapper.querySelector('pre code');
if (!codeEl || codeEl.dataset.hl === '1') return;
const raw = codeEl.textContent || '';
if (!raw) { codeEl.dataset.hl = '1'; return; }
if (raw.length > HL_HARD_LIMIT) { codeEl.dataset.hl = '1'; return; }
if (typeof hljs === 'undefined') return;
const final = mode === 'final';
const lang = resolveLang(wrapper.dataset.lang);
let key, html;
if (lang) {
if (!final && raw.length > HL_STREAM_DEFER) return;
key = lang + '\u0000' + raw;
html = hlCache.get(key);
if (html === undefined) {
try { html = hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value; }
catch (e) { codeEl.dataset.hl = '1'; return; }
cacheHighlight(key, html);
}
} else {
if (!final || raw.length > AUTO_LIMIT) return;
const subset = autoLanguageList();
if (!subset.length) { codeEl.dataset.hl = '1'; return; }
key = 'auto\u0000' + raw;
html = hlCache.get(key);
if (html === undefined) {
try { html = hljs.highlightAuto(raw, subset).value; }
catch (e) { codeEl.dataset.hl = '1'; return; }
cacheHighlight(key, html);
}
}
codeEl.innerHTML = html;
codeEl.dataset.hl = '1';
}
function highlightContainer(container, final) {
const blocks = container.querySelectorAll('.code-block-wrapper');
const lastIndex = blocks.length - 1;
blocks.forEach((el, i) => {
if (!final && i === lastIndex) return;
highlightBlock(el, final ? 'final' : 'stream');
});
}
function readCollapsed(container) {
const set = new Set();
container.querySelectorAll('.code-block-wrapper').forEach((el, i) => {
if (el.classList.contains('collapsed')) set.add(i);
});
return set;
}
function applyCollapsed(container, set) {
if (!set.size) return;
container.querySelectorAll('.code-block-wrapper').forEach((el, i) => {
if (!set.has(i)) return;
el.classList.add('collapsed');
const btn = el.querySelector('.collapse-code-btn');
if (btn) btn.title = 'Expand code';
});
}
function initDB() {
return new Promise((resolve, reject) => {
const req = indexedDB.open(DB_NAME, DB_VERSION);
req.onerror = e => reject(e);
req.onsuccess = e => resolve(db = e.target.result);
req.onupgradeneeded = e => {
const database = e.target.result;
if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: 'id' });
if (!database.objectStoreNames.contains(SP_STORE_NAME)) database.createObjectStore(SP_STORE_NAME, { keyPath: 'id' });
};
});
}
const dbOp = (store, mode, cb) => new Promise((resolve, reject) => {
const tx = db.transaction(store, mode);
const req = cb(tx.objectStore(store));
req.onsuccess = () => resolve(req.result);
req.onerror = e => reject(e);
});
const getAllChats = () => dbOp(STORE_NAME, 'readonly', s => s.getAll()).then(c => (c || []).sort((a,b) => b.createdAt - a.createdAt));
const saveChat = chat => dbOp(STORE_NAME, 'readwrite', s => s.put(chat));
const getChat = id => id ? dbOp(STORE_NAME, 'readonly', s => s.get(id)) : Promise.resolve(null);
const deleteChatFromDB = id => dbOp(STORE_NAME, 'readwrite', s => s.delete(id));
async function loadSystemPrompt() {
try {
const rec = await dbOp(SP_STORE_NAME, 'readonly', s => s.get(SYSTEM_PROMPT_KEY));
if (!rec || typeof rec.text !== 'string') return;
systemPromptText = rec.text;
} catch (e) {}
}
async function saveSystemPrompt(text) {
try { await dbOp(SP_STORE_NAME, 'readwrite', s => s.put({ id: SYSTEM_PROMPT_KEY, text })); } catch (e) {}
}
function openSystemPrompt() {
spTextarea.value = systemPromptText;
spOverlay.hidden = false;
spTextarea.focus();
spTextarea.setSelectionRange(spTextarea.value.length, spTextarea.value.length);
}
function closeSystemPrompt() {
if (spOverlay.hidden) return;
const text = spTextarea.value;
spOverlay.hidden = true;
if (text !== systemPromptText) {
systemPromptText = text;
saveSystemPrompt(text);
}
}
function agentStateFromMessages(messages) {
for (let i = (messages || []).length - 1; i >= 0; i--) {
const m = messages[i];
if (m && m.role === 'model' && m.agentInteractionId) {
return { agentInteractionId: m.agentInteractionId, agentEnvId: m.agentEnvId || '', agentStatus: m.agentStatus || '' };
}
}
return { agentInteractionId: '', agentEnvId: '', agentStatus: '' };
}
function applyAgentState(chat) {
const state = agentStateFromMessages(chat.messages);
chat.agentInteractionId = state.agentInteractionId;
chat.agentEnvId = state.agentEnvId;
touchSandboxActivity(state.agentEnvId);
touchSandboxSession(state.agentInteractionId);
chat.agentStatus = state.agentStatus;
return state;
}
async function persistAgentHandle(chatId, msgId, interactionId, envId, status) {
try {
const chat = await getChat(chatId);
if (!chat) return;
const idx = chat.messages.findIndex(m => m.id === msgId);
const base = idx !== -1 ? chat.messages[idx] : { id: msgId, role: 'model', parts: [{ text: '' }], displayText: '' };
const next = { ...base, agentInteractionId: interactionId || base.agentInteractionId || '', agentEnvId: envId || base.agentEnvId || '', agentStatus: status || base.agentStatus || '' };
if (idx !== -1) chat.messages[idx] = next; else chat.messages.push(next);
applyAgentState(chat);
await saveChat(chat);
} catch (e) {}
}
async function fetchInteractionState(id, key, signal) {
const res = await proxyFetch({ url: `${INTERACTIONS_URL}/${encodeURIComponent(id)}`, method: 'GET', headers: { 'x-goog-api-key': key, 'Accept': 'application/json' } }, signal);
const raw = await res.json().catch(() => null);
if (!res.ok) {
const message = extractApiError(raw, res.status);
const error = new Error(message);
error.status = res.status;
throw error;
}
const data = unwrapInteraction(raw || {});
const status = data.status || '';
const steps = Array.isArray(data.steps) ? data.steps : [];
const lastStep = steps.length ? steps[steps.length - 1] : null;
const text = interactionText(data);
return {
status,
settled: isSettled(status),
resumable: !status || SETTLED_OK.has(status),
blocked: status === 'requires_action',
environmentId: data.environment_id || '',
text,
thoughtText: interactionThoughtText(data),
stepsCount: steps.length,
lastStepType: (lastStep && lastStep.type) || '',
error: interactionErrorText(data),
diag: text ? '' : interactionDiag(raw || {})
};
}
function abortableSleep(ms, signal) {
return new Promise((resolve) => {
const done = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', done); resolve(); };
const timer = setTimeout(done, ms);
if (signal) signal.addEventListener('abort', done, { once: true });
});
}
async function waitInteraction(id, key, signal, onTick) {
const started = Date.now();
while (true) {
if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
let state = null;
try {
state = await fetchInteractionState(id, key, signal);
} catch (err) {
if (err.name === 'AbortError' || (signal && signal.aborted)) throw err;
if (err.status === 404 || err.status === 400) return { status: 'missing', settled: true, resumable: false, text: '' };
}
if (state) {
if (onTick) onTick(state);
if (state.blocked) return state;
if (state.settled) return state;
}
if (Date.now() - started > POLL_MAX_MS) return { status: 'timeout', settled: true, resumable: false, text: '' };
await abortableSleep(POLL_INTERVAL, signal);
}
}
async function readAgentSSE(response, onEvent) {
const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = '';
let currentSseId = '';
const handleLine = (line) => {
const trimmed = line.trim();
if (!trimmed) { currentSseId = ''; return; }
if (trimmed.startsWith('id:')) {
currentSseId = trimmed.substring(3).trim();
return;
}
if (!trimmed.startsWith('data:')) return;
const jsonStr = trimmed.substring(5).trim();
if (!jsonStr || jsonStr === '[DONE]') return;
try {
const ev = JSON.parse(jsonStr);
if (currentSseId && !ev.event_id && !ev.id) ev.event_id = currentSseId;
onEvent(ev);
} catch (e) {}
};
while (true) {
const { value, done } = await reader.read();
if (done) break;
buffer += decoder.decode(value, { stream: true });
const lines = buffer.split('\n');
buffer = lines.pop();
for (const line of lines) handleLine(line);
}
buffer += decoder.decode();
if (buffer.trim()) handleLine(buffer);
}
async function watchAgentRun(id, key, signal, onEvent) {
let emptyStreak = 0, stallStreak = 0, lastEventId = '';
while (true) {
if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
let attached = false, gotAny = false, grew = false, completed = false, streamErrMsg = '';
try {
const streamUrl = `${INTERACTIONS_URL}/${encodeURIComponent(id)}?stream=true&alt=sse${lastEventId ? `&last_event_id=${encodeURIComponent(lastEventId)}` : ''}`;
let res = await proxyFetch({ url: streamUrl, method: 'GET', headers: { 'x-goog-api-key': key, 'Accept': 'text/event-stream' }, keepalive: true }, signal);
if (res.ok && !(res.headers.get('Content-Type') || '').toLowerCase().includes('text/event-stream')) {
const snapshot = await res.json().catch(() => null);
res = snapshot ? sseFromSteps(snapshot) : new Response(null, { status: 502 });
}
if (res.ok && res.body) {
attached = true;
await readAgentSSE(res, (ev) => {
gotAny = true;
const evId = ev.event_id || ev.id;
if (evId) lastEventId = String(evId);
const t = ev.event_type;
if (t === 'step.start' || t === 'step.delta') grew = true;
if (t === 'interaction.completed') completed = true;
if (t === 'error') {
streamErrMsg = ev.error?.message || 'Agent stream error';
return; // Verify via fetchInteractionState below before treating as fatal
}
onEvent(ev);
});
}
} catch (err) {
if (err.name === 'AbortError' || (signal && signal.aborted)) throw err;
}
if (completed || (signal && signal.aborted)) return { completed, failed: false };
if (streamErrMsg || !attached) {
const st = await fetchInteractionState(id, key, signal).catch(() => null);
if (st) {
if (st.settled && st.status !== 'failed' && st.status !== 'missing') {
return { completed: true, failed: false };
}
if (st.status === 'failed' || st.status === 'missing') {
onEvent({ event_type: 'error', error: { message: st.error || streamErrMsg || `Interaction ${st.status}` } });
return { completed: false, failed: true };
}
if (st.status === 'in_progress') {
emptyStreak = 0;
stallStreak = 0;
await abortableSleep(STREAM_RECONNECT_DELAY, signal);
continue;
}
}
}
if (gotAny) emptyStreak = 0; else emptyStreak++;
if (grew) stallStreak = 0; else stallStreak++;
if (emptyStreak >= STREAM_EMPTY_LIMIT || stallStreak >= STREAM_STALL_LIMIT) {
return { completed: false, failed: false };
}
await abortableSleep(STREAM_RECONNECT_DELAY, signal);
}
}
async function fillAgentAnswer(chatId, interactionId, state) {
try {
const text = (state && state.text) || '';
const chat = await getChat(chatId);
if (!chat) return;
const msg = chat.messages.find(m => m.agentInteractionId === interactionId);
if (!msg) return;
const trusted = SETTLED_OK.has(msg.agentStatus || '');
const replace = !!text && !trusted;
if (replace) {
msg.displayText = text;
msg.parts = [{ text }];
if (state.thoughtText) msg.thoughtText = state.thoughtText;
}
if (state.status) msg.agentStatus = state.status;
if (state.environmentId) { msg.agentEnvId = state.environmentId; touchSandboxActivity(state.environmentId); }
applyAgentState(chat);
await saveChat(chat);
if (replace) {
const answer = chatContainer.querySelector(`[data-id="${msg.id}"]`)?.querySelector('.answer-content');
if (answer) { answer.innerHTML = renderMarkdown(text); highlightContainer(answer, true); }
}
} catch (e) {}
}
async function resumeAgentRun(chatId, interactionId) {
if (!interactionId || resumingRuns.has(interactionId)) return;
const api = getGeminiApi();
if (!api || !api.key) return;
resumingRuns.add(interactionId);
const ctrl = new AbortController();
try {
let state = await fetchInteractionState(interactionId, api.key, ctrl.signal).catch(() => null);
if (state && !state.settled && !state.blocked) {
const chat = await getChat(chatId);
const msg = chat?.messages.find(m => m.agentInteractionId === interactionId);
const answer = msg ? chatContainer.querySelector(`[data-id="${msg.id}"]`)?.querySelector('.answer-content') : null;
if (answer && !answer.textContent.trim()) answer.textContent = 'Reconnecting to the running task…';
let liveText = '', liveThought = '', envId = '', dirty = false, timer = 0;
const paint = () => { timer = 0; if (answer && dirty) { dirty = false; answer.innerHTML = renderMarkdown(liveText); highlightContainer(answer, false); } };
const schedulePaint = () => { dirty = true; if (!timer) timer = setTimeout(paint, RENDER_INTERVAL); };
let result = { completed: false };
try {
result = await watchAgentRun(interactionId, api.key, ctrl.signal, (parsed) => {
const type = parsed.event_type;
if (type === 'interaction.created') {
liveText = ''; liveThought = '';
if (parsed.interaction?.environment_id) envId = parsed.interaction.environment_id;
schedulePaint();
} else if (type === 'interaction.completed') {
if (parsed.interaction?.environment_id) envId = parsed.interaction.environment_id;
state = { ...(state || {}), status: parsed.interaction?.status || 'completed' };
} else if (type === 'step.delta') {
const d = parsed.delta || {};
if (d.type === 'text') { liveText += d.text || ''; schedulePaint(); }
else if (d.type === 'thought_summary' && d.content?.type === 'text') liveThought += d.content.text || '';
}
});
} catch (e) {}
if (timer) clearTimeout(timer);
paint();
if (liveText) state = { ...(state || {}), text: liveText, thoughtText: liveThought || (state && state.thoughtText) || '', environmentId: envId || (state && state.environmentId) || '' };
if (!result.completed) {
state = await waitInteraction(interactionId, api.key, ctrl.signal, (s) => {
if (answer && s.text) { answer.innerHTML = renderMarkdown(s.text); highlightContainer(answer, false); }
});
}
}
if (state) await fillAgentAnswer(chatId, interactionId, state);
} catch (e) {
} finally {
resumingRuns.delete(interactionId);
}
}
function flashNav(btn, cls) {
btn.classList.remove('busy', 'done', 'fail');
if (cls) {
btn.classList.add(cls);
if (cls !== 'busy') setTimeout(() => btn.classList.remove(cls), 2000);
}
}
async function downloadEnvArchive() {
if (archiveBusy) return;
const chat = currentChatId ? await getChat(currentChatId) : null;
let envId = (chat && chat.agentEnvId) || window.__lastAgentEnvId || '';
if (!envId) envId = getActiveProjectEnvId() || '';
if (!envId) { flashNav(envArchiveBtn, 'fail'); return; }
const api = getGeminiApi();
if (!api || !api.key) { flashNav(envArchiveBtn, 'fail'); return; }
archiveBusy = true;
flashNav(envArchiveBtn, 'busy');
try {
let res = await proxyFetch({ url: `${ENVIRONMENTS_URL}/${encodeURIComponent(envId)}/files/workspace?alt=media&recursive=true`, method: 'GET', headers: { 'x-goog-api-key': api.key }, redirect: 'follow' });
if (!res.ok && res.status === 404) {
res = await proxyFetch({ url: `${ENVIRONMENTS_URL}/${encodeURIComponent(envId)}/files?alt=media&recursive=true`, method: 'GET', headers: { 'x-goog-api-key': api.key }, redirect: 'follow' });
}
if (!res.ok) { flashNav(envArchiveBtn, 'fail'); return; }
const blob = await res.blob();
if (!blob.size) { flashNav(envArchiveBtn, 'fail'); return; }
const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
const gzipped = head[0] === 0x1f && head[1] === 0x8b;
const now = new Date();
const pad2 = n => String(n).padStart(2, '0');
const stamp = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()} AG ${pad2(now.getHours())};${pad2(now.getMinutes())};${pad2(now.getSeconds())}`;
const name = `${stamp}.tar${gzipped ? '.gz' : ''}`;
const url = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = url;
a.download = name;
document.body.appendChild(a);
a.click();
a.remove();
setTimeout(() => URL.revokeObjectURL(url), 30000);
flashNav(envArchiveBtn, 'done');
} catch (e) {
flashNav(envArchiveBtn, 'fail');
} finally {
archiveBusy = false;
}
}
const TAR_ENCODER = new TextEncoder();
function setUploadStatus(text, cls) {
envUploadStatus.textContent = text || '';
envUploadStatus.className = 'env-upload-status' + (cls ? ' ' + cls : '');
}
function openEnvUpload() {
envUploadOverlay.hidden = false;
envUploadOverlay.classList.remove('dragover');
if (!uploadBusy) setUploadStatus('');
}
function closeEnvUpload() {
envUploadOverlay.hidden = true;
envUploadOverlay.classList.remove('dragover');
}
function formatBytes(n) {
if (n < 1024) return n + ' B';
if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
return (n / 1048576).toFixed(2) + ' MB';
}
function sandboxRelPath(raw) {
const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
const parts = [];
clean.split('/').forEach(seg => {
if (!seg || seg === '.') return;
if (seg === '..') { parts.pop(); return; }
parts.push(seg);
});
if (parts[0] === 'workspace') parts.shift();
return parts.join('/');
}
function dropEntries(dataTransfer) {
const out = [];
const items = Array.from(dataTransfer.items || []);
for (const item of items) {
if (item.kind !== 'file') continue;
const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
if (entry) out.push(entry);
}
return out;
}
function readDirEntries(dirEntry) {
return new Promise((resolve, reject) => {
const reader = dirEntry.createReader();
const out = [];
const read = () => reader.readEntries(batch => {
if (!batch.length) { resolve(out); return; }
out.push(...batch);
read();
}, reject);
read();
});
}
async function walkEntry(entry, path, out) {
if (entry.isFile) {
const file = await new Promise((res, rej) => entry.file(res, rej));
out.push({ path, file });
return;
}
if (entry.isDirectory) {
const children = await readDirEntries(entry);
for (const child of children) await walkEntry(child, path + '/' + child.name, out);
}
}
function tarPut(block, offset, len, text) {
const bytes = TAR_ENCODER.encode(String(text));
block.set(bytes.length > len ? bytes.subarray(0, len) : bytes, offset);
}
function tarOct(num, len) {
return Number(num).toString(8).padStart(len - 1, '0') + '\0';
}
function tarHeaderBlock(name, size, typeflag, mtime, prefix) {
const h = new Uint8Array(512);
tarPut(h, 0, 100, name);
tarPut(h, 100, 8, tarOct(typeflag === '5' ? 0o755 : 0o644, 8));
tarPut(h, 108, 8, tarOct(0, 8));
tarPut(h, 116, 8, tarOct(0, 8));
tarPut(h, 124, 12, tarOct(size, 12));
tarPut(h, 136, 12, tarOct(mtime, 12));
tarPut(h, 148, 8, '        ');
tarPut(h, 156, 1, typeflag);
tarPut(h, 257, 6, 'ustar\0');
tarPut(h, 263, 2, '00');
tarPut(h, 265, 32, 'root');
tarPut(h, 297, 32, 'root');
tarPut(h, 329, 8, tarOct(0, 8));
tarPut(h, 337, 8, tarOct(0, 8));
if (prefix) tarPut(h, 345, 155, prefix);
let sum = 0;
for (let i = 0; i < 512; i++) sum += h[i];
tarPut(h, 148, 8, tarOct(sum, 7) + ' ');
return h;
}
function buildTar(entries) {
const chunks = [];
let total = 0;
const push = (buf) => { chunks.push(buf); total += buf.length; };
const pushEntry = (name, data, typeflag, mtime) => {
let headerName = name, prefix = '';
if (TAR_ENCODER.encode(name).length > 100) {
let split = -1;
for (let i = name.length - 1; i > 0; i--) {
if (name[i] !== '/') continue;
const head = name.slice(0, i), tail = name.slice(i + 1);
if (TAR_ENCODER.encode(tail).length <= 100 && TAR_ENCODER.encode(head).length <= 155) { split = i; break; }
}
if (split > 0) {
prefix = name.slice(0, split);
headerName = name.slice(split + 1);
} else {
const payload = TAR_ENCODER.encode(name + '\0');
push(tarHeaderBlock('././@LongLink', payload.length, 'L', 0, ''));
push(payload);
const pad = (512 - (payload.length % 512)) % 512;
if (pad) push(new Uint8Array(pad));
headerName = name.slice(0, 100);
}
}
push(tarHeaderBlock(headerName, data ? data.length : 0, typeflag, mtime, prefix));
if (data && data.length) {
push(data);
const pad = (512 - (data.length % 512)) % 512;
if (pad) push(new Uint8Array(pad));
}
};
const now = Math.floor(Date.now() / 1000);
const dirs = new Set();
entries.forEach(e => {
const parts = e.path.split('/');
for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/') + '/');
});
Array.from(dirs).sort().forEach(d => pushEntry(d, null, '5', now));
entries.forEach(e => pushEntry(e.path, e.data, '0', e.mtime || now));
push(new Uint8Array(1024));
const out = new Uint8Array(total);
let offset = 0;
chunks.forEach(c => { out.set(c, offset); offset += c.length; });
return out;
}
async function gzipBytes(bytes) {
if (typeof CompressionStream === 'undefined') return bytes;
try {
const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
return new Uint8Array(await new Response(stream).arrayBuffer());
} catch (e) {
return bytes;
}
}
async function handleUploadDrop(entries, plainFiles) {
if (uploadBusy) return;
const api = getGeminiApi();
if (!api || !api.key) { setUploadStatus('Add a Gemini API key first.', 'error'); return; }
uploadBusy = true;
flashNav(envUploadBtn, 'busy');
try {
setUploadStatus('Reading files…');
const chat = currentChatId ? await getChat(currentChatId) : null;
const result = await packAndUploadSandbox(entries, plainFiles, 'workspace', (chat && chat.agentEnvId) || '', api.key, setUploadStatus);
if (result.empty) { setUploadStatus('Nothing to upload.', 'error'); flashNav(envUploadBtn, 'fail'); return; }
const { res, data, envId, fileCount } = result;
if (!res.ok) {
setUploadStatus(`Error: ${extractApiError(data, res.status)}`, 'error');
flashNav(envUploadBtn, 'fail');
return;
}
const newEnv = (data && data.environmentId) || envId;
const count = (data && Array.isArray(data.files)) ? data.files.length : fileCount;
window.__lastAgentEnvId = newEnv;
touchSandboxActivity(newEnv);
if (currentChatId) {
const fresh = await getChat(currentChatId);
if (fresh) { fresh.agentEnvId = newEnv; await saveChat(fresh); }
} else {
pendingEnvId = newEnv;
}
setUploadStatus(`Done: ${count} files → /workspace (sandbox ${newEnv.slice(0, 8)})`, 'done');
flashNav(envUploadBtn, 'done');
} catch (err) {
setUploadStatus(`Error: ${err.message}`, 'error');
flashNav(envUploadBtn, 'fail');
} finally {
uploadBusy = false;
}
}
const SANDBOX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SANDBOX_WARN_MS = 2 * 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // Free tier: 1 day (paid tier: 55 days)
const SANDBOX_ACTIVITY_KEY = 'sandbox_last_activity_v1';
const SANDBOX_SESSION_KEY = 'sandbox_session_activity_v1';
const envExplorerOverlay = document.getElementById('envExplorerOverlay');
const envExplorerPanel = document.getElementById('envExplorerPanel');
const envExplorerBackBtn = document.getElementById('envExplorerBackBtn');
const envExplorerPathEl = document.getElementById('envExplorerPath');
const envExplorerHoldFill = document.getElementById('envExplorerHoldFill');
const envExplorerCloseBtn = document.getElementById('envExplorerCloseBtn');
const envExplorerBody = document.getElementById('envExplorerBody');
let explorerCurrentPath = 'workspace';
let explorerEnvId = '';
let explorerHoldRaf = null;
let explorerHoldStart = 0;
let explorerDragCount = 0;
let explorerBusy = false;
let explorerDeleting = false;
function readJsonMap(storageKey) {
try {
const parsed = JSON.parse(localStorage.getItem(storageKey) || '{}');
return (parsed && typeof parsed === 'object') ? parsed : {};
} catch (e) { return {}; }
}
function touchSandboxActivity(envId) {
if (!envId) return;
const map = readJsonMap(SANDBOX_ACTIVITY_KEY);
map[envId] = Date.now();
try { localStorage.setItem(SANDBOX_ACTIVITY_KEY, JSON.stringify(map)); } catch (e) {}
updateFolderButtonTtl();
}
function getSandboxLastActivity(envId) {
if (!envId) return 0;
return Number(readJsonMap(SANDBOX_ACTIVITY_KEY)[envId]) || 0;
}
function clearSandboxActivity(envId) {
if (!envId) return;
const map = readJsonMap(SANDBOX_ACTIVITY_KEY);
delete map[envId];
try { localStorage.setItem(SANDBOX_ACTIVITY_KEY, JSON.stringify(map)); } catch (e) {}
updateFolderButtonTtl();
}
function touchSandboxSession(interactionId) {
if (!interactionId) return;
const map = readJsonMap(SANDBOX_SESSION_KEY);
map[interactionId] = Date.now();
try { localStorage.setItem(SANDBOX_SESSION_KEY, JSON.stringify(map)); } catch (e) {}
}
function getSandboxSessionActivity(interactionId) {
if (!interactionId) return 0;
return Number(readJsonMap(SANDBOX_SESSION_KEY)[interactionId]) || 0;
}
function clearSandboxSession(interactionId) {
if (!interactionId) return;
const map = readJsonMap(SANDBOX_SESSION_KEY);
delete map[interactionId];
try { localStorage.setItem(SANDBOX_SESSION_KEY, JSON.stringify(map)); } catch (e) {}
}
function formatSandboxTtl(msLeft) {
const neg = msLeft < 0;
let absSec = Math.floor(Math.abs(msLeft) / 1000);
const d = Math.floor(absSec / 86400); absSec %= 86400;
const h = Math.floor(absSec / 3600); absSec %= 3600;
const m = Math.floor(absSec / 60);
const s = absSec % 60;
const p2 = n => String(n).padStart(2, '0');
return `${neg ? '-' : ''}${d}d ${p2(h)}:${p2(m)}:${p2(s)}`;
}
let cachedFolderEnvId = '';
async function syncFolderButtonEnvId() {
try {
cachedFolderEnvId = await resolveExplorerEnvId();
} catch (e) { cachedFolderEnvId = ''; }
updateFolderButtonTtl();
}
function updateFolderButtonTtl() {
const envId = cachedFolderEnvId || pendingEnvId || window.__lastAgentEnvId || '';
if (!envId) {
envExplorerBtn.title = 'Browse sandbox files';
envExplorerBtn.classList.remove('ttl-warn');
return;
}
let lastAt = getSandboxLastActivity(envId);
if (!lastAt) { lastAt = Date.now(); const map = readJsonMap(SANDBOX_ACTIVITY_KEY); map[envId] = lastAt; try { localStorage.setItem(SANDBOX_ACTIVITY_KEY, JSON.stringify(map)); } catch (e) {} }
const left = (lastAt + SANDBOX_TTL_MS) - Date.now();
envExplorerBtn.title = formatSandboxTtl(left);
envExplorerBtn.classList.toggle('ttl-warn', left < SANDBOX_WARN_MS);
}
setInterval(() => {
if (!envExplorerBtn.hidden) syncFolderButtonEnvId();
}, 1000);
envExplorerBtn.addEventListener('mouseenter', () => { syncFolderButtonEnvId(); });
function closeEnvExplorer() {
envExplorerOverlay.hidden = true;
explorerDragCount = 0;
envExplorerPanel.classList.remove('dragover');
}
async function resolveExplorerEnvId() {
const chat = currentChatId ? await getChat(currentChatId) : null;
return (chat && chat.agentEnvId) || pendingEnvId || getActiveProjectEnvId() || '';
}
async function loadEnvExplorerDir(dirPath) {
const api = getGeminiApi();
if (!api || !api.key) {
envExplorerBody.innerHTML = `<div class="env-explorer-empty">No Gemini API key.</div>`;
return;
}
explorerEnvId = await resolveExplorerEnvId();
cachedFolderEnvId = explorerEnvId;
updateFolderButtonTtl();
if (!explorerEnvId) {
envExplorerPathEl.textContent = '/workspace';
envExplorerBackBtn.disabled = true;
envExplorerBody.innerHTML = `<div class="env-explorer-empty">No sandbox</div>`;
return;
}
const cleanPath = String(dirPath || 'workspace').replace(/^\/+|\/+$/g, '');
explorerCurrentPath = cleanPath;
envExplorerPathEl.textContent = '/' + cleanPath;
envExplorerBackBtn.disabled = !cleanPath;
envExplorerBody.innerHTML = `<div class="env-explorer-empty">Loading…</div>`;
try {
const encodedPath = cleanPath ? '/' + cleanPath.split('/').map(encodeURIComponent).join('/') : '';
const res = await proxyFetch({ url: `${ENVIRONMENTS_URL}/${encodeURIComponent(explorerEnvId)}/files${encodedPath}`, method: 'GET', headers: { 'x-goog-api-key': api.key } });
const data = await res.json().catch(() => null);
if (!res.ok) {
const msg = extractApiError(data, res.status);
envExplorerBody.innerHTML = `<div class="env-explorer-empty">${escapeHTML(msg)}</div>`;
return;
}
const entries = Array.isArray(data) ? data : (Array.isArray(data?.files) ? data.files : (Array.isArray(data?.entries) ? data.entries : []));
entries.sort((a, b) => {
const ad = String(a.type || '').toUpperCase() === 'DIRECTORY' ? 0 : 1;
const bd = String(b.type || '').toUpperCase() === 'DIRECTORY' ? 0 : 1;
if (ad !== bd) return ad - bd;
const an = a.name || String(a.path || '').split('/').pop() || '';
const bn = b.name || String(b.path || '').split('/').pop() || '';
return an.localeCompare(bn);
});
if (!entries.length) {
envExplorerBody.innerHTML = `<div class="env-explorer-empty">Empty</div>`;
return;
}
envExplorerBody.innerHTML = entries.map(entry => {
const isDir = String(entry.type || '').toUpperCase() === 'DIRECTORY';
const rawName = entry.name || String(entry.path || '').split('/').pop() || '';
const fullPath = entry.path ? String(entry.path).replace(/^\/+|\/+$/g, '') : (cleanPath ? `${cleanPath}/${rawName}` : rawName);
const sizeText = !isDir && entry.size_bytes !== undefined ? formatBytes(Number(entry.size_bytes) || 0) : '';
const icon = isDir
? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
return `<div class="env-explorer-row ${isDir ? 'dir' : 'file'}" data-dir="${isDir ? '1' : '0'}" data-path="${escapeHTML(fullPath)}">${icon}<span class="env-explorer-name" title="${escapeHTML(rawName)}">${escapeHTML(rawName)}</span><span class="env-explorer-size">${escapeHTML(sizeText)}</span></div>`;
}).join('');
} catch (err) {
envExplorerBody.innerHTML = `<div class="env-explorer-empty">${escapeHTML(err?.message || String(err))}</div>`;
}
}
async function openEnvExplorer() {
envExplorerOverlay.hidden = false;
await loadEnvExplorerDir('workspace');
}
envExplorerBtn.onclick = () => openEnvExplorer();
envExplorerCloseBtn.onclick = () => closeEnvExplorer();
envExplorerOverlay.onclick = (e) => { if (e.target === envExplorerOverlay) closeEnvExplorer(); };
envExplorerBackBtn.onclick = () => {
if (!explorerCurrentPath) return;
const parts = explorerCurrentPath.split('/').filter(Boolean);
parts.pop();
loadEnvExplorerDir(parts.join('/'));
};
envExplorerBody.onclick = (e) => {
const row = e.target.closest('.env-explorer-row.dir');
if (!row) return;
loadEnvExplorerDir(row.dataset.path || '');
};
const hasFilesDT = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
envExplorerPanel.addEventListener('dragenter', (e) => {
if (!hasFilesDT(e)) return;
e.preventDefault();
explorerDragCount++;
envExplorerPanel.classList.add('dragover');
});
envExplorerPanel.addEventListener('dragover', (e) => {
if (!hasFilesDT(e)) return;
e.preventDefault();
});
envExplorerPanel.addEventListener('dragleave', (e) => {
if (!hasFilesDT(e)) return;
e.preventDefault();
if (--explorerDragCount <= 0) { explorerDragCount = 0; envExplorerPanel.classList.remove('dragover'); }
});
envExplorerPanel.addEventListener('drop', async (e) => {
if (!hasFilesDT(e) || explorerBusy) return;
e.preventDefault();
e.stopPropagation();
explorerDragCount = 0;
envExplorerPanel.classList.remove('dragover');
const api = getGeminiApi();
if (!api || !api.key) return;
const items = Array.from(e.dataTransfer?.items || []);
const entries = items.map(i => (typeof i.webkitGetAsEntry === 'function' ? i.webkitGetAsEntry() : null)).filter(Boolean);
const plainFiles = Array.from(e.dataTransfer?.files || []);
explorerBusy = true;
try {
const result = await packAndUploadSandbox(entries, plainFiles, explorerCurrentPath || 'workspace', explorerEnvId, api.key);
if (result.empty) return;
const { res, data, envId } = result;
if (res.ok) {
const newEnv = (data && data.environmentId) || envId;
explorerEnvId = newEnv;
cachedFolderEnvId = newEnv;
window.__lastAgentEnvId = newEnv;
touchSandboxActivity(newEnv);
if (currentChatId) {
const fresh = await getChat(currentChatId);
if (fresh) { fresh.agentEnvId = newEnv; await saveChat(fresh); }
} else {
pendingEnvId = newEnv;
}
await loadEnvExplorerDir(explorerCurrentPath);
}
} finally {
explorerBusy = false;
}
});
const HOLD_DELETE_MS = 2000;
function cancelDeleteHold() {
if (explorerHoldRaf) { cancelAnimationFrame(explorerHoldRaf); explorerHoldRaf = null; }
explorerHoldStart = 0;
envExplorerHoldFill.style.width = '0%';
}
async function deleteExplorerSandbox() {
if (explorerDeleting) return;
const api = getGeminiApi();
const idToDelete = await resolveExplorerEnvId();
if (!api || !api.key || !idToDelete) return;
explorerDeleting = true;
try {
const res = await proxyFetch({ url: `${ENVIRONMENTS_URL}/${encodeURIComponent(idToDelete)}`, method: 'DELETE', headers: { 'x-goog-api-key': api.key } });
if (res.ok || res.status === 404) {
clearSandboxActivity(idToDelete);
if (window.__lastAgentEnvId === idToDelete) window.__lastAgentEnvId = '';
if (pendingEnvId === idToDelete) pendingEnvId = '';
if (cachedFolderEnvId === idToDelete) cachedFolderEnvId = '';
if (currentChatId) {
const fresh = await getChat(currentChatId);
if (fresh && fresh.agentEnvId === idToDelete) { fresh.agentEnvId = ''; await saveChat(fresh); }
}
explorerEnvId = '';
updateFolderButtonTtl();
flashNav(envExplorerBtn, 'ok');
if (!envExplorerOverlay.hidden) {
envExplorerBody.innerHTML = `<div class="env-explorer-empty">Deleted</div>`;
}
} else {
flashNav(envExplorerBtn, 'fail');
}
} catch (err) {
flashNav(envExplorerBtn, 'fail');
} finally {
explorerDeleting = false;
}
}
envExplorerBtn.addEventListener('auxclick', (e) => {
if (e.button === 1) e.preventDefault();
});
envExplorerBtn.addEventListener('mousedown', async (e) => {
if (e.button !== 1) return;
e.preventDefault();
if (explorerDeleting) return;
const envId = await resolveExplorerEnvId();
if (!envId) return;
cancelDeleteHold();
explorerHoldStart = performance.now();
const tick = (now) => {
const pct = Math.min(100, ((now - explorerHoldStart) / HOLD_DELETE_MS) * 100);
envExplorerHoldFill.style.width = `${pct}%`;
if (pct >= 100) {
cancelDeleteHold();
deleteExplorerSandbox();
return;
}
explorerHoldRaf = requestAnimationFrame(tick);
};
explorerHoldRaf = requestAnimationFrame(tick);
});
['mouseup', 'mouseleave'].forEach(ev => {
envExplorerBtn.addEventListener(ev, cancelDeleteHold);
});
window.addEventListener('blur', cancelDeleteHold);
marked.use({
renderer: {
code(code, lang) {
const text = (typeof code === 'object' ? code.text : code) || '';
const language = (typeof code === 'object' ? code.lang : lang) || 'code';
const safeLang = escapeHTML(language);
return `<div class="code-block-wrapper" data-lang="${safeLang}"><div class="code-actions-container"><button class="collapse-code-btn" title="Collapse code"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg></button><button class="copy-code-btn" title="Copy code"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button></div><div class="code-collapsed-label">${safeLang}</div><pre><code class="language-${safeLang}">${escapeHTML(text.trim())}</code></pre></div>`;
},
image(href, title, text) {
const src = typeof href === 'object' ? href.href : href;
return `<img src="${src}" alt="${escapeHTML(text||'')}" class="clickable-image" style="max-width:100%;max-height:500px;border-radius:8px;margin-top:8px;display:block;border:1px solid #3c4043;">`;
},
html(token) {
const raw = typeof token === 'object' ? (token.text || token.raw || '') : String(token || '');
return escapeHTML(raw);
}
}
});
function looksLikePath(s) {
const v = String(s || '').trim();
return !!v && !/\s/.test(v) && /\.[a-z0-9]{1,10}$/i.test(v);
}
let pendingCodeName = '';
marked.use({
walkTokens(token) {
if (token.type === 'heading') {
const value = String(token.text || '').trim();
pendingCodeName = looksLikePath(value) ? value : '';
} else if (token.type === 'code') {
if (!token.lang && pendingCodeName) token.lang = pendingCodeName;
pendingCodeName = '';
}
}
});
function renderMarkdown(src) {
pendingCodeName = '';
return marked.parse(src);
}
function buildOpenAiMessages(contents, systemPrompt, opts = {}) {
const systemRole = opts.systemRole || 'system';
const includeReasoningDetails = opts.includeReasoningDetails === true;
const messages = [];
if (systemPrompt && String(systemPrompt).trim()) messages.push({ role: systemRole, content: String(systemPrompt).trim() });
contents.forEach(item => {
const role = item.role === 'model' ? 'assistant' : 'user';
const textParts = [];
const imageParts = [];
(Array.isArray(item.parts) ? item.parts : []).forEach(p => {
if (p.text) textParts.push(p.text);
if (p.inlineData) imageParts.push({ type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } });
});
let msg;
if (imageParts.length) {
const content = [];
if (textParts.length) content.push({ type: 'text', text: textParts.join('\n') });
imageParts.forEach(img => content.push(img));
msg = { role, content };
} else {
msg = { role, content: textParts.join('\n') };
}
if (includeReasoningDetails && role === 'assistant' && Array.isArray(item.reasoningDetails) && item.reasoningDetails.length) {
msg.reasoning_details = item.reasoningDetails;
}
messages.push(msg);
});
return messages;
}
function ovhReasoningEffort(modelId) {
if (modelId !== 'Qwen3.8-27B') return '';
const level = thinkingLevel === 'auto' ? 'medium' : thinkingLevel;
return level === 'high' ? 'xhigh' : (level === 'off' ? 'low' : level);
}
const OPENAI_ENDPOINTS = {
grok: 'https://api.groq.com/openai/v1/chat/completions',
openrouter: 'https://openrouter.ai/api/v1/chat/completions',
zai: 'https://api.z.ai/api/paas/v4/chat/completions',
ovh: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
cohere: 'https://api.cohere.ai/compatibility/v1/chat/completions',
tokenharbor: 'https://tokenharbor.ai/v1/chat/completions',
kilo: 'https://api.kilo.ai/api/gateway/chat/completions',
gigachat: 'https://api.aistudio.giga.chat/v1/chat/completions',
nararouter: 'https://router.bynara.id/v1/chat/completions',
mixlayer: 'https://mixlayer.ai/v1/chat/completions',
orcarouter: 'https://api.orcarouter.ai/v1/chat/completions',
clod: 'https://api.clod.io/v1/chat/completions',
aihorde: 'https://oai.aihorde.net/v1/chat/completions'
};
const VERCEL_PROXY_TYPES = new Set(['openrouter', 'grok']);
function buildUpstreamRequest({ apiType, key, accountId, model, contents, systemPrompt, level, webSearch, functionDeclarations, openaiTools, dropReasoningEffort }) {
const trimmedKey = typeof key === 'string' ? key.trim() : '';
const selectedModel = model || 'gemini-3.5-flash';
const lv = ['off', 'low', 'medium', 'high'].includes(level) ? level : 'auto';
const provider = apiType || 'gemini';
const useSearch = webSearch === true;
if (!trimmedKey && provider !== 'ovh' && provider !== 'aihorde') {
return { error: 'Missing or invalid API key' };
}
if (provider === 'cloudflare' || Object.prototype.hasOwnProperty.call(OPENAI_ENDPOINTS, provider)) {
let apiUrl;
if (provider === 'cloudflare') {
const acc = String(accountId || '').trim();
if (!acc) return { error: 'Cloudflare Account ID is required. Add it in the API key form (field "Account ID").' };
apiUrl = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${selectedModel}`;
} else {
apiUrl = OPENAI_ENDPOINTS[provider];
}
const messages = buildOpenAiMessages(contents, systemPrompt, {
systemRole: provider === 'cohere' ? 'developer' : 'system',
includeReasoningDetails: provider === 'openrouter'
});
const reqBody = { messages, stream: true };
if (provider !== 'cloudflare') {
reqBody.model = provider === 'kilo' ? selectedModel.replace(/^kilo:/, '') : selectedModel;
}
if (provider === 'openrouter') {
reqBody.reasoning = lv === 'off' ? { enabled: false }
: (lv === 'auto' ? { enabled: true } : { enabled: true, effort: lv });
} else if (provider === 'grok') {
const gptOss = selectedModel.startsWith('openai/gpt-oss');
if (gptOss) {
reqBody.max_completion_tokens = 32768;
if (Array.isArray(openaiTools) && openaiTools.length) {
reqBody.tools = openaiTools;
reqBody.tool_choice = 'auto';
}
} else { reqBody.max_completion_tokens = 16384; reqBody.reasoning_format = 'parsed'; }
if (!dropReasoningEffort) reqBody.reasoning_effort = lv === 'auto' ? 'low' : (lv === 'off' ? (gptOss ? 'low' : 'none') : lv);
} else if (provider === 'cloudflare') {
if (selectedModel === '@cf/qwen/qwen3.8-27b') {
reqBody.max_completion_tokens = 32768;
if (!dropReasoningEffort) {
const cfLevel = lv === 'auto' ? 'low' : lv;
reqBody.reasoning_effort = cfLevel === 'high' ? 'xhigh' : (cfLevel === 'off' ? 'low' : cfLevel);
}
} else {
reqBody.max_tokens = 16384;
if (!dropReasoningEffort && selectedModel.startsWith('@cf/openai/gpt-oss') && lv !== 'auto') {
reqBody.reasoning_effort = lv === 'off' ? 'low' : lv;
}
}
if (useSearch) reqBody.web_search_options = {};
} else if (provider === 'zai') {
reqBody.max_tokens = 16384;
if (lv !== 'auto') reqBody.thinking = { type: lv === 'off' ? 'disabled' : 'enabled' };
} else if (provider === 'ovh') {
const smallContext = selectedModel === 'qwen3-vl-30b-a3b' || selectedModel === 'Olala-v1.0-mini-7A1B';
reqBody.max_tokens = smallContext ? 16384 : 32768;
if (!dropReasoningEffort && selectedModel === 'Qwen3.8-27B') {
const ovhLevel = lv === 'auto' ? 'medium' : lv;
reqBody.reasoning_effort = ovhLevel === 'high' ? 'xhigh' : (ovhLevel === 'off' ? 'low' : ovhLevel);
}
} else if (provider === 'cohere') {
reqBody.max_tokens = selectedModel.startsWith('command-r') ? 4000
: (selectedModel === 'command-a-03-2025' || selectedModel === 'command-a-vision-07-2025') ? 8000 : 16384;
if (!dropReasoningEffort && lv !== 'auto' && (selectedModel === 'command-a-plus-05-2026' || selectedModel === 'command-a-reasoning-08-2025')) {
reqBody.reasoning_effort = lv === 'off' ? 'none' : 'high';
}
} else if (provider === 'tokenharbor') {
reqBody.max_tokens = 32768;
} else if (provider === 'kilo') {
reqBody.max_tokens = 32000;
} else if (provider === 'aihorde') {
reqBody.max_tokens = 16384;
} else if (provider === 'nararouter' && useSearch && !String(reqBody.model || '').endsWith(':online')) {
reqBody.model = `${reqBody.model}:online`;
}
const headers = { 'Content-Type': 'application/json' };
if (trimmedKey) headers['Authorization'] = `Bearer ${trimmedKey}`;
else if (provider === 'aihorde') headers['Authorization'] = 'Bearer 0000000000';
return { url: apiUrl, method: 'POST', headers, body: reqBody, provider };
}
// Gemini direct generateContent SSE
const googleApiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:streamGenerateContent?key=${trimmedKey}&alt=sse`;
const geminiBody = { contents };
if (selectedModel.startsWith('gemini') && !selectedModel.includes('robotics')) {
geminiBody.generationConfig = {
temperature: 1.0,
maxOutputTokens: 65536,
thinkingConfig: { includeThoughts: true }
};
const thinking = geminiBody.generationConfig.thinkingConfig;
if (selectedModel.startsWith('gemini-4') || selectedModel.includes('3.5') || selectedModel.includes('3.1')) {
thinking.thinkingLevel = 'high';
} else if (selectedModel.includes('gemini-3')) {
thinking.thinkingLevel = selectedModel.includes('flash') ? 'medium' : 'high';
} else if (selectedModel.includes('2.5')) {
thinking.thinkingBudget = 16384;
}
if (lv !== 'auto') {
if (selectedModel.includes('2.5')) {
thinking.thinkingBudget = lv === 'off' ? 0 : lv === 'low' ? 4096 : lv === 'medium' ? 16384 : 32768;
} else {
thinking.thinkingLevel = lv === 'off' ? 'low' : lv;
}
}
}
if (systemPrompt && typeof systemPrompt === 'string' && systemPrompt.trim()) {
geminiBody.systemInstruction = { parts: [{ text: systemPrompt.trim() }] };
}
if (useSearch) geminiBody.tools = [{ googleSearch: {} }];
if (Array.isArray(functionDeclarations) && functionDeclarations.length) {
if (!Array.isArray(geminiBody.tools)) geminiBody.tools = [];
geminiBody.tools.push({ functionDeclarations });
}
return { url: googleApiUrl, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: geminiBody, provider: 'gemini' };
}
document.onclick = (e) => {
if (e.target.classList.contains('clickable-image')) {
lightboxImg.src = e.target.src; lightbox.classList.add('active');
} else if (lightbox.classList.contains('active')) {
lightbox.classList.remove('active'); lightboxImg.src = '';
}
};
function toggleCodeBlock(btn) {
const wrapper = btn.closest('.code-block-wrapper');
if (!wrapper) return;
const collapsed = wrapper.classList.toggle('collapsed');
btn.title = collapsed ? 'Expand code' : 'Collapse code';
if (!collapsed) highlightBlock(wrapper, 'final');
}
function copyCodeBlock(btn) {
const code = btn.closest('.code-block-wrapper')?.querySelector('pre code')?.textContent;
if (!code) return;
navigator.clipboard.writeText(code).then(() => {
btn.classList.add('copied');
setTimeout(() => btn.classList.remove('copied'), 2000);
}).catch(() => {});
}
chatContainer.addEventListener('pointerdown', (e) => {
const collapseBtn = e.target.closest('.collapse-code-btn');
if (collapseBtn) { e.preventDefault(); toggleCodeBlock(collapseBtn); return; }
const copyBtn = e.target.closest('.copy-code-btn');
if (copyBtn) { e.preventDefault(); copyCodeBlock(copyBtn); }
});
chatContainer.addEventListener('keydown', (e) => {
if (e.key !== 'Enter' && e.key !== ' ') return;
const btn = e.target.closest('.collapse-code-btn, .copy-code-btn');
if (!btn) return;
e.preventDefault();
if (btn.classList.contains('collapse-code-btn')) toggleCodeBlock(btn); else copyCodeBlock(btn);
});
async function answerTextOf(msgEl) {
const chat = await getChat(currentChatId);
const stored = chat?.messages.find(m => m.id === msgEl.dataset.id)?.displayText;
if (typeof stored === 'string' && stored.length) return stored;
return msgEl.querySelector('.answer-content')?.innerText || '';
}
chatContainer.onclick = async (e) => {
const revealLink = e.target.closest('a[href^="#wibe-reveal:"]');
if (revealLink) {
e.preventDefault();
const rawHref = revealLink.getAttribute('href') || '';
const targetPath = decodeURIComponent(rawHref.slice('#wibe-reveal:'.length));
const bridge = DSHBridge.getSharedBridge();
if (!bridge || !bridge.connected) {
console.error('[Wibecoder][Reveal] PC Bridge is NOT connected:', targetPath);
return;
}
try {
await bridge.revealPath(targetPath);
console.log('[Wibecoder][Reveal] Opened in Explorer:', targetPath);
} catch (err) {
console.error('[Wibecoder][Reveal] Failed:', targetPath, err);
}
return;
}
const btnCopy = e.target.closest('.message-copy-btn');
if (btnCopy) {
const txt = await answerTextOf(btnCopy.closest('.message'));
try {
await navigator.clipboard.writeText(txt || '');
btnCopy.classList.add('copied');
setTimeout(() => btnCopy.classList.remove('copied'), 2000);
} catch (err) {}
return;
}
const btnBranch = e.target.closest('.message-branch-btn');
if (btnBranch) return branchFromMessage(btnBranch.closest('.message').dataset.id);
const btnRegen = e.target.closest('.message-regenerate-btn');
if (btnRegen) return regenerateFromMessage(btnRegen.closest('.message').dataset.id);
const btnDelete = e.target.closest('.message-delete-btn');
if (btnDelete) return deleteMessage(btnDelete.closest('.message').dataset.id);
};
function adjustInputHeight() {
promptInput.style.height = promptInput.value ? Math.max(24, promptInput.scrollHeight) + 'px' : '24px';
}
promptInput.oninput = adjustInputHeight;
attachBtn.onclick = () => fileInput.click();
fileInput.onchange = e => handleFiles(e.target.files);
const inputContainerEl = document.querySelector('.input-container');
const hasDraggedFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
inputContainerEl.ondragenter = e => {
if (!spOverlay.hidden || !envUploadOverlay.hidden || !hasDraggedFiles(e)) return;
e.preventDefault();
dragCounter++;
dragOverlay.style.display = 'flex';
};
inputContainerEl.ondragleave = e => {
if (!envUploadOverlay.hidden || !hasDraggedFiles(e)) return;
e.preventDefault();
if (--dragCounter <= 0) { dragCounter = 0; dragOverlay.style.display = 'none'; }
};
inputContainerEl.ondragover = e => {
if (!hasDraggedFiles(e)) return;
e.preventDefault();
};
inputContainerEl.ondrop = e => {
if (!envUploadOverlay.hidden || !hasDraggedFiles(e)) return;
e.preventDefault();
dragCounter = 0;
dragOverlay.style.display = 'none';
if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
};
dragOverlay.ondragover = e => { if (hasDraggedFiles(e)) e.preventDefault(); };
dragOverlay.ondragleave = e => {
if (!hasDraggedFiles(e)) return;
if (e.target === dragOverlay) { dragCounter = 0; dragOverlay.style.display = 'none'; }
};
dragOverlay.ondrop = e => {
if (!envUploadOverlay.hidden || !hasDraggedFiles(e)) return;
e.preventDefault();
dragCounter = 0;
dragOverlay.style.display = 'none';
if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
};
document.addEventListener('paste', e => {
if (!spOverlay.hidden || !envUploadOverlay.hidden) return;
const cd = e.clipboardData;
if (!cd) return;
const files = [];
if (cd.items && cd.items.length) {
for (const item of cd.items) {
if (item.kind === 'file' || (item.type && item.type.startsWith('image/'))) {
const f = item.getAsFile();
if (f) files.push(f);
}
}
}
if (!files.length && cd.files && cd.files.length) {
for (const f of cd.files) files.push(f);
}
if (files.length) {
e.preventDefault();
handleFiles(files);
}
});
async function handleFiles(files) {
for (let file of files) {
try {
const base64Data = await fileToBase64(file);
const mimeType = file.type || 'image/png';
const name = file.name || (mimeType.startsWith('image/') ? `image.${mimeType.split('/')[1] || 'png'}` : 'file');
attachedFiles.push({ name, mimeType, base64Data });
} catch (err) {}
}
renderAttachments();
}
const fileToBase64 = file => new Promise((res, rej) => {
const r = new FileReader(); r.readAsDataURL(file);
r.onload = () => res(r.result.split(',')[1]); r.onerror = rej;
});
function renderAttachments() {
attachmentsPreview.innerHTML = attachedFiles.map((file, i) => `
<div class="attachment-item">
<img src="data:${file.mimeType};base64,${file.base64Data}" class="clickable-image">
<div class="attachment-overlay">
<div class="attachment-remove" onclick="removeAttachment(${i})" title="Remove">&times;</div>
<div class="attachment-name" title="${escapeHTML(file.name)}">${escapeHTML(file.name)}</div>
</div>
</div>`).join('');
}
window.removeAttachment = i => { attachedFiles.splice(i, 1); renderAttachments(); };
const getChatTitle = prompt => prompt ? prompt.trim().split(/\s+/).slice(0, 5).join(' ') + (prompt.trim().split(/\s+/).length > 5 ? '...' : '') : 'Attachment';
const formatTime = s => `${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toString().padStart(2,'0')}`;
const clearAllTimers = () => document.querySelectorAll('.message-timer').forEach(el => el.remove());
const isUserAtBottom = () => (chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight) <= 150;
function setGeneratingState(generating) {
isGenerating = generating;
sendBtn.innerHTML = generating ? '■' : '▶';
sendBtn.title = generating ? 'Stop generation' : 'Send';
sendBtn.style.backgroundColor = generating ? '#ff6b6b' : '';
sendBtn.style.color = generating ? '#131314' : '';
}
function stopGeneration() {
if (currentAbortController) currentAbortController.abort();
if (currentAgentRun) {
const run = currentAgentRun;
currentAgentRun = null;
proxyFetch({ url: `${INTERACTIONS_URL}/${encodeURIComponent(run.interactionId)}/cancel`, method: 'POST', headers: { 'x-goog-api-key': run.key } }).catch(() => {});
}
}
async function requestAIResponse(chatId, modelVal, aiMsgId, aiMessageElement, useWebSearch = false) {
let seconds = 0;
const timerEl = aiMessageElement.querySelector('.message-timer');
if (timerEl) timerEl.textContent = '00:00';
const timerInterval = setInterval(() => { seconds++; if (timerEl) timerEl.textContent = formatTime(seconds); }, 1000);
let accumulatedAnswer = "", accumulatedThought = "", accumulatedReasoningDetails = [];
let isAgent = false, agentCreated = false, agentEnvIdNew = '', agentInteractionIdNew = '', agentStatusNew = '';
let renderTimer = 0, lastRenderAt = 0, answerDirty = false, thoughtDirty = false;
let answerWrapper = null, thinkingWrapper = null, thinkingDetails = null;
let onVisible = null, onThinkingToggle = null, onHoldDown = null, onHoldUp = null;
let holdDepth = 0, streamDone = false, ovhDirect = false;
const flushRender = () => {
if (renderTimer) { clearTimeout(renderTimer); renderTimer = 0; }
if (!answerWrapper || holdDepth > 0) return;
if (!answerDirty && !thoughtDirty) return;
const atBottom = isUserAtBottom();
if (answerDirty) {
answerDirty = false;
const keep = readCollapsed(answerWrapper);
answerWrapper.innerHTML = renderMarkdown(accumulatedAnswer.replace(/\n{3,}/g, '\n'));
applyCollapsed(answerWrapper, keep);
highlightContainer(answerWrapper, streamDone);
}
if (thoughtDirty && thinkingDetails && thinkingDetails.open) {
thoughtDirty = false;
const keep = readCollapsed(thinkingWrapper);
thinkingWrapper.innerHTML = renderMarkdown(accumulatedThought.replace(/\n{3,}/g, '\n\n'));
applyCollapsed(thinkingWrapper, keep);
highlightContainer(thinkingWrapper, streamDone);
}
lastRenderAt = performance.now();
if (atBottom) chatContainer.scrollTop = chatContainer.scrollHeight;
};
const scheduleRender = () => {
if (document.visibilityState === 'hidden') return;
if (renderTimer) return;
const wait = Math.max(16, RENDER_INTERVAL - (performance.now() - lastRenderAt));
renderTimer = setTimeout(() => { renderTimer = 0; flushRender(); }, wait);
};
const pushAnswer = (chunk) => {
if (!chunk) return;
accumulatedAnswer += chunk;
answerDirty = true;
scheduleRender();
};
const pushThought = (chunk) => {
if (!chunk) return;
accumulatedThought += chunk;
thoughtDirty = true;
if (thinkingDetails && thinkingDetails.style.display === 'none') thinkingDetails.style.display = 'block';
scheduleRender();
};
const showNotice = (text) => {
if (answerWrapper) return;
const node = aiMessageElement.querySelector('.message-text');
if (node) node.textContent = text;
};
try {
const useMultiAgent = AgentRuntime.isAgentModeEnabled();
const activeApiObj = getActiveApiObject();
if (!useMultiAgent && !hasUsableApi(activeApiObj)) {
clearInterval(timerInterval); if (timerEl) timerEl.remove();
aiMessageElement.querySelector('.message-text').textContent = 'Error: Please add and select a valid API key first.';
return setGeneratingState(false);
}
currentAbortController = new AbortController();
const signal = currentAbortController.signal;
setGeneratingState(true);
const chat = await getChat(chatId);
const history = (chat?.messages || []).map(m => ({ role: m.role, parts: m.parts, reasoningDetails: m.reasoningDetails }));
const modelEntry = AVAILABLE_MODELS.find(m => m.id === modelVal);
isAgent = !useMultiAgent && !!modelEntry?.agent;
agentEnvIdNew = chat?.agentEnvId || '';
agentInteractionIdNew = chat?.agentInteractionId || '';
agentStatusNew = chat?.agentStatus || '';
const spText = systemPromptEnabled ? systemPromptText.trim() : '';
if (useMultiAgent) {
const textNode = aiMessageElement.querySelector('.message-text');
textNode.innerHTML = `<details class="thinking-details" style="display:block;" open><summary class="thinking-summary">Agent Steps</summary><div class="thinking-content"></div></details><div class="answer-content"></div>`;
thinkingDetails = textNode.querySelector('.thinking-details');
thinkingWrapper = textNode.querySelector('.thinking-content');
answerWrapper = textNode.querySelector('.answer-content');
const agentRes = await DSHBrowserAdapter.runWibecoderAgent({
history,
userSystemPrompt: spText,
signal,
onProgress: (ev) => {
if (ev.type === 'bridge_status') {
if (ev.connected) {
console.log(`PC ✓ ${ev.viaExtension ? 'ext' : 'direct'} ${ev.workspaceRoot || ''}`.trim());
pushThought(`\nPC ✓\n`);
} else {
console.error('PC ✗ disconnected');
pushThought(`\nPC ✗\n`);
}
} else if (ev.type === 'step_start') {
pushThought(`\n**Step ${ev.step}** \`${ev.modelId}\` (${ev.estTokens}/${ev.contextWindow} tok)${ev.subagentId ? ` ${ev.subagentId}` : ''}\n`);
} else if (ev.type === 'model_raw') {
const hasCalls = Array.isArray(ev.parsedToolCalls) && ev.parsedToolCalls.length > 0;
const showFinish = ev.finishReason && ev.finishReason !== 'STOP' && !(hasCalls && ev.finishReason === 'MALFORMED_FUNCTION_CALL');
const reason = showFinish ? ` finish=${ev.finishReason}` : '';
const msg = (showFinish && ev.finishMessage) ? ` msg=${ev.finishMessage}` : '';
const blk = ev.blockReason ? ` block=${ev.blockReason}` : '';
const body = ev.rawOut || (ev.rawPreview ? `raw:\n${ev.rawPreview}` : '(empty)');
console.log(`Step ${ev.step} ${ev.modelId}${reason}${msg}${blk}\n${body}`);
if (!ev.rawOut && !hasCalls && ev.finishReason && ev.finishReason !== 'STOP' && ev.rawPreview) {
console.warn(`Step ${ev.step} raw SSE:\n${ev.rawPreview}`);
}
if (ev.thought) console.log(`Step ${ev.step} thought\n${ev.thought}`);
} else if (ev.type === 'tool_start') {
const isFileMut = ev.name === 'write_file' || ev.name === 'edit_file' || ev.name === 'apply_patch';
if (isFileMut && ev.arguments && (ev.arguments.file_path || ev.arguments.path)) {
const fp = String(ev.arguments.file_path || ev.arguments.path);
const fname = fp.split(/[\\/]/).pop() || fp;
console.log(`Step ${ev.step} ${ev.name} ${fname}`);
pushThought(`\n⚙ \`${ev.name}\``);
} else {
const argPreview = JSON.stringify(ev.arguments || {}).slice(0, 140);
console.log(`Step ${ev.step} ${ev.name} ${argPreview}`);
pushThought(`\n⚙ \`${ev.name}\`(${argPreview})`);
}
} else if (ev.type === 'tool_end') {
const isFileTool = ev.name === 'write_file' || ev.name === 'edit_file' || ev.name === 'apply_patch' || ev.name === 'read_file';
if (ev.ok) {
console.log(`Step ${ev.step} ${ev.name} OK${ev.filePath ? ' ' + ev.filePath : ''}`, isFileTool ? '' : (ev.output || ev.preview || ''));
} else {
console.error(`Step ${ev.step} ${ev.name} ERROR:`, ev.output || ev.preview || '');
}
if (ev.ok && isFileTool && ev.filePath) {
const fname = String(ev.filePath).split(/[\\/]/).pop() || String(ev.filePath);
const href = `#wibe-reveal:${encodeURIComponent(ev.filePath)}`;
pushThought(` ✓ [${fname}](${href})\n`);
} else {
const prev = ev.preview ? ` — \`${String(ev.preview).replace(/\s+/g, ' ').slice(0, 110)}\`` : '';
pushThought(` ${ev.ok ? '✓' : '⚠'}${prev}\n`);
}
} else if (ev.type === 'reminder') {
console.warn(`Step ${ev.step} reminder ${ev.source}:`, ev.text);
} else if (ev.type === 'pruned') {
pushThought(`\n*✂ Pruned ${ev.prunedCount} old tool outputs (-${ev.savedChars} chars)*\n`);
} else if (ev.type === 'compacting') {
pushThought(`\n*🗜 Compacting context at ${ev.tokens} tokens…*\n`);
} else if (ev.type === 'compacted') {
pushThought(` ✓ (${ev.newMessageCount} msgs)\n`);
} else if (ev.type === 'overflow_recovery') {
console.warn(`Step ${ev.step} overflow recovery:`, ev.error);
pushThought(`\n*↺ Context overflow recovery (${ev.error})…*\n`);
} else if (ev.type === 'retry_nudge') {
console.warn(`Step ${ev.step} retry ${ev.modelId} (${ev.reason})`);
pushThought(`\n*↻ Empty/thought-only response from \`${ev.modelId}\` (${ev.reason}) — retrying…*\n`);
} else if (ev.type === 'model_fallback') {
console.error(`fallback ${ev.failedModel}:`, ev.error);
const targetSuffix = ev.nextModel ? ` to \`${ev.nextModel}\`` : '';
pushThought(`\n⚠ \`${ev.failedModel}\` failed (${ev.error.slice(0, 100)}) → switching${targetSuffix}…\n`);
}
},
onFinalChunk: (txt) => {
accumulatedAnswer = txt;
answerDirty = true;
flushRender();
}
});
streamDone = true;
if (agentRes && agentRes.finalText) {
accumulatedAnswer = agentRes.finalText;
if (thinkingDetails && accumulatedThought) thinkingDetails.removeAttribute('open');
} else {
accumulatedAnswer = 'Agent finished with an empty response. Check **Agent Steps** above for fallback/finishReason details.';
}
answerDirty = true;
flushRender();
} else {
let apiContents = history;
let outgoingSystemPrompt = '';
let previousInteractionId = '';
if (isAgent) {
let lastUser = null;
for (let i = history.length - 1; i >= 0; i--) {
if (history[i].role !== 'model') { lastUser = history[i]; break; }
}
previousInteractionId = chat?.agentInteractionId || '';
if (previousInteractionId && chat?.agentStatus !== 'completed') {
let state = await fetchInteractionState(previousInteractionId, activeApiObj.key, signal).catch(() => null);
if (state && !state.settled && !state.blocked) {
showNotice('Previous task is still running — waiting for it to finish…');
state = await waitInteraction(previousInteractionId, activeApiObj.key, signal);
await fillAgentAnswer(chatId, previousInteractionId, state);
}
if (!state || !state.resumable) previousInteractionId = '';
if (state && state.environmentId) agentEnvIdNew = state.environmentId;
}
const parts = Array.isArray(lastUser?.parts) ? lastUser.parts.slice() : [];
if (spText && !previousInteractionId) {
const textIdx = parts.findIndex(p => p && typeof p.text === 'string');
if (textIdx !== -1) parts[textIdx] = { ...parts[textIdx], text: spText + '\n' + parts[textIdx].text };
else parts.unshift({ text: spText });
}
apiContents = [{ role: 'user', parts }];
} else {
outgoingSystemPrompt = spText;
}
const activeType = activeApiObj.type || 'gemini';
ovhDirect = activeType === 'ovh' && !ovhViaWorker;
const useVercelProxy = proxyMode === 'vercel' && VERCEL_PROXY_TYPES.has(activeType);
const useNetlifyNow = proxyMode === 'netlify' && (activeType === 'grok' || activeType === 'openrouter');
let endpoint = ovhDirect ? OVH_DIRECT_URL
: (useVercelProxy ? VERCEL_URL : (useNetlifyNow ? NETLIFY_URL : WORKER_URL));
const ovhMaxOut = (modelVal === 'qwen3-vl-30b-a3b' || modelVal === 'Olala-v1.0-mini-7A1B') ? 16384 : 32768;
const ovhEffort = ovhReasoningEffort(modelVal);
const searchOn = useWebSearch && !!modelEntry?.search;
let agentEnvIdSent = agentEnvIdNew || chat?.agentEnvId || '';
let response = null, errRaw = '';
let envResetDone = false, busyWaitDone = false, effortDropped = false, ovhFallbackDone = false;
while (true) {
const headers = ovhDirect
? { 'Content-Type': 'application/json' }
: { 'Content-Type': 'text/plain;charset=UTF-8' };
if (ovhDirect && activeApiObj.key) headers['Authorization'] = `Bearer ${activeApiObj.key}`;
let payload;
if (ovhDirect) {
payload = { model: modelVal, messages: buildOpenAiMessages(apiContents, outgoingSystemPrompt), stream: true, max_tokens: ovhMaxOut };
if (ovhEffort && !effortDropped) payload.reasoning_effort = ovhEffort;
} else if (useNetlifyNow) {
payload = {
contents: apiContents,
model: modelVal,
webSearch: searchOn,
key: activeApiObj.key,
apiType: activeType,
accountId: activeApiObj.accountId || '',
systemPrompt: outgoingSystemPrompt,
thinkingLevel
};
} else if (isAgent) {
let taskText = '';
for (let i = apiContents.length - 1; i >= 0; i--) {
if (apiContents[i] && apiContents[i].role === 'model') continue;
taskText = (Array.isArray(apiContents[i]?.parts) ? apiContents[i].parts : [])
.filter(p => p && typeof p.text === 'string').map(p => p.text).join('\n').trim();
break;
}
if (!taskText) throw new Error('Antigravity needs a text task description');
const agentBody = {
agent: modelVal,
input: taskText,
environment: agentEnvIdSent.trim() ? agentEnvIdSent.trim() : 'remote',
background: true,
store: true
};
if (previousInteractionId) agentBody.previous_interaction_id = previousInteractionId.trim();
payload = {
url: INTERACTIONS_URL,
method: 'POST',
headers: { 'x-goog-api-key': String(activeApiObj.key || '').trim(), 'Content-Type': 'application/json' },
body: agentBody
};
} else {
const reqSpec = buildUpstreamRequest({
apiType: activeType,
key: activeApiObj.key,
accountId: activeApiObj.accountId || '',
model: modelVal,
contents: apiContents,
systemPrompt: outgoingSystemPrompt,
level: thinkingLevel,
webSearch: searchOn,
dropReasoningEffort: effortDropped
});
if (reqSpec.error) {
response = new Response(JSON.stringify({ error: reqSpec.error, provider: activeType }), { status: 400, headers: { 'Content-Type': 'application/json' } });
errRaw = await response.clone().text();
break;
}
payload = { url: reqSpec.url, method: reqSpec.method, headers: reqSpec.headers, body: reqSpec.body };
}
response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal });
if (response.ok) { errRaw = ''; break; }
errRaw = await response.text().catch(() => '');
let parsedErr = null;
try { parsedErr = JSON.parse(errRaw); } catch (e) {}
if (activeType === 'ovh' && !ovhFallbackDone && (response.status === 429 || response.status >= 500)) {
ovhFallbackDone = true;
ovhDirect = !ovhDirect;
endpoint = ovhDirect ? OVH_DIRECT_URL : WORKER_URL;
continue;
}
if (!useNetlifyNow && !effortDropped && response.status === 400 && /reasoning_effort/i.test(errRaw)) {
effortDropped = true;
continue;
}
if (isAgent && response.status === 400 && (previousInteractionId || agentEnvIdSent)) {
const diag = await antigravityPreconditionReport(
String(activeApiObj.key || '').trim(),
previousInteractionId ? previousInteractionId.trim() : '',
agentEnvIdSent ? agentEnvIdSent.trim() : '',
response.status,
extractApiError(parsedErr, response.status) || errRaw.slice(0, 300)
);
errRaw = JSON.stringify({ error: diag.report, provider: 'antigravity', envReset: diag.envReset, interactionBusy: diag.busy });
if (diag.envReset && !envResetDone) {
envResetDone = true;
agentEnvIdSent = '';
agentEnvIdNew = '';
const stale = await getChat(chatId);
if (stale) { stale.agentEnvId = ''; await saveChat(stale); }
continue;
}
if (diag.busy && !busyWaitDone && previousInteractionId) {
busyWaitDone = true;
showNotice('Previous task is still running — waiting for it to finish…');
const state = await waitInteraction(previousInteractionId, activeApiObj.key, signal);
await fillAgentAnswer(chatId, previousInteractionId, state);
if (!state.resumable) previousInteractionId = '';
if (state.environmentId) { agentEnvIdNew = state.environmentId; agentEnvIdSent = state.environmentId; }
continue;
}
}
break;
}
const textNode = aiMessageElement.querySelector('.message-text');
if (!response.ok) {
clearInterval(timerInterval); if (timerEl) timerEl.remove();
let serverError = "", provider = "";
try {
const parsedErr = JSON.parse(errRaw);
const errObj = parsedErr.error;
serverError = (typeof errObj === 'string' ? errObj : errObj?.message) || parsedErr.message || "";
provider = parsedErr.provider ? ` [${parsedErr.provider}]` : "";
} catch (e) {}
if (!provider && ovhDirect) provider = ' [ovh direct]';
if (!serverError && errRaw.includes("524")) serverError = "Cloudflare Timeout (524)";
if (!serverError) serverError = (errRaw && errRaw.length <= 300) ? errRaw : (response.statusText || 'Server Error');
textNode.textContent = `Error ${response.status}${provider}: ${serverError}`;
return setGeneratingState(false);
}
textNode.innerHTML = `<details class="thinking-details" style="display:none;" open><summary class="thinking-summary">Thinking</summary><div class="thinking-content"></div></details><div class="answer-content"></div>`;
thinkingDetails = textNode.querySelector('.thinking-details');
thinkingWrapper = textNode.querySelector('.thinking-content');
answerWrapper = textNode.querySelector('.answer-content');
onVisible = () => { if (document.visibilityState === 'visible') flushRender(); };
document.addEventListener('visibilitychange', onVisible);
onThinkingToggle = () => {
if (!thinkingDetails.open) return;
flushRender();
highlightContainer(thinkingWrapper, true);
};
thinkingDetails.addEventListener('toggle', onThinkingToggle);
onHoldDown = () => { holdDepth++; };
textNode.addEventListener('pointerdown', onHoldDown);
onHoldUp = () => { if (holdDepth > 0) { holdDepth = 0; flushRender(); } };
window.addEventListener('pointerup', onHoldUp);
window.addEventListener('pointercancel', onHoldUp);
if (isAgent) {
const runMarker = (status) => `*→ run ${String(agentInteractionIdNew).slice(0, 12)} · ${status || 'in_progress'}*\n`;
const processAgentEvent = (parsed) => {
const type = parsed.event_type;
if (type === 'interaction.created' || type === 'interaction.completed') {
const it = parsed.interaction || {};
if (it.id) agentInteractionIdNew = it.id;
if (it.environment_id) { agentEnvIdNew = it.environment_id; window.__lastAgentEnvId = it.environment_id; }
if (type === 'interaction.created') {
accumulatedAnswer = '';
accumulatedThought = runMarker(it.status);
answerDirty = true; thoughtDirty = true;
agentStatusNew = it.status || 'in_progress';
if (thinkingDetails) thinkingDetails.style.display = 'block';
agentCreated = true;
currentAgentRun = { interactionId: agentInteractionIdNew, key: activeApiObj.key };
persistAgentHandle(chatId, aiMsgId, agentInteractionIdNew, agentEnvIdNew, agentStatusNew);
scheduleRender();
} else {
agentStatusNew = it.status || 'completed';
if (it.status && it.status !== 'completed') pushAnswer(`\n[${it.status}]`);
}
return;
}
if (type === 'error') {
const msg = parsed.error?.message || 'Agent error';
accumulatedAnswer = `Error [antigravity]: ${msg}`;
answerDirty = true;
scheduleRender();
return;
}
if (type === 'step.start') {
const stepType = parsed.step?.type;
if (stepType && stepType !== 'model_output' && stepType !== 'thought') pushThought(`\n*→ ${stepType}*\n`);
return;
}
if (type === 'step.delta') {
const d = parsed.delta || {};
if (d.type === 'text') pushAnswer(d.text || '');
else if (d.type === 'thought_summary' && d.content?.type === 'text') pushThought(d.content.text || '');
}
};
const rawCreated = await response.json().catch(() => null);
const created = unwrapInteraction(rawCreated);
const id = created.id || String(created.name || '').split('/').pop() || '';
if (!id) {
const e = rawCreated && rawCreated.error;
throw new Error((typeof e === 'string' ? e : e?.message) || 'Agent create returned no interaction id');
}
agentInteractionIdNew = id;
const createdEnvId = created.environment_id || created.environmentId || '';
if (createdEnvId) { agentEnvIdNew = createdEnvId; window.__lastAgentEnvId = createdEnvId; }
agentStatusNew = created.status || 'in_progress';
agentCreated = true;
currentAgentRun = { interactionId: agentInteractionIdNew, key: activeApiObj.key };
await persistAgentHandle(chatId, aiMsgId, agentInteractionIdNew, agentEnvIdNew, agentStatusNew);
accumulatedThought = runMarker(agentStatusNew);
thoughtDirty = true;
if (thinkingDetails) thinkingDetails.style.display = 'block';
flushRender();
const watch = await watchAgentRun(agentInteractionIdNew, activeApiObj.key, signal, processAgentEvent);
streamDone = true;
flushRender();
if (!watch.completed && !watch.failed && !signal.aborted) {
pushThought('\n*→ stream unavailable, polling the run…*\n');
flushRender();
const state = await waitInteraction(agentInteractionIdNew, activeApiObj.key, signal, (s) => {
if (s.environmentId) { agentEnvIdNew = s.environmentId; window.__lastAgentEnvId = s.environmentId; }
});
if (state.status) agentStatusNew = state.status;
if (state.environmentId) { agentEnvIdNew = state.environmentId; window.__lastAgentEnvId = state.environmentId; }
if (state.text) { accumulatedAnswer = state.text; answerDirty = true; }
if (state.thoughtText) { accumulatedThought = state.thoughtText; thoughtDirty = true; }
if (state.error && !accumulatedAnswer) { accumulatedAnswer = `Error [antigravity]: ${state.error}`; answerDirty = true; }
if (state.status && state.status !== 'completed') pushThought(`\n*[${state.status}]*\n`);
flushRender();
}
if (!accumulatedAnswer && !signal.aborted) {
let probe = await fetchInteractionState(agentInteractionIdNew, activeApiObj.key, signal).catch(() => null);
if (probe && probe.status === 'completed' && !probe.text && !probe.stepsCount) {
await abortableSleep(2000, signal);
const probe2 = await fetchInteractionState(agentInteractionIdNew, activeApiObj.key, signal).catch(() => null);
if (probe2) probe = probe2;
}
if (probe) {
if (probe.status) agentStatusNew = probe.status;
if (probe.environmentId) { agentEnvIdNew = probe.environmentId; window.__lastAgentEnvId = probe.environmentId; }
if (probe.thoughtText) { accumulatedThought = probe.thoughtText; thoughtDirty = true; }
accumulatedAnswer = probe.text
|| `No output from interaction ${agentInteractionIdNew}.\nstatus: ${probe.status || agentStatusNew || 'unknown'}${probe.error ? `\nerror: ${probe.error}` : ''}${probe.diag ? `\n${probe.diag}` : ''}${probe.stepsCount === 0 ? '\n(Сервер Google завершил задачу со status=completed и 0 шагами — возможно, внутренний сбой Antigravity. Можно повторить запрос или скачать архив песочницы.)' : ''}`;
} else {
accumulatedAnswer = `No output from interaction ${agentInteractionIdNew}.\nstatus: ${agentStatusNew || 'unknown'}`;
}
answerDirty = true;
flushRender();
}
} else {
let sseBuffer = "";
const processLine = (line) => {
const trimmed = line.trim();
if (!trimmed.startsWith("data:")) return;
const jsonStr = trimmed.substring(5).trim();
if (!jsonStr || jsonStr === '[DONE]') return;
try {
const parsed = JSON.parse(jsonStr);
let textChunk = "", isThought = false;
const choice = parsed.choices?.[0];
if (choice?.delta) {
const delta = choice.delta;
if (Array.isArray(delta.reasoning_details)) accumulatedReasoningDetails.push(...delta.reasoning_details);
textChunk = delta.content || delta.reasoning_content || delta.reasoning || delta.thought || "";
if (delta.reasoning_content || delta.reasoning || delta.thought) isThought = true;
} else if (parsed.candidates?.[0]?.content?.parts?.[0]) {
const part = parsed.candidates[0].content.parts[0];
textChunk = part.text || ""; isThought = part.thought === true;
} else if (typeof parsed.response === 'string') {
textChunk = parsed.response;
} else if (choice?.message?.content) {
textChunk = choice.message.content;
}
if (textChunk) {
if (isThought) pushThought(textChunk);
else pushAnswer(textChunk);
}
} catch (e) {}
};
const consumeSSE = (text) => {
sseBuffer += text;
const lines = sseBuffer.split("\n"); sseBuffer = lines.pop();
for (const line of lines) processLine(line);
};
let streamError = null;
try {
const reader = response.body.getReader(), decoder = new TextDecoder();
while (true) {
const { value, done } = await reader.read();
if (done) break;
consumeSSE(decoder.decode(value, { stream: true }));
}
consumeSSE(decoder.decode());
if (sseBuffer.trim()) processLine(sseBuffer);
} catch (err) {
streamError = err;
}
streamDone = true;
flushRender();
if (streamError && !accumulatedAnswer) throw streamError;
}
if (thinkingDetails && accumulatedThought) thinkingDetails.removeAttribute('open');
if (!accumulatedAnswer) {
accumulatedAnswer = accumulatedThought
? 'The model spent the whole output budget on reasoning and returned no answer. Lower the Thinking level (bulb icon) or pick another model.'
: 'Received empty response.';
answerWrapper.textContent = accumulatedAnswer;
answerDirty = false;
}
}
} catch (error) {
const target = answerWrapper || aiMessageElement.querySelector('.message-text');
if (error.name === 'AbortError') {
accumulatedAnswer = accumulatedAnswer ? accumulatedAnswer + '\n[stopped]' : 'Generation stopped.';
if (isAgent && agentCreated) agentStatusNew = 'cancelled';
} else {
accumulatedAnswer = `Network error: ${error.message}`;
if (ovhDirect) {
accumulatedAnswer += accumulatedThought
? ' — direct OVHcloud SSE stream dropped mid-response (HTTP/2 reset or idle timeout, not CORS). Turn the CloudFlare checkbox on to route it through the worker.'
: ' — direct OVHcloud call failed (CORS or network). Turn the CloudFlare checkbox on to route it through the worker.';
}
}
if (answerWrapper) {
answerWrapper.innerHTML = renderMarkdown(accumulatedAnswer);
highlightContainer(answerWrapper, true);
} else if (target) {
target.textContent = accumulatedAnswer;
}
answerDirty = false;
} finally {
clearInterval(timerInterval);
if (renderTimer) { clearTimeout(renderTimer); renderTimer = 0; }
currentAgentRun = null;
if (onVisible) document.removeEventListener('visibilitychange', onVisible);
if (onThinkingToggle && thinkingDetails) thinkingDetails.removeEventListener('toggle', onThinkingToggle);
if (onHoldDown && answerWrapper) {
const node = answerWrapper.closest('.message-text');
if (node) node.removeEventListener('pointerdown', onHoldDown);
}
if (onHoldUp) {
window.removeEventListener('pointerup', onHoldUp);
window.removeEventListener('pointercancel', onHoldUp);
}
setGeneratingState(false);
if (accumulatedAnswer || accumulatedThought || agentInteractionIdNew) {
const aiMsgObj = { id: aiMsgId, role: 'model', parts: [{ text: accumulatedAnswer }], displayText: accumulatedAnswer, thoughtText: accumulatedThought, reasoningDetails: accumulatedReasoningDetails.length ? accumulatedReasoningDetails : undefined };
if (isAgent && agentCreated) {
aiMsgObj.agentInteractionId = agentInteractionIdNew || '';
aiMsgObj.agentEnvId = agentEnvIdNew || '';
aiMsgObj.agentStatus = agentStatusNew || '';
}
const updatedChat = await getChat(chatId);
if (updatedChat) {
const idx = updatedChat.messages.findIndex(m => m.id === aiMsgId);
if (idx !== -1) updatedChat.messages[idx] = aiMsgObj; else updatedChat.messages.push(aiMsgObj);
if (isAgent) applyAgentState(updatedChat);
await saveChat(updatedChat);
}
}
if (isUserAtBottom()) chatContainer.scrollTop = chatContainer.scrollHeight;
}
}
async function sendMessage() {
if (isGenerating) return stopGeneration();
const prompt = promptInput.value.trim(), model = selectedModel;
if (!prompt && !attachedFiles.length) return;
const useMultiAgent = AgentRuntime.isAgentModeEnabled();
if (!useMultiAgent) {
const activeApiObj = getActiveApiObject();
if (!hasUsableApi(activeApiObj)) return;
const requiredType = getRequiredApiTypeForModel(model);
if ((activeApiObj.type || 'gemini') !== requiredType) return;
}
clearAllTimers();
const userTextToShow = prompt, userMsgId = Date.now().toString();
const parts = prompt ? [{ text: prompt }] : [];
attachedFiles.forEach(file => parts.push({ inlineData: { mimeType: file.mimeType, data: file.base64Data } }));
const userMsgObj = { id: userMsgId, role: 'user', parts, displayText: userTextToShow };
let isFirstMessage = false;
if (!currentChatId) {
isFirstMessage = true; currentChatId = Date.now().toString();
await saveChat({ id: currentChatId, title: getChatTitle(prompt), createdAt: Date.now(), messages: [userMsgObj], agentInteractionId: '', agentEnvId: pendingEnvId || '', agentStatus: '' });
localStorage.setItem('active_chat_id', currentChatId);
} else {
const chat = await getChat(currentChatId);
if (chat) { chat.messages.push(userMsgObj); await saveChat(chat); }
}
appendMessage(userTextToShow, 'user', userMsgId, parts);
promptInput.value = ''; adjustInputHeight(); attachedFiles = []; renderAttachments();
if (isFirstMessage) await loadHistory();
const aiMsgId = (Date.now() + 1).toString();
const aiMessageElement = appendMessage('', 'ai', aiMsgId);
await requestAIResponse(currentChatId, model, aiMsgId, aiMessageElement, isSearchEnabled);
}
function appendMessage(text, type, msgId, parts = [], thoughtText = "") {
const msg = document.createElement('div');
msg.className = `message ${type}`; msg.setAttribute('data-id', msgId);
const isUser = type === 'user';
const contentHTML = isUser ? `<div class="message-text">${escapeHTML(text)}</div>` :
`<div class="message-text">${thoughtText ? `<details class="thinking-details"><summary class="thinking-summary">Thinking</summary><div class="thinking-content">${renderMarkdown(thoughtText)}</div></details>` : ''}<div class="answer-content">${text}</div></div>`;
let attachmentsHTML = '';
const inlineDatas = (parts || []).filter(p => p.inlineData);
if (inlineDatas.length) {
attachmentsHTML = `<div class="chat-attachments">${inlineDatas.map(p => `<img src="data:${p.inlineData.mimeType};base64,${p.inlineData.data}" class="chat-attachment-img clickable-image">`).join('')}</div>`;
}
msg.innerHTML = `
<div class="message-actions">
<button class="action-btn message-copy-btn" title="Copy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
<button class="action-btn message-branch-btn" title="Branch"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg></button>
<button class="action-btn message-regenerate-btn" title="Regenerate"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg></button>
<button class="action-btn message-delete-btn" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
</div>
${contentHTML}${attachmentsHTML}
${type === 'ai' ? '<div class="message-timer"></div>' : ''}`;
chatContainer.appendChild(msg);
if (!isUser) {
const answer = msg.querySelector('.answer-content');
if (answer) highlightContainer(answer, true);
const think = msg.querySelector('.thinking-content');
if (think) {
highlightContainer(think, true);
const det = msg.querySelector('.thinking-details');
if (det) det.addEventListener('toggle', () => { if (det.open) highlightContainer(think, true); });
}
}
chatContainer.scrollTop = chatContainer.scrollHeight;
return msg;
}
function escapeHTML(str) { return typeof str === 'string' ? str.replace(/[&<>'"]/g, t => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[t] || t)) : ''; }
function startNewChat() {
currentChatId = null; localStorage.removeItem('active_chat_id'); chatContainer.innerHTML = '';
pendingEnvId = '';
attachedFiles = []; renderAttachments(); document.querySelectorAll('.history-item').forEach(i => i.classList.remove('active'));
closeMobilePanels(); adjustInputHeight();
}
const HISTORY_ORDER_KEY = 'chat_history_order';
function loadHistoryOrder() {
try {
const parsed = JSON.parse(localStorage.getItem(HISTORY_ORDER_KEY) || '[]');
return Array.isArray(parsed) ? parsed : [];
} catch (e) { return []; }
}
function saveHistoryOrderFromDom() {
const ids = Array.from(historyList.querySelectorAll('.history-item')).map(el => el.dataset.id);
localStorage.setItem(HISTORY_ORDER_KEY, JSON.stringify(ids));
}
async function loadHistory() {
const prevScrollTop = historyList.scrollTop;
const chats = await getAllChats();
const savedOrder = loadHistoryOrder();
if (savedOrder.length) {
const rank = new Map(savedOrder.map((id, idx) => [id, idx]));
const ordered = [];
const fresh = [];
for (const c of chats) {
if (rank.has(c.id)) ordered.push(c);
else fresh.push(c);
}
ordered.sort((a, b) => rank.get(a.id) - rank.get(b.id));
chats.length = 0;
chats.push(...fresh, ...ordered);
}
historyList.innerHTML = chats.map(chat => {
const hasEnv = Boolean(chat.agentEnvId || (chat.messages || []).some(m => m && m.agentEnvId));
const hasSession = Boolean(chat.agentInteractionId || (chat.messages || []).some(m => m && m.agentInteractionId));
let agBadge = '';
if (hasEnv || hasSession) {
let isActive = false;
let badgeTitle = 'Antigravity';
if (hasSession) {
const sid = chat.agentInteractionId || (chat.messages || []).slice().reverse().find(m => m && m.agentInteractionId)?.agentInteractionId || '';
const lastAt = getSandboxSessionActivity(sid) || Number(chat.createdAt) || 0;
isActive = Boolean(lastAt && (Date.now() - lastAt) < SESSION_TTL_MS);
badgeTitle = isActive ? 'Antigravity (session active)' : 'Antigravity (session expired)';
} else if (hasEnv) {
const eid = chat.agentEnvId || (chat.messages || []).slice().reverse().find(m => m && m.agentEnvId)?.agentEnvId || '';
const lastAt = getSandboxLastActivity(eid) || Number(chat.createdAt) || 0;
isActive = Boolean(lastAt && (Date.now() - lastAt) < SANDBOX_TTL_MS);
badgeTitle = isActive ? 'Antigravity (sandbox active)' : 'Antigravity (sandbox expired)';
}
agBadge = `<span class="history-ag-badge ${isActive ? 'active' : ''}" title="${escapeHTML(badgeTitle)}">AG</span>`;
}
return `
<div class="history-item ${chat.id === currentChatId ? 'active' : ''}" data-id="${chat.id}" draggable="true">
${agBadge}<div class="history-item-text" title="${escapeHTML(chat.title)}">${escapeHTML(chat.title)}</div>
<button class="history-item-delete" title="Delete chat"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
</div>`;
}).join('');
historyList.scrollTop = prevScrollTop;
}
historyList.onclick = (e) => {
if (e.target.closest('.history-rename-input')) return;
const delBtn = e.target.closest('.history-item-delete');
const item = e.target.closest('.history-item');
if (!item) return;
const id = item.dataset.id;
if (delBtn) { e.stopPropagation(); deleteChat(id); } else { restoreChat(id); }
};
historyList.oncontextmenu = (e) => {
const item = e.target.closest('.history-item');
if (!item || e.target.closest('.history-item-delete')) return;
e.preventDefault();
if (item.querySelector('.history-rename-input')) return;
const textEl = item.querySelector('.history-item-text');
if (!textEl) return;
const id = item.dataset.id;
const oldTitle = textEl.textContent || '';
const input = document.createElement('input');
input.type = 'text';
input.className = 'history-rename-input';
input.value = oldTitle;
item.draggable = false;
textEl.replaceWith(input);
input.focus();
input.select();
let done = false;
const finish = async (save) => {
if (done) return;
done = true;
const newTitle = input.value.trim();
if (save && newTitle && newTitle !== oldTitle) {
const chat = await getChat(id);
if (chat) {
chat.title = newTitle;
await saveChat(chat);
}
}
await loadHistory();
};
input.onkeydown = (ev) => {
if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
};
input.onblur = () => finish(true);
};
let draggedHistoryItem = null;
const clearHistoryDropMarkers = () => {
historyList.querySelectorAll('.history-item').forEach(el => {
el.classList.remove('drag-over-above', 'drag-over-below');
});
};
historyList.ondragstart = (e) => {
const item = e.target.closest('.history-item');
if (!item || item.querySelector('.history-rename-input')) { e.preventDefault(); return; }
draggedHistoryItem = item;
item.classList.add('dragging');
e.dataTransfer.effectAllowed = 'move';
e.dataTransfer.setData('text/plain', item.dataset.id);
};
historyList.ondragover = (e) => {
if (!draggedHistoryItem) return;
e.preventDefault();
e.dataTransfer.dropEffect = 'move';
const target = e.target.closest('.history-item');
clearHistoryDropMarkers();
if (!target || target === draggedHistoryItem) return;
const rect = target.getBoundingClientRect();
if (e.clientY < rect.top + rect.height / 2) target.classList.add('drag-over-above');
else target.classList.add('drag-over-below');
};
historyList.ondragleave = (e) => {
if (!historyList.contains(e.relatedTarget)) clearHistoryDropMarkers();
};
historyList.ondrop = (e) => {
if (!draggedHistoryItem) return;
e.preventDefault();
const target = e.target.closest('.history-item');
const putAbove = target && target.classList.contains('drag-over-above');
clearHistoryDropMarkers();
if (target && target !== draggedHistoryItem) {
if (putAbove) historyList.insertBefore(draggedHistoryItem, target);
else historyList.insertBefore(draggedHistoryItem, target.nextSibling);
saveHistoryOrderFromDom();
}
};
historyList.ondragend = () => {
clearHistoryDropMarkers();
if (draggedHistoryItem) draggedHistoryItem.classList.remove('dragging');
draggedHistoryItem = null;
};
async function restoreChat(chatId) {
const chat = await getChat(chatId);
if (!chat) return;
currentChatId = chatId; localStorage.setItem('active_chat_id', chatId); chatContainer.innerHTML = '';
pendingEnvId = '';
chat.messages.forEach(msg => {
const isUser = msg.role === 'user';
appendMessage(isUser ? msg.displayText : renderMarkdown(msg.displayText || ''), isUser ? 'user' : 'ai', msg.id, msg.parts, msg.thoughtText || "");
});
document.querySelectorAll('.history-item').forEach(i => i.classList.toggle('active', i.dataset.id === chatId));
window.__lastAgentEnvId = chat.agentEnvId || '';
chatContainer.scrollTop = chatContainer.scrollHeight; closeMobilePanels(); adjustInputHeight();
const last = chat.messages[chat.messages.length - 1];
if (last && last.role === 'model' && last.agentInteractionId && last.agentStatus !== 'completed') {
resumeAgentRun(chat.id, last.agentInteractionId);
}
}
function collectChatAgentIds(chat) {
const envIds = new Set();
const interactionIds = new Set();
if (!chat) return { envIds, interactionIds };
if (chat.agentEnvId) envIds.add(chat.agentEnvId);
if (chat.agentInteractionId) interactionIds.add(chat.agentInteractionId);
for (const m of (chat.messages || [])) {
if (!m) continue;
if (m.agentEnvId) envIds.add(m.agentEnvId);
if (m.agentInteractionId) interactionIds.add(m.agentInteractionId);
}
return { envIds, interactionIds };
}
async function deleteChat(chatId) {
const chatToDelete = await getChat(chatId);
const allChats = await getAllChats();
await deleteChatFromDB(chatId);
if (currentChatId === chatId) startNewChat();
await loadHistory();
// Reference-count sandbox/session IDs so branched chats sharing them remain intact
const target = collectChatAgentIds(chatToDelete);
if (!target.envIds.size && !target.interactionIds.size) return;
const usedEnvIds = new Set();
const usedInteractionIds = new Set();
for (const c of allChats) {
if (!c || c.id === chatId) continue;
const ids = collectChatAgentIds(c);
ids.envIds.forEach(id => usedEnvIds.add(id));
ids.interactionIds.forEach(id => usedInteractionIds.add(id));
}
const api = getGeminiApi();
if (!api || !api.key) return;
for (const envId of target.envIds) {
if (usedEnvIds.has(envId)) continue;
clearSandboxActivity(envId);
proxyFetch({ url: `${ENVIRONMENTS_URL}/${encodeURIComponent(envId)}`, method: 'DELETE', headers: { 'x-goog-api-key': api.key } }).catch(() => {});
}
for (const interactionId of target.interactionIds) {
if (usedInteractionIds.has(interactionId)) continue;
clearSandboxSession(interactionId);
proxyFetch({ url: `${INTERACTIONS_URL}/${encodeURIComponent(interactionId)}`, method: 'DELETE', headers: { 'x-goog-api-key': api.key } }).catch(() => {});
}
}
async function deleteMessage(msgId) {
if (!currentChatId) return;
const chat = await getChat(currentChatId);
if (chat) {
chat.messages = chat.messages.filter(msg => msg.id !== msgId);
applyAgentState(chat);
await saveChat(chat);
chatContainer.querySelector(`[data-id="${msgId}"]`)?.remove();
}
}
async function regenerateFromMessage(msgId) {
if (!currentChatId) return;
const chat = await getChat(currentChatId);
if (!chat) return;
const clickIdx = chat.messages.findIndex(m => m.id === msgId);
if (clickIdx === -1) return;
clearAllTimers();
const clickedMsg = chat.messages[clickIdx];
let keepCount = clickIdx + 1;
if (clickedMsg.role === 'model') {
const userIdx = chat.messages.slice(0, clickIdx).findLastIndex(m => m.role === 'user');
if (userIdx === -1) return;
keepCount = userIdx + 1;
}
chat.messages = chat.messages.slice(0, keepCount);
applyAgentState(chat);
await saveChat(chat);
chatContainer.innerHTML = '';
chat.messages.forEach(msg => appendMessage(msg.role === 'user' ? msg.displayText : renderMarkdown(msg.displayText || ''), msg.role === 'user' ? 'user' : 'ai', msg.id, msg.parts, msg.thoughtText || ""));
const aiMsgId = Date.now().toString();
const aiMessageElement = appendMessage('', 'ai', aiMsgId);
await requestAIResponse(currentChatId, selectedModel, aiMsgId, aiMessageElement, isSearchEnabled);
}
async function branchFromMessage(msgId) {
if (!currentChatId) return;
const chat = await getChat(currentChatId);
if (!chat) return;
const clickIdx = chat.messages.findIndex(m => m.id === msgId);
if (clickIdx === -1) return;
const newChatId = Date.now().toString();
const baseTitle = chat.title.replace(/\s\([^)]+\)$/, '');
const kept = chat.messages.slice(0, clickIdx + 1);
const state = agentStateFromMessages(kept);
await saveChat({ id: newChatId, title: baseTitle + ' (Branch)', createdAt: Date.now(), messages: kept, agentInteractionId: state.agentInteractionId, agentEnvId: state.agentEnvId, agentStatus: state.agentStatus });
await loadHistory(); await restoreChat(newChatId);
}
function updateHeaderButtonHighlights() {
mobileMenuBtn.classList.toggle('active', sidebar.classList.contains('open'));
mobileSettingsBtn.classList.toggle('active', !rightPanel.classList.contains('closed'));
}
function setRightPanelClosed(isClosed) {
rightPanel.classList.toggle('closed', isClosed);
localStorage.setItem('right_panel_closed', isClosed ? 'true' : 'false');
updateHeaderButtonHighlights();
}
mobileMenuBtn.onclick = () => { sidebar.classList.toggle('open'); mobileOverlay.classList.toggle('active', sidebar.classList.contains('open')); updateHeaderButtonHighlights(); };
mobileSettingsBtn.onclick = () => setRightPanelClosed(!rightPanel.classList.contains('closed'));
mobileOverlay.onclick = closeMobilePanels;
function closeMobilePanels() { sidebar.classList.remove('open'); mobileOverlay.classList.remove('active'); updateHeaderButtonHighlights(); }
newChatBtn.onclick = startNewChat;
sendBtn.onclick = () => isGenerating ? stopGeneration() : sendMessage();
promptInput.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!isGenerating) sendMessage(); } };
searchBtn.onclick = () => {
if (searchBtn.disabled) return;
isSearchEnabled = !isSearchEnabled;
updateSearchButton();
};
thinkingLevelBtn.onclick = (e) => { e.stopPropagation(); thinkingLevelMenu.classList.toggle('show'); };
const rateLimitsOverlay = document.getElementById('rateLimitsOverlay');
const rateLimitsCloseBtn = document.getElementById('rateLimitsCloseBtn');
if (rateLimitsOverlay) {
thinkingLevelBtn.addEventListener('contextmenu', (e) => {
e.preventDefault();
e.stopPropagation();
thinkingLevelMenu.classList.remove('show');
rateLimitsOverlay.hidden = false;
});
if (rateLimitsCloseBtn) rateLimitsCloseBtn.onclick = () => { rateLimitsOverlay.hidden = true; };
rateLimitsOverlay.onclick = (e) => { if (e.target === rateLimitsOverlay) rateLimitsOverlay.hidden = true; };
document.addEventListener('keydown', (e) => {
if (e.key === 'Escape' && !rateLimitsOverlay.hidden) rateLimitsOverlay.hidden = true;
});
}
thinkingLevelMenu.onclick = (e) => {
const item = e.target.closest('.thinking-level-item');
if (!item) return;
e.stopPropagation();
thinkingLevel = item.dataset.level;
localStorage.setItem('thinking_level', thinkingLevel);
updateThinkingLevelUi();
thinkingLevelMenu.classList.remove('show');
};
document.addEventListener('click', () => thinkingLevelMenu.classList.remove('show'));
if (proxyGroup) {
const proxyRadios = proxyGroup.querySelectorAll('input[name="proxyMode"]');
proxyRadios.forEach(r => {
r.checked = r.value === proxyMode;
r.onchange = () => {
if (!r.checked) return;
proxyMode = r.value;
useNetlifyProxy = proxyMode === 'netlify';
localStorage.setItem('proxy_mode', proxyMode);
localStorage.setItem('use_netlify_proxy', useNetlifyProxy ? 'true' : 'false');
};
});
}
viaWorkerToggle.onchange = () => {
ovhViaWorker = viaWorkerToggle.checked;
localStorage.setItem('ovh_via_worker', ovhViaWorker ? 'true' : 'false');
};
systemPromptToggle.checked = systemPromptEnabled;
systemPromptToggle.onchange = () => {
systemPromptEnabled = systemPromptToggle.checked;
localStorage.setItem('system_prompt', systemPromptEnabled ? 'true' : 'false');
};
systemPromptBtn.onclick = openSystemPrompt;
envUploadBtn.onclick = () => { openEnvUpload(); };
envArchiveBtn.onclick = () => { downloadEnvArchive(); };
spOverlay.addEventListener('pointerdown', (e) => { if (e.target !== spTextarea) closeSystemPrompt(); });
envUploadOverlay.addEventListener('pointerdown', (e) => { if (e.target === envUploadOverlay) closeEnvUpload(); });
envUploadOverlay.addEventListener('dragenter', (e) => {
e.preventDefault(); e.stopPropagation();
envUploadOverlay.classList.add('dragover');
});
envUploadOverlay.addEventListener('dragover', (e) => {
e.preventDefault(); e.stopPropagation();
if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
envUploadOverlay.classList.add('dragover');
});
envUploadOverlay.addEventListener('dragleave', (e) => {
e.preventDefault(); e.stopPropagation();
if (e.target === envUploadOverlay) envUploadOverlay.classList.remove('dragover');
});
envUploadOverlay.addEventListener('drop', (e) => {
e.preventDefault(); e.stopPropagation();
envUploadOverlay.classList.remove('dragover');
const entries = dropEntries(e.dataTransfer);
const plain = Array.from(e.dataTransfer.files || []);
handleUploadDrop(entries, plain);
});
document.addEventListener('keydown', (e) => {
if (e.key !== 'Escape') return;
if (agentSettingsOverlay && !agentSettingsOverlay.hidden) { e.stopPropagation(); closeAgentSettings(); return; }
if (!spOverlay.hidden) { e.stopPropagation(); closeSystemPrompt(); return; }
if (!envUploadOverlay.hidden) { e.stopPropagation(); closeEnvUpload(); }
}, true);
/* ---------- Agent Mode UI & Settings Modal ---------- */
const agentModeBtn = document.getElementById('agentModeBtn');
const agentSettingsBtn = document.getElementById('agentSettingsBtn');
const agentSettingsOverlay = document.getElementById('agentSettingsOverlay');
const agentSettingsBody = document.getElementById('agentSettingsBody');
const agentSettingsCount = document.getElementById('agentSettingsCount');
const agentBridgeStatus = document.getElementById('agentBridgeStatus');
const agentSelectAllBtn = document.getElementById('agentSelectAllBtn');
const agentDeselectAllBtn = document.getElementById('agentDeselectAllBtn');
const agentSettingsCloseBtn = document.getElementById('agentSettingsCloseBtn');
function updateAgentModeUi() {
const on = AgentRuntime.isAgentModeEnabled();
if (agentModeBtn) {
agentModeBtn.classList.toggle('active', on);
agentModeBtn.title = on ? 'Agent Mode (Enabled)' : 'Agent Mode (Off)';
}
if (agentSettingsBtn) agentSettingsBtn.hidden = !on;
document.querySelectorAll('.model-option').forEach(opt => {
opt.classList.toggle('active', !on && typeof selectedModel !== 'undefined' && opt.getAttribute('data-value') === selectedModel);
});
}
function renderAgentSettings() {
if (!agentSettingsBody) return;
const selected = new Set(AgentRuntime.getAgentSelectedModels());
const allSearch = Array.isArray(AgentRuntime.ALL_SEARCH_PROVIDERS) ? AgentRuntime.ALL_SEARCH_PROVIDERS : ['you', 'firecrawl', 'tavily'];
const enabledSearch = new Set(AgentRuntime.getAgentSearchProviders());
const order = AgentRuntime.getAgentModelOrder();
const byId = new Map(AVAILABLE_MODELS.map(m => [m.id, m]));
const sections = [
{ key: 'smart', title: 'Smart — Decompilation, Rebuilding & Complex Tasks', toggleLabel: 'Toggle Smart', ids: order.smart },
{ key: 'fast', title: 'Fast — General & Light Tasks', toggleLabel: 'Toggle Fast', ids: order.fast },
{ key: 'other', title: 'Other Models', toggleLabel: 'Toggle Other', ids: order.other }
];
let html = '';
sections.forEach(sec => {
const models = sec.ids.map(id => byId.get(id)).filter(Boolean);
if (sec.key === 'other' && models.length === 0) return;
html += `<div class="agent-provider-group" data-group="${sec.key}">
<div class="agent-provider-header">
<span>${escapeHTML(sec.title)}</span>
<button type="button" class="agent-mini-btn agent-group-toggle" data-group="${sec.key}">${escapeHTML(sec.toggleLabel)}</button>
</div>
<div class="agent-model-list" data-group="${sec.key}">`;
models.forEach((m, idx) => {
const checked = selected.has(m.id) ? 'checked' : '';
const isKeyless = !!API_TYPES[m.api]?.keyless;
const hasKey = isKeyless || savedApis.some(a => (a.type || 'gemini') === m.api && hasUsableApi(a));
let statusBadge = hasKey
? `<span class="agent-badge ok">${isKeyless ? 'Keyless' : 'API OK'}</span>`
: `<span class="agent-badge nokey">No Key</span>`;
const providerLabel = API_TYPES[m.api]?.label || m.api.toUpperCase();
const providerBadge = (m.name && m.name.includes('(')) ? '' : `<span class="agent-badge">${escapeHTML(providerLabel)}</span>`;
const tags = `${m.vision ? '<span class="agent-badge">Vision</span>' : ''}${m.search ? '<span class="agent-badge">Search</span>' : ''}${m.agent ? '<span class="agent-badge">Antigravity</span>' : ''}`;
const inputCap = globalThis.DSHTokenMeter?.getModelProfile(m.id)?.maxInputTokens;
const displayName = inputCap ? `${m.name} (${inputCap} input)` : m.name;
html += `<div class="agent-model-row" data-model-id="${escapeHTML(m.id)}">
<span class="agent-drag-handle" title="Drag to reorder">⋮⋮</span>
<span class="agent-model-rank">${idx + 1}.</span>
<input type="checkbox" class="agent-model-chk" value="${escapeHTML(m.id)}" ${checked}>
<span class="agent-model-label" title="${escapeHTML(m.id)}">${escapeHTML(displayName)}</span>
<span class="agent-model-badges">${tags}${providerBadge}${statusBadge}</span>
</div>`;
});
html += `</div></div>`;
});
html += `<div class="agent-provider-group" data-api="web-search">
<div class="agent-provider-header">
<span>Web Search Providers <span style="font-weight:400;text-transform:none;color:#8ab4f8;">(round-robin)</span></span>
<button type="button" class="agent-mini-btn agent-search-group-toggle">Toggle Search</button>
</div>`;
allSearch.forEach(p => {
const label = API_TYPES[p]?.label || p.toUpperCase();
const checked = enabledSearch.has(p) ? 'checked' : '';
const hasKey = savedApis.some(a => a.type === p && hasUsableApi(a));
const statusBadge = hasKey
? '<span class="agent-badge ok">API OK</span>'
: '<span class="agent-badge nokey">No Key</span>';
html += `<label class="agent-model-row">
<input type="checkbox" class="agent-search-chk" value="${escapeHTML(p)}" ${checked}>
<span class="agent-model-label" title="${escapeHTML(p)}">${escapeHTML(label)}</span>
<span class="agent-model-badges"><span class="agent-badge">Search API</span>${statusBadge}</span>
</label>`;
});
html += `</div>`;
{
const br = DSHBridge.getSharedBridge();
html += `<div class="agent-provider-group" data-api="pc-bridge">
<div class="agent-provider-header">
<span>PC Bridge <span style="font-weight:400;text-transform:none;color:#8ab4f8;">(Auto · Windows Tray)</span></span>
</div>
<div id="bridgeInlineStatus" style="font-size:11px;color:#9aa0a6;padding:6px 4px;">${br.connected ? `Connected (${br.extensionDetected ? 'Extension' : 'Direct'}): ${escapeHTML(br.info?.workspaceRoot || '')}` : 'Checking WibecoderBridge.exe…'}</div>
</div>`;
}
agentSettingsBody.innerHTML = html;
if (agentSettingsCount) agentSettingsCount.textContent = `${selected.size} of ${AVAILABLE_MODELS.length} models selected`;
if (agentBridgeStatus) {
const br = DSHBridge.getSharedBridge();
agentBridgeStatus.textContent = br?.connected
? `PC Bridge: Connected${br.extensionDetected ? ' (Ext)' : ''}`
: 'Agent Mode: DeepSeek Harness';
}
{
const br = DSHBridge.getSharedBridge();
const stEl = document.getElementById('bridgeInlineStatus');
br.checkConnection().then(res => {
if (res.ok) {
if (stEl) stEl.textContent = `Connected (${res.viaExtension ? 'Extension' : 'Direct'}): ${res.info?.workspaceRoot || ''}`;
if (agentBridgeStatus) agentBridgeStatus.textContent = `PC Bridge: Connected${res.viaExtension ? ' (Ext)' : ''}`;
} else {
if (stEl) stEl.textContent = 'Not connected';
if (agentBridgeStatus) agentBridgeStatus.textContent = 'Agent Mode: DeepSeek Harness';
}
});
}
}
function syncAgentSelectedFromDom() {
if (!agentSettingsBody) return;
const checkedIds = Array.from(agentSettingsBody.querySelectorAll('.agent-model-chk:checked')).map(el => el.value);
AgentRuntime.setAgentSelectedModels(checkedIds);
if (agentSettingsCount) agentSettingsCount.textContent = `${checkedIds.length} of ${AVAILABLE_MODELS.length} models selected`;
}
function syncAgentOrderFromDom() {
if (!agentSettingsBody) return;
const nextOrder = { smart: [], fast: [], other: [] };
agentSettingsBody.querySelectorAll('.agent-model-list[data-group]').forEach(list => {
const group = list.getAttribute('data-group');
const rows = Array.from(list.querySelectorAll('.agent-model-row[data-model-id]'));
rows.forEach((row, idx) => {
const rankEl = row.querySelector('.agent-model-rank');
if (rankEl) rankEl.textContent = `${idx + 1}.`;
});
if (group && Object.prototype.hasOwnProperty.call(nextOrder, group)) {
nextOrder[group] = rows.map(r => r.getAttribute('data-model-id')).filter(Boolean);
}
});
AgentRuntime.setAgentModelOrder(nextOrder);
}
let agentDrag = null;
let suppressAgentRowClick = false;
function findTargetAgentList(clientX, clientY) {
if (!agentSettingsBody) return null;
const lists = Array.from(agentSettingsBody.querySelectorAll('.agent-model-list[data-group]'));
for (const list of lists) {
const r = list.getBoundingClientRect();
if (clientY >= r.top && clientY <= r.bottom) return list;
}
let nearest = null;
let bestDist = Infinity;
for (const list of lists) {
const r = list.getBoundingClientRect();
const dist = clientY < r.top ? (r.top - clientY) : (clientY - r.bottom);
if (dist < bestDist) { bestDist = dist; nearest = list; }
}
return nearest;
}
function positionDraggedAgentRow(clientX, clientY) {
if (!agentDrag) return;
const row = agentDrag.row;
const targetList = findTargetAgentList(clientX, clientY);
if (!targetList) return;
const others = Array.from(targetList.querySelectorAll('.agent-model-row[data-model-id]')).filter(el => el !== row);
let beforeEl = null;
for (const el of others) {
const r = el.getBoundingClientRect();
if (clientY < r.top + r.height / 2) { beforeEl = el; break; }
}
if (beforeEl) {
if (row.parentElement !== targetList || row.nextElementSibling !== beforeEl) {
targetList.insertBefore(row, beforeEl);
}
} else if (others.length) {
const last = others[others.length - 1];
if (row.parentElement !== targetList || last.nextElementSibling !== row) {
targetList.appendChild(row);
}
} else if (row.parentElement !== targetList) {
targetList.appendChild(row);
}
}
function agentDragAutoScroll() {
if (!agentDrag || !agentDrag.active || !agentSettingsBody) return;
const rect = agentSettingsBody.getBoundingClientRect();
const y = agentDrag.lastY;
const edge = 44;
let delta = 0;
if (y < rect.top + edge) delta = -Math.min(16, Math.ceil((rect.top + edge - y) / 3));
else if (y > rect.bottom - edge) delta = Math.min(16, Math.ceil((y - (rect.bottom - edge)) / 3));
if (delta !== 0) {
const before = agentSettingsBody.scrollTop;
agentSettingsBody.scrollTop += delta;
if (agentSettingsBody.scrollTop !== before) positionDraggedAgentRow(agentDrag.lastX, y);
}
agentDrag.raf = requestAnimationFrame(agentDragAutoScroll);
}
function beginAgentDrag(clientX, clientY) {
if (!agentDrag || agentDrag.active) return;
agentDrag.active = true;
agentDrag.lastX = clientX;
agentDrag.lastY = clientY;
agentDrag.row.classList.add('dragging');
if (agentSettingsBody) {
agentSettingsBody.classList.add('reordering');
try { agentSettingsBody.setPointerCapture(agentDrag.pointerId); } catch (e) {}
}
agentDrag.raf = requestAnimationFrame(agentDragAutoScroll);
}
function endAgentDrag(e) {
if (!agentDrag || (e && e.pointerId !== agentDrag.pointerId)) return;
const drag = agentDrag;
agentDrag = null;
if (drag.holdTimer) clearTimeout(drag.holdTimer);
if (drag.raf) cancelAnimationFrame(drag.raf);
drag.row.classList.remove('dragging');
if (agentSettingsBody) {
agentSettingsBody.classList.remove('reordering');
try { agentSettingsBody.releasePointerCapture(drag.pointerId); } catch (err) {}
}
if (drag.active) {
suppressAgentRowClick = true;
syncAgentOrderFromDom();
}
}
function openAgentSettings() {
renderAgentSettings();
if (agentSettingsOverlay) agentSettingsOverlay.hidden = false;
}
function closeAgentSettings() {
if (agentDrag) endAgentDrag();
if (agentSettingsOverlay) agentSettingsOverlay.hidden = true;
}
if (agentModeBtn) {
agentModeBtn.onclick = () => {
const next = !AgentRuntime.isAgentModeEnabled();
AgentRuntime.setAgentModeEnabled(next);
updateAgentModeUi();
};
}
if (agentSettingsBtn) agentSettingsBtn.onclick = openAgentSettings;
if (agentSettingsCloseBtn) agentSettingsCloseBtn.onclick = closeAgentSettings;
if (agentSettingsOverlay) agentSettingsOverlay.addEventListener('pointerdown', (e) => { if (e.target === agentSettingsOverlay) closeAgentSettings(); });
if (agentSettingsBody) {
agentSettingsBody.addEventListener('pointerdown', (e) => {
if (e.target.closest('input, button')) return;
const row = e.target.closest('.agent-model-row[data-model-id]');
if (!row) return;
if (e.pointerType === 'mouse' && e.button !== 0) return;
if (agentDrag) endAgentDrag();
suppressAgentRowClick = false;
const isTouch = e.pointerType !== 'mouse';
const isHandle = !!e.target.closest('.agent-drag-handle');
agentDrag = {
row,
pointerId: e.pointerId,
startX: e.clientX,
startY: e.clientY,
lastX: e.clientX,
lastY: e.clientY,
active: false,
raf: 0,
holdTimer: 0,
isTouch
};
if (isTouch) {
if (isHandle) {
e.preventDefault();
beginAgentDrag(e.clientX, e.clientY);
} else {
agentDrag.holdTimer = setTimeout(() => {
if (agentDrag) beginAgentDrag(agentDrag.lastX, agentDrag.lastY);
}, 260);
}
} else {
e.preventDefault();
}
});
agentSettingsBody.addEventListener('pointermove', (e) => {
if (!agentDrag || e.pointerId !== agentDrag.pointerId) return;
agentDrag.lastX = e.clientX;
agentDrag.lastY = e.clientY;
if (!agentDrag.active) {
const dx = e.clientX - agentDrag.startX;
const dy = e.clientY - agentDrag.startY;
if (agentDrag.isTouch) {
if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
clearTimeout(agentDrag.holdTimer);
agentDrag = null;
}
return;
}
if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
beginAgentDrag(e.clientX, e.clientY);
}
e.preventDefault();
positionDraggedAgentRow(e.clientX, e.clientY);
});
agentSettingsBody.addEventListener('touchmove', (e) => {
if (agentDrag && agentDrag.active) e.preventDefault();
}, { passive: false });
agentSettingsBody.addEventListener('contextmenu', (e) => {
if (agentDrag) e.preventDefault();
});
agentSettingsBody.addEventListener('pointerup', endAgentDrag);
agentSettingsBody.addEventListener('pointercancel', endAgentDrag);
agentSettingsBody.addEventListener('change', (e) => {
if (e.target.classList.contains('agent-search-chk')) {
const checkedSearch = Array.from(agentSettingsBody.querySelectorAll('.agent-search-chk:checked')).map(el => el.value);
AgentRuntime.setAgentSearchProviders(checkedSearch);
return;
}
if (!e.target.classList.contains('agent-model-chk')) return;
syncAgentSelectedFromDom();
});
agentSettingsBody.addEventListener('click', (e) => {
if (suppressAgentRowClick) {
suppressAgentRowClick = false;
e.preventDefault();
return;
}
const searchBtnToggle = e.target.closest('.agent-search-group-toggle');
if (searchBtnToggle) {
const chks = Array.from(agentSettingsBody.querySelectorAll('.agent-search-chk'));
const allChecked = chks.every(c => c.checked);
chks.forEach(c => { c.checked = !allChecked; });
const checkedSearch = Array.from(agentSettingsBody.querySelectorAll('.agent-search-chk:checked')).map(el => el.value);
AgentRuntime.setAgentSearchProviders(checkedSearch);
return;
}
const btn = e.target.closest('.agent-group-toggle');
if (btn) {
const group = btn.closest('.agent-provider-group');
const chks = Array.from(group.querySelectorAll('.agent-model-chk'));
const allChecked = chks.every(c => c.checked);
chks.forEach(c => { c.checked = !allChecked; });
syncAgentSelectedFromDom();
return;
}
if (e.target.closest('input, button, .agent-drag-handle')) return;
const row = e.target.closest('.agent-model-row[data-model-id]');
if (row) {
const chk = row.querySelector('.agent-model-chk');
if (chk) {
chk.checked = !chk.checked;
syncAgentSelectedFromDom();
}
}
});
}
const agentResetDefaultBtn = document.getElementById('agentResetDefaultBtn');
if (agentResetDefaultBtn) {
agentResetDefaultBtn.onclick = () => {
AgentRuntime.resetAgentSelectedModels();
AgentRuntime.resetAgentModelOrder();
AgentRuntime.resetAgentSearchProviders();
renderAgentSettings();
};
}
if (agentSelectAllBtn) {
agentSelectAllBtn.onclick = () => {
AgentRuntime.setAgentSelectedModels(AVAILABLE_MODELS.map(m => m.id));
AgentRuntime.resetAgentSearchProviders();
renderAgentSettings();
};
}
if (agentDeselectAllBtn) {
agentDeselectAllBtn.onclick = () => {
AgentRuntime.setAgentSelectedModels([]);
renderAgentSettings();
};
}
const handleScrollBtn = (direction) => {
const messages = Array.from(chatContainer.querySelectorAll('.message'));
if (!messages.length) return;
const curScroll = chatContainer.scrollTop;
const target = direction === 'up'
? [...messages].reverse().find(m => m.offsetTop < curScroll - 10)
: messages.find(m => m.offsetTop > curScroll + 10);
chatContainer.scrollTo({ top: target ? target.offsetTop : (direction === 'up' ? 0 : chatContainer.scrollHeight), behavior: 'smooth' });
};
scrollUpBtn.onclick = () => handleScrollBtn('up');
scrollDownBtn.onclick = () => handleScrollBtn('down');
async function initializeApp() {
initModelsAndApi();
updateAgentOptions();
updateAgentModeUi();
updateThinkingLevelUi();
setRightPanelClosed(localStorage.getItem('right_panel_closed') === 'true');
try {
await initDB();
await loadSystemPrompt();
await loadHistory();
const lastChatId = localStorage.getItem('active_chat_id');
if (lastChatId) await restoreChat(lastChatId); else startNewChat();
} catch (err) { startNewChat(); }
updateHeaderButtonHighlights(); adjustInputHeight();
}
initializeApp();
  (function initLmbRmbConsole() {
    const style = document.createElement('style');
    style.textContent = `
      #wibeConsoleOverlay {
        position: fixed; left: 12px; right: 12px; bottom: 12px; height: 42vh; min-height: 220px; max-height: 75vh;
        background: #0d1117; color: #e6edf3; border: 1px solid #30363d; border-radius: 10px;
        box-shadow: 0 12px 40px rgba(0,0,0,0.65); z-index: 99999; display: flex; flex-direction: column;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px;
      }
      #wibeConsoleOverlay[hidden] { display: none !important; }
      #wibeConsoleHeader {
        display: flex; align-items: center; justify-content: space-between; padding: 8px 12px;
        background: #161b22; border-bottom: 1px solid #30363d; border-radius: 10px 10px 0 0; user-select: none;
      }
      #wibeConsoleBody {
        flex: 1; overflow-y: auto; padding: 8px 12px; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
      }
      .wc-log-row { padding: 3px 0; border-bottom: 1px solid rgba(48,54,61,0.4); }
      .wc-log-warn { color: #e3b341; }
      .wc-log-error { color: #f85149; }
      .wc-log-info { color: #8b949e; }
      .wc-btn {
        background: #21262d; color: #c9d1d9; border: 1px solid #30363d; border-radius: 6px;
        padding: 3px 9px; font-size: 11px; cursor: pointer; margin-left: 6px;
      }
      .wc-btn:hover { background: #30363d; }
    `;
    document.head.appendChild(style);
    const panel = document.createElement('div');
    panel.id = 'wibeConsoleOverlay';
    panel.hidden = true;
    panel.innerHTML = `
      <div id="wibeConsoleHeader">
        <span><strong>Wibecoder Console</strong> <span style="color:#8b949e">(LMB + RMB)</span></span>
        <div>
          <button type="button" class="wc-btn" id="wcClearBtn">Clear</button>
          <button type="button" class="wc-btn" id="wcCopyBtn">Copy</button>
        </div>
      </div>
      <div id="wibeConsoleBody"></div>
    `;
    document.body.appendChild(panel);
    const bodyEl = panel.querySelector('#wibeConsoleBody');
    const logs = [];
    function appendLog(level, args) {
      const ts = new Date().toLocaleTimeString();
      const text = Array.from(args).map(a => {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      }).join(' ');
      logs.push({ ts, level, text });
      if (logs.length > 400) logs.shift();
      if (!panel.hidden) renderLogs();
    }
    function renderLogs() {
      if (!bodyEl) return;
      bodyEl.innerHTML = logs.map(l => {
        const cls = l.level === 'error' ? 'wc-log-error' : (l.level === 'warn' ? 'wc-log-warn' : 'wc-log-info');
        const esc = l.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<div class="wc-log-row ${cls}">${l.ts} ${l.level.toUpperCase()} ${esc}</div>`;
      }).join('') || '<div style="color:#8b949e">No console output yet.</div>';
      bodyEl.scrollTop = bodyEl.scrollHeight;
    }
    const origLog = console.log.bind(console);
    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);
    console.log = (...a) => { appendLog('info', a); origLog(...a); };
    console.warn = (...a) => { appendLog('warn', a); origWarn(...a); };
    console.error = (...a) => { appendLog('error', a); origError(...a); };
    window.addEventListener('error', (ev) => {
      appendLog('error', [`UncaughtError ${ev.message || ev.type} (${ev.filename || ''}:${ev.lineno || 0})`]);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      appendLog('error', [`UnhandledRejection ${ev.reason?.message || ev.reason || 'unknown'}`]);
    });
    if (typeof window.fetch === 'function') {
      const origFetch = window.fetch.bind(window);
      window.fetch = async (...args) => {
        try {
          const resp = await origFetch(...args);
          if (resp && resp.status >= 400) {
            const url = (typeof args[0] === 'string' ? args[0] : (args[0]?.url || '')).split('?')[0];
            let detail = '';
            try {
              const raw = await resp.clone().text();
              if (raw) {
                try {
                  const j = JSON.parse(raw);
                  const prov = j.provider ? `${j.provider} ` : '';
                  const errMsg = typeof j.error === 'string' ? j.error : (j.error?.message || j.message || '');
                  detail = `${prov}${errMsg || raw}`.trim();
                } catch {
                  detail = raw.trim();
                }
              }
            } catch {}
            appendLog('error', [`HTTP ${resp.status} ${url}${detail ? ': ' + detail : ''}`]);
          }
          return resp;
        } catch (err) {
          const url = (typeof args[0] === 'string' ? args[0] : (args[0]?.url || '')).split('?')[0];
          appendLog('error', [`FetchError ${url}: ${err?.message || err}`]);
          throw err;
        }
      };
    }
    window.toggleWibeConsole = function () {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) renderLogs();
    };
    panel.querySelector('#wcClearBtn').onclick = () => {
      logs.length = 0;
      if (typeof AgentLogger !== 'undefined' && AgentLogger.clear) AgentLogger.clear();
      renderLogs();
    };
    panel.querySelector('#wcCopyBtn').onclick = async () => {
      const txt = logs.map(l => `${l.ts} ${l.level.toUpperCase()} ${l.text}`).join('\n');
      try { await navigator.clipboard.writeText(txt); } catch (e) {}
    };
    let leftDown = false;
    let rightDown = false;
    let suppressNextContextMenu = false;
    let lastChordAt = 0;
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) leftDown = true;
      if (e.button === 2) rightDown = true;
      if ((leftDown && rightDown) || (e.buttons & 3) === 3) {
        const now = Date.now();
        suppressNextContextMenu = true;
        if (now - lastChordAt > 220) {
          lastChordAt = now;
          e.preventDefault();
          e.stopPropagation();
          window.toggleWibeConsole();
        }
      }
    }, true);
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) leftDown = false;
      if (e.button === 2) rightDown = false;
      if (e.buttons === 0) { leftDown = false; rightDown = false; }
    }, true);
    window.addEventListener('contextmenu', (e) => {
      if (suppressNextContextMenu) {
        suppressNextContextMenu = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    window.addEventListener('blur', () => {
      leftDown = false;
      rightDown = false;
    });
  })();
