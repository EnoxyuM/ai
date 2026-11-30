const AVAILABLE_MODELS = [
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', api: 'gemini' },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', api: 'gemini' },
    { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', api: 'gemini' },
    { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', api: 'gemini' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', api: 'gemini' },
    { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', api: 'gemini' },
    { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash', api: 'gemini' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', api: 'gemini' },
    { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite', api: 'gemini' },
    { id: 'gemini-robotics-er-2-preview', name: 'Gemini Robotics ER 2 Preview', api: 'gemini' },
    { id: 'gemma-4-31b-it', name: 'Gemma 4 31B', api: 'gemini' },
    { id: 'gemma-4-26b-a4b-it', name: 'Gemma 4 26B', api: 'gemini' },
    { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Groq)', api: 'grok' },
    { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)', api: 'grok' },
    { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (Groq)', api: 'grok' },
    { id: 'baidu/ernie-5.5-flash-preview:free', name: 'ERNIE 5.5 Flash Preview (OpenRouter)', api: 'openrouter' },
    { id: 'liquid/lfm-3-1.7b:free', name: 'LFM 3 1.7B (OpenRouter)', api: 'openrouter' },
    { id: 'particle-ai/particle-1:free', name: 'Particle 1 (OpenRouter)', api: 'openrouter' },
    { id: 'recursive/flint-v1.0:free', name: 'Flint v1.0 (OpenRouter)', api: 'openrouter' },
    { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL (OpenRouter)', api: 'openrouter' },
    { id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (OpenRouter)', api: 'openrouter' },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra 550B (OpenRouter)', api: 'openrouter' },
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni 30B (OpenRouter)', api: 'openrouter' },
    { id: 'google/gemma-4-26b-a4b-it:free', name: 'Gemma 4 26B A4B (OpenRouter)', api: 'openrouter' },
    { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B (OpenRouter)', api: 'openrouter' },
    { id: '@cf/openai/gpt-oss-120b', name: 'GPT-OSS 120B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/qwen/qwen3-30b-a3b-fp8', name: 'Qwen3 30B A3B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/meta/llama-4-scout-17b-16e-instruct', name: 'Llama 4 Scout 17B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/mistralai/mistral-small-3.1-24b-instruct', name: 'Mistral Small 3.1 24B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/qwen/qwq-32b', name: 'QwQ 32B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/qwen/qwen2.5-coder-32b-instruct', name: 'Qwen2.5 Coder 32B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b', name: 'DeepSeek R1 Distill Qwen 32B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', name: 'Llama 3.3 70B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/meta/llama-3.2-1b-instruct', name: 'Llama 3.2 1B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/meta/llama-3.2-3b-instruct', name: 'Llama 3.2 3B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/meta/llama-3.1-8b-instruct-fp8', name: 'Llama 3.1 8B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/mistral/mistral-7b-instruct-v0.2-lora', name: 'Mistral 7B v0.2 LoRA (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B A4B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/nvidia/nemotron-3-120b-a12b', name: 'Nemotron 3 120B A12B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/zai-org/glm-4.7-flash', name: 'GLM 4.7 Flash (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/ibm-granite/granite-4.0-h-micro', name: 'Granite 4.0 H Micro (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/aisingapore/gemma-sea-lion-v4-27b-it', name: 'Gemma SEA-LION v4 27B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/openai/gpt-oss-20b', name: 'GPT-OSS 20B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/swiss-ai/apertus-v1.5-8b', name: 'Apertus v1.5 8B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/utter-project/eurollm-9b-it', name: 'EuroLLM 9B (Cloudflare)', api: 'cloudflare' },
    { id: '@cf/qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Cloudflare)', api: 'cloudflare' }
];

const API_TYPES = {
    gemini:      { label: 'Gemini',       placeholder: 'Paste Gemini API key',                     sharePrefix: 'gem' },
    grok:        { label: 'Grok / Groq',  placeholder: 'Grok (xai-...) or Groq (gsk_...) API key', sharePrefix: 'grk' },
    openrouter:  { label: 'OpenRouter',   placeholder: 'Paste OpenRouter API key (sk-or-...)',     sharePrefix: 'opr' },
    cloudflare:  { label: 'Cloudflare',   placeholder: 'Paste Cloudflare API token',               sharePrefix: 'cfw', needsAccountId: true }
};
const API_TYPE_ORDER = ['gemini', 'grok', 'openrouter', 'cloudflare'];

let selectedModel = 'gemini-3.5-flash';
let savedApis = [];
let selectedApiId = null;
let editingApiId = null;
let newApiType = 'gemini';

const SVG_ICONS = {
    share: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
    edit: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
    delete: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`
};

function getRequiredApiTypeForModel(modelId) {
    const entry = AVAILABLE_MODELS.find(m => m.id === modelId);
    if (entry && entry.api) return entry.api;
    return (modelId.startsWith('qwen') || modelId.startsWith('grok')) ? 'grok' : 'gemini';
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
    container.innerHTML = `<div class="right-panel-title">Models</div>` + 
        AVAILABLE_MODELS.map(m => `
            <div class="model-option ${m.id === selectedModel ? 'active' : ''}" data-value="${m.id}">
                <div class="model-option-name">${escapeHTML(m.name)}</div>
            </div>
        `).join('');
}

function selectModel(modelValue) {
    selectedModel = modelValue;
    localStorage.setItem('selectedModel', modelValue);
    document.querySelectorAll('.model-option').forEach(opt => {
        opt.classList.toggle('active', opt.getAttribute('data-value') === modelValue);
    });
    syncApiSelectionWithModel();
}

function loadApisFromStorage() {
    try {
        savedApis = (JSON.parse(localStorage.getItem('saved_apis')) || []).filter(a => API_TYPES[a.type || 'gemini']);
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
    const exists = savedApis.find(item => item.key === trimmedKey);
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
    const selected = selectedApiId ? savedApis.find(a => a.id === selectedApiId) : null;
    if (selected && (selected.type || 'gemini') === requiredType) return selected;
    return savedApis.find(a => (a.type || 'gemini') === requiredType) || selected || savedApis[0] || null;
}

function initEventsAndDelegation() {
    const modelContainer = document.getElementById('modelSelectContainer');
    if (modelContainer) {
        modelContainer.onclick = (e) => {
            const opt = e.target.closest('.model-option');
            if (opt) selectModel(opt.getAttribute('data-value'));
        };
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
                if (savedApis.length === 1 && typeof setRightPanelClosedState === 'function') setRightPanelClosedState(false);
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
                await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}?k=${param}`);
                const shareBtn = item.querySelector('.share');
                shareBtn.style.color = 'var(--accent-color)';
                setTimeout(() => shareBtn.style.color = '', 1500);
            } else if (e.target.closest('.edit')) {
                editingApiId = id;
                newApiType = api.type || 'gemini';
                renderApiManager(true, api.name, api.key, api.accountId || '');
            } else if (e.target.closest('.delete')) {
                savedApis = savedApis.filter(a => a.id !== id);
                if (selectedApiId === id) selectedApiId = savedApis[0]?.id || null;
                saveApisToStorage();
                renderApiManager();
                if (!savedApis.length && typeof setRightPanelClosedState === 'function') setRightPanelClosedState(false);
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
        addCloudflareBtn: 'cloudflare'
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
    const savedModel = localStorage.getItem('selectedModel');
    selectedModel = (savedModel && AVAILABLE_MODELS.some(m => m.id === savedModel)) ? savedModel : AVAILABLE_MODELS[0].id;
    syncApiSelectionWithModel();
    renderModelSelector();
    renderApiManager();
    initEventsAndDelegation();
}
