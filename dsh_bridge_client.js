(function (global) {
  'use strict';

  /**
   * dsh_bridge_client.js
   * Адаптер для проверенного old-pc-bridge (http://127.0.0.1:47821, Node.js bridge-server.js + Chrome extension).
   * Работает через window.WibecoderBridge.invoke(tool, args) (page_bridge.js в MAIN world, включая blob: iframe).
   * Без браузерной VFS: все файлы читаются, пишутся и выполняются только локально на ПК.
   */

  const BRIDGE_URL = 'http://127.0.0.1:47821';

  function normalizePath(p) {
    const raw = String(p || '/').trim().replace(/\\/g, '/');
    if (!raw || raw === '.') return '/';
    const parts = raw.split('/').filter(Boolean);
    const out = [];
    for (const seg of parts) {
      if (seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return '/' + out.join('/');
  }

  function toBridgeRelPath(p) {
    const s = String(p || '.').trim().replace(/\\/g, '/');
    if (!s || s === '/' || s === '.') return '.';
    // Если передан абсолютный путь Windows (например C:/...), оставляем как есть
    if (/^[a-zA-Z]:\//.test(s)) return s;
    // Убираем ведущий "/" чтобы bridge-server.js писал в папку workspace, а не в корень диска C:\
    return s.replace(/^\/+/, '') || '.';
  }

  function globToRegex(pattern) {
    let p = String(pattern || '**/*').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    let re = '^';
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === '*') {
        if (p[i + 1] === '*') {
          if (p[i + 2] === '/') { re += '(?:.+/)?'; i += 2; continue; }
          re += '.*'; i += 1; continue;
        }
        re += '[^/]*'; continue;
      }
      if (c === '?') { re += '[^/]'; continue; }
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(re + '$', 'i');
  }

  class ObservationPolicy {
    constructor() {
      this.byAgent = new Map();
    }

    _map(ownerId) {
      const k = ownerId || 'default';
      if (!this.byAgent.has(k)) this.byAgent.set(k, new Map());
      return this.byAgent.get(k);
    }

    observe(ownerId, path, info) {
      this._map(ownerId).set(normalizePath(path), {
        kind: info?.kind || 'present',
        version: info?.version || Date.now(),
        at: Date.now()
      });
    }

    get(ownerId, path) {
      return this._map(ownerId).get(normalizePath(path)) || null;
    }

    requireObservedForEdit(ownerId, path) {
      const rec = this.get(ownerId, path);
      if (!rec) {
        throw new Error(`FS_UNOBSERVED: Read "${path}" with read_file before editing or deleting it.`);
      }
      if (rec.kind === 'absent') {
        throw new Error(`FS_NOT_FOUND: "${path}" was observed as absent.`);
      }
      return rec;
    }
  }

  class BridgeClient {
    constructor() {
      this.connected = false;
      this.viaExtension = false;
      this.info = null;
      this.cfg = { host: '127.0.0.1', port: 47821 };
    }

    async invoke(tool, args = {}) {
      if (typeof window !== 'undefined' && window.WibecoderBridge && typeof window.WibecoderBridge.invoke === 'function') {
        this.viaExtension = true;
        return await window.WibecoderBridge.invoke(tool, args);
      }
      // Fallback: прямой запрос (только для /health без токена)
      if (tool === 'health_check') {
        this.viaExtension = false;
        const r = await fetch(`${BRIDGE_URL}/health`);
        return await r.json();
      }
      return {
        ok: false,
        bridgeError: true,
        error: 'Chrome extension (window.WibecoderBridge) is not loaded. Reload the extension in chrome://extensions and refresh this page.'
      };
    }

    async call(action, payload = {}) {
      switch (action) {
        case 'ping':
          return await this.invoke('health_check', {});

        case 'fs/read': {
          const offset = Number(payload.offset) || 1;
          const limit = Number(payload.limit) || 0;
          const res = await this.invoke('read_file', {
            path: toBridgeRelPath(payload.file_path || payload.path),
            startLine: offset,
            endLine: limit > 0 ? (offset + limit - 1) : undefined
          });
          if (res && res.ok) {
            const lines = String(res.content || '').split('\n');
            const numbered = lines.map((l, idx) => `${(res.startLine || offset) + idx}: ${l}`).join('\n');
            return { ...res, version: Date.now(), content: numbered };
          }
          return res;
        }

        case 'fs/write':
          return await this.invoke('write_file', {
            path: toBridgeRelPath(payload.file_path || payload.path),
            content: payload.content ?? ''
          });

        case 'fs/edit':
          return await this.invoke('edit_file', {
            path: toBridgeRelPath(payload.file_path || payload.path),
            oldText: payload.old_string ?? payload.oldText ?? '',
            newText: payload.new_string ?? payload.newText ?? ''
          });

        case 'fs/delete':
          return await this.invoke('delete_path', {
            path: toBridgeRelPath(payload.file_path || payload.path),
            recursive: !!payload.recursive
          });

        case 'fs/reveal':
          return await this.invoke('open_folder', {
            path: toBridgeRelPath(payload.file_path || payload.path || '.')
          });

        case 'fs/list':
          return await this.invoke('list_dir', {
            path: toBridgeRelPath(payload.path || '.'),
            maxDepth: Number(payload.max_depth || payload.maxDepth) || 3
          });

        case 'fs/glob': {
          const base = toBridgeRelPath(payload.path || '.');
          const res = await this.invoke('list_dir', { path: base, maxDepth: 10 });
          if (!res || !res.ok) return res;
          const re = globToRegex(payload.pattern || '**/*');
          const files = [];
          const walk = (items, prefix) => {
            if (!Array.isArray(items)) return;
            for (const it of items) {
              const name = typeof it === 'string' ? it : (it.name || it.path || '');
              const full = prefix ? `${prefix}/${name}` : name;
              if (it && typeof it === 'object' && Array.isArray(it.children)) {
                walk(it.children, full);
              } else if (re.test(full) || re.test(name)) {
                files.push(full);
              }
            }
          };
          walk(res.entries, '');
          return { ok: true, pattern: payload.pattern, files, count: files.length };
        }

        case 'fs/grep':
          return await this.invoke('search_files', {
            path: toBridgeRelPath(payload.path || '.'),
            query: payload.pattern || payload.query || ''
          });

        case 'fs/repo_map':
          return await this.invoke('scan_workspace_code', {
            path: toBridgeRelPath(payload.path || '.')
          });

        case 'shell/exec':
          return await this.invoke('execute_command', {
            command: payload.command || '',
            cwd: payload.cwd ? toBridgeRelPath(payload.cwd) : undefined,
            timeoutMs: payload.timeout_ms || payload.timeoutMs || 30000
          });

        case 'code/python':
          return await this.invoke('code_interpreter', {
            code: payload.code || '',
            cwd: payload.cwd ? toBridgeRelPath(payload.cwd) : undefined,
            timeoutMs: payload.timeout_ms || payload.timeoutMs || 30000
          });

        case 'desktop/screenshot':
          return await this.invoke('capture_screenshot', {
            region: payload.region || null
          });

        case 'desktop/computer_use':
          return await this.invoke('computer_use', {
            actions: Array.isArray(payload.actions) ? payload.actions : []
          });

        case 'net/download': {
          const url = String(payload.url || '').replace(/'/g, "''");
          const dest = toBridgeRelPath(payload.dest_path || 'downloaded.bin').replace(/'/g, "''");
          const cmd = `powershell -NoProfile -Command "Invoke-WebRequest -Uri '${url}' -OutFile '${dest}'"`;
          return await this.invoke('execute_command', { command: cmd, timeoutMs: 60000 });
        }

        case 'fs/archive_inspect': {
          const arc = toBridgeRelPath(payload.file_path || payload.path).replace(/'/g, "''");
          const dest = toBridgeRelPath(payload.dest_dir || (arc.replace(/\.[^.]+$/, '') + '_extracted')).replace(/'/g, "''");
          const cmd = `powershell -NoProfile -Command "Expand-Archive -Path '${arc}' -DestinationPath '${dest}' -Force"`;
          return await this.invoke('execute_command', { command: cmd, timeoutMs: 60000 });
        }

        default:
          return await this.invoke(action, payload);
      }
    }

    async revealPath(filePath) {
      return await this.call('fs/reveal', { file_path: filePath });
    }

    async checkConnection() {
      try {
        const res = await this.invoke('health_check', {});
        if (res && res.ok) {
          this.connected = true;
          this.info = res;
          console.log(`[PC Bridge] Connected via ${this.viaExtension ? 'Chrome Extension' : 'Direct'} (127.0.0.1:47821, pid=${res.pid || '?'})`);
          return { ok: true, viaExtension: this.viaExtension, info: res };
        }
        this.connected = false;
        this.info = null;
        console.error('[PC Bridge] NOT connected:', res?.error || res);
        return { ok: false, error: res?.error || 'Bridge health_check failed' };
      } catch (err) {
        this.connected = false;
        this.info = null;
        console.error('[PC Bridge] NOT connected:', err?.message || err);
        return { ok: false, error: err?.message || String(err) };
      }
    }

    shouldUseBridge() {
      return this.connected;
    }
  }

  class LocalBridgeFs {
    constructor(bridge) {
      this.bridge = bridge;
      this.policy = new ObservationPolicy();
    }

    _requireConnected() {
      if (!this.bridge || !this.bridge.connected) {
        throw new Error('PC Bridge is NOT connected. Start WibecoderBridge.exe and ensure the Chrome extension is enabled.');
      }
    }

    isBridgeActive() {
      return !!(this.bridge && this.bridge.connected);
    }

    stats() {
      return {
        bridgeConnected: this.isBridgeActive(),
        workspaceRoot: this.bridge?.info?.workspaceRoot || 'workspace',
        os: this.bridge?.info?.platform || this.bridge?.info?.os || 'win32'
      };
    }

    async readFile(path, opts = {}, ownerId = 'default') {
      this._requireConnected();
      const res = await this.bridge.call('fs/read', { file_path: path, offset: opts.offset, limit: opts.limit });
      if (!res || !res.ok) {
        if (/ENOENT|not found/i.test(res?.error || '')) this.policy.observe(ownerId, path, { kind: 'absent', version: 0 });
        return res;
      }
      this.policy.observe(ownerId, res.path || path, { kind: 'present', version: res.version || Date.now() });
      return res;
    }

    async writeFile(path, content, ownerId = 'default') {
      this._requireConnected();
      const res = await this.bridge.call('fs/write', { file_path: path, content });
      if (res && res.ok) {
        this.policy.observe(ownerId, res.path || path, { kind: 'present', version: Date.now() });
      }
      return res;
    }

    async editFile(path, oldString, newString, replaceAll = false, ownerId = 'default') {
      this._requireConnected();
      const obs = this.policy.requireObservedForEdit(ownerId, path);
      const res = await this.bridge.call('fs/edit', {
        file_path: path,
        old_string: oldString,
        new_string: newString,
        replace_all: !!replaceAll,
        expectedVersion: obs.version
      });
      if (res && res.ok) {
        this.policy.observe(ownerId, res.path || path, { kind: 'present', version: Date.now() });
      }
      return res;
    }

    async deleteFile(path, ownerId = 'default') {
      this._requireConnected();
      this.policy.requireObservedForEdit(ownerId, path);
      const res = await this.bridge.call('fs/delete', { file_path: path });
      if (res && res.ok) {
        this.policy.observe(ownerId, res.path || path, { kind: 'absent', version: 0 });
      }
      return res;
    }

    async listDir(path = '/', maxDepth = 3) {
      this._requireConnected();
      return await this.bridge.call('fs/list', { path, max_depth: maxDepth });
    }

    async glob(pattern = '**/*', path = '/') {
      this._requireConnected();
      return await this.bridge.call('fs/glob', { pattern, path });
    }

    async grep(pattern, opts = {}) {
      this._requireConnected();
      return await this.bridge.call('fs/grep', {
        pattern,
        path: opts.path
      });
    }

    async buildRepoMap(opts = {}) {
      this._requireConnected();
      return await this.bridge.call('fs/repo_map', { path: opts.path });
    }
  }

  let sharedBridge = null;
  function getSharedBridge() {
    if (!sharedBridge) sharedBridge = new BridgeClient();
    return sharedBridge;
  }

  global.DSHBridge = {
    BridgeClient,
    LocalBridgeFs,
    ObservationPolicy,
    normalizePath,
    getSharedBridge
  };
})(typeof window !== 'undefined' ? window : globalThis);
