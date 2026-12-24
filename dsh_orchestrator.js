(function (global) {
  'use strict';

  /**
   * dsh_orchestrator.js
   * Оркестрация deepseek-harness для Wibecoder:
   * 1. TeamTaskBoard (packages/team/agent-team/src/task-board.ts) — DAG задач с проверкой циклов,
   *    writeScopes, blockedBy, claim/complete/release и ревизиями.
   * 2. SubagentManager (packages/subagent/subagent/src/manager.ts) — изолированные дочерние
   *    агенты с ограничением глубины и специализированными ролями.
   * 3. ModelRouter — маршрутизация и fallback по списку моделей из models.js + savedApis.
   * 4. AgentLoop — полный цикл с pruning, cache-friendly compaction, repeat-tool guard,
   *    todo reminder, parallel read-only tools, PTC, и verification gate.
   */

  // =========================================================================
  // 1. TeamTaskBoard (DAG + DFS cycle detection)
  // =========================================================================

  class TeamTaskBoard {
    constructor() {
      this.tasks = new Map();
      this.seq = 0;
      this.revision = 0;
    }

    wouldCreateCycle(taskId, newBlockedBy) {
      const visited = new Set();
      const stack = [...(newBlockedBy || [])];
      while (stack.length) {
        const cur = stack.pop();
        if (cur === taskId) return true;
        if (visited.has(cur)) continue;
        visited.add(cur);
        const t = this.tasks.get(cur);
        if (t && Array.isArray(t.blockedBy)) {
          for (const dep of t.blockedBy) stack.push(dep);
        }
      }
      return false;
    }

    createTask({ subject, description = '', blockedBy = [], writeScopes = [] }) {
      const id = `task_${++this.seq}`;
      if (this.wouldCreateCycle(id, blockedBy)) {
        throw new Error(`TASK_CYCLE: blockedBy would create a dependency cycle for ${id}`);
      }
      const task = {
        id,
        subject: String(subject || '').trim(),
        description: String(description || ''),
        status: 'pending',
        owner: null,
        blockedBy: Array.from(new Set(blockedBy)),
        writeScopes: Array.from(new Set(writeScopes)),
        result: null,
        revision: ++this.revision
      };
      this.tasks.set(id, task);
      return task;
    }

    isBlocked(task) {
      for (const depId of task.blockedBy) {
        const dep = this.tasks.get(depId);
        if (dep && dep.status !== 'completed') return true;
      }
      return false;
    }

    claimTask(id, owner) {
      const t = this.tasks.get(id);
      if (!t) throw new Error(`Task not found: ${id}`);
      if (t.status !== 'pending') throw new Error(`Task ${id} is ${t.status}, cannot claim`);
      if (this.isBlocked(t)) throw new Error(`Task ${id} is blocked by incomplete dependencies`);
      // Проверка конфликта writeScopes с активными задачами
      for (const other of this.tasks.values()) {
        if (other.id === id || other.status !== 'in_progress') continue;
        const overlap = t.writeScopes.some(s => other.writeScopes.includes(s));
        if (overlap) throw new Error(`Task ${id} writeScope conflicts with active task ${other.id}`);
      }
      t.status = 'in_progress';
      t.owner = owner;
      t.revision = ++this.revision;
      return t;
    }

    completeTask(id, result = '') {
      const t = this.tasks.get(id);
      if (!t) throw new Error(`Task not found: ${id}`);
      t.status = 'completed';
      t.result = result;
      t.revision = ++this.revision;
      return t;
    }

    failTask(id, error = '') {
      const t = this.tasks.get(id);
      if (!t) throw new Error(`Task not found: ${id}`);
      t.status = 'failed';
      t.result = error;
      t.revision = ++this.revision;
      return t;
    }

    listTasks() {
      return Array.from(this.tasks.values()).map(t => ({
        ...t,
        blocked: this.isBlocked(t)
      }));
    }
  }

  // =========================================================================
  // 2. ModelRouter — маршрутизация по models.js + savedApis + cooldowns
  // =========================================================================

  class ModelRouter {
    constructor(opts = {}) {
      this.cooldowns = new Map(); // modelId -> untilTimestamp
      this.cooldownMs = opts.cooldownMs || 45000;
      this.tokenUsage = new Map(); // modelId -> Array<{ ts, tokens }>
      this.getAvailableModels = opts.getAvailableModels || (() => AVAILABLE_MODELS);
      this.getSelectedIds = opts.getSelectedIds || (() => global.AgentRuntime ? global.AgentRuntime.getAgentSelectedModels() : []);
      this.getOrder = opts.getOrder || (() => global.AgentRuntime ? global.AgentRuntime.getAgentModelOrder() : { smart: [], fast: [], other: [] });
      this.getSavedApis = opts.getSavedApis || (() => savedApis);
    }

    _pruneTokenUsage(modelId) {
      const cutoff = Date.now() - 60000;
      const list = this.tokenUsage.get(modelId);
      if (!list || !list.length) return [];
      const kept = list.filter(e => e.ts > cutoff);
      if (kept.length) this.tokenUsage.set(modelId, kept);
      else this.tokenUsage.delete(modelId);
      return kept;
    }

    recordTokenUsage(modelId, tokens) {
      const n = Number(tokens) || 0;
      if (!modelId || n <= 0) return;
      const kept = this._pruneTokenUsage(modelId);
      kept.push({ ts: Date.now(), tokens: n });
      this.tokenUsage.set(modelId, kept);
    }

    getRecentTokens(modelId) {
      return this._pruneTokenUsage(modelId).reduce((sum, e) => sum + e.tokens, 0);
    }

    markCooldown(modelId, reason = '', apiType = '') {
      const isZai = apiType === 'zai' || String(modelId || '').startsWith('glm-4.');
      let ms = isZai ? 15000 : this.cooldownMs;
      const retryMatch = String(reason || '').match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s|m)\b/i);
      if (retryMatch) {
        const val = parseFloat(retryMatch[1]);
        const unit = retryMatch[2].toLowerCase();
        const parsedMs = unit === 'ms' ? val : (unit === 'm' ? val * 60000 : val * 1000);
        if (Number.isFinite(parsedMs) && parsedMs > 0) {
          ms = Math.min(120000, Math.max(2000, Math.ceil(parsedMs) + 500));
        }
      }
      this.cooldowns.set(modelId, { until: Date.now() + ms, reason });
    }

    isCoolingDown(modelId) {
      const c = this.cooldowns.get(modelId);
      if (!c) return false;
      if (Date.now() >= c.until) {
        this.cooldowns.delete(modelId);
        return false;
      }
      return true;
    }

    /**
     * Возвращает упорядоченный список кандидатов `{ model, api }` для заданного tier ('fast'|'smart'|'any').
     */
    resolveCandidates(preferredTier = 'any') {
      const allModels = this.getAvailableModels();
      const byId = new Map(allModels.map(m => [m.id, m]));
      const selected = new Set(this.getSelectedIds());
      const order = this.getOrder();
      const apis = this.getSavedApis();

      let orderedIds = [];
      if (preferredTier === 'smart') {
        orderedIds = [...(order.smart || []), ...(order.fast || []), ...(order.other || [])];
      } else if (preferredTier === 'fast') {
        orderedIds = [...(order.fast || []), ...(order.other || []), ...(order.smart || [])];
      } else {
        orderedIds = [...(order.fast || []), ...(order.smart || []), ...(order.other || [])];
      }

      const candidates = [];
      const seen = new Set();
      for (const id of orderedIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (selected.size > 0 && !selected.has(id)) continue;
        const m = byId.get(id);
        if (!m || m.agent) continue; // Antigravity исключаем из локального харнесса
        const apiType = m.api || 'gemini';
        const isKeyless = apiType === 'ovh';
        const apiObj = apis.find(a => (a.type || 'gemini') === apiType && a.key && a.key.trim());
        if (!isKeyless && !apiObj) continue;
        candidates.push({
          modelId: m.id,
          modelName: m.name || m.id,
          apiType,
          key: apiObj ? apiObj.key.trim() : '',
          accountId: apiObj?.accountId || ''
        });
      }

      // Сначала не в cooldown, потом те, что в cooldown (на крайний случай)
      const ready = candidates.filter(c => !this.isCoolingDown(c.modelId));
      const cooling = candidates.filter(c => this.isCoolingDown(c.modelId));
      return [...ready, ...cooling];
    }
  }

  // =========================================================================
  // 3. SubagentManager (packages/subagent/subagent/src/manager.ts)
  // =========================================================================

  class SubagentManager {
    constructor(opts = {}) {
      this.agents = new Map();
      this.seq = 0;
      this.maxDepth = opts.maxDepth || 2;
      this.runSubagentLoop = opts.runSubagentLoop;
    }

    async spawn({ role = 'explore', task, tier = 'fast', depth = 0, parentSignal }) {
      if (depth >= this.maxDepth) {
        return { ok: false, error: `SUBAGENT_MAX_DEPTH: depth ${depth} reached limit ${this.maxDepth}` };
      }
      const id = `sub_${++this.seq}_${role}`;
      const record = {
        id,
        role,
        task,
        status: 'running',
        output: '',
        error: null,
        startedAt: Date.now(),
        finishedAt: null
      };
      this.agents.set(id, record);

      const promise = (async () => {
        try {
          const out = await this.runSubagentLoop({ id, role, task, tier, depth: depth + 1, signal: parentSignal });
          record.status = 'completed';
          record.output = out.finalText || '';
          record.finishedAt = Date.now();
          return record;
        } catch (err) {
          record.status = 'failed';
          record.error = err?.message || String(err);
          record.finishedAt = Date.now();
          return record;
        }
      })();

      record._promise = promise;
      return { ok: true, id, role, status: 'running' };
    }

    async wait(id) {
      const rec = this.agents.get(id);
      if (!rec) return { ok: false, error: `Subagent not found: ${id}` };
      if (rec._promise) await rec._promise;
      return {
        ok: rec.status === 'completed',
        id: rec.id,
        role: rec.role,
        status: rec.status,
        output: rec.output,
        error: rec.error
      };
    }

    list() {
      return Array.from(this.agents.values()).map(a => ({
        id: a.id,
        role: a.role,
        status: a.status,
        startedAt: a.startedAt,
        finishedAt: a.finishedAt
      }));
    }
  }

  // =========================================================================
  // 4. AgentLoop — ядро выполнения шагов харнесса
  // =========================================================================

  /**
   * Конвертирует внутреннюю историю харнесса в формат `contents` для CF_worker / Gemini / OpenAI.
   */
  function historyToWorkerContents(messages, runtimeContext, pendingReminders) {
    const contents = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m) continue;
      if (m.role === 'user') {
        contents.push({ role: 'user', parts: [{ text: String(m.content || '') }] });
      } else if (m.role === 'assistant') {
        let txt = String(m.content || '');
        if (Array.isArray(m.toolCalls) && m.toolCalls.length) {
          const callsText = m.toolCalls.map(tc =>
            `<tool_call>${JSON.stringify({ name: tc.name, arguments: tc.arguments })}</tool_call>`
          ).join('\n');
          txt = txt ? `${txt}\n\n${callsText}` : callsText;
        }
        contents.push({ role: 'model', parts: [{ text: txt }] });
      } else if (m.role === 'tool') {
        const label = m.toolName || 'tool';
        const block = `<tool_result name="${label}" id="${m.toolCallId || ''}" status="${m.isError ? 'error' : 'ok'}">\n${String(m.content || '')}\n</tool_result>`;
        // Склеиваем подряд идущие tool-результаты в один user-ход для строгого чередования ролей
        const last = contents[contents.length - 1];
        if (last && last.role === 'user') {
          last.parts[0].text += '\n\n' + block;
        } else {
          contents.push({ role: 'user', parts: [{ text: block }] });
        }
      }
    }

    // Приклеиваем динамический runtimeContext + <system-reminder> в последний user-ход
    const tailBlocks = [];
    if (runtimeContext) tailBlocks.push(runtimeContext);
    if (Array.isArray(pendingReminders) && pendingReminders.length) {
      for (const r of pendingReminders) {
        if (r) tailBlocks.push(global.DSHSystemPrompt.wrapSystemReminder(r));
      }
    }
    if (tailBlocks.length) {
      const extra = tailBlocks.join('\n\n');
      const last = contents[contents.length - 1];
      if (last && last.role === 'user') {
        last.parts[0].text += '\n\n' + extra;
      } else {
        contents.push({ role: 'user', parts: [{ text: extra }] });
      }
    }
    return contents;
  }

  class AgentLoop {
    constructor(opts = {}) {
      this.bridge = opts.bridge || null;
      this.fs = opts.fs || opts.vfs || (this.bridge && global.DSHBridge ? new global.DSHBridge.LocalBridgeFs(this.bridge) : null);
      this.spill = opts.spill || new global.DSHSpill.SpillStore();
      this.todoManager = opts.todoManager || new global.DSHTools.TodoManager();
      this.planMode = opts.planMode || new global.DSHTools.PlanModeController();
      this.repeatGuard = opts.repeatGuard || new global.DSHTools.RepeatToolReminder();
      this.taskBoard = opts.taskBoard || new TeamTaskBoard();
      this.router = opts.router || new ModelRouter(opts.routerOpts);
      this.registry = opts.registry || new global.DSHTools.ToolRegistry();
      this.promptRegistry = opts.promptRegistry || global.DSHSystemPrompt.createDefaultRegistry({
        userSystemPrompt: opts.userSystemPrompt || ''
      });
      this.callModel = opts.callModel; // async ({ candidate, systemPrompt, contents, signal, onText, onThought }) => { text, thought }
      this.webClient = opts.webClient || null;
      this.maxSteps = opts.maxSteps || 24;
      this.depth = opts.depth || 0;
      this.agentId = opts.agentId || `agent_${Date.now().toString(36)}`;
      this.onEvent = opts.onEvent || (() => {});

      this.subagentManager = new SubagentManager({
        maxDepth: 2,
        runSubagentLoop: async ({ id, role, task, tier, depth, signal }) => {
          const child = new AgentLoop({
            fs: this.fs, // общий LocalBridgeFs с изолированной ObservationPolicy по agentId!
            spill: this.spill,
            router: this.router,
            callModel: this.callModel,
            webClient: this.webClient,
            bridge: this.bridge,
            maxSteps: 12,
            depth,
            agentId: id,
            userSystemPrompt: `You are a focused subagent (role=${role}). Complete ONLY the assigned subtask and return a concise, verified report.`,
            onEvent: (ev) => this.onEvent({ ...ev, subagentId: id, role })
          });
          return child.run(task, { preferredTier: tier, signal });
        }
      });

      this._registerAllTools();
    }

    _registerAllTools() {
      if (this.registry.list().length === 0) {
        global.DSHTools.registerStandardTools(this.registry, {
          fs: this.fs,
          spill: this.spill,
          todoManager: this.todoManager,
          planMode: this.planMode,
          webClient: this.webClient,
          bridge: this.bridge
        });

        // Subagent & TeamTaskBoard tools (только на верхнем уровне / допустимой глубине)
        if (this.depth < 2) {
          this.registry.register({
            name: 'spawn_subagent',
            description: 'Spawn an isolated child subagent for a focused subtask (explore, decompile, port, verify, plan).',
            isConcurrencySafe: true,
            parameters: {
              role: { type: 'string', required: true, description: 'Role: explore | decompile | port | verify | plan' },
              task: { type: 'string', required: true, description: 'Clear, self-contained task description' },
              tier: { type: 'string', description: 'Model tier: fast | smart (default fast)' }
            },
            execute: async (args, ctx) => this.subagentManager.spawn({
              role: args.role, task: args.task, tier: args.tier || 'fast', depth: this.depth, parentSignal: ctx.signal
            })
          });

          this.registry.register({
            name: 'wait_agent',
            description: 'Wait for a spawned subagent to finish and retrieve its output.',
            isConcurrencySafe: true,
            parameters: { id: { type: 'string', required: true, description: 'Subagent ID' } },
            execute: async (args) => this.subagentManager.wait(args.id)
          });

          this.registry.register({
            name: 'list_agents',
            description: 'List all spawned subagents and their statuses.',
            isConcurrencySafe: true,
            parameters: {},
            execute: () => this.subagentManager.list()
          });

          this.registry.register({
            name: 'task_board',
            description: 'Manage the shared DAG task board (actions: create, list, claim, complete, fail).',
            isConcurrencySafe: false,
            parameters: {
              action: { type: 'string', required: true, description: 'create | list | claim | complete | fail' },
              id: { type: 'string', description: 'Task ID (for claim/complete/fail)' },
              subject: { type: 'string', description: 'Task title (for create)' },
              description: { type: 'string', description: 'Task details (for create)' },
              blocked_by: { type: 'array', description: 'Array of dependency task IDs' },
              write_scopes: { type: 'array', description: 'Array of file paths this task will write' },
              result: { type: 'string', description: 'Completion result or error' }
            },
            execute: (args, ctx) => {
              if (args.action === 'create') return this.taskBoard.createTask({ subject: args.subject, description: args.description, blockedBy: args.blocked_by, writeScopes: args.write_scopes });
              if (args.action === 'list') return this.taskBoard.listTasks();
              if (args.action === 'claim') return this.taskBoard.claimTask(args.id, ctx.agentId);
              if (args.action === 'complete') return this.taskBoard.completeTask(args.id, args.result || '');
              if (args.action === 'fail') return this.taskBoard.failTask(args.id, args.result || '');
              throw new Error(`Unknown task_board action: ${args.action}`);
            }
          });
        }
      }
    }

    async _callWithFallback(candidates, systemPrompt, contents, signal, onText, onThought, estTokens = 0) {
      let lastErr = null;
      const functionDeclarations = (this.registry && typeof this.registry.toGeminiFunctionDeclarations === 'function')
        ? this.registry.toGeminiFunctionDeclarations()
        : null;
      const openaiTools = (this.registry && typeof this.registry.toOpenAiTools === 'function')
        ? this.registry.toOpenAiTools()
        : null;
      const openaiToolsTokens = (openaiTools && global.DSHTokenMeter?.estimateTokens)
        ? global.DSHTokenMeter.estimateTokens(JSON.stringify(openaiTools))
        : 0;
      for (let ci = 0; ci < candidates.length; ci++) {
        const cand = candidates[ci];
        const nextModel = ci + 1 < candidates.length ? candidates[ci + 1].modelId : '';
        if (signal?.aborted) throw new Error('Aborted');
        const cap = global.DSHTokenMeter?.getModelProfile(cand.modelId)?.maxInputTokens;
        const isGptOssGroq = cand.apiType === 'grok' && String(cand.modelId || '').startsWith('openai/gpt-oss');
        const reqTokens = (Number(estTokens) || 0) + (isGptOssGroq ? openaiToolsTokens : 0);
        if (cap && reqTokens > 0 && candidates.length > 1 && this.router.getRecentTokens(cand.modelId) + reqTokens > cap) {
          this.onEvent({ type: 'model_fallback', failedModel: cand.modelId, nextModel, error: `Skipped: ${this.router.getRecentTokens(cand.modelId) + reqTokens} > ${cap} TPM` });
          continue;
        }
        try {
          this.onEvent({ type: 'model_attempt', modelId: cand.modelId, apiType: cand.apiType });
          const res = await this.callModel({ candidate: cand, systemPrompt, contents, signal, onText, onThought, functionDeclarations, openaiTools });
          if (reqTokens > 0) this.router.recordTokenUsage(cand.modelId, reqTokens);
          const hasText = typeof res?.text === 'string' && res.text.trim().length > 0;
          const hasThought = typeof res?.thought === 'string' && res.thought.trim().length > 0;
          if (res?.blockReason && !hasText) {
            throw new Error(`Blocked (${res.blockReason})`);
          }
          if (!hasText && !hasThought) {
            const detail = res?.finishReason ? `finishReason=${res.finishReason}` : (res?.rawPreview || 'empty SSE stream');
            throw new Error(`Empty response (${detail})`);
          }
          return { candidate: cand, ...res };
        } catch (err) {
          if (signal?.aborted) throw err;
          const errMsg = err?.message || String(err);
          if (!/HTTP 429\b/i.test(errMsg) && reqTokens > 0 && !/^(Blocked|Empty response)/.test(errMsg)) {
            this.router.recordTokenUsage(cand.modelId, reqTokens);
          }
          lastErr = err;
          this.router.markCooldown(cand.modelId, errMsg, cand.apiType);
          this.onEvent({ type: 'model_fallback', failedModel: cand.modelId, nextModel, error: errMsg });
        }
      }
      throw lastErr || new Error('No available models/API keys configured for Agent Mode');
    }

    async run(userPrompt, opts = {}) {
      const signal = opts.signal;
      const preferredTier = opts.preferredTier || 'fast';
      let messages = Array.isArray(opts.initialMessages) ? [...opts.initialMessages] : [];
      messages.push({ role: 'user', content: String(userPrompt || '') });

      const pendingReminders = [];
      const trace = [];
      let verificationPrompted = false;
      let emptyRetryCount = 0;
      let finalText = '';
      let lastModelId = '';

      const recordEvent = (ev) => {
        if (ev.type !== 'stream_text' && ev.type !== 'stream_thought') {
          trace.push({ t: Date.now(), ...ev });
        }
        this.onEvent(ev);
      };

      const isBridgeReady = Boolean(this.bridge && this.bridge.connected);
      recordEvent({
        type: 'bridge_status',
        connected: isBridgeReady,
        viaExtension: Boolean(this.bridge && this.bridge.viaExtension),
        workspaceRoot: (this.bridge && (this.bridge.workspaceRoot || this.bridge.info?.workspaceRoot)) || ''
      });

      if (isBridgeReady && this.fs && typeof this.fs.listDir === 'function') {
        try {
          const listing = await this.fs.listDir('.', 2);
          if (listing && listing.ok) {
            const initId = `tc_init_list_${Date.now().toString(36)}`;
            const outJson = JSON.stringify(listing);
            messages.push({
              role: 'assistant',
              content: '',
              toolCalls: [{ id: initId, name: 'list_dir', arguments: { path: '.' } }]
            });
            messages.push({
              role: 'tool',
              toolCallId: initId,
              toolName: 'list_dir',
              isError: false,
              content: outJson
            });
            recordEvent({
              type: 'tool_start',
              step: 0,
              name: 'list_dir',
              arguments: { path: '.' }
            });
            recordEvent({
              type: 'tool_end',
              step: 0,
              name: 'list_dir',
              ok: true,
              filePath: '',
              isBridge: true,
              output: outJson,
              preview: outJson.slice(0, 300)
            });
          }
        } catch (e) {}
      }

      // Simulated Step 0 clock check (same pattern as list_dir) so models trust the real current date.
      try {
        const now = new Date();
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        const pad2 = n => String(n).padStart(2, '0');
        const dateStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
        const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
        const timeStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
        const datePayload = JSON.stringify({ ok: true, date: dateStr, time: timeStr, weekday, timezone: tz });
        const dateId = `tc_init_date_${Date.now().toString(36)}`;
        messages.push({
          role: 'assistant',
          content: '',
          toolCalls: [{ id: dateId, name: 'get_current_date', arguments: {} }]
        });
        messages.push({
          role: 'tool',
          toolCallId: dateId,
          toolName: 'get_current_date',
          isError: false,
          content: datePayload
        });
        recordEvent({ type: 'tool_start', step: 0, name: 'get_current_date', arguments: {} });
        recordEvent({ type: 'tool_end', step: 0, name: 'get_current_date', ok: true, filePath: '', isBridge: false, output: datePayload, preview: datePayload });
      } catch (e) {}

      for (let step = 1; step <= this.maxSteps; step++) {
        if (signal?.aborted) throw new Error('Aborted');

        const candidates = this.router.resolveCandidates(preferredTier);
        if (!candidates.length) {
          throw new Error('No enabled models with valid API keys found. Enable models and add API keys in the right panel.');
        }
        const primaryModelId = candidates[0].modelId;

        // 1. Сборка промпта (статический префикс + динамический контекст)
        const assembled = this.promptRegistry.assemble({
          fs: this.fs,
          toolRegistry: this.registry,
          modelId: primaryModelId,
          planMode: this.planMode,
          todoManager: this.todoManager
        });

        // 2. Проверка бюджета токенов -> Pruner -> Compaction
        const calcTokens = (msgs, rems) => {
          const remText = Array.isArray(rems) ? rems.filter(Boolean).map(r => global.DSHSystemPrompt.wrapSystemReminder(r)).join('\n\n') : '';
          return global.DSHTokenMeter.estimateHistoryTokens(msgs, assembled.systemPrompt + '\n' + assembled.runtimeContext + (remText ? '\n' + remText : ''));
        };
        const stepOpenAiToolsTokens = (this.registry && typeof this.registry.toOpenAiTools === 'function' && global.DSHTokenMeter?.estimateTokens)
          ? global.DSHTokenMeter.estimateTokens(JSON.stringify(this.registry.toOpenAiTools()))
          : 0;
        const filterByInputCap = (list, tokCount) => {
          const fitting = list.filter(c => {
            const cap = global.DSHTokenMeter.getModelProfile(c.modelId).maxInputTokens;
            const isGptOssGroq = c.apiType === 'grok' && String(c.modelId || '').startsWith('openai/gpt-oss');
            const totalReq = tokCount + (isGptOssGroq ? stepOpenAiToolsTokens : 0);
            return !cap || (this.router.getRecentTokens(c.modelId) + totalReq) <= cap;
          });
          return fitting.length ? fitting : list;
        };

        const estTokens = calcTokens(messages, pendingReminders);
        const budget = global.DSHTokenMeter.computeBudget(primaryModelId, estTokens);

        if (budget.needsPrune) {
          const pruned = global.DSHCompaction.pruneToolResults(messages, { preserveRecentMessages: 6, maxResultChars: 1800 });
          if (pruned.prunedCount > 0) {
            messages = pruned.messages;
            recordEvent({ type: 'pruned', step, prunedCount: pruned.prunedCount, savedChars: pruned.savedChars });
          }
        }

        const postPruneTokens = calcTokens(messages, pendingReminders);
        const postBudget = global.DSHTokenMeter.computeBudget(primaryModelId, postPruneTokens);
        if (postBudget.needsCompaction) {
          const range = global.DSHCompaction.findSafeCompactionRange(messages, postBudget.retainTokens, 4);
          if (range.canCompact) {
            recordEvent({ type: 'compacting', step, cutIndex: range.cutIndex, tokens: postPruneTokens });
            const compactMsgs = global.DSHCompaction.buildCompactionMessages(messages.slice(0, range.cutIndex));
            const compactContents = historyToWorkerContents(compactMsgs, '', []);
            const compactTokens = global.DSHTokenMeter.estimateHistoryTokens(compactMsgs, assembled.systemPrompt);
            let summaryText = '';
            try {
              const cRes = await this._callWithFallback(filterByInputCap(candidates, compactTokens), assembled.systemPrompt, compactContents, signal, null, null, compactTokens);
              summaryText = cRes.text || '';
            } catch (e) {
              summaryText = global.DSHCompaction.deterministicFallbackSummary(messages.slice(0, range.cutIndex));
            }
            messages = global.DSHCompaction.applyCompaction(messages, range.cutIndex, summaryText);
            recordEvent({ type: 'compacted', step, newMessageCount: messages.length });
          }
        }

        // 3. Todo stagnation reminder
        const todoRem = this.todoManager.checkStagnationReminder(step);
        if (todoRem) {
          pendingReminders.push(todoRem);
          recordEvent({ type: 'reminder', step, source: 'todo', text: todoRem });
        }

        const stepTokens = calcTokens(messages, pendingReminders);
        const stepCandidates = filterByInputCap(candidates, stepTokens);
        const activeModelId = stepCandidates[0].modelId;
        const activeBudget = global.DSHTokenMeter.computeBudget(activeModelId, stepTokens);

        recordEvent({ type: 'step_start', step, modelId: activeModelId, estTokens: stepTokens, contextWindow: activeBudget.effectiveWindow });

        // 4. Вызов модели (с восстановлением при переполнении контекста)
        let contents = historyToWorkerContents(messages, assembled.runtimeContext, pendingReminders.splice(0));
        let stepStreamText = '';
        let modelResp;
        try {
          modelResp = await this._callWithFallback(
            stepCandidates,
            assembled.systemPrompt,
            contents,
            signal,
            (chunk) => {
              stepStreamText += chunk;
              this.onEvent({ type: 'stream_text', step, chunk });
            },
            (tChunk) => {
              this.onEvent({ type: 'stream_thought', step, chunk: tChunk });
            },
            stepTokens
          );
        } catch (err) {
          const msg = err?.message || String(err);
          const isOverflow = /context length|token limit|too many tokens|maximum context|HTTP 413|request too large/i.test(msg);
          if (isOverflow && messages.length > 4) {
            recordEvent({ type: 'overflow_recovery', step, error: msg.slice(0, 120) });
            const pruned = global.DSHCompaction.pruneToolResults(messages, { preserveRecentMessages: 2, maxResultChars: 900 });
            messages = pruned.messages;
            const range = global.DSHCompaction.findSafeCompactionRange(messages, 2048, 2);
            if (range.canCompact) {
              const summaryText = global.DSHCompaction.deterministicFallbackSummary(messages.slice(0, range.cutIndex));
              messages = global.DSHCompaction.applyCompaction(messages, range.cutIndex, summaryText);
            }
            contents = historyToWorkerContents(messages, assembled.runtimeContext, []);
            const recoveryTokens = calcTokens(messages, []);
            modelResp = await this._callWithFallback(filterByInputCap(candidates, recoveryTokens), assembled.systemPrompt, contents, signal, null, null, recoveryTokens);
          } else {
            throw err;
          }
        }

        lastModelId = modelResp.candidate.modelId;
        const rawOut = (modelResp.text || stepStreamText || '').trim();
        const parsed = global.DSHTools.parseToolCalls(rawOut);

        recordEvent({
          type: 'model_raw',
          step,
          modelId: lastModelId,
          rawOut,
          thought: modelResp.thought || '',
          parsedToolCalls: parsed.toolCalls,
          finishReason: modelResp.finishReason || '',
          finishMessage: modelResp.finishMessage || '',
          blockReason: modelResp.blockReason || '',
          rawPreview: modelResp.rawPreview || ''
        });

        if (parsed.toolCalls.length === 0) {
          // Если модель выдала только thought без текста или оборванный/невалидный <tool_call> — делаем nudge-повтор
          const hasBrokenToolCall = /<tool_call>/i.test(rawOut);
          if ((!rawOut || hasBrokenToolCall) && emptyRetryCount < 2 && step < this.maxSteps) {
            emptyRetryCount++;
            const reason = hasBrokenToolCall ? 'malformed_tool_call' : (modelResp.finishReason || 'thought_only');
            recordEvent({ type: 'retry_nudge', step, modelId: lastModelId, reason });
            pendingReminders.push(hasBrokenToolCall
              ? 'Your previous <tool_call> was truncated or missing valid JSON fields (name/closing braces). Re-emit a single complete <tool_call>{"name": "...", "arguments": {...}}</tool_call>.'
              : 'Your previous step produced only reasoning/empty output without any <tool_call> or final answer. Immediately emit either the next <tool_call> or your concise final answer.');
            continue;
          }
          // Проверка: есть ли незавершённые todo перед завершением?
          if (!verificationPrompted && this.todoManager.hasPending() && step < this.maxSteps) {
            verificationPrompted = true;
            messages.push({ role: 'assistant', content: rawOut });
            pendingReminders.push('You still have pending/in_progress items in todo_write. Verify your deliverables and mark completed todos before finishing, or explain any remaining gaps.');
            continue;
          }
          finalText = parsed.assistantText || rawOut;
          messages.push({ role: 'assistant', content: finalText });
          recordEvent({ type: 'done', step, modelId: lastModelId, finalText });
          return { finalText, modelId: lastModelId, steps: step, messages, trace };
        }

        emptyRetryCount = 0;

        // 5. Выполнение tool calls (параллельно для isConcurrencySafe, последовательно для мутаций)
        messages.push({
          role: 'assistant',
          content: parsed.assistantText,
          toolCalls: parsed.toolCalls
        });

        const safeBatch = [];
        const seqBatch = [];
        for (const tc of parsed.toolCalls) {
          const def = this.registry.get(tc.name);
          if (def && def.isConcurrencySafe) safeBatch.push(tc);
          else seqBatch.push(tc);
        }

        const execOne = async (tc) => {
          this.onEvent({ type: 'tool_start', step, name: tc.name, arguments: tc.arguments });
          const repMsg = this.repeatGuard.record(this.agentId, tc.name, tc.arguments);
          const result = await this.registry.execute(tc.name, tc.arguments, {
            agentId: this.agentId,
            step,
            signal,
            spill: this.spill,
            maxInlineChars: global.DSHTokenMeter.getModelProfile(lastModelId).weakToolCalling ? 9000 : 14000
          });
          if (repMsg) {
            pendingReminders.push(repMsg);
            recordEvent({ type: 'reminder', step, source: 'repeat', text: repMsg });
          }
          let filePath = '';
          const isBridge = true;
          const outStr = String(result.output || '');
          if (tc.name === 'write_file' || tc.name === 'edit_file' || tc.name === 'apply_patch' || tc.name === 'read_file') {
            filePath = (tc.arguments && (tc.arguments.file_path || tc.arguments.path)) || '';
            try {
              const parsedRes = JSON.parse(outStr);
              if (parsedRes && typeof parsedRes === 'object' && typeof parsedRes.path === 'string' && parsedRes.path) {
                filePath = parsedRes.path;
              }
            } catch (e) {}
          }
          this.onEvent({
            type: 'tool_end',
            step,
            name: tc.name,
            ok: result.ok,
            filePath,
            isBridge,
            output: outStr,
            preview: outStr.slice(0, 300)
          });
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            isError: result.isError,
            content: result.output
          });
        };

        if (safeBatch.length > 0) {
          await Promise.all(safeBatch.map(execOne));
        }
        for (const tc of seqBatch) {
          await execOne(tc);
        }
      }

      finalText = finalText || 'Reached maximum agent steps without a final response.';
      this.onEvent({ type: 'done', step: this.maxSteps, modelId: lastModelId, finalText });
      return { finalText, modelId: lastModelId, steps: this.maxSteps, messages };
    }
  }

  global.DSHOrchestrator = {
    TeamTaskBoard,
    ModelRouter,
    SubagentManager,
    AgentLoop,
    historyToWorkerContents
  };
})(typeof window !== 'undefined' ? window : globalThis);
