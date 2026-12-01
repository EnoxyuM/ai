const PROJECTS_DB_NAME = 'aiprojects';
const PROJECTS_DB_VERSION = 2;
const PROJECTS_STORE = 'projects';
const VERSIONS_STORE = 'versions';
const ACTIVE_PROJECT_KEY = 'active_project_id';
const ACTIVE_VERSION_KEY = 'active_version_id';
const MAX_LABEL_SEGMENT = 9;

let projectsDb = null;
let projectsCache = [];
let versionsCache = [];
let activeProjectId = null;
let activeVersionId = null;
let renaming = null;
let previewState = null;

const PROJECT_ICONS = {
    newProject: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/><line x1="12" y1="11.5" x2="12" y2="17.5"/><line x1="9" y1="14.5" x2="15" y2="14.5"/></svg>`,
    newFromBuffer: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    copyToBuffer: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
    play: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3.5 20 12 6 20.5 6 3.5"/></svg>`,
    close: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`
};

// No `sandbox` attribute on purpose: every permission stays available and the
// "allow-scripts + allow-same-origin can escape its sandboxing" warning never fires.
// fullscreen and payment are granted through `allow`, so the legacy
// allowfullscreen / allowpaymentrequest attributes are not set either.
const PREVIEW_ALLOW = [
    'accelerometer *', 'autoplay *', 'bluetooth *', 'camera *', 'clipboard-read *', 'clipboard-write *',
    'display-capture *', 'encrypted-media *', 'fullscreen *', 'geolocation *', 'gyroscope *', 'hid *',
    'idle-detection *', 'local-fonts *', 'magnetometer *', 'microphone *', 'midi *', 'payment *',
    'picture-in-picture *', 'publickey-credentials-get *', 'screen-wake-lock *', 'serial *',
    'speaker-selection *', 'storage-access *', 'usb *', 'web-share *', 'window-management *', 'xr-spatial-tracking *'
].join('; ');

const MIME_TYPES = {
    html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
    js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', jsx: 'text/javascript',
    css: 'text/css', json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    txt: 'text/plain', md: 'text/markdown', xml: 'application/xml', csv: 'text/csv',
    wasm: 'application/wasm', gltf: 'model/gltf+json', glb: 'model/gltf-binary', pdf: 'application/pdf'
};

function fileExt(path) {
    const m = String(path).toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
}

function mimeFor(path) {
    return MIME_TYPES[fileExt(path)] || 'text/plain';
}

function formatProjectName(date = new Date()) {
    const p = (n, len = 2) => String(n).padStart(len, '0');
    return `${p(date.getDate())}.${p(date.getMonth() + 1)}.${date.getFullYear()} `
        + `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())} ${p(date.getMilliseconds(), 3)}`;
}

function openProjectsDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(PROJECTS_DB_NAME, PROJECTS_DB_VERSION);
        req.onerror = e => reject(e);
        req.onsuccess = e => resolve(projectsDb = e.target.result);
        req.onupgradeneeded = e => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains(PROJECTS_STORE)) {
                database.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
            }
            if (!database.objectStoreNames.contains(VERSIONS_STORE)) {
                const store = database.createObjectStore(VERSIONS_STORE, { keyPath: 'id' });
                store.createIndex('projectId', 'projectId', { unique: false });
            }
        };
    });
}

const storeOp = (storeName, mode, cb) => new Promise((resolve, reject) => {
    const tx = projectsDb.transaction(storeName, mode);
    const req = cb(tx.objectStore(storeName));
    req.onsuccess = () => resolve(req.result);
    req.onerror = e => reject(e);
});

const projectsOp = (mode, cb) => storeOp(PROJECTS_STORE, mode, cb);
const versionsOp = (mode, cb) => storeOp(VERSIONS_STORE, mode, cb);

const getAllProjects = () => projectsOp('readonly', s => s.getAll())
    .then(list => (list || []).sort((a, b) => b.createdAt - a.createdAt));
const putProject = project => projectsOp('readwrite', s => s.put(project));
const removeProject = id => projectsOp('readwrite', s => s.delete(id));

const getAllVersions = () => versionsOp('readonly', s => s.getAll())
    .then(list => (list || []).sort((a, b) => a.createdAt - b.createdAt));
const putVersion = version => versionsOp('readwrite', s => s.put(version));
const removeVersion = id => versionsOp('readwrite', s => s.delete(id));

function makeId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function versionsOf(projectId) {
    return versionsCache.filter(v => v.projectId === projectId);
}

function getActiveVersion() {
    return versionsCache.find(v => v.id === activeVersionId) || null;
}

function getActiveProject() {
    return projectsCache.find(p => p.id === activeProjectId) || null;
}

function currentFiles() {
    const version = getActiveVersion();
    if (version) return version.files || {};
    return getActiveProject()?.files || {};
}

function nextVersionLabel(projectId, parentLabel) {
    const labels = new Set(versionsOf(projectId).map(v => v.label));

    if (!parentLabel) {
        let n = 1;
        while (labels.has('v' + n)) n++;
        return 'v' + n;
    }

    const segments = parentLabel.replace(/^v/, '').split('.').map(Number);
    const nextRoot = (segments[0] || 1) + 1;
    if (!labels.has('v' + nextRoot)) return 'v' + nextRoot;

    let candidate = parentLabel.replace(/^v/, '') + '.1';
    while (labels.has('v' + candidate)) {
        const parts = candidate.split('.');
        let i = parts.length - 1;
        while (i >= 0 && Number(parts[i]) >= MAX_LABEL_SEGMENT) i--;
        if (i < 0) {
            let n = 2;
            while (labels.has('v' + candidate + '.' + n)) n++;
            return 'v' + candidate + '.' + n;
        }
        parts[i] = String(Number(parts[i]) + 1);
        candidate = parts.slice(0, i + 1).join('.');
    }
    return 'v' + candidate;
}

function renderProjects() {
    const list = document.getElementById('projectsList');
    if (list) {
        list.innerHTML = projectsCache.map(project => {
            const isActiveProject = project.id === activeProjectId;
            const stateClass = isActiveProject ? (activeVersionId ? 'parent' : 'active') : '';
            return `
                <div class="project-item ${stateClass}" data-id="${project.id}">
                    <span class="project-name">${escapeHTML(project.name)}</span>
                </div>`;
        }).join('');
    }
    renderVersions();
}

function renderVersions() {
    const list = document.getElementById('versionsList');
    if (!list) return;
    const versions = versionsOf(activeProjectId).slice().sort((a, b) => b.createdAt - a.createdAt);
    list.innerHTML = versions.map(version => `
        <div class="version-item ${version.id === activeVersionId ? 'active' : ''}" data-id="${version.id}">
            <span class="version-name">${escapeHTML(version.name || '')}</span>
            <span class="version-tag">${escapeHTML(version.label)}</span>
        </div>
    `).join('');
}

function persistSelection() {
    if (activeProjectId) localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
    if (activeVersionId) localStorage.setItem(ACTIVE_VERSION_KEY, activeVersionId);
    else localStorage.removeItem(ACTIVE_VERSION_KEY);
}

function selectProject(id) {
    activeProjectId = id;
    activeVersionId = null;
    persistSelection();
    renderProjects();
}

function selectVersion(id) {
    const version = versionsCache.find(v => v.id === id);
    if (!version) return;
    activeProjectId = version.projectId;
    activeVersionId = version.id;
    persistSelection();
    renderProjects();
}

async function createProject(files = {}) {
    const project = { id: makeId(), name: formatProjectName(), createdAt: Date.now(), files };
    await putProject(project);
    projectsCache.unshift(project);
    activeProjectId = project.id;
    activeVersionId = null;
    persistSelection();
    renderProjects();
    const list = document.getElementById('projectsList');
    if (list) list.scrollTop = 0;
    return project;
}

async function deleteVersion(id) {
    const version = versionsCache.find(v => v.id === id);
    if (!version) return;
    await removeVersion(id);
    versionsCache = versionsCache.filter(v => v.id !== id);
    if (activeVersionId === id) activeVersionId = null;
    persistSelection();
    renderProjects();
}

async function deleteProject(id) {
    const removed = projectsCache.find(p => p.id === id);
    const children = versionsOf(id).slice().sort((a, b) => a.createdAt - b.createdAt);
    const heir = children.find(v => v.label === 'v1') || children[0] || null;

    await removeProject(id);
    projectsCache = projectsCache.filter(p => p.id !== id);
    versionsCache = versionsCache.filter(v => v.projectId !== id);

    if (heir) {
        await removeVersion(heir.id);
        const promoted = {
            id,
            name: heir.name || removed?.name || formatProjectName(new Date(heir.createdAt)),
            createdAt: heir.createdAt,
            files: heir.files || {}
        };
        await putProject(promoted);
        projectsCache.unshift(promoted);
        projectsCache.sort((a, b) => b.createdAt - a.createdAt);

        for (const child of children) {
            if (child.id === heir.id) continue;
            child.projectId = id;
            await putVersion(child);
            versionsCache.push(child);
        }
        if (activeProjectId === id) {
            activeVersionId = (activeVersionId && versionsCache.some(v => v.id === activeVersionId))
                ? activeVersionId
                : null;
        }
    } else if (activeProjectId === id) {
        activeProjectId = projectsCache[0]?.id || null;
        activeVersionId = null;
    }

    persistSelection();
    renderProjects();
}

function startRename(kind, item) {
    if (renaming) finishRename(false);
    const id = item.dataset.id;
    const entity = kind === 'project'
        ? projectsCache.find(p => p.id === id)
        : versionsCache.find(v => v.id === id);
    if (!entity) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.value = entity.name || '';

    item.innerHTML = '';
    item.appendChild(input);
    item.classList.add('renaming');

    renaming = { kind, id, input, done: false };

    input.addEventListener('mousedown', e => e.stopPropagation());
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finishRename(false); }
        else if (e.key === 'Escape') { e.preventDefault(); finishRename(true); }
    });
    input.addEventListener('blur', () => finishRename(false));

    input.focus();
    input.select();
}

function finishRename(cancel) {
    if (!renaming || renaming.done) return;
    renaming.done = true;
    const { kind, id, input } = renaming;
    const value = input.value.trim();
    renaming = null;

    const save = async () => {
        if (!cancel && value) {
            if (kind === 'project') {
                const project = projectsCache.find(p => p.id === id);
                if (project && project.name !== value) { project.name = value; await putProject(project); }
            } else {
                const version = versionsCache.find(v => v.id === id);
                if (version && version.name !== value) { version.name = value; await putVersion(version); }
            }
        }
        renderProjects();
    };
    save().catch(err => { console.error(err); renderProjects(); });
}

function stripThinking(text) {
    return String(text || '')
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/<think(?:ing)?>[\s\S]*$/i, '');
}

function normalizePath(raw) {
    return String(raw || '').trim().replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
}

function looksLikePath(line) {
    const value = String(line || '').trim();
    if (!value || value.length > 200) return false;
    if (!/^[A-Za-z0-9._\-/@+]+$/.test(value)) return false;
    return value.includes('.') || value.includes('/');
}

function parseAnswerBlocks(text) {
    const src = stripThinking(text).replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const files = {};
    const deletions = [];
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

    let i = 0;
    while (i < lines.length) {
        const del = lines[i].match(/^\s*!!!\s*delete\s+(.+?)\s*$/i);
        if (del) {
            const path = normalizePath(del[1]);
            if (path) deletions.push(path);
            i++;
            continue;
        }

        const open = lines[i].match(fence);
        if (!open) { i++; continue; }

        const marker = open[1][0];
        const minLen = open[1].length;
        const info = open[2].trim();
        let close = -1;
        for (let j = i + 1; j < lines.length; j++) {
            const m = lines[j].match(fence);
            if (m && m[1][0] === marker && m[1].length >= minLen && m[2].trim() === '') { close = j; break; }
        }
        const body = lines.slice(i + 1, close === -1 ? lines.length : close).join('\n');

        if (info) {
            const path = normalizePath(info);
            if (path) files[path] = body;
        }
        i = close === -1 ? lines.length : close + 1;
    }

    return { files, deletions };
}

// Clipboard accepts both shapes:
//   filename\n```\ncode\n```
//   ```filename\ncode\n```
function parseClipboardBlocks(text) {
    const src = String(text || '').replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const files = {};
    const deletions = [];
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

    let i = 0;
    while (i < lines.length) {
        const del = lines[i].match(/^\s*!!!\s*delete\s+(.+?)\s*$/i);
        if (del) {
            const path = normalizePath(del[1]);
            if (path) deletions.push(path);
            i++;
            continue;
        }

        const open = lines[i].match(fence);
        if (!open) { i++; continue; }

        const marker = open[1][0];
        const minLen = open[1].length;
        const info = open[2].trim();
        let close = -1;
        for (let j = i + 1; j < lines.length; j++) {
            const m = lines[j].match(fence);
            if (m && m[1][0] === marker && m[1].length >= minLen && m[2].trim() === '') { close = j; break; }
        }
        const body = lines.slice(i + 1, close === -1 ? lines.length : close).join('\n');

        let path = '';
        if (info) {
            path = normalizePath(info);
        } else {
            for (let j = i - 1; j >= 0; j--) {
                if (lines[j].trim() === '') continue;
                if (looksLikePath(lines[j])) path = normalizePath(lines[j]);
                break;
            }
        }
        if (path) files[path] = body;
        i = close === -1 ? lines.length : close + 1;
    }

    return { files, deletions };
}

function parseRequestedFiles(text) {
    const src = stripThinking(text);
    const requested = [];
    const re = /!!!\s*request\s+([^\n]+)/gi;
    let m;
    while ((m = re.exec(src)) !== null) {
        m[1].split(',').forEach(part => {
            const path = normalizePath(part);
            if (path && !requested.includes(path)) requested.push(path);
        });
    }
    return requested;
}

async function applyAnswerToProject(text) {
    const parsed = parseAnswerBlocks(text);
    const parsedPaths = Object.keys(parsed.files);
    if (!parsedPaths.length && !parsed.deletions.length) {
        alert('No file blocks or "!!! delete" commands found in this answer.');
        return;
    }

    let project = getActiveProject();
    if (!project) {
        const files = Object.assign({}, parsed.files);
        parsed.deletions.forEach(path => { delete files[path]; });
        await createProject(files);
        return;
    }

    const parent = getActiveVersion();
    const files = Object.assign({}, currentFiles());
    parsedPaths.forEach(path => { files[path] = parsed.files[path]; });
    parsed.deletions.forEach(path => { delete files[path]; });

    // An empty project with no versions gets filled in place, so it never stays empty.
    const projectIsEmpty = !parent
        && Object.keys(project.files || {}).length === 0
        && versionsOf(project.id).length === 0;

    if (projectIsEmpty) {
        project.files = files;
        await putProject(project);
        activeVersionId = null;
        persistSelection();
        renderProjects();
        return;
    }

    const label = nextVersionLabel(project.id, parent ? parent.label : null);
    const version = {
        id: makeId(),
        projectId: project.id,
        name: parent ? (parent.name || project.name) : project.name,
        label,
        parentLabel: parent ? parent.label : null,
        createdAt: Date.now(),
        files
    };
    await putVersion(version);
    versionsCache.push(version);
    activeProjectId = project.id;
    activeVersionId = version.id;
    persistSelection();
    renderProjects();
}

function giveRequestedFiles(text) {
    const requested = parseRequestedFiles(text);
    if (!requested.length) { alert('No "!!! request" commands found in this answer.'); return; }

    const files = currentFiles();
    const chunks = [];
    const missing = [];
    requested.forEach(path => {
        if (Object.prototype.hasOwnProperty.call(files, path)) {
            chunks.push('```' + path + '\n' + files[path] + '\n```');
        } else {
            missing.push(path);
        }
    });

    if (!chunks.length) { alert('Not found in the current version: ' + missing.join(', ')); return; }

    const input = document.getElementById('promptInput');
    if (!input) return;
    const block = chunks.join('\n\n');
    input.value = input.value.trim() ? input.value.replace(/\s+$/, '') + '\n\n' + block + '\n' : block + '\n';
    input.dispatchEvent(new Event('input'));
    input.focus();
    if (missing.length) console.warn('Requested files not found:', missing);
}

async function newProjectFromClipboard() {
    let text = '';
    try {
        text = await navigator.clipboard.readText();
    } catch (err) {
        alert('Clipboard read denied: ' + err.message);
        return;
    }
    const parsed = parseClipboardBlocks(text);
    if (!Object.keys(parsed.files).length) { alert('No file blocks found in the clipboard.'); return; }
    parsed.deletions.forEach(path => { delete parsed.files[path]; });
    await createProject(parsed.files);
}

async function copyProjectToClipboard() {
    const files = currentFiles();
    const paths = Object.keys(files);
    if (!paths.length) { alert('Current project has no files.'); return; }
    const text = paths.map(path => path + '\n```\n' + files[path] + '\n```').join('\n');
    try {
        await navigator.clipboard.writeText(text);
    } catch (err) {
        alert('Clipboard write denied: ' + err.message);
    }
}

/* ---------- runtime preview ---------- */

function joinPath(basePath, ref) {
    const clean = String(ref).replace(/\\/g, '/');
    const stack = clean.startsWith('/') ? [] : String(basePath || '').split('/').slice(0, -1);
    clean.split('/').forEach(seg => {
        if (!seg || seg === '.') return;
        if (seg === '..') stack.pop();
        else stack.push(seg);
    });
    return stack.join('/');
}

function findEntryFile(files) {
    const paths = Object.keys(files);
    if (!paths.length) return null;
    if (Object.prototype.hasOwnProperty.call(files, 'index.html')) return 'index.html';
    const nested = paths.filter(p => /(^|\/)index\.html?$/i.test(p))
        .sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
    if (nested.length) return nested[0];
    const anyHtml = paths.filter(p => /\.html?$/i.test(p))
        .sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
    return anyHtml[0] || null;
}

function buildPreviewRuntime(map) {
    return `(function(){
  var MAP = ${JSON.stringify(map)};
  function norm(p){
    var stack = [];
    String(p).replace(/\\\\/g,'/').split('/').forEach(function(s){
      if(!s || s==='.') return;
      if(s==='..') stack.pop(); else stack.push(s);
    });
    return stack.join('/');
  }
  function resolve(u){
    if(typeof u !== 'string' || !u) return u;
    if(/^(https?:|data:|blob:|about:|mailto:|tel:|javascript:|file:|#|\\/\\/)/i.test(u)) return u;
    var m = u.match(/^([^?#]*)([?#][\\s\\S]*)?$/);
    if(!m) return u;
    var key = norm(m[1]);
    if(MAP[key]) return MAP[key] + (m[2] || '');
    try { var d = decodeURIComponent(key); if(MAP[d]) return MAP[d] + (m[2] || ''); } catch(e){}
    return u;
  }
  window.__resolveProjectPath = resolve;
  var of = window.fetch;
  if(of){
    window.fetch = function(input, init){
      try {
        if(typeof input === 'string') input = resolve(input);
        else if(input && input.url){ var r = resolve(input.url); if(r !== input.url) input = new Request(r, input); }
      } catch(e){}
      return of.call(this, input, init);
    };
  }
  var oo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url){
    var rest = [].slice.call(arguments, 2);
    try { url = resolve(url); } catch(e){}
    return oo.apply(this, [method, url].concat(rest));
  };
  var OW = window.Worker;
  if(OW){
    window.Worker = function(u, opts){ return new OW(resolve(String(u)), opts); };
    window.Worker.prototype = OW.prototype;
  }
  var OSW = navigator.serviceWorker && navigator.serviceWorker.register;
  if(OSW){
    navigator.serviceWorker.register = function(u, opts){ return OSW.call(navigator.serviceWorker, resolve(String(u)), opts); };
  }
  function fixEl(el){
    if(!el || el.nodeType !== 1) return;
    ['src','href','data','poster'].forEach(function(a){
      if(el.hasAttribute && el.hasAttribute(a)){
        var v = el.getAttribute(a), r = resolve(v);
        if(r !== v) el.setAttribute(a, r);
      }
    });
    if(el.hasAttribute && el.hasAttribute('srcset')){
      var v = el.getAttribute('srcset');
      var r = v.split(',').map(function(part){
        var t = part.trim(); if(!t) return t;
        var bits = t.split(/\\s+/); bits[0] = resolve(bits[0]);
        return bits.join(' ');
      }).join(', ');
      if(r !== v) el.setAttribute('srcset', r);
    }
  }
  var mo = new MutationObserver(function(records){
    records.forEach(function(rec){
      if(rec.type === 'childList'){
        rec.addedNodes.forEach(function(n){
          fixEl(n);
          if(n.querySelectorAll) n.querySelectorAll('[src],[href],[data],[poster],[srcset]').forEach(fixEl);
        });
      } else fixEl(rec.target);
    });
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src','href','data','poster','srcset'] });
})();`;
}

// Paints the frame's first surface with the app background (or the project's own
// background when it declares one), so the blob document never opens on white.
function buildPreviewBaseStyle(doc, files) {
    const declared = [];
    const grab = (css) => {
        const re = /(?:^|[;{\s])(?:background(?:-color)?)\s*:\s*([^;}]+)/gi;
        let m;
        while ((m = re.exec(String(css))) !== null) declared.push(m[1].trim());
    };
    grab(doc.documentElement.getAttribute('style') || '');
    if (doc.body) grab(doc.body.getAttribute('style') || '');
    doc.querySelectorAll('style').forEach(el => grab(el.textContent));
    Object.keys(files).forEach(path => { if (fileExt(path) === 'css') grab(files[path]); });

    let surface = '#131314';
    for (let i = declared.length - 1; i >= 0; i--) {
        const value = declared[i];
        if (!value || /none|transparent|inherit|initial|unset|url\(|gradient\(/i.test(value)) continue;
        const probe = document.createElement('span');
        probe.style.color = '';
        probe.style.color = value;
        if (probe.style.color) { surface = value; break; }
    }
    return `:root{color-scheme:light dark;}html,body{background-color:${surface};}`;
}

function buildPreviewBundle(files) {
    const entry = findEntryFile(files);
    if (!entry) return null;

    const created = [];
    const cache = new Map();
    const busy = new Set();

    const refUrl = (basePath, ref) => {
        if (typeof ref !== 'string' || !ref) return null;
        const trimmed = ref.trim();
        if (!trimmed || /^(https?:|data:|blob:|about:|mailto:|tel:|javascript:|#|\/\/)/i.test(trimmed)) return null;
        const m = trimmed.match(/^([^?#]*)([?#][\s\S]*)?$/);
        if (!m || !m[1]) return null;
        let key;
        try { key = joinPath(basePath, decodeURIComponent(m[1])); }
        catch (e) { key = joinPath(basePath, m[1]); }
        if (!Object.prototype.hasOwnProperty.call(files, key)) return null;
        return urlFor(key) + (m[2] || '');
    };

    const rewriteCss = (css, basePath) => String(css)
        .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, quote, ref) => {
            const url = refUrl(basePath, ref);
            return url ? `url(${quote}${url}${quote})` : whole;
        })
        .replace(/@import\s+(['"])([^'"]+)\1/gi, (whole, quote, ref) => {
            const url = refUrl(basePath, ref);
            return url ? `@import ${quote}${url}${quote}` : whole;
        });

    const rewriteJs = (js, basePath) => String(js)
        .replace(/(\bfrom\s*)(['"])([^'"\n]+)\2/g, (whole, head, quote, ref) => {
            const url = refUrl(basePath, ref);
            return url ? `${head}${quote}${url}${quote}` : whole;
        })
        .replace(/(\bimport\s*)(['"])([^'"\n]+)\2/g, (whole, head, quote, ref) => {
            const url = refUrl(basePath, ref);
            return url ? `${head}${quote}${url}${quote}` : whole;
        })
        .replace(/(\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g, (whole, head, quote, ref) => {
            const url = refUrl(basePath, ref);
            return url ? `${head}${quote}${url}${quote}` : whole;
        });

    const rewriteSrcset = (value, basePath) => String(value).split(',').map(part => {
        const trimmed = part.trim();
        if (!trimmed) return trimmed;
        const bits = trimmed.split(/\s+/);
        const url = refUrl(basePath, bits[0]);
        if (url) bits[0] = url;
        return bits.join(' ');
    }).join(', ');

    const rewriteHtml = (html, basePath, boot) => {
        const doc = new DOMParser().parseFromString(String(html), 'text/html');
        const pairs = [
            ['script', 'src'], ['link', 'href'], ['img', 'src'], ['source', 'src'],
            ['audio', 'src'], ['video', 'src'], ['track', 'src'], ['iframe', 'src'],
            ['embed', 'src'], ['object', 'data'], ['input', 'src'], ['use', 'href'],
            ['image', 'href'], ['a', 'href'], ['area', 'href']
        ];
        pairs.forEach(([tag, attr]) => {
            doc.querySelectorAll(`${tag}[${attr}]`).forEach(el => {
                const url = refUrl(basePath, el.getAttribute(attr));
                if (url) el.setAttribute(attr, url);
            });
        });
        doc.querySelectorAll('[srcset]').forEach(el => el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset'), basePath)));
        doc.querySelectorAll('[poster]').forEach(el => {
            const url = refUrl(basePath, el.getAttribute('poster'));
            if (url) el.setAttribute('poster', url);
        });
        doc.querySelectorAll('style').forEach(el => { el.textContent = rewriteCss(el.textContent, basePath); });
        doc.querySelectorAll('[style]').forEach(el => el.setAttribute('style', rewriteCss(el.getAttribute('style'), basePath)));
        doc.querySelectorAll('script:not([src])').forEach(el => {
            const type = (el.getAttribute('type') || '').toLowerCase();
            if (!type || type === 'module' || type === 'text/javascript' || type === 'application/javascript') {
                el.textContent = rewriteJs(el.textContent, basePath);
            }
        });
        if (boot) {
            const head = doc.head || doc.documentElement;
            const base = doc.createElement('style');
            base.textContent = buildPreviewBaseStyle(doc, files);
            head.insertBefore(base, head.firstChild);
            const runtime = doc.createElement('script');
            runtime.textContent = boot;
            head.insertBefore(runtime, head.firstChild);
        }
        const doctype = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>\n` : '<!DOCTYPE html>\n';
        return doctype + doc.documentElement.outerHTML;
    };

    function urlFor(path) {
        if (cache.has(path)) return cache.get(path);
        const raw = files[path];
        const mime = mimeFor(path);
        const ext = fileExt(path);

        if (busy.has(path)) {
            const fallback = URL.createObjectURL(new Blob([raw], { type: mime }));
            created.push(fallback);
            cache.set(path, fallback);
            return fallback;
        }
        busy.add(path);

        let out = raw;
        if (ext === 'css') out = rewriteCss(raw, path);
        else if (ext === 'js' || ext === 'mjs' || ext === 'cjs') out = rewriteJs(raw, path);
        else if (ext === 'html' || ext === 'htm') out = rewriteHtml(raw, path, null);

        const url = URL.createObjectURL(new Blob([out], { type: mime }));
        created.push(url);
        cache.set(path, url);
        busy.delete(path);
        return url;
    }

    Object.keys(files).forEach(urlFor);

    const map = {};
    Object.keys(files).forEach(path => { map[path] = cache.get(path); });

    const entryHtml = rewriteHtml(files[entry], entry, buildPreviewRuntime(map));
    const entryUrl = URL.createObjectURL(new Blob([entryHtml], { type: 'text/html' }));
    created.push(entryUrl);

    return { entryUrl, created, entry };
}

function closePreview() {
    if (!previewState) return;
    const { overlay, created, onKey, timer } = previewState;
    previewState = null;
    if (timer) clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    created.forEach(url => { try { URL.revokeObjectURL(url); } catch (e) {} });
}

function runProject() {
    const files = currentFiles();
    if (!Object.keys(files).length) { alert('Current project has no files.'); return; }

    let bundle;
    try {
        bundle = buildPreviewBundle(files);
    } catch (err) {
        alert('Build failed: ' + err.message);
        return;
    }
    if (!bundle) { alert('No index.html in the current project.'); return; }

    closePreview();

    const overlay = document.createElement('div');
    overlay.className = 'preview-overlay';

    const frame = document.createElement('iframe');
    frame.className = 'preview-frame';
    frame.setAttribute('allow', PREVIEW_ALLOW);
    frame.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');

    const close = document.createElement('button');
    close.className = 'preview-close';
    close.innerHTML = PROJECT_ICONS.close;
    close.onclick = closePreview;

    overlay.appendChild(frame);
    overlay.appendChild(close);
    document.body.appendChild(overlay);

    const reveal = () => overlay.classList.add('ready');
    frame.addEventListener('load', () => requestAnimationFrame(reveal), { once: true });
    const timer = setTimeout(reveal, 1200);

    const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); closePreview(); }
    };
    document.addEventListener('keydown', onKey, true);

    frame.src = bundle.entryUrl;
    previewState = { overlay, created: bundle.created, onKey, timer };
}

function buildProjectsPanel() {
    const host = document.getElementById('projectsHost');
    if (!host) return null;
    host.innerHTML = `
        <div class="projects-rail">
            <button class="rail-btn" id="newProjectBtn" title="New project">${PROJECT_ICONS.newProject}</button>
            <button class="rail-btn" id="newFromBufferBtn" title="New from buffer">${PROJECT_ICONS.newFromBuffer}</button>
            <button class="rail-btn" id="copyToBufferBtn" title="Copy to buffer">${PROJECT_ICONS.copyToBuffer}</button>
            <button class="rail-btn" id="runProjectBtn" title="Play">${PROJECT_ICONS.play}</button>
        </div>
        <div class="projects-split">
            <div class="projects-section projects-section-top">
                <div class="projects-list" id="projectsList"></div>
            </div>
            <div class="projects-section projects-section-bottom">
                <div class="projects-list" id="versionsList"></div>
            </div>
        </div>`;
    return host;
}

function bindListEvents(list, selector, kind, onSelect, onDelete) {
    if (!list) return;

    list.addEventListener('click', (e) => {
        if (renaming) return;
        const item = e.target.closest(selector);
        if (item) onSelect(item.dataset.id);
    });

    list.addEventListener('contextmenu', (e) => {
        const item = e.target.closest(selector);
        if (!item) return;
        e.preventDefault();
        startRename(kind, item);
    });

    list.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

    list.addEventListener('auxclick', (e) => {
        if (e.button !== 1 || renaming) return;
        const item = e.target.closest(selector);
        if (!item) return;
        e.preventDefault();
        onDelete(item.dataset.id).catch(err => console.error(err));
    });
}

function bindProjectsEvents() {
    const newBtn = document.getElementById('newProjectBtn');
    if (newBtn) newBtn.onclick = () => { createProject().catch(err => console.error(err)); };

    const fromBufferBtn = document.getElementById('newFromBufferBtn');
    if (fromBufferBtn) fromBufferBtn.onclick = () => { newProjectFromClipboard().catch(err => console.error(err)); };

    const toBufferBtn = document.getElementById('copyToBufferBtn');
    if (toBufferBtn) toBufferBtn.onclick = () => { copyProjectToClipboard().catch(err => console.error(err)); };

    const runBtn = document.getElementById('runProjectBtn');
    if (runBtn) runBtn.onclick = () => { try { runProject(); } catch (err) { alert('Run failed: ' + err.message); } };

    bindListEvents(document.getElementById('projectsList'), '.project-item', 'project', selectProject, deleteProject);
    bindListEvents(document.getElementById('versionsList'), '.version-item', 'version', selectVersion, deleteVersion);
}

async function initProjects() {
    if (!buildProjectsPanel()) return;
    bindProjectsEvents();
    try {
        await openProjectsDB();
        projectsCache = await getAllProjects();
        versionsCache = await getAllVersions();
        const storedProject = localStorage.getItem(ACTIVE_PROJECT_KEY);
        activeProjectId = projectsCache.some(p => p.id === storedProject) ? storedProject : (projectsCache[0]?.id || null);
        const storedVersion = localStorage.getItem(ACTIVE_VERSION_KEY);
        activeVersionId = versionsOf(activeProjectId).some(v => v.id === storedVersion) ? storedVersion : null;
    } catch (err) {
        console.error(err);
        projectsCache = [];
        versionsCache = [];
        activeProjectId = null;
        activeVersionId = null;
    }
    persistSelection();
    renderProjects();
}

function getActiveProjectId() { return activeProjectId; }
function getProjects() { return projectsCache.slice(); }
function getVersions() { return versionsCache.slice(); }
