(function (global) {
  'use strict';

  /**
   * dsh_tools_and_ptc.js
   * Реестр инструментов, RepeatToolReminder (packages/guard/repeat-tool-reminder),
   * TodoManager + TodoReminder (packages/todo/tool-todo), PlanMode (packages/plan/plan-mode),
   * WebTools (через CF_worker searchApi / extractApi / webFetch) и Programmatic Tool Calling (run_code).
   */

  // =========================================================================
  // 1. RepeatToolReminder (packages/guard/repeat-tool-reminder)
  // =========================================================================

  function canonicalizeValue(val) {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(canonicalizeValue);
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = canonicalizeValue(val[k]);
    }
    return out;
  }

  function canonicalCallSignature(name, args) {
    return `${name}::${JSON.stringify(canonicalizeValue(args || {}))}`;
  }

  class RepeatToolReminder {
    constructor(opts = {}) {
      this.thresholds = Array.isArray(opts.thresholds) ? opts.thresholds : [3, 5, 8];
      this.restartCountAfter = new Set(opts.restartCountAfter || ['write_file', 'edit_file', 'delete_file', 'todo_write']);
      this.byAgent = new Map();
    }

    record(agentId, toolName, args) {
      const key = agentId || 'default';
      if (this.restartCountAfter.has(toolName)) {
        this.byAgent.delete(key);
        return null;
      }
      const sig = canonicalCallSignature(toolName, args);
      const prev = this.byAgent.get(key);
      if (prev && prev.sig === sig) {
        prev.count += 1;
      } else {
        this.byAgent.set(key, { sig, toolName, args, count: 1 });
        return null;
      }
      const cur = this.byAgent.get(key);
      if (!this.thresholds.includes(cur.count)) return null;

      if (cur.count === this.thresholds[0]) {
        return `You have called "${toolName}" with the exact same arguments ${cur.count} times in a row. Stop repeating the identical call — analyze what you already received or change your approach.`;
      }
      const previewArgs = JSON.stringify(args || {}).slice(0, 220);
      return `Repeated identical tool call detected (${cur.count}x): ${toolName}(${previewArgs}). Do NOT call it again with the same arguments. Use a different tool, different parameters, or proceed with your next step.`;
    }

    reset(agentId) {
      if (agentId) this.byAgent.delete(agentId);
      else this.byAgent.clear();
    }
  }

  // =========================================================================
  // 2. TodoManager + TodoReminder (packages/todo/tool-todo)
  // =========================================================================

  class TodoManager {
    constructor(opts = {}) {
      this.items = [];
      this.lastModifiedStep = 0;
      this.lastReminderStep = 0;
      this.intervalSteps = opts.intervalSteps || 5;
    }

    setTodos(list, currentStep = 0) {
      if (!Array.isArray(list)) throw new Error('todos must be an array');
      const validStatuses = new Set(['pending', 'in_progress', 'completed', 'cancelled']);
      this.items = list.map((item, idx) => ({
        id: String(item.id || `t${idx + 1}`),
        content: String(item.content || '').trim(),
        status: validStatuses.has(item.status) ? item.status : 'pending'
      })).filter(it => it.content.length > 0);
      this.lastModifiedStep = currentStep;
      return this.items;
    }

    hasPending() {
      return this.items.some(it => it.status === 'pending' || it.status === 'in_progress');
    }

    checkStagnationReminder(currentStep) {
      if (!this.hasPending()) return null;
      const sinceMod = currentStep - this.lastModifiedStep;
      const sinceRem = currentStep - this.lastReminderStep;
      if (sinceMod >= this.intervalSteps && sinceRem >= this.intervalSteps) {
        this.lastReminderStep = currentStep;
        return `Todo list has ${this.items.filter(i => i.status !== 'completed' && i.status !== 'cancelled').length} unfinished item(s) not updated for ${sinceMod} steps. Update todo_write as you finish tasks or adjust your plan.`;
      }
      return null;
    }

    renderCompact() {
      if (!this.items.length) return '';
      return this.items.map(it => `[${it.status}] (${it.id}) ${it.content}`).join('\n');
    }
  }

  // =========================================================================
  // 3. PlanModeController (packages/plan/plan-mode)
  // =========================================================================

  class PlanModeController {
    constructor() {
      this.active = false;
      this.currentPlan = '';
    }
    enter(reason = '') {
      this.active = true;
      return { ok: true, active: true, message: reason ? `Entered plan mode: ${reason}` : 'Entered plan mode.' };
    }
    exit(plan = '') {
      this.active = false;
      if (plan) this.currentPlan = String(plan);
      return { ok: true, active: false, message: 'Exited plan mode. Proceed with executing the plan.' };
    }
  }

  // =========================================================================
  // 4. Парсер <tool_call> из ответа модели (универсальный для всех LLM)
  // =========================================================================

  function parseToolCalls(text) {
    const src = String(text || '');
    const calls = [];
    let cleanedText = src;

    const tagRegex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
    let match;
    const matchedBlocks = [];
    while ((match = tagRegex.exec(src)) !== null) {
      matchedBlocks.push(match[0]);
      const rawJson = match[1].trim();
      const parsed = tryParseToolJson(rawJson);
      if (parsed) {
        calls.push({
          id: `tc_${Date.now().toString(36)}_${calls.length + 1}`,
          name: parsed.name,
          arguments: parsed.arguments || {}
        });
      }
    }

    if (matchedBlocks.length > 0) {
      for (const blk of matchedBlocks) {
        cleanedText = cleanedText.replace(blk, '');
      }
    } else {
      // Fallback 1: незакрытый <tool_call>{...} (частая ошибка слабых моделей)
      const openIdx = src.search(/<tool_call>/i);
      if (openIdx !== -1) {
        const tail = src.slice(openIdx).replace(/^<tool_call>\s*/i, '');
        const parsed = tryParseToolJson(tail);
        if (parsed) {
          calls.push({
            id: `tc_${Date.now().toString(36)}_${calls.length + 1}`,
            name: parsed.name,
            arguments: parsed.arguments || {}
          });
          cleanedText = src.slice(0, openIdx);
        }
      }
      // Fallback 2: ```json {"name":..., "arguments":...} ```
      if (!calls.length) {
        const fenceRegex = /```(?:json)?\s*(\{[\s\S]*?"name"\s*:\s*"[^"]+"[\s\S]*?\})\s*```/gi;
        while ((match = fenceRegex.exec(src)) !== null) {
          const parsed = tryParseToolJson(match[1].trim());
          if (parsed) {
            calls.push({
              id: `tc_${Date.now().toString(36)}_${calls.length + 1}`,
              name: parsed.name,
              arguments: parsed.arguments || {}
            });
            cleanedText = cleanedText.replace(match[0], '');
          }
        }
      }
    }

    return {
      toolCalls: calls,
      assistantText: cleanedText.trim()
    };
  }

  function inferToolNameFromArgs(args) {
    if (!args || typeof args !== 'object') return null;
    const hasPath = typeof args.file_path === 'string' || typeof args.path === 'string';
    if (hasPath && typeof args.old_string === 'string' && typeof args.new_string === 'string') return 'edit_file';
    if (hasPath && typeof args.content === 'string') return 'write_file';
    if (Array.isArray(args.queries) || typeof args.query === 'string') return 'web_search';
    if (Array.isArray(args.urls) || typeof args.url === 'string') return 'web_fetch';
    if (typeof args.command === 'string') return 'shell_exec';
    return null;
  }

  function extractToolObject(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.function && typeof obj.function === 'object' && typeof obj.function.name === 'string') {
      return extractToolObject({ name: obj.function.name, arguments: obj.function.arguments });
    }
    let rawArgs = (obj.arguments !== undefined)
      ? obj.arguments
      : (obj.args !== undefined)
        ? obj.args
        : (obj.parameters !== undefined)
          ? obj.parameters
          : (obj.input !== undefined)
            ? obj.input
            : (obj.params !== undefined)
              ? obj.params
              : null;
    if (typeof rawArgs === 'string') {
      try { rawArgs = JSON.parse(rawArgs); } catch (e) { rawArgs = {}; }
    }
    let args = (rawArgs && typeof rawArgs === 'object') ? rawArgs : {};
    // Fallback: если модель положила параметры прямо рядом с "name" без обёртки arguments
    if (rawArgs === null) {
      const rest = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === 'name' || k === 'id' || k === 'type') continue;
        rest[k] = v;
      }
      if (Object.keys(rest).length > 0) args = rest;
    }
    let name = (typeof obj.name === 'string' && obj.name.trim()) ? obj.name.trim() : null;
    if (!name && rawArgs && typeof rawArgs === 'object') {
      name = inferToolNameFromArgs(rawArgs);
    }
    if (!name) return null;
    return { name, arguments: args };
  }

  function balanceClosingBraces(s) {
    let inStr = false;
    let esc = false;
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (esc) { esc = false; continue; }
      if (inStr) {
        if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (!inStr && depth > 0) return s + '}'.repeat(depth);
    if (!inStr && depth < 0) {
      let trimmed = s;
      let extra = -depth;
      while (extra > 0 && trimmed.endsWith('}')) {
        trimmed = trimmed.slice(0, -1).trimEnd();
        extra--;
      }
      if (extra === 0) return trimmed;
    }
    return null;
  }

  function unescapeQuotedJson(s) {
    if (!s || !s.includes('\\"')) return null;
    const t = s.trim();
    if (/^\{\s*\\"/.test(t)) {
      return t.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    return null;
  }

  function tryParseToolJson(raw) {
    if (!raw) return null;
    const tryOne = (s) => {
      try { return extractToolObject(JSON.parse(s)); } catch (e) {}
      try { return extractToolObject(JSON.parse(s.replace(/,\s*([}\]])/g, '$1'))); } catch (e) {}
      const balanced = balanceClosingBraces(s.trim());
      if (balanced) {
        try { return extractToolObject(JSON.parse(balanced)); } catch (e) {}
        try { return extractToolObject(JSON.parse(balanced.replace(/,\s*([}\]])/g, '$1'))); } catch (e) {}
      }
      return null;
    };
    const direct = tryOne(raw);
    if (direct) return direct;
    const unesc = unescapeQuotedJson(raw);
    if (unesc) {
      const u = tryOne(unesc);
      if (u) return u;
    }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const sliced = raw.slice(start, end + 1);
      const sRes = tryOne(sliced);
      if (sRes) return sRes;
      const su = unescapeQuotedJson(sliced);
      if (su) return tryOne(su);
    }
    return null;
  }

  // =========================================================================
  // 5. ToolRegistry + Builtin Tools + WebTools + PTC (run_code)
  // =========================================================================

  class ToolRegistry {
    constructor() {
      this.tools = new Map();
    }

    register(def) {
      if (!def || !def.name || typeof def.execute !== 'function') {
        throw new Error('Tool definition requires name and execute()');
      }
      this.tools.set(def.name, {
        name: def.name,
        description: def.description || '',
        parameters: def.parameters || {},
        isConcurrencySafe: !!def.isConcurrencySafe,
        skipSpill: !!def.skipSpill,
        execute: def.execute
      });
    }

    get(name) {
      return this.tools.get(name) || null;
    }

    list() {
      return Array.from(this.tools.values());
    }

    renderCatalog() {
      return this.list().map(t => {
        const params = Object.entries(t.parameters).map(([k, v]) => {
          const req = v.required ? ' (required)' : '';
          return `  - ${k}: ${v.type || 'any'}${req} — ${v.description || ''}`;
        }).join('\n');
        return `### ${t.name}\n${t.description}\nParameters:\n${params || '  (none)'}`;
      }).join('\n\n');
    }

    toGeminiFunctionDeclarations() {
      const mapType = (t) => {
        const s = String(t || 'string').toLowerCase();
        if (s === 'number' || s === 'integer' || s === 'int' || s === 'float') return 'NUMBER';
        if (s === 'boolean' || s === 'bool') return 'BOOLEAN';
        if (s === 'array' || s === 'list') return 'ARRAY';
        if (s === 'object' || s === 'dict') return 'OBJECT';
        return 'STRING';
      };
      return this.list().map(t => {
        const properties = {};
        const required = [];
        for (const [k, v] of Object.entries(t.parameters || {})) {
          const gType = mapType(v.type);
          const prop = {
            type: gType,
            description: String(v.description || k)
          };
          if (gType === 'ARRAY') {
            const isObjArray = k === 'todos' || k === 'actions';
            prop.items = { type: isObjArray ? 'OBJECT' : 'STRING' };
          }
          properties[k] = prop;
          if (v.required) required.push(k);
        }
        const decl = {
          name: t.name,
          description: String(t.description || t.name)
        };
        if (Object.keys(properties).length > 0) {
          decl.parameters = { type: 'OBJECT', properties };
          if (required.length > 0) decl.parameters.required = required;
        }
        return decl;
      });
    }

    toOpenAiTools() {
      const mapType = (t) => {
        const s = String(t || 'string').toLowerCase();
        if (s === 'number' || s === 'integer' || s === 'int' || s === 'float') return 'number';
        if (s === 'boolean' || s === 'bool') return 'boolean';
        if (s === 'array' || s === 'list') return 'array';
        if (s === 'object' || s === 'dict') return 'object';
        return 'string';
      };
      return this.list().map(t => {
        const properties = {};
        const required = [];
        for (const [k, v] of Object.entries(t.parameters || {})) {
          const oType = mapType(v.type);
          const prop = { type: oType, description: String(v.description || k).slice(0, 120) };
          if (oType === 'array') {
            prop.items = { type: (k === 'todos' || k === 'actions') ? 'object' : 'string' };
          }
          properties[k] = prop;
          if (v.required) required.push(k);
        }
        const parameters = { type: 'object', properties };
        if (required.length > 0) parameters.required = required;
        return {
          type: 'function',
          function: {
            name: t.name,
            description: String(t.description || t.name).slice(0, 160),
            parameters
          }
        };
      });
    }

    validateArgs(tool, args) {
      const a = (args && typeof args === 'object') ? args : {};
      for (const [k, schema] of Object.entries(tool.parameters || {})) {
        if (schema.required && (a[k] === undefined || a[k] === null || a[k] === '')) {
          throw new Error(`TOOL_ARGS_ERROR: "${tool.name}" missing required parameter "${k}"`);
        }
      }
      return a;
    }

    async execute(name, rawArgs, execCtx) {
      const tool = this.get(name);
      if (!tool) {
        return { ok: false, isError: true, output: `Error: Unknown tool "${name}". Check Available Tools.` };
      }
      const timeoutMs = Math.max(1000, Number(execCtx?.timeoutMs || tool.timeoutMs || 60000));
      let timer = null;
      try {
        const args = this.validateArgs(tool, rawArgs);
        const execPromise = Promise.resolve().then(() => tool.execute(args, execCtx));
        const res = await Promise.race([
          execPromise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`TOOL_TIMEOUT: "${name}" exceeded ${timeoutMs}ms`)), timeoutMs);
          })
        ]);
        if (timer) clearTimeout(timer);
        let text = typeof res === 'string' ? res : JSON.stringify(res, null, 2);
        if (!tool.skipSpill && execCtx.spill) {
          const maxInline = execCtx.maxInlineChars || 12000;
          const spilled = execCtx.spill.maybeSpill(text, {
            maxInlineChars: maxInline,
            meta: { tool: name }
          });
          text = spilled.text;
        }
        return { ok: true, isError: false, output: text, raw: res };
      } catch (err) {
        if (timer) clearTimeout(timer);
        return { ok: false, isError: true, output: `Error in ${name}: ${err?.message || String(err)}` };
      }
    }
  }

  /**
   * Регистрирует все стандартные инструменты харнесса в реестре.
   */
  function registerStandardTools(registry, deps) {
    const { spill, todoManager, planMode, webClient, bridge } = deps;
    const vfs = deps.fs || deps.vfs;

    // --- Workspace FS Tools (strictly local PC Bridge) ---
    registry.register({
      name: 'read_file',
      description: 'Read a text file from the workspace with line numbers. Use offset and limit for large files.',
      isConcurrencySafe: true,
      parameters: {
        file_path: { type: 'string', required: true, description: 'Path in workspace (e.g. "/src/main.js")' },
        offset: { type: 'number', description: '1-based start line (default 1)' },
        limit: { type: 'number', description: 'Max lines to return (default 400, max 2000)' }
      },
      execute: async (args, ctx) => {
        const res = await vfs.readFile(args.file_path, { offset: args.offset, limit: args.limit }, ctx.agentId);
        if (!res || !res.ok) return res;
        return `File: ${res.path} (lines ${res.offset}-${res.offset + Math.max(0, res.returnedLines - 1)} of ${res.totalLines}, v${res.version})\n${res.content}`;
      }
    });

    registry.register({
      name: 'write_file',
      description: 'Create or overwrite a text file in the workspace.',
      isConcurrencySafe: false,
      parameters: {
        file_path: { type: 'string', required: true, description: 'Target file path' },
        content: { type: 'string', required: true, description: 'Complete file content' }
      },
      execute: async (args, ctx) => await vfs.writeFile(args.file_path, args.content, ctx.agentId)
    });

    registry.register({
      name: 'edit_file',
      description: 'Edit an existing text file by replacing literal old_string with new_string. Must read_file first.',
      isConcurrencySafe: false,
      parameters: {
        file_path: { type: 'string', required: true, description: 'Target file path' },
        old_string: { type: 'string', required: true, description: 'Exact literal text to replace' },
        new_string: { type: 'string', required: true, description: 'Replacement text' },
        replace_all: { type: 'boolean', description: 'Replace all occurrences (default false)' }
      },
      execute: async (args, ctx) => await vfs.editFile(args.file_path, args.old_string, args.new_string, !!args.replace_all, ctx.agentId)
    });

    registry.register({
      name: 'delete_file',
      description: 'Delete a file from the workspace. Must read_file first.',
      isConcurrencySafe: false,
      parameters: {
        file_path: { type: 'string', required: true, description: 'File path to delete' }
      },
      execute: async (args, ctx) => await vfs.deleteFile(args.file_path, ctx.agentId)
    });

    registry.register({
      name: 'apply_patch',
      description: 'Apply a unified diff patch (@@ -old,+new @@ hunks) to an existing file. Must read_file first.',
      isConcurrencySafe: false,
      parameters: {
        file_path: { type: 'string', required: true, description: 'Target file path' },
        patch: { type: 'string', required: true, description: 'Unified diff hunks starting with @@' }
      },
      execute: async (args, ctx) => {
        const readRes = await vfs.readFile(args.file_path, { offset: 1, limit: 2000 }, ctx.agentId);
        if (!readRes || !readRes.ok) return readRes;
        const origText = readRes.content.split('\n').map(l => l.replace(/^\d+\s\|\s?/, '')).join('\n');
        const lines = origText.split('\n');
        const patchLines = String(args.patch || '').replace(/\r\n/g, '\n').split('\n');
        const hunks = [];
        let cur = null;
        for (const pl of patchLines) {
          const hm = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(pl);
          if (hm) {
            cur = { oldStart: Math.max(1, parseInt(hm[1], 10)), lines: [] };
            hunks.push(cur);
          } else if (cur && (pl.startsWith(' ') || pl.startsWith('+') || pl.startsWith('-'))) {
            cur.lines.push(pl);
          }
        }
        if (!hunks.length) {
          return { ok: false, error: 'INVALID_PATCH: no @@ hunk headers found' };
        }
        let delta = 0;
        let applied = 0;
        for (const h of hunks) {
          const oldChunk = h.lines.filter(l => !l.startsWith('+')).map(l => l.slice(1));
          const newChunk = h.lines.filter(l => !l.startsWith('-')).map(l => l.slice(1));
          let idx = Math.max(0, h.oldStart - 1 + delta);
          const matchesAt = (pos) => {
            if (pos < 0 || pos + oldChunk.length > lines.length) return false;
            for (let k = 0; k < oldChunk.length; k++) {
              if (lines[pos + k] !== oldChunk[k]) return false;
            }
            return true;
          };
          if (!matchesAt(idx)) {
            let found = -1;
            for (let pos = 0; pos <= lines.length - oldChunk.length; pos++) {
              if (matchesAt(pos)) { found = pos; break; }
            }
            if (found === -1) {
              return { ok: false, error: `PATCH_HUNK_MISMATCH at @@ -${h.oldStart}` };
            }
            idx = found;
          }
          lines.splice(idx, oldChunk.length, ...newChunk);
          delta += newChunk.length - oldChunk.length;
          applied++;
        }
        const wr = await vfs.writeFile(args.file_path, lines.join('\n'), ctx.agentId);
        return { ok: true, path: wr.path || args.file_path, appliedHunks: applied, lines: lines.length };
      }
    });

    registry.register({
      name: 'list_dir',
      description: 'List files and subdirectories in the workspace.',
      isConcurrencySafe: true,
      parameters: {
        path: { type: 'string', description: 'Directory path (default "/")' },
        max_depth: { type: 'number', description: 'Max recursion depth (default 3)' }
      },
      execute: async (args) => await vfs.listDir(args.path || '/', args.max_depth || 3)
    });

    registry.register({
      name: 'glob',
      description: 'Find workspace files matching a glob pattern (e.g. "**/*.java", "assets/**/shaders/*").',
      isConcurrencySafe: true,
      parameters: {
        pattern: { type: 'string', required: true, description: 'Glob pattern' },
        path: { type: 'string', description: 'Base directory (default "/")' }
      },
      execute: async (args) => await vfs.glob(args.pattern, args.path || '/')
    });

    registry.register({
      name: 'grep',
      description: 'Search workspace text files by regex pattern.',
      isConcurrencySafe: true,
      parameters: {
        pattern: { type: 'string', required: true, description: 'Regular expression pattern' },
        path: { type: 'string', description: 'Base directory or file (default "/")' },
        include: { type: 'string', description: 'Glob filter for filenames (e.g. "*.java")' },
        case_insensitive: { type: 'boolean', description: 'Case-insensitive search' },
        files_only: { type: 'boolean', description: 'Return only matching file paths' },
        context_lines: { type: 'number', description: 'Lines of context around each match (0-5)' }
      },
      execute: async (args) => await vfs.grep(args.pattern, {
        path: args.path,
        include: args.include,
        caseInsensitive: !!args.case_insensitive,
        filesOnly: !!args.files_only,
        contextLines: args.context_lines
      })
    });

    registry.register({
      name: 'repo_map',
      description: 'Generate a compact project tree + extracted symbols (classes, functions, shaders) for the workspace.',
      isConcurrencySafe: true,
      parameters: {
        path: { type: 'string', description: 'Base path (default "/")' },
        max_files: { type: 'number', description: 'Max files to list (default 200)' }
      },
      execute: async (args) => await vfs.buildRepoMap({ path: args.path, maxFiles: args.max_files })
    });

    // --- PC Bridge Tools (если мост подключён) ---
    if (bridge) {
      registry.register({
        name: 'shell_exec',
        description: 'Execute a shell command on the connected PC in the workspace directory (e.g. node, python3, javac, javap, git, curl).',
        isConcurrencySafe: false,
        parameters: {
          command: { type: 'string', required: true, description: 'Command line to run' },
          cwd: { type: 'string', description: 'Working directory relative to workspace root' },
          timeout_ms: { type: 'number', description: 'Timeout in milliseconds (default 30000, max 120000)' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'PC Bridge is not connected. Enable/start pc-bridge and connect via Chrome Extension or localhost.' };
          }
          return await bridge.call('shell/exec', {
            command: args.command,
            cwd: args.cwd,
            timeout_ms: args.timeout_ms
          }, Math.min(125000, (args.timeout_ms || 30000) + 5000));
        }
      });

      registry.register({
        name: 'download_file',
        description: 'Download a URL directly to the PC workspace via PC Bridge (bypasses browser CORS) and optionally extract .zip/.jar archives.',
        isConcurrencySafe: false,
        parameters: {
          url: { type: 'string', required: true, description: 'HTTP/HTTPS URL to download' },
          dest_path: { type: 'string', required: true, description: 'Destination path in workspace (e.g. "/mod.jar")' },
          extract: { type: 'boolean', description: 'Automatically extract if .zip or .jar (default false)' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'PC Bridge is not connected.' };
          }
          return await bridge.call('net/download', {
            url: args.url,
            dest_path: args.dest_path,
            extract: !!args.extract
          }, 60000);
        }
      });

      registry.register({
        name: 'inspect_archive',
        description: 'Extract a .zip or .jar archive in the workspace and generate .classinfo.txt constant-pool summaries for JVM .class files.',
        isConcurrencySafe: false,
        parameters: {
          file_path: { type: 'string', required: true, description: 'Path to .zip/.jar file in workspace' },
          dest_dir: { type: 'string', description: 'Destination directory (optional)' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'inspect_archive requires Wibecoder PC Bridge to be connected.' };
          }
          return await bridge.call('fs/archive_inspect', { file_path: args.file_path, dest_dir: args.dest_dir }, 60000);
        }
      });

      registry.register({
        name: 'code_interpreter',
        description: 'Execute Python code locally in the PC workspace (tries python, py -3, python3). Returns stdout, stderr, and exitCode.',
        isConcurrencySafe: false,
        parameters: {
          code: { type: 'string', required: true, description: 'Python source code to execute' },
          cwd: { type: 'string', description: 'Optional working directory inside workspace' },
          timeout_ms: { type: 'number', description: 'Timeout in ms (default 30000)' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'code_interpreter requires Wibecoder PC Bridge to be connected.' };
          }
          return await bridge.call('code/python', {
            code: args.code,
            cwd: args.cwd,
            timeout_ms: args.timeout_ms || 30000
          }, (args.timeout_ms || 30000) + 10000);
        }
      });

      registry.register({
        name: 'capture_screenshot',
        description: 'Capture a screenshot of the Windows desktop (or a region) as base64 JPEG.',
        isConcurrencySafe: true,
        parameters: {
          region: { type: 'object', description: 'Optional { x, y, width, height }' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'capture_screenshot requires Wibecoder PC Bridge to be connected.' };
          }
          return await bridge.call('desktop/screenshot', { region: args.region }, 15000);
        }
      });

      registry.register({
        name: 'computer_use',
        description: 'Control the Windows desktop (mouse/keyboard actions: move, click, double_click, right_click, scroll, type, key/hotkey, wait, screenshot).',
        isConcurrencySafe: false,
        parameters: {
          actions: { type: 'array', required: true, description: 'Array of action objects, e.g. [{"type":"click","x":100,"y":200},{"type":"type","text":"hello"}]' }
        },
        execute: async (args) => {
          if (!bridge.shouldUseBridge()) {
            return { ok: false, error: 'computer_use requires Wibecoder PC Bridge to be connected.' };
          }
          return await bridge.call('desktop/computer_use', { actions: args.actions }, 60000);
        }
      });
    }

    // --- Spill Inspection Tools ---
    registry.register({
      name: 'read_spill',
      description: 'Read a slice of an oversized tool result stored in spill://.',
      isConcurrencySafe: true,
      skipSpill: true,
      parameters: {
        uri: { type: 'string', required: true, description: 'Spill URI (e.g. "spill://spill_1_...")' },
        offset: { type: 'number', description: '1-based start line (default 1)' },
        limit: { type: 'number', description: 'Number of lines (default 200)' }
      },
      execute: (args) => spill.readSpill(args.uri, args.offset || 1, args.limit || 200)
    });

    registry.register({
      name: 'grep_spill',
      description: 'Search inside an oversized spill:// result by regex.',
      isConcurrencySafe: true,
      skipSpill: true,
      parameters: {
        uri: { type: 'string', required: true, description: 'Spill URI' },
        pattern: { type: 'string', required: true, description: 'Regex pattern' }
      },
      execute: (args) => spill.grepSpill(args.uri, args.pattern)
    });

    // --- Todo & Plan Tools ---
    registry.register({
      name: 'todo_write',
      description: 'Create or update the structured task checklist for multi-step work.',
      isConcurrencySafe: false,
      skipSpill: true,
      parameters: {
        todos: { type: 'array', required: true, description: 'Array of { id, content, status: "pending"|"in_progress"|"completed"|"cancelled" }' }
      },
      execute: (args, ctx) => {
        const items = todoManager.setTodos(args.todos, ctx.step || 0);
        return { ok: true, count: items.length, todos: items };
      }
    });

    registry.register({
      name: 'enter_plan_mode',
      description: 'Enter planning mode before making complex changes.',
      isConcurrencySafe: false,
      skipSpill: true,
      parameters: { reason: { type: 'string', description: 'Why entering plan mode' } },
      execute: (args) => planMode.enter(args.reason || '')
    });

    registry.register({
      name: 'exit_plan_mode',
      description: 'Exit planning mode with the finalized plan and begin execution.',
      isConcurrencySafe: false,
      skipSpill: true,
      parameters: { plan: { type: 'string', description: 'Summary of the approved plan' } },
      execute: (args) => planMode.exit(args.plan || '')
    });

    // --- Web Tools (через CF_worker.txt) ---
    if (webClient) {
      registry.register({
        name: 'web_search',
        description: 'Search the web using configured search providers (you, firecrawl, tavily).',
        isConcurrencySafe: true,
        parameters: {
          queries: { type: 'array', description: 'Array of 1-5 concise search query strings (or single query via "query")' },
          query: { type: 'string', description: 'Single search query string (alias for queries)' },
          max_results: { type: 'number', description: 'Max results per query (default 6)' }
        },
        execute: async (args, ctx) => {
          let q = args.queries;
          if (typeof q === 'string' && q.trim()) q = [q.trim()];
          if ((!Array.isArray(q) || !q.length) && typeof args.query === 'string' && args.query.trim()) {
            q = [args.query.trim()];
          }
          if (!Array.isArray(q) || !q.length) {
            throw new Error('TOOL_ARGS_ERROR: "web_search" requires "queries" (array of strings) or "query" (string)');
          }
          return webClient.search(q, args.max_results, ctx.signal);
        }
      });

      registry.register({
        name: 'web_fetch',
        description: 'Fetch and extract readable content from one or more URLs.',
        isConcurrencySafe: true,
        parameters: {
          urls: { type: 'array', description: 'Array of 1-5 URLs to fetch (or single URL via "url")' },
          url: { type: 'string', description: 'Single URL (alias for urls)' },
          goal: { type: 'string', description: 'What information you want from these pages' }
        },
        execute: async (args, ctx) => {
          let u = args.urls;
          if (typeof u === 'string' && u.trim()) u = [u.trim()];
          if ((!Array.isArray(u) || !u.length) && typeof args.url === 'string' && args.url.trim()) {
            u = [args.url.trim()];
          }
          if (!Array.isArray(u) || !u.length) {
            throw new Error('TOOL_ARGS_ERROR: "web_fetch" requires "urls" (array of strings) or "url" (string)');
          }
          return webClient.fetch(u, args.goal, ctx.signal);
        }
      });
    }

    // --- Programmatic Tool Calling (PTC): run_code ---
    registry.register({
      name: 'run_code',
      description: 'Execute JavaScript in a sandboxed async environment with access to `tools.*` (read_file, grep, glob, repo_map, write_file, edit_file, web_search, web_fetch, read_spill) and `inspect(val)`. Ideal for batch-processing ~5MB+ projects, extracting constants/equations, or porting code without flooding context.',
      isConcurrencySafe: false,
      parameters: {
        code: { type: 'string', required: true, description: 'Async JavaScript code body. Use `return ...` to return a summary.' }
      },
      execute: async (args, ctx) => {
        const logs = [];
        const ptcTools = {};
        for (const t of registry.list()) {
          if (t.name === 'run_code') continue;
          ptcTools[t.name] = async (toolArgs = {}) => {
            const r = await registry.execute(t.name, toolArgs, { ...ctx, maxInlineChars: 500000 });
            if (!r.ok) throw new Error(r.output);
            return r.raw !== undefined ? r.raw : r.output;
          };
        }
        const inspect = (val, maxChars = 4000) => {
          const s = typeof val === 'string' ? val : JSON.stringify(val, null, 2);
          logs.push(s.length > maxChars ? s.slice(0, maxChars) + '\n...[inspect truncated]' : s);
        };
        const ptcConsole = {
          log: (...a) => logs.push(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')),
          warn: (...a) => logs.push('[warn] ' + a.map(String).join(' ')),
          error: (...a) => logs.push('[error] ' + a.map(String).join(' '))
        };

        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const fn = new AsyncFunction('tools', 'inspect', 'console', 'vfs', args.code);
        const result = await fn(ptcTools, inspect, ptcConsole, vfs);
        return {
          ok: true,
          logs: logs.slice(0, 100),
          result: result === undefined ? null : result
        };
      }
    });
  }

  global.DSHTools = {
    RepeatToolReminder,
    TodoManager,
    PlanModeController,
    ToolRegistry,
    registerStandardTools,
    parseToolCalls,
    canonicalCallSignature
  };
})(typeof window !== 'undefined' ? window : globalThis);
