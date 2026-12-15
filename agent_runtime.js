// agent_runtime.js — Multi-Model Autonomous Agent Loop, Routing & Fallback Engine
(function (global) {
  'use strict';

  const AGENT_MODE_KEY = 'agent_mode_enabled';
  const AGENT_MODELS_KEY = 'agent_selected_models';
  const AGENT_SEARCH_PROVIDERS_KEY = 'agent_search_providers';
  const ALL_SEARCH_PROVIDERS = ['you', 'firecrawl', 'tavily'];

  const DEFAULT_AGENT_MODELS = [
    // Gemini (separate per-model limits; Antigravity is OFF by default; Gemma 4 is lowest-priority fallback)
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
    'gemini-robotics-er-2-preview',
    'gemma-4-31b-it',
    'gemma-4-26b-a4b-it',
    // OVHcloud (keyless, separate 2 RPM per model, no daily cap)
    'DeepSeek-V4.1-Flash-1017',
    'Qwen3.8-27B',
    'qwen3.6-35b-a3b',
    'gemma-4-26b-a4b',
    'gpt-oss-120b',
    'gpt-oss-20b',
    'Mistral-Small-3.2-24B-Instruct-2506',
    'Meta-Llama-3_3-70B-Instruct',
    'qwen3-vl-30b-a3b',
    'Olala-v1.0-mini-7A1B',
    // Groq (shared 100 RPD / 200K TPD / 8K TPM -> primary model only)
    'qwen/qwen3.8-27b',
    // Z.ai (lower priority fallback)
    'glm-4.7-flash',
    'glm-4.5-flash',
    'glm-4.6v-flash',
    // OpenRouter (shared 50 RPD -> best coding model only)
    'nvidia/nemotron-3.5-super-vl:free',
    // Cloudflare (shared 10,000 neurons/day -> best coding model only)
    '@cf/qwen/qwen3.8-27b',
    // Cohere (shared 1000 calls/month -> best coding model only)
    'north-mini-code-1.0'
  ];

  function formatDurationMMSS(ms) {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatModelWithProvider(entryOrId) {
    const entry = typeof entryOrId === 'string'
      ? AVAILABLE_MODELS.find(m => m.id === entryOrId)
      : entryOrId;
    if (!entry) return String(entryOrId || '');
    const providerLabel = API_TYPES[entry.api]?.label || entry.api;
    if (entry.name && entry.name.includes(`(${providerLabel})`)) return entry.name;
    return `${entry.name || entry.id} (${providerLabel})`;
  }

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
        return parsed.filter(id => valid.has(id));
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

  function findUsableApiForModel(modelId) {
    const entry = AVAILABLE_MODELS.find(m => m.id === modelId);
    if (!entry) return null;
    const reqType = entry.api;
    const cfg = API_TYPES[reqType];
    if (cfg?.keyless) {
      return { id: `keyless-${reqType}`, type: reqType, name: `${cfg.label} (anonymous)`, key: '' };
    }
    const active = selectedApiId ? savedApis.find(a => a.id === selectedApiId && (a.type || 'gemini') === reqType) : null;
    if (active && hasUsableApi(active)) return active;
    const match = savedApis.find(a => (a.type || 'gemini') === reqType && hasUsableApi(a));
    return match || null;
  }

  /**
   * Build ordered candidate list strictly from user-checked models in Agent Settings.
   */
  function rankCandidateModels(selectedIds, opts = {}) {
    const {
      needsVision = false,
      needsSearch = false,
      taskComplexity = 'hard',
      needsLongOutput = false,
      preferModelId = null,
      exclude = new Set()
    } = opts;
    const ready = [];
    const cooled = [];

    // Check if any Flash Lite (500 RPD) is currently ready
    const flashLiteReady = selectedIds.some(id => {
      if (exclude.has(id)) return false;
      if (id !== 'gemini-3.5-flash-lite' && id !== 'gemini-3.1-flash-lite') return false;
      if (!findUsableApiForModel(id)) return false;
      return !RateLimitManager.getCooldownState(id).inCooldown;
    });

    for (const id of selectedIds) {
      if (exclude.has(id)) continue;
      const entry = AVAILABLE_MODELS.find(m => m.id === id);
      if (!entry) continue;
      const apiObj = findUsableApiForModel(id);
      if (!apiObj) continue;

      const spec = getModelSpec(id);
      const cd = RateLimitManager.getCooldownState(id);
      const headroom = RateLimitManager.getSoftHeadroomScore(id);

      let score = (spec.codingRank || 70) * headroom;
      if (needsVision && entry.vision) score += 25;
      if (needsVision && !entry.vision) score -= 40;
      if (needsSearch && entry.search) score += 10;

      // Light tasks: route to Flash Lite / light models to preserve 20 RPD quotas
      if (taskComplexity === 'light' && spec.isLight) score += 30;
      // Long output (>16K): prefer models with >= 32K maxOut (e.g. gpt-oss-120b over qwen3.8-27b)
      if (needsLongOutput && (spec.maxOut || 16384) < 32768) score -= 25;
      if (preferModelId && id === preferModelId) score += 45;

      // Gemma 4 (slow) only used when Flash Lite limits are exhausted/cooled
      if (spec.isGemmaFallback && flashLiteReady) score -= 100;

      const item = { id, entry, apiObj, spec, cd, score };
      if (cd.inCooldown) cooled.push(item);
      else ready.push(item);
    }

    ready.sort((a, b) => b.score - a.score);
    cooled.sort((a, b) => a.cd.remainingMs - b.cd.remainingMs);
    return { ready, cooled };
  }

  function getEndpointForApi(apiType, forceOvhRoute = null) {
    const ovhDirect = apiType === 'ovh' && (forceOvhRoute ? forceOvhRoute === 'direct' : !ovhViaWorker);
    if (ovhDirect) return { url: OVH_DIRECT_URL, ovhDirect: true };
    if (useNetlifyProxy && (apiType === 'grok' || apiType === 'openrouter')) return { url: NETLIFY_URL, ovhDirect: false };
    return { url: WORKER_URL, ovhDirect: false };
  }

  /**
   * Minimal probe request to check if a cooled-down model/provider has recovered.
   */
  async function sendProbeRequest(modelId, apiObj) {
    const apiType = apiObj.type || 'gemini';
    if (modelId === 'antigravity-preview-09-2026') {
      // Lightweight interaction probe via worker
      return fetch(WORKER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ action: 'interactionGet', key: apiObj.key, previousInteractionId: 'probe_check' })
      }).then(r => (r.status === 404 || r.status === 400 ? { ok: true } : r));
    }
    const { url, ovhDirect } = getEndpointForApi(apiType);
    const headers = ovhDirect ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'text/plain;charset=UTF-8' };
    if (ovhDirect && apiObj.key) headers['Authorization'] = `Bearer ${apiObj.key}`;

    const body = ovhDirect
      ? { model: modelId, messages: [{ role: 'user', content: 'ping' }], stream: false, max_tokens: 1 }
      : {
          contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
          model: modelId,
          webSearch: false,
          key: apiObj.key,
          apiType,
          accountId: apiObj.accountId || '',
          systemPrompt: '',
          thinkingLevel: 'off'
        };

    return fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  }

  /**
   * Single LLM turn invocation (handles both standard SSE models and Antigravity).
   */
  async function callModelOnce({ modelId, apiObj, contents, systemPrompt, useSearch, signal, onAnswerDelta, onThoughtDelta, forceOvhRoute = null }) {
    const entry = AVAILABLE_MODELS.find(m => m.id === modelId);
    const apiType = apiObj.type || 'gemini';
    const isAntigravity = !!entry?.agent;
    const { url, ovhDirect } = getEndpointForApi(apiType, forceOvhRoute);

    RateLimitManager.recordRequest(modelId);

    const headers = ovhDirect
      ? { 'Content-Type': 'application/json' }
      : { 'Content-Type': 'text/plain;charset=UTF-8' };
    if (ovhDirect && apiObj.key) headers['Authorization'] = `Bearer ${apiObj.key}`;

    let payload;
    if (ovhDirect) {
      const ovhMaxOut = (modelId === 'qwen3-vl-30b-a3b' || modelId === 'Olala-v1.0-mini-7A1B') ? 16384 : 32768;
      payload = { model: modelId, messages: buildOpenAiMessages(contents, systemPrompt), stream: true, max_tokens: ovhMaxOut };
      const eff = ovhReasoningEffort(modelId);
      if (eff) payload.reasoning_effort = eff;
    } else {
      payload = {
        contents,
        model: modelId,
        webSearch: !!(useSearch && entry?.search),
        key: apiObj.key,
        apiType,
        accountId: apiObj.accountId || '',
        agentEnvId: '',
        previousInteractionId: '',
        systemPrompt: isAntigravity ? '' : systemPrompt,
        thinkingLevel
      };
      if (isAntigravity && systemPrompt) {
        const last = contents[contents.length - 1];
        if (last && Array.isArray(last.parts)) {
          last.parts = [{ text: systemPrompt + '\n\n' }, ...last.parts];
        }
      }
    }

    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      const err = new Error(errText || `HTTP ${response.status}`);
      err.status = response.status;
      err.errText = errText;
      err.headers = response.headers;
      throw err;
    }

    if (isAntigravity) {
      const created = await response.json().catch(() => null);
      const id = created?.interactionId || '';
      if (!id) {
        const err = new Error('Antigravity returned no interactionId');
        err.status = 502;
        err.errText = JSON.stringify(created || {});
        throw err;
      }
      let ans = '', tht = '';
      const watch = await watchAgentRun(id, apiObj.key, signal, (parsed) => {
        if (parsed.event_type === 'error') {
          throw Object.assign(new Error(parsed.error?.message || 'Antigravity error'), { status: 429, errText: parsed.error?.message || '' });
        }
        if (parsed.event_type === 'step.delta') {
          const d = parsed.delta || {};
          if (d.type === 'text' && d.text) { ans += d.text; onAnswerDelta && onAnswerDelta(d.text); }
          else if (d.type === 'thought_summary' && d.content?.text) { tht += d.content.text; onThoughtDelta && onThoughtDelta(d.content.text); }
        }
      });
      if (!watch.completed && !ans && !signal.aborted) {
        const state = await waitInteraction(id, apiObj.key, signal);
        if (state.error) {
          const err = new Error(state.error);
          err.status = /rate|limit|quota|429/i.test(state.error) ? 429 : 500;
          err.errText = state.error;
          throw err;
        }
        if (state.text) { ans = state.text; onAnswerDelta && onAnswerDelta(state.text); }
        if (state.thoughtText) { tht = state.thoughtText; onThoughtDelta && onThoughtDelta(state.thoughtText); }
      }
      RateLimitManager.recordSuccess(modelId);
      return { text: ans, thought: tht };
    }

    // Standard SSE stream
    let ans = '', tht = '', sseBuffer = '', finishReason = '';
    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const jsonStr = trimmed.substring(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') return;
      try {
        const parsed = JSON.parse(jsonStr);
        let textChunk = '', isThought = false;
        const choice = parsed.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (parsed.candidates?.[0]?.finishReason) finishReason = parsed.candidates[0].finishReason;
        if (choice?.delta) {
          const d = choice.delta;
          textChunk = d.content || d.reasoning_content || d.reasoning || d.thought || '';
          if (d.reasoning_content || d.reasoning || d.thought) isThought = true;
        } else if (parsed.candidates?.[0]?.content?.parts?.[0]) {
          const part = parsed.candidates[0].content.parts[0];
          textChunk = part.text || '';
          isThought = part.thought === true;
        } else if (typeof parsed.response === 'string') {
          textChunk = parsed.response;
        } else if (choice?.message?.content) {
          textChunk = choice.message.content;
        }
        if (textChunk) {
          if (isThought) { tht += textChunk; onThoughtDelta && onThoughtDelta(textChunk); }
          else { ans += textChunk; onAnswerDelta && onAnswerDelta(textChunk); }
        }
      } catch (e) {}
    };

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop();
      for (const l of lines) processLine(l);
    }
    sseBuffer += decoder.decode();
    if (sseBuffer.trim()) processLine(sseBuffer);

    if (!ans || !ans.trim()) {
      const err = new Error(tht ? `Model spent output budget on thinking and returned no answer (finishReason: ${finishReason || 'unknown'})` : `Empty response from model (finishReason: ${finishReason || 'unknown'})`);
      err.status = 502;
      err.errText = err.message;
      throw err;
    }

    RateLimitManager.recordSuccess(modelId);
    return { text: ans, thought: tht, finishReason };
  }

  /**
   * Main Autonomous Agent Execution Loop.
   */
  async function runAgentTurn({ chat, userPrompt, attachedImages, systemPromptBase, useWebSearch, signal, callbacks }) {
    const { onThought, onAnswer, onStatus } = callbacks;
    const selectedIds = getAgentSelectedModels();

    if (!selectedIds.length) {
      throw new Error('Agent Mode: No models selected. Open Agent Settings (gear icon) and check at least one model.');
    }

    const needsVision = Array.isArray(attachedImages) && attachedImages.length > 0;
    const workspaceFiles = Object.assign({}, ContextEngine.getWorkspaceFilesSnapshot());
    const fileReadCache = new Map();
    const rawFilesCache = {};
    let workspaceListSummary = '';
    let preloadedFilesBlock = '';
    let projectRulesBlock = '';

    // Zero-cost pre-flight workspace discovery (saves Step 1 list_dir + populates full Repo Map)
    if (AgentTools.isBridgeConnected()) {
      try {
        const [dirRes, scanRes] = await Promise.all([
          AgentTools.executeTool('list_dir', { path: '.', maxDepth: 2 }, { attachedImages }),
          AgentTools.executeTool('scan_workspace_code', { path: '.' }, { attachedImages }).catch(() => null)
        ]);
        if (scanRes && scanRes.ok) {
          if (scanRes.symbolsMap && typeof scanRes.symbolsMap === 'object') {
            Object.assign(workspaceFiles, scanRes.symbolsMap);
          } else if (scanRes.files && typeof scanRes.files === 'object') {
            Object.assign(workspaceFiles, scanRes.files);
          }
        }
        if (dirRes && dirRes.ok && Array.isArray(dirRes.entries) && dirRes.entries.length) {
          const listing = dirRes.entries.slice(0, 60).map(e => `${e.type === 'dir' ? '[dir] ' : ''}${e.name}${e.size ? ` (${e.size}B)` : ''}`);
          workspaceListSummary = `[PC Workspace Files (already listed — do NOT call list_dir ".")]\n${listing.join('\n')}`;

          // Pre-load small/medium code files (e.g. <= 3 files or mentioned in prompt, total <= 100 KB)
          const fileEntries = dirRes.entries.filter(e => e.type === 'file' && e.size > 0 && e.size <= 90000);
          const qLower = String(userPrompt || '').toLowerCase();
          const toPreload = fileEntries.filter(e => qLower.includes(e.name.toLowerCase()) || fileEntries.length <= 3).slice(0, 3);
          let totalPreloadBytes = 0;
          const preloadedBlocks = [];
          for (const f of toPreload) {
            if (totalPreloadBytes + f.size > 110000) break;
            if (typeof workspaceFiles[f.name] === 'string') {
              const content = workspaceFiles[f.name];
              const lineCount = content.split('\n').length;
              totalPreloadBytes += f.size;
              fileReadCache.set(f.name, { ok: true, path: f.name, totalLines: lineCount, startLine: 1, endLine: lineCount, content });
              preloadedBlocks.push(`=== ${f.name} (${lineCount}L) ===\n${content}`);
              continue;
            }
            const rf = await AgentTools.executeTool('read_file', { path: f.name }, { attachedImages });
            if (rf && rf.ok && typeof rf.content === 'string') {
              totalPreloadBytes += f.size;
              workspaceFiles[f.name] = rf.content;
              fileReadCache.set(f.name, rf);
              preloadedBlocks.push(`=== ${f.name} (${rf.totalLines}L) ===\n${rf.content}`);
            }
          }
          if (preloadedBlocks.length) {
            preloadedFilesBlock = `[Pre-loaded Workspace Files (full content — do NOT call read_file on these unless modified)]\n${preloadedBlocks.join('\n\n')}`;
          }

          // Auto-load project instruction files (AGENTS.md, CLAUDE.md, .cursorrules) so they survive compaction
          const ruleCandidates = ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.github/copilot-instructions.md'];
          const foundRules = dirRes.entries.filter(e => e.type === 'file' && ruleCandidates.some(rc => e.name.toLowerCase() === rc.toLowerCase()));
          const ruleTexts = [];
          for (const rfEnt of foundRules.slice(0, 3)) {
            if (rfEnt.size > 0 && rfEnt.size <= 32000) {
              const rFile = await AgentTools.executeTool('read_file', { path: rfEnt.name }, { attachedImages }).catch(() => null);
              if (rFile && rFile.ok && typeof rFile.content === 'string' && rFile.content.trim()) {
                ruleTexts.push(`=== ${rfEnt.name} ===\n${rFile.content.trim()}`);
              }
            }
          }
          if (ruleTexts.length) {
            projectRulesBlock = `[Project Instructions (auto-loaded — follow strictly)]\n${ruleTexts.join('\n\n')}`;
          }
        }
      } catch (e) {}
    }

    const scratchpadMessages = []; // tool call/result turns within this agent run
    let finalAnswer = '';
    let accumulatedThought = '';

    const sanitizeThought = (str) => String(str || '')
      .replace(/<tool_result[\s\S]*?<\/tool_result>/gi, '')
      .replace(/status:\s*OK\s*\{\s*"ok":\s*true[\s\S]*?(?=\n\n|$)/gi, '');

    const taskStart = performance.now();
    const emitThought = (line) => {
      const clean = sanitizeThought(line);
      if (!clean) return;
      accumulatedThought += clean;
      onThought && onThought(accumulatedThought);
    };

    // Task Complexity Classifier: 1) Gemini Decision 1 (~150ms, 0 output tokens, 10K RPD), 2) Flash Lite fallback
    let taskComplexity = 'hard';
    let needsLongOutput = false;
    const decisionApiObj = (typeof savedApis !== 'undefined' && Array.isArray(savedApis))
      ? savedApis.find(a => (a.type || 'gemini') === 'gemini' && hasUsableApi(a))
      : null;

    let triaged = false;
    if (decisionApiObj && typeof RagEngine !== 'undefined' && typeof RagEngine.evaluateDecisions === 'function' && String(userPrompt || '').length < 4000) {
      try {
        const dRes = await RagEngine.evaluateDecisions({
          apiKey: decisionApiObj.key,
          inputText: `User Request:\n${String(userPrompt || '').slice(0, 1200)}\nWorkspace files: ${Object.keys(workspaceFiles).length}`,
          questions: {
            isHard: {
              type: 'noul',
              instructions: 'Is this a complex multi-file, architectural, debugging, or full-app task rather than a simple question or tiny edit?'
            },
            longOutput: {
              type: 'noul',
              instructions: 'Does this task require generating a long code or text output (>150 lines)?'
            }
          },
          signal
        });
        const ans = dRes?.answers || dRes?.decisions || dRes?.results || dRes;
        if (ans && ans.isHard) {
          const pHard = ans.isHard.noul ?? ans.isHard.yesProbability ?? ans.isHard.probability ?? 0.5;
          taskComplexity = pHard >= 0.5 ? 'hard' : 'light';
          if (ans.longOutput) {
            const pLong = ans.longOutput.noul ?? ans.longOutput.yesProbability ?? ans.longOutput.probability ?? 0.2;
            needsLongOutput = pLong >= 0.5;
          }
          triaged = true;
        }
      } catch (e) {
        console.warn('[Decisions API fallback]', e?.message || e);
      }
    }

    const liteId = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'].find(id =>
      selectedIds.includes(id) && findUsableApiForModel(id) && !RateLimitManager.getCooldownState(id).inCooldown
    );
    if (!triaged && liteId && String(userPrompt || '').length < 1800) {
      try {
        const liteApi = findUsableApiForModel(liteId);
        const triagePrompt = `Classify this user request for an AI coding agent.\nRequest: "${String(userPrompt || '').slice(0, 600)}"\nWorkspace files: ${Object.keys(workspaceFiles).length}\nReply ONLY JSON: {"complexity":"light"|"hard","longOutput":true|false}\n"light" = simple question, small edit, explanation, quick script (<100 lines). "hard" = full app/game/multi-file feature/architecture/debugging.`;
        const triageRes = await callModelOnce({
          modelId: liteId,
          apiObj: liteApi,
          contents: [{ role: 'user', parts: [{ text: triagePrompt }] }],
          systemPrompt: 'You are a fast task router. Output valid JSON only.',
          useSearch: false,
          signal
        });
        const m = (triageRes?.text || '').match(/\{[\s\S]*?\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          if (parsed.complexity === 'light' || parsed.complexity === 'hard') taskComplexity = parsed.complexity;
          if (typeof parsed.longOutput === 'boolean') needsLongOutput = parsed.longOutput;
        }
      } catch (e) {}
    }

    let prevStepModelName = '';
    let malformedRetries = 0;
    for (let step = 0; ; step++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      const triedInStep = new Set();
      let preferModelId = null;
      let stepResult = null;
      let usedModelId = null;
      let usedModelName = '';
      const stepStart = performance.now();

      while (true) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        const rankOpts = { needsVision, needsSearch: useWebSearch, taskComplexity, needsLongOutput, preferModelId, exclude: triedInStep };
        let { ready, cooled } = rankCandidateModels(selectedIds, rankOpts);

        // Periodically probe cooled-down models when no ready models remain (or opportunistically)
        if (!ready.length && cooled.length) {
          const probeTargets = cooled.filter(c => RateLimitManager.shouldProbe(c.id));
          if (probeTargets.length) {
            emitThought(`*→ Probing cooled-down model ${probeTargets[0].id}…*\n\n`);
            const ok = await RateLimitManager.probeModel(probeTargets[0].id, probeTargets[0].apiObj, sendProbeRequest);
            if (ok) {
              ({ ready, cooled } = rankCandidateModels(selectedIds, rankOpts));
            }
          }
        }

        if (!ready.length) {
          if (cooled.length) {
            const soonest = cooled[0];
            const sec = Math.ceil(soonest.cd.remainingMs / 1000);
            throw new Error(`All selected models with valid API keys are in cooldown. Soonest: ${soonest.id} (${sec}s — ${soonest.cd.reason}).`);
          }
          throw new Error('No selected models have a configured API key. Add an API key or enable keyless OVH models in Agent Settings.');
        }

        const candidate = ready[0];
        usedModelId = candidate.id;
        usedModelName = formatModelWithProvider(candidate.entry);
        triedInStep.add(candidate.id);
        preferModelId = null;

        // Compute dynamic token budgets for this specific model
        const budgets = ContextEngine.getTokenBudgets(candidate.id);
        const repoMap = Object.keys(workspaceFiles).length
          ? ContextEngine.buildRepoMap(workspaceFiles, userPrompt, budgets.repoMapBudget)
          : '';
        const preloadedFitted = preloadedFilesBlock
          ? ContextEngine.truncateToTokenBudget(preloadedFilesBlock, Math.min(budgets.toolResultBudget, 28000))
          : '';

        const sysParts = [
          systemPromptBase || 'You are an autonomous coding & problem-solving agent.',
          `Current Date: ${new Date().toISOString().slice(0, 10)}`,
          AgentTools.getToolPromptBlock(),
          workspaceListSummary,
          repoMap,
          preloadedFitted
        ].filter(Boolean);
        const fullSystemPrompt = sysParts.join('\n\n');

        const baseHistory = (chat?.messages || []).map(m => ({ role: m.role, parts: m.parts }));
        const combined = baseHistory.concat(scratchpadMessages);
        const sessionKey = (chat && chat.id) ? String(chat.id) : String(userPrompt || '').slice(0, 48);
        const summarizerFn = async (compactPrompt) => {
          const compactorId = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', candidate.id].find(id =>
            id !== 'antigravity' &&
            selectedIds.includes(id) &&
            findUsableApiForModel(id) &&
            !RateLimitManager.getCooldownState(id).inCooldown
          );
          if (!compactorId) return '';
          const compApi = findUsableApiForModel(compactorId);
          const compRes = await callModelOnce({
            modelId: compactorId,
            apiObj: compApi,
            contents: [{ role: 'user', parts: [{ text: compactPrompt }] }],
            systemPrompt: 'You are a precise technical context compactor. Output concise Markdown only.',
            useSearch: false,
            signal
          });
          return compRes?.text || '';
        };
        const compressedContents = await ContextEngine.compressHistoryAsync(combined, budgets.historyBudget, {
          summarizerFn,
          sessionKey
        });

        onStatus && onStatus(`Step ${step + 1} · ${usedModelName}`);

        try {
          let stepRaw = '';
          stepResult = await callModelOnce({
            modelId: candidate.id,
            apiObj: candidate.apiObj,
            contents: compressedContents,
            systemPrompt: fullSystemPrompt,
            useSearch: useWebSearch,
            signal,
            onThoughtDelta: (d) => emitThought(d),
            onAnswerDelta: (d) => {
              stepRaw += d;
              // Only stream directly to answer if it doesn't look like a tool call
              if (!stepRaw.includes('<tool_call>') && !stepRaw.includes('<function_calls>') && !/\{\s*"name"\s*:/.test(stepRaw)) {
                onAnswer && onAnswer(stepRaw);
              }
            }
          });
          break;
        } catch (err) {
          if (err.name === 'AbortError') throw err;
          const cls = RateLimitManager.recordError(candidate.id, err.status || 500, err.errText || err.message, err.headers);

          // Z.ai glm-4.7-flash overload -> immediate fallback to identical weights @cf/zai-org/glm-4.7-flash on Cloudflare
          if (candidate.id === 'glm-4.7-flash') {
            preferModelId = '@cf/zai-org/glm-4.7-flash';
          }

          // Find next model for logging
          const nextPool = rankCandidateModels(selectedIds, { ...rankOpts, preferModelId, exclude: triedInStep });
          const nextId = nextPool.ready[0]?.id || 'none';
          AgentLogger.switchModel(candidate.id, nextId, cls.reason);
          emitThought(`\n\n*⚠ ${usedModelName} failed (${cls.reason}) → switching…*\n\n`);
        }
      }

      const stepTime = formatDurationMMSS(performance.now() - stepStart);
      const showModelInStep = step === 0 || usedModelName !== prevStepModelName;
      prevStepModelName = usedModelName;
      emitThought(showModelInStep
        ? `\n\n*⏱ Step ${step + 1} ${usedModelName} ${stepTime}*\n\n`
        : `\n\n*⏱ Step ${step + 1} ${stepTime}*\n\n`);

      const rawText = stepResult?.text || '';
      const toolCalls = AgentTools.parseToolCalls(rawText);

      if (!toolCalls.length) {
        const badTcTail = typeof AgentTools.diagnoseUnparsedToolCalls === 'function'
          ? AgentTools.diagnoseUnparsedToolCalls(rawText)
          : '';
        const isTruncated = stepResult?.finishReason && /max_tokens|length/i.test(stepResult.finishReason);
        if ((badTcTail || isTruncated) && malformedRetries < 2) {
          malformedRetries++;
          onAnswer && onAnswer('');
          const reasonNote = isTruncated
            ? `output truncated (finishReason: ${stepResult.finishReason})`
            : `malformed/unclosed tool call JSON`;
          emitThought(`*⚠ ${reasonNote}* — \`${(badTcTail || rawText.slice(-140)).replace(/\n/g, ' ')}\` → retrying…\n\n`);
          scratchpadMessages.push({ role: 'model', parts: [{ text: rawText }] });
          scratchpadMessages.push({
            role: 'user',
            parts: [{ text: `[System Diagnostic: Your previous response had a ${reasonNote} and could not be parsed. Output a valid, complete <tool_call>{"name": "...", "arguments": {...}}</tool_call> block without truncation.]` }]
          });
          continue;
        }
        if (stepResult?.finishReason && !/^(stop|end_turn)$/i.test(stepResult.finishReason)) {
          emitThought(`*ℹ finishReason: ${stepResult.finishReason}*\n\n`);
        }
        finalAnswer = rawText;
        onAnswer && onAnswer(finalAnswer);
        break;
      }

      malformedRetries = 0;
      onAnswer && onAnswer(''); // clear any premature text streamed before <tool_call>

      // Model requested tool calls
      const cleanThoughtText = AgentTools.stripToolCalls(rawText);
      if (cleanThoughtText) emitThought(`${cleanThoughtText}\n\n`);

      scratchpadMessages.push({ role: 'model', parts: [{ text: rawText }] });

      const budgets = ContextEngine.getTokenBudgets(usedModelId);
      const resultsText = [];

      const FILE_TOOLS = new Set(['write_file', 'read_file', 'edit_file', 'create_dir', 'delete_path', 'list_dir', 'search_files']);
      for (const tc of toolCalls) {
        let label = '';
        if (FILE_TOOLS.has(tc.name)) {
          const p = String(tc.arguments?.path || '.');
          label = `[${p}](#open:${encodeURIComponent(p)})`;
        } else if (tc.name === 'execute_command') {
          label = `\`${String(tc.arguments?.command || '').slice(0, 80)}\``;
        } else if (tc.name === 'code_interpreter') {
          label = `\`${String(tc.arguments?.code || '').replace(/\s+/g, ' ').slice(0, 80)}\``;
        } else if (Array.isArray(tc.arguments?.queries) && tc.arguments.queries.length) {
          label = `\`${tc.arguments.queries.map(q => String(q)).join(' | ').slice(0, 120)}\``;
        } else if (tc.arguments?.query) {
          label = `\`${String(tc.arguments.query).slice(0, 80)}\``;
        } else if (Array.isArray(tc.arguments?.urls) && tc.arguments.urls.length) {
          label = `\`${tc.arguments.urls.map(u => String(u)).join(' | ').slice(0, 120)}\``;
        } else if (tc.arguments?.url) {
          label = `\`${String(tc.arguments.url).slice(0, 80)}\``;
        }
        emitThought(`\n*⚙* \`${tc.name}\`${label ? ' ' + label : ''}`);
        const tcPath = String(tc.arguments?.path || '');
        let res;
        if (tc.name === 'read_file' && tcPath && !tc.arguments?.startLine && !tc.arguments?.endLine && fileReadCache.has(tcPath)) {
          res = fileReadCache.get(tcPath);
        } else {
          const gemApiObj = findUsableApiForModel('gemini-robotics-er-2-preview') || findUsableApiForModel('gemini-2.5-flash');
          const groqApiObj = (typeof savedApis !== 'undefined' && Array.isArray(savedApis))
            ? savedApis.find(a => a.type === 'grok' && a.key && String(a.key).trim().toLowerCase().startsWith('gsk_'))
            : null;
          const openrouterApiObj = findUsableApiForModel('nvidia/nemotron-3.5-lightning:free') || findUsableApiForModel('nvidia/nemotron-3.5-super-vl:free');
          const enabledSearchProviders = getAgentSearchProviders();
          const searchKeys = {};
          if (typeof savedApis !== 'undefined' && Array.isArray(savedApis)) {
            for (const p of enabledSearchProviders) {
              const found = savedApis.find(a => a.type === p && a.key && String(a.key).trim());
              if (found) searchKeys[p] = String(found.key).trim();
            }
          }
          res = await AgentTools.executeTool(tc.name, tc.arguments, {
            attachedImages,
            workspaceFiles,
            rawFilesCache,
            signal,
            geminiApiKey: gemApiObj?.key || '',
            groqApiKey: groqApiObj?.key ? String(groqApiObj.key).trim() : '',
            openrouterApiKey: openrouterApiObj?.key ? String(openrouterApiObj.key).trim() : '',
            tavilyApiKey: searchKeys.tavily || '',
            enabledSearchProviders,
            searchKeys
          });
          if (tc.name === 'read_file' && res?.ok && tcPath && !tc.arguments?.startLine && !tc.arguments?.endLine) {
            fileReadCache.set(tcPath, res);
            workspaceFiles[tcPath] = res.content;
            rawFilesCache[tcPath] = res.content;
          } else if ((tc.name === 'write_file' || tc.name === 'edit_file' || tc.name === 'delete_path') && res?.ok && tcPath) {
            fileReadCache.delete(tcPath);
            delete rawFilesCache[tcPath];
            if (tc.name === 'write_file' && typeof tc.arguments?.content === 'string') {
              workspaceFiles[tcPath] = tc.arguments.content;
              rawFilesCache[tcPath] = tc.arguments.content;
            } else if (tc.name === 'edit_file') {
              if (typeof res.content === 'string') {
                workspaceFiles[tcPath] = res.content;
                rawFilesCache[tcPath] = res.content;
              } else if (typeof workspaceFiles[tcPath] === 'string' && typeof tc.arguments?.oldText === 'string' && typeof tc.arguments?.newText === 'string') {
                workspaceFiles[tcPath] = workspaceFiles[tcPath].replace(tc.arguments.oldText, tc.arguments.newText);
                rawFilesCache[tcPath] = workspaceFiles[tcPath];
              }
            } else if (tc.name === 'delete_path') {
              const norm = tcPath.replace(/\\/g, '/').replace(/\/+$/, '');
              delete workspaceFiles[tcPath];
              delete workspaceFiles[norm];
              delete rawFilesCache[norm];
              for (const k of Object.keys(workspaceFiles)) {
                if (k.replace(/\\/g, '/').startsWith(`${norm}/`)) {
                  delete workspaceFiles[k];
                  fileReadCache.delete(k);
                }
              }
            }
          }
        }
        const resJson = ContextEngine.truncateToTokenBudget(JSON.stringify(res, null, 2), Math.floor(budgets.toolResultBudget / toolCalls.length));
        if (tc.name === 'web_search') {
          const wsDiag = {
            via: res.via || 'none',
            count: Array.isArray(res.results) ? res.results.length : 0,
            titles: (res.results || []).slice(0, 5).map(r => `${r.title} (${r.url})`),
            providerDebug: res.providerDebug || null,
            debug: res.debug || null,
            cfDebug: res.cfDebug || null,
            bridgeDebug: res.bridgeDebug || null
          };
          console.log(`[WebSearch Debug] ${JSON.stringify(wsDiag)}`);
        }
        if (res.ok) {
          if (tc.name === 'web_search') {
            const cnt = Array.isArray(res.results) ? res.results.length : 0;
            const firstT = res.results?.[0]?.title ? ` — "${res.results[0].title.slice(0, 55)}"` : '';
            emitThought(` ✓ *(${res.via || 'ok'}, ${cnt} рез.${firstT})*\n\n`);
          } else {
            emitThought(` ✓\n\n`);
          }
        } else {
          const stderrMsg = res.stderr ? String(res.stderr).trim().slice(0, 220) : '';
          const errDetail = res.error || res.message || stderrMsg || (res.exitCode != null ? `exitCode=${res.exitCode}` : `status=${res.status || 'unknown'}`);
          const argsPreview = JSON.stringify(tc.arguments || {}).slice(0, 160);
          console.warn(`[AgentTool Error] ${tc.name}: ${errDetail} | args=${JSON.stringify(tc.arguments || {})} | res=${JSON.stringify(res)}`);
          emitThought(res.stub
            ? ` ⚠ Stub: \`${errDetail}\`\n\n`
            : ` ✗ Error: \`${errDetail}\` *(args: \`${argsPreview}\`)*\n\n`);
        }
        resultsText.push(`<tool_result name="${tc.name}">\n${resJson}\n</tool_result>`);
      }

      const stepSig = toolCalls.map(tc => `${tc.name}:${JSON.stringify(tc.arguments || {})}`).join('|');
      const prev2 = scratchpadMessages._recentToolSigs || (scratchpadMessages._recentToolSigs = []);
      prev2.push(stepSig);
      if (prev2.length > 4) prev2.shift();
      let doomNote = '';
      if (prev2.length >= 3 && prev2[prev2.length - 1] === prev2[prev2.length - 2] && prev2[prev2.length - 2] === prev2[prev2.length - 3]) {
        doomNote = `\n\n[SYSTEM DOOM-LOOP INTERVENTION] You have repeated the exact same tool call(s) 3 times in a row without progress. STOP repeating them. Re-read the target file with read_file, inspect the exact error, or switch to a different approach (e.g. write_file or execute_command).`;
        scratchpadMessages._recentToolSigs = [];
        emitThought(`\n*⚠ Doom-loop detected — forcing strategy change*\n\n`);
      }

      scratchpadMessages.push({
        role: 'user',
        parts: [{ text: `${resultsText.join('\n')}${doomNote}\n\n[Continue solving the user's request: "${userPrompt.slice(0, 300)}"]` }]
      });
    }

    emitThought(`\n*⏱ ${formatDurationMMSS(performance.now() - taskStart)}*\n`);

    return { answer: finalAnswer, thought: accumulatedThought };
  }

  global.AgentRuntime = {
    isAgentModeEnabled,
    setAgentModeEnabled,
    getAgentSelectedModels,
    setAgentSelectedModels,
    getDefaultAgentModels,
    resetAgentSelectedModels,
    ALL_SEARCH_PROVIDERS,
    getAgentSearchProviders,
    setAgentSearchProviders,
    resetAgentSearchProviders,
    runAgentTurn
  };
})(window);
