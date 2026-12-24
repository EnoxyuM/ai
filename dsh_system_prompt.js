(function (global) {
  'use strict';

  /**
   * dsh_system_prompt.js
   * Система сборки системного промпта по deepseek-harness (packages/core/system-prompt):
   * - Статические секции с каноническим порядком SECTION_ORDERS (сохранение KV-кэша!)
   * - Интерполяция переменных {{var}}
   * - Динамический PromptContext (отделён от статического системного префикса)
   * - Эфемерные/долгоживущие <system-reminder> (packages/context/latest-reminder)
   */

  const SECTION_ORDERS = {
    HARNESS_IDENTITY: -1000,
    DEPLOYMENT_PERSONA_PREFIX: 0,
    BEHAVIOR_PROGRESS_UPDATES: 100,
    PLAN_POLICY: 500,
    TEAM_POLICY: 600,
    PTC_ONLY: 800,
    FILE_REFERENCE: 900,
    TOOLS_SDK: 1000,
    TOOL_READ: 1100,
    TOOL_WRITE: 1200,
    TOOL_EDIT: 1300,
    TOOL_APPLY_PATCH: 1350,
    TOOL_GLOB: 1400,
    TOOL_GREP: 1500,
    TOOL_REPO_MAP: 1550,
    TOOL_WEB_SEARCH: 2000,
    TOOL_WEB_FETCH: 2100,
    TOOL_TODO: 2400,
    TOOL_SUBAGENT: 2800,
    TOOL_TASK_BOARD: 2850,
    TOOL_PTC: 3000,
    VERIFICATION_POLICY: 9500,
    DEPLOYMENT_PERSONA_SUFFIX: 10200
  };

  const CONTEXT_ORDERS = {
    WORKING_DIRECTORY: 100,
    WORKSPACE_STATS: 110,
    MODEL_PROFILE: 120,
    PLAN_STATUS: 130,
    TODO_STATE: 140,
    TASK_BOARD_STATE: 150
  };

  function interpolateVars(text, vars) {
    if (!text) return '';
    return String(text).replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (full, name) => {
      return Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined
        ? String(vars[name])
        : full;
    });
  }

  class SystemPromptRegistry {
    constructor() {
      this.sections = new Map();
      this.contexts = new Map();
      this.variables = new Map();
    }

    registerSection(def) {
      if (!def || !def.name) throw new Error('Section requires name');
      this.sections.set(def.name, {
        name: def.name,
        order: typeof def.order === 'number' ? def.order : 5000,
        text: def.text,
        interpolate: def.interpolate !== false
      });
    }

    registerContext(def) {
      if (!def || !def.name) throw new Error('Context requires name');
      this.contexts.set(def.name, {
        name: def.name,
        order: typeof def.order === 'number' ? def.order : 500,
        text: def.text,
        interpolate: def.interpolate !== false
      });
    }

    registerVariable(name, fnOrValue) {
      this.variables.set(name, fnOrValue);
    }

    assemble(assembleCtx = {}) {
      const vars = {};
      for (const [k, v] of this.variables.entries()) {
        vars[k] = typeof v === 'function' ? v(assembleCtx) : v;
      }

      const sortedSections = Array.from(this.sections.values()).sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.name.localeCompare(b.name);
      });

      const renderedSections = [];
      for (const sec of sortedSections) {
        let raw = typeof sec.text === 'function' ? sec.text(assembleCtx) : sec.text;
        raw = String(raw || '').trim();
        if (!raw) continue;
        const final = sec.interpolate ? interpolateVars(raw, vars) : raw;
        if (final.trim()) renderedSections.push(final.trim());
      }

      const sortedContexts = Array.from(this.contexts.values()).sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.name.localeCompare(b.name);
      });

      const renderedContexts = [];
      for (const c of sortedContexts) {
        let raw = typeof c.text === 'function' ? c.text(assembleCtx) : c.text;
        raw = String(raw || '').trim();
        if (!raw) continue;
        const final = c.interpolate ? interpolateVars(raw, vars) : raw;
        if (final.trim()) renderedContexts.push(final.trim());
      }

      return {
        systemPrompt: renderedSections.join('\n\n'),
        runtimeContext: renderedContexts.join('\n\n'),
        variables: vars
      };
    }
  }

  /**
   * Создаёт стандартный реестр секций и контекстов Wibecoder по образцу deepseek-harness.
   */
  function createDefaultRegistry(opts = {}) {
    const reg = new SystemPromptRegistry();

    reg.registerSection({
      name: 'harness:identity',
      order: SECTION_ORDERS.HARNESS_IDENTITY,
      text: [
        'You are Wibecoder Agent, an autonomous software engineering and research agent.',
        'You operate directly on the user\'s local PC workspace (via Wibecoder PC Bridge) with real file inspection, editing, shell execution, download, archive extraction, programmatic code execution (PTC), web search/fetch, task planning, and subagent delegation.'
      ].join('\n')
    });

    reg.registerSection({
      name: 'harness:tool-protocol',
      order: SECTION_ORDERS.BEHAVIOR_PROGRESS_UPDATES,
      text: () => [
        '## Tool Calling Protocol',
        'To invoke one or more tools, emit <tool_call> blocks containing valid JSON:',
        '<tool_call>{"name": "tool_name", "arguments": {"param": "value"}}</tool_call>',
        '',
        'Rules:',
        '- Always include the `"arguments"` object inside `<tool_call>`.',
        '- You may emit multiple <tool_call> blocks in a single turn for independent read/search operations.',
        '- Wait for tool results before assuming file contents, search results, or success.',
        '- When you are completely done and verified, reply directly to the user WITHOUT <tool_call> tags.',
        '- Never fabricate file paths, symbols, constants, URLs, or tool outputs.',
        '- Always reply in the exact same language the user wrote in (e.g., if the user writes in Russian, respond strictly in Russian — never switch to Ukrainian or English).',
        '- For large codebases or archives (~5MB+), NEVER read everything sequentially into context: use `repo_map`, `grep`, `glob`, or `run_code` (PTC) to analyze and extract only what is needed.'
      ].join('\n')
    });

    reg.registerSection({
      name: 'tool:read-before-edit',
      order: SECTION_ORDERS.TOOL_EDIT - 10,
      text: 'Always read a file with `read_file` before calling `edit_file` or `delete_file` on it, unless you just created it in this session.'
    });

    reg.registerSection({
      name: 'harness:ptc-guidance',
      order: SECTION_ORDERS.PTC_ONLY,
      text: [
        '## Programmatic Tool Calling (`run_code`)',
        'When a task requires scanning many files, parsing archives, extracting constants/equations, or transforming/porting large modules:',
        '- Prefer `run_code` to execute JavaScript that calls `await tools.glob(...)`, `await tools.grep(...)`, `await tools.read_file(...)`, `await tools.write_file(...)` in a loop and returns a concise summary.',
        '- This keeps huge intermediate data out of your context window and prevents context overflow.'
      ].join('\n')
    });

    reg.registerSection({
      name: 'harness:verification',
      order: SECTION_ORDERS.VERIFICATION_POLICY,
      text: [
        '## Verification Before Completion',
        'Before giving your final answer:',
        '1. Check that all requested deliverables exist in the workspace and were actually written/verified.',
        '2. Ensure any code you wrote or ported is syntactically valid and faithful to the source.',
        '3. If you used `todo_write`, make sure all feasible items are marked `completed`.'
      ].join('\n')
    });

    reg.registerSection({
      name: 'harness:tools-catalog',
      order: SECTION_ORDERS.TOOLS_SDK,
      text: (ctx) => {
        if (!ctx.toolRegistry) return '';
        return '## Available Tools\n' + ctx.toolRegistry.renderCatalog();
      }
    });

    if (opts.userSystemPrompt) {
      reg.registerSection({
        name: 'deployment:persona-suffix',
        order: SECTION_ORDERS.DEPLOYMENT_PERSONA_SUFFIX,
        text: opts.userSystemPrompt,
        interpolate: false
      });
    }

    // Динамические контексты (не ломают статический префикс systemPrompt)
    reg.registerContext({
      name: 'runtime:workspace',
      order: CONTEXT_ORDERS.WORKSPACE_STATS,
      text: (ctx) => {
        if (!ctx.fs) return '';
        const st = ctx.fs.stats();
        const bridgeAttr = st.bridgeConnected
          ? ` pc_bridge="connected" root="${st.workspaceRoot || ''}" os="${st.os || ''}"`
          : ' pc_bridge="disconnected"';
        return `<workspace-state mode="local-pc"${bridgeAttr} />`;
      }
    });

    reg.registerContext({
      name: 'runtime:model',
      order: CONTEXT_ORDERS.MODEL_PROFILE,
      text: (ctx) => {
        if (!ctx.modelId) return '';
        const p = global.DSHTokenMeter ? global.DSHTokenMeter.getModelProfile(ctx.modelId) : null;
        return `<runtime-model id="${ctx.modelId}" tier="${p?.tier || 'fast'}" context_window="${p?.contextWindow || 128000}" />`;
      }
    });

    reg.registerContext({
      name: 'runtime:plan',
      order: CONTEXT_ORDERS.PLAN_STATUS,
      text: (ctx) => {
        if (!ctx.planMode || !ctx.planMode.active) return '';
        return '<plan-mode active="true">Plan mode is active. Explore and formulate a concrete plan, then call exit_plan_mode when ready to execute.</plan-mode>';
      }
    });

    reg.registerContext({
      name: 'runtime:todo',
      order: CONTEXT_ORDERS.TODO_STATE,
      text: (ctx) => {
        if (!ctx.todoManager) return '';
        const summary = ctx.todoManager.renderCompact();
        return summary ? `<todo-state>\n${summary}\n</todo-state>` : '';
      }
    });

    return reg;
  }

  function wrapSystemReminder(text) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    return `<system-reminder>\n${clean}\n</system-reminder>`;
  }

  global.DSHSystemPrompt = {
    SECTION_ORDERS,
    CONTEXT_ORDERS,
    SystemPromptRegistry,
    createDefaultRegistry,
    wrapSystemReminder,
    interpolateVars
  };
})(typeof window !== 'undefined' ? window : globalThis);
