// agent_tools.js — Standardized Agent Tool Registry & PC Bridge Stubs (2026 Schema)
(function (global) {
  'use strict';

  const TOOL_DEFINITIONS = [
    {
      name: 'read_file',
      description: 'Read entire file contents in ONE call (omit startLine/endLine unless file > 2000 lines).',
      parameters: { path: 'string (required)', startLine: 'number (optional)', endLine: 'number (optional)' }
    },
    {
      name: 'write_file',
      description: 'Create or overwrite a file on PC filesystem (or active project).',
      parameters: { path: 'string (required)', content: 'string (required)' }
    },
    {
      name: 'edit_file',
      description: 'Replace an exact target substring in a file with replacement text.',
      parameters: { path: 'string (required)', oldText: 'string (required)', newText: 'string (required)' }
    },
    {
      name: 'create_dir',
      description: 'Create a directory (recursively) on the PC.',
      parameters: { path: 'string (required)' }
    },
    {
      name: 'delete_path',
      description: 'Delete a file or directory on the PC.',
      parameters: { path: 'string (required)', recursive: 'boolean (optional)' }
    },
    {
      name: 'list_dir',
      description: 'List files and subdirectories in a directory.',
      parameters: { path: 'string (required)', maxDepth: 'number (optional)' }
    },
    {
      name: 'search_files',
      description: 'Search for regex/text patterns across files in a directory.',
      parameters: { path: 'string (required)', query: 'string (required)', glob: 'string (optional)' }
    },
    {
      name: 'semantic_search',
      description: 'Semantic code search (RAG via gemini-embedding-2) across the repository by meaning/intent when exact symbol names are unknown.',
      parameters: { query: 'string (required, natural language or code concept)', topK: 'number (optional, default 8)' }
    },
    {
      name: 'explore_codebase',
      description: 'Delegate multi-file read-only exploration to a fast isolated subagent (keeps main context clean and returns a concise factual report with exact file paths & line numbers).',
      parameters: { goal: 'string (required, what to investigate across the codebase)', paths: 'string[] (optional starting paths)' }
    },
    {
      name: 'execute_command',
      description: 'Execute a shell command on Windows 10 (cmd.exe; UTF-8). Do NOT use Linux-only commands like grep/ls/cat/head — use PowerShell (powershell -Command "..."), findstr/dir, or built-in search_files/list_dir/read_file.',
      parameters: { command: 'string (required)', cwd: 'string (optional)', timeoutMs: 'number (optional)' }
    },
    {
      name: 'code_interpreter',
      description: 'Python code sandbox, which can be used to execute Python code on the PC.',
      parameters: { code: 'string (required, Python code)' }
    },
    {
      name: 'web_search',
      description: 'Search for information from the internet in parallel with 1-5 queries.',
      parameters: { queries: 'string[] (required, 1-5 search queries)' }
    },
    {
      name: 'web_fetch',
      description: 'Fetch and extract readable content from 1-5 webpage URLs in parallel (also aliased as web_extractor).',
      parameters: { urls: 'string[] (1-5 URLs, or pass url: string)', goal: 'string (optional focus/extraction goal)' }
    },
    {
      name: 'analyze_image',
      description: 'Inspect an attached image or screenshot using a vision-capable model.',
      parameters: { question: 'string (required)', imageIndex: 'number (optional)' }
    },
    {
      name: 'computer_use',
      description: 'Control desktop/browser GUI via screenshots and ordered batch actions (click, double_click, right_click, move, drag, type, keypress, scroll, wait, zoom, screenshot).',
      parameters: {
        actions: 'array of { type, x?, y?, endX?, endY?, text?, key?, deltaX?, deltaY?, durationMs?, region? }'
      }
    }
  ];

  function getToolPromptBlock() {
    const specs = TOOL_DEFINITIONS.map(t => {
      const params = Object.entries(t.parameters).map(([k, v]) => `${k}: ${v}`).join(', ');
      return `- ${t.name}(${params}): ${t.description}`;
    }).join('\n');

    return [
      '## Available Tools & Execution Rules',
      'To invoke tools, output <tool_call> blocks with valid JSON:',
      '<tool_call>{"name": "tool_name", "arguments": { ... }}</tool_call>',
      '- Parallelism: If multiple tool calls are independent, invoke them in parallel in a single turn to reduce latency.',
      '- Dependencies: Do NOT guess or fabricate search findings or file contents. If a write_file/edit_file call depends on the output of web_search, web_fetch, read_file, or semantic_search, run ONLY the information-gathering tools first, wait for <tool_result>, and write/edit in the next turn.',
      '- Grounding & Honesty: Never claim a file was written, an error was fixed, or facts were found before receiving a successful <tool_result>. When calling tools, do not write a premature final summary alongside <tool_call>.',
      '- If a tool returns `"stub": true` or `"bridgeRequired": true`, do NOT retry PC tools — fulfill the user\'s request directly using your own knowledge and code output.',
      specs
    ].join('\n');
  }

  function extractBalancedJsonObject(str) {
    const start = str.indexOf('{');
    if (start === -1) return '';
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) return str.slice(start, i + 1);
        }
      }
    }
    return '';
  }

  function escapeNewlinesInJsonStrings(str) {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (esc) {
          out += ch;
          esc = false;
        } else if (ch === '\\') {
          out += ch;
          esc = true;
        } else if (ch === '"') {
          out += ch;
          inStr = false;
        } else if (ch === '\n') {
          out += '\\n';
        } else if (ch === '\r') {
          out += '\\r';
        } else if (ch === '\t') {
          out += '\\t';
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    return out;
  }

  function tryParseJson(raw) {
    const trimmed = String(raw || '').trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/(?:<\/(?:div|p|span|pre|code)>\s*)+$/gi, '')
      .trim();
    if (!trimmed) return null;
    const escaped = escapeNewlinesInJsonStrings(trimmed);
    const candidates = [trimmed, escaped];
    const balanced = extractBalancedJsonObject(escaped);
    if (balanced && balanced !== escaped) candidates.push(balanced);
    for (const c of candidates) {
      try { return JSON.parse(c); } catch (e) {}
      try { return JSON.parse(c.replace(/,\s*([}\]])/g, '$1')); } catch (e2) {}
    }
    return null;
  }

  function extractToolObject(parsed) {
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.function && typeof parsed.function === 'object' && typeof parsed.function.name === 'string') {
      let fnArgs = parsed.function.arguments;
      if (typeof fnArgs === 'string') fnArgs = tryParseJson(fnArgs) || {};
      return {
        name: parsed.function.name.trim(),
        arguments: (fnArgs && typeof fnArgs === 'object') ? fnArgs : {}
      };
    }
    let name = typeof parsed.name === 'string' ? parsed.name.trim()
      : (typeof parsed.tool === 'string' ? parsed.tool.trim() : '');
    if (!name) {
      const known = new Set(TOOL_DEFINITIONS.map(t => t.name));
      known.add('web_extractor');
      const keys = Object.keys(parsed);
      const matchedKey = keys.find(k => known.has(k) && parsed[k] && typeof parsed[k] === 'object' && !Array.isArray(parsed[k]));
      if (matchedKey) {
        return { name: matchedKey, arguments: parsed[matchedKey] };
      }
      return null;
    }

    let args = parsed.arguments ?? parsed.args ?? parsed.parameters;
    if (typeof args === 'string') args = tryParseJson(args);
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      // Fallback: collect flat top-level keys (e.g. {"name":"web_search","queries":[...]})
      args = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k !== 'name' && k !== 'tool' && k !== 'function' && k !== 'arguments' && k !== 'args' && k !== 'parameters') {
          args[k] = v;
        }
      }
    }
    return { name, arguments: args };
  }

  function parseParenToolCall(raw) {
    const cleaned = String(raw || '')
      .replace(/<\/(?:arg_value|arg_key|tool_call|invoke|call)>/gi, '')
      .trim();
    const m = cleaned.match(/^([a-zA-Z0-9_]+)\s*\(([\s\S]*)\)\s*$/);
    if (!m) return null;
    const name = m[1].trim();
    const body = m[2].trim();
    if (!body) return { name, arguments: {} };
    if (body.startsWith('{')) {
      const obj = tryParseJson(body);
      if (obj && typeof obj === 'object') return { name, arguments: obj };
    }
    // Split top-level key: value or key=value pairs respecting quotes and brackets
    const args = {};
    let i = 0;
    const len = body.length;
    while (i < len) {
      while (i < len && /[\s,]/.test(body[i])) i++;
      if (i >= len) break;
      const keyStart = i;
      while (i < len && /[a-zA-Z0-9_]/.test(body[i])) i++;
      const key = body.slice(keyStart, i).trim();
      while (i < len && /\s/.test(body[i])) i++;
      if (!key || (body[i] !== ':' && body[i] !== '=')) break;
      i++; // skip ':' or '='
      while (i < len && /\s/.test(body[i])) i++;
      const valStart = i;
      let depth = 0, inStr = false, quoteChar = '', esc = false;
      while (i < len) {
        const ch = body[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === quoteChar) inStr = false;
        } else {
          if (ch === '"' || ch === "'") { inStr = true; quoteChar = ch; }
          else if (ch === '[' || ch === '{' || ch === '(') depth++;
          else if (ch === ']' || ch === '}' || ch === ')') { if (depth > 0) depth--; }
          else if (ch === ',' && depth === 0) break;
        }
        i++;
      }
      const rawVal = body.slice(valStart, i).trim();
      let parsedVal = rawVal;
      if ((rawVal.startsWith('[') && rawVal.endsWith(']')) || (rawVal.startsWith('{') && rawVal.endsWith('}'))) {
        const j = tryParseJson(rawVal);
        if (j !== null) parsedVal = j;
      } else if ((rawVal.startsWith('"') && rawVal.endsWith('"')) || (rawVal.startsWith("'") && rawVal.endsWith("'"))) {
        const j = tryParseJson(rawVal.startsWith("'") ? `"${rawVal.slice(1, -1).replace(/"/g, '\\"')}"` : rawVal);
        parsedVal = j !== null ? j : rawVal.slice(1, -1);
      } else if (rawVal === 'true') parsedVal = true;
      else if (rawVal === 'false') parsedVal = false;
      else if (rawVal === 'null') parsedVal = null;
      else if (/^-?\d+(\.\d+)?$/.test(rawVal)) parsedVal = Number(rawVal);
      args[key] = parsedVal;
    }
    return Object.keys(args).length ? { name, arguments: args } : null;
  }

  /**
   * Parse all <tool_call>...</tool_call> and <function_calls><invoke ...>...</invoke></function_calls> blocks.
   */
  function parseToolCalls(text) {
    const calls = [];
    if (!text) return calls;

    // 1. Standard <tool_call>{...}</tool_call>, <tool_call>name(args)</arg_value>, or <tool_call><div><call name="...">...
    const tcRegex = /<tool_call>\s*([\s\S]*?)(?:<\/tool_call>|<\/arg_value>|$)/gi;
    let match;
    while ((match = tcRegex.exec(text)) !== null) {
      const inner = String(match[1] || '').replace(/<\/?div[^>]*>/gi, '').trim();
      if (!inner) continue;
      if (/<call\s+name=/i.test(inner)) {
        const callRe = /<call\s+name=["']([^"']+)["']\s*>([\s\S]*?)(?:<\/call>|$)/gi;
        let cm;
        while ((cm = callRe.exec(inner)) !== null) {
          const cName = cm[1].trim();
          const argMatch = cm[2].match(/<arguments>([\s\S]*?)(?:<\/arguments>|$)/i);
          const argRaw = argMatch ? argMatch[1] : cm[2];
          const parsedArgs = tryParseJson(argRaw);
          if (parsedArgs && typeof parsedArgs === 'object') {
            calls.push({ name: cName, arguments: parsedArgs });
          }
        }
        continue;
      }
      if (/<function\s*=\s*[^>]+>/i.test(inner)) {
        const fnRe = /<function\s*=\s*["']?([^"'>\s]+)["']?\s*>([\s\S]*?)(?:<\/function>|$)/gi;
        let fm;
        while ((fm = fnRe.exec(inner)) !== null) {
          const fName = fm[1].trim();
          const args = {};
          const pRe = /<parameter\s*=\s*["']?([^"'>\s]+)["']?\s*>([\s\S]*?)(?:<\/parameter>|$)/gi;
          let pm;
          while ((pm = pRe.exec(fm[2])) !== null) {
            const pKey = pm[1].trim();
            const pRaw = pm[2].trim();
            if ((pRaw.startsWith('[') && pRaw.endsWith(']')) || (pRaw.startsWith('{') && pRaw.endsWith('}'))) {
              const pv = tryParseJson(pRaw);
              args[pKey] = pv !== null ? pv : pRaw;
            } else if (pRaw === 'true') args[pKey] = true;
            else if (pRaw === 'false') args[pKey] = false;
            else if (pRaw === 'null') args[pKey] = null;
            else if (/^-?\d+(\.\d+)?$/.test(pRaw)) args[pKey] = Number(pRaw);
            else args[pKey] = pRaw;
          }
          calls.push({ name: fName, arguments: args });
        }
        continue;
      }
      const parsed = tryParseJson(inner);
      const extracted = extractToolObject(parsed) || parseParenToolCall(inner);
      if (extracted) calls.push(extracted);
    }

    // 1b. Standalone <call name="..."><arguments>{...}</arguments></call> outside <tool_call>
    if (!calls.length && /<call\s+name=/i.test(text)) {
      const callRe = /<call\s+name=["']([^"']+)["']\s*>([\s\S]*?)(?:<\/call>|$)/gi;
      let cm;
      while ((cm = callRe.exec(text)) !== null) {
        const cName = cm[1].trim();
        const argMatch = cm[2].match(/<arguments>([\s\S]*?)(?:<\/arguments>|$)/i);
        const argRaw = argMatch ? argMatch[1] : cm[2];
        const parsedArgs = tryParseJson(argRaw);
        if (parsedArgs && typeof parsedArgs === 'object') {
          calls.push({ name: cName, arguments: parsedArgs });
        }
      }
    }

    // 1c. Standalone <function=name><parameter=key>val</parameter></function> outside <tool_call>
    if (!calls.length && /<function\s*=\s*[^>]+>/i.test(text)) {
      const fnRe = /<function\s*=\s*["']?([^"'>\s]+)["']?\s*>([\s\S]*?)(?:<\/function>|$)/gi;
      let fm;
      while ((fm = fnRe.exec(text)) !== null) {
        const fName = fm[1].trim();
        const args = {};
        const pRe = /<parameter\s*=\s*["']?([^"'>\s]+)["']?\s*>([\s\S]*?)(?:<\/parameter>|$)/gi;
        let pm;
        while ((pm = pRe.exec(fm[2])) !== null) {
          const pKey = pm[1].trim();
          const pRaw = pm[2].trim();
          if ((pRaw.startsWith('[') && pRaw.endsWith(']')) || (pRaw.startsWith('{') && pRaw.endsWith('}'))) {
            const pv = tryParseJson(pRaw);
            args[pKey] = pv !== null ? pv : pRaw;
          } else if (pRaw === 'true') args[pKey] = true;
          else if (pRaw === 'false') args[pKey] = false;
          else if (pRaw === 'null') args[pKey] = null;
          else if (/^-?\d+(\.\d+)?$/.test(pRaw)) args[pKey] = Number(pRaw);
          else args[pKey] = pRaw;
        }
        calls.push({ name: fName, arguments: args });
      }
    }

    // 2. XML <function_calls><invoke name="..."><parameter name="...">...</parameter></invoke></function_calls>
    const fcRegex = /<function_calls>([\s\S]*?)(?:<\/function_calls>|$)/gi;
    let fcMatch;
    while ((fcMatch = fcRegex.exec(text)) !== null) {
      const invokeRegex = /<invoke\s+name=["']([^"']+)["']\s*>([\s\S]*?)(?:<\/invoke>|$)/gi;
      let invMatch;
      while ((invMatch = invokeRegex.exec(fcMatch[1])) !== null) {
        const name = invMatch[1].trim();
        const args = {};
        const paramRegex = /<parameter\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/parameter>/gi;
        let pMatch;
        while ((pMatch = paramRegex.exec(invMatch[2])) !== null) {
          const pName = pMatch[1].trim();
          const pRaw = pMatch[2].trim();
          if ((pRaw.startsWith('[') && pRaw.endsWith(']')) || (pRaw.startsWith('{') && pRaw.endsWith('}'))) {
            const parsedVal = tryParseJson(pRaw);
            args[pName] = parsedVal !== null ? parsedVal : pRaw;
          } else if (pRaw === 'true') {
            args[pName] = true;
          } else if (pRaw === 'false') {
            args[pName] = false;
          } else {
            args[pName] = pRaw;
          }
        }
        calls.push({ name, arguments: args });
      }
    }

    // 3. Fallback: bare JSON tool object at end of text without <tool_call> wrapper
    if (!calls.length) {
      const bareMatch = String(text).match(/\{\s*"name"\s*:\s*"[^"]+"[\s\S]*\}\s*$/);
      if (bareMatch) {
        const extracted = extractToolObject(tryParseJson(bareMatch[0]));
        if (extracted) calls.push(extracted);
      }
    }

    return calls;
  }

  function diagnoseUnparsedToolCalls(text) {
    const s = String(text || '');
    // Ignore anything inside markdown code fences or inline backticks
    const stripped = s
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`\n]+`/g, '');
    const tcMatch = stripped.match(/<tool_call>[\s\S]*/i);
    if (tcMatch) return tcMatch[0].slice(0, 280);
    const fcMatch = stripped.match(/<function_calls>[\s\S]*/i);
    if (fcMatch) return fcMatch[0].slice(0, 280);
    const bareMatch = stripped.match(/\{\s*"name"\s*:\s*"(?:read_file|write_file|edit_file|create_dir|delete_path|list_dir|search_files|execute_command|code_interpreter|web_search|web_fetch|web_extractor|analyze_image|computer_use)"[\s\S]*$/i);
    if (bareMatch) return bareMatch[0].slice(0, 280);
    return '';
  }

  function stripToolCalls(text) {
    return String(text || '')
      .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|<\/arg_value>|<\/function>|$)/gi, '')
      .replace(/<function_calls>[\s\S]*?(?:<\/function_calls>|$)/gi, '')
      .replace(/<function=[\w-]+>[\s\S]*?(?:<\/function>|$)/gi, '')
      .replace(/(?:<\/(?:div|tool_call|function_calls|arg_value|arg_key|function|parameter)>\s*)+/gi, '')
      .trim();
  }

  // Fallback postMessage bridge relay (works with content_isolated.js even if MAIN world script didn't run)
  let extPostMessageReady = false;
  const pendingExtCalls = new Map();
  let extSeq = 0;

  if (typeof global.addEventListener === 'function' && typeof global.postMessage === 'function') {
    global.addEventListener('message', (event) => {
      if (event.source !== global || !event.data) return;
      if (event.data.source === 'wibecoder-ext-ready') {
        extPostMessageReady = true;
        return;
      }
      if (event.data.source === 'wibecoder-ext-bridge' && event.data.requestId) {
        const entry = pendingExtCalls.get(event.data.requestId);
        if (!entry) return;
        pendingExtCalls.delete(event.data.requestId);
        clearTimeout(entry.timer);
        entry.resolve(event.data.response);
      }
    });
    try { global.postMessage({ source: 'wibecoder-page-ping' }, '*'); } catch (e) {}
  }

  function invokeViaPostMessage(tool, args = {}) {
    return new Promise((resolve) => {
      const requestId = `at_${Date.now()}_${++extSeq}`;
      const timer = setTimeout(() => {
        pendingExtCalls.delete(requestId);
        resolve({ ok: false, bridgeError: true, error: 'Bridge request timed out' });
      }, 120000);
      pendingExtCalls.set(requestId, { resolve, timer });
      global.postMessage({ source: 'wibecoder-page-bridge', requestId, tool, args }, '*');
    });
  }

  function isBridgeConnected() {
    return !!(global.WibecoderBridge && typeof global.WibecoderBridge.invoke === 'function') || extPostMessageReady;
  }

  function stubResponse(toolName, args, extra = {}) {
    return {
      ok: false,
      stub: true,
      bridgeRequired: true,
      tool: toolName,
      arguments: args,
      message: `PC Bridge extension is not connected yet. "${toolName}" ran as a stub.`,
      ...extra
    };
  }

  const CF_WORKER_URL = 'https://ai.enoxy.workers.dev/';
  const NETLIFY_PROXY_URL = 'https://enoxy-ai.netlify.app/.netlify/functions/chat';

  async function invokeWorkerWeb(action, args) {
    try {
      const r = await fetch(`${CF_WORKER_URL}?action=${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(args || {})
      });
      const text = await r.text().catch(() => '');
      let data = null;
      try { data = JSON.parse(text); } catch (e) {}
      if (!r.ok) {
        return { ok: false, workerStatus: r.status, error: data?.error || text.slice(0, 200) || `Worker HTTP ${r.status}` };
      }
      if (data && typeof data === 'object') {
        return { ...data, workerStatus: r.status };
      }
      return { ok: false, workerStatus: r.status, error: 'Invalid JSON from worker' };
    } catch (e) {
      return { ok: false, workerStatus: 0, error: e?.message || String(e) };
    }
  }

  function extractUrlsFromText(text, qText, chunks, seen) {
    if (!text) return;
    const mdRe = /\[([^\]]{1,140})\]\((https?:\/\/[^\s)]+)\)/g;
    let m;
    while ((m = mdRe.exec(text)) !== null) {
      const u = m[2].replace(/[.,;!?]+$/, '');
      if (u && !seen.has(u)) {
        seen.add(u);
        chunks.push({ query: qText, title: m[1].trim() || u, url: u, snippet: '' });
      }
    }
    const bareRe = /https?:\/\/[^\s<>)\]"']+/g;
    while ((m = bareRe.exec(text)) !== null) {
      const u = m[0].replace(/[.,;!?]+$/, '');
      if (u && !seen.has(u)) {
        seen.add(u);
        chunks.push({ query: qText, title: u, url: u, snippet: '' });
      }
    }
  }

  async function runOpenAiProxySearch(apiType, modelId, apiKey, qText, queries) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28000);
    try {
      const r = await fetch(NETLIFY_PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `Search the web and return concise, factual, up-to-date information with dates, details, and source URLs for:\n${qText}` }] }],
          model: modelId,
          webSearch: true,
          key: apiKey,
          apiType,
          systemPrompt: 'You are a live web search assistant. Always use web search and return concise facts with dates and exact source URLs.',
          thinkingLevel: 'off'
        })
      });
      if (!r.ok) return null;
      const sseText = await r.text();
      let ans = '';
      const chunks = [];
      const seen = new Set();
      for (const line of sseText.split('\n')) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const js = t.slice(5).trim();
        if (!js || js === '[DONE]') continue;
        try {
          const p = JSON.parse(js);
          const ch = p.choices?.[0];
          const delta = ch?.delta || ch?.message || {};
          if (typeof delta.content === 'string') ans += delta.content;
          const anns = delta.annotations || ch?.annotations || p.annotations || [];
          if (Array.isArray(anns)) {
            for (const a of anns) {
              const uc = a?.url_citation || a;
              const u = uc?.url;
              if (u && !seen.has(u)) {
                seen.add(u);
                chunks.push({ query: qText, title: uc.title || u, url: u, snippet: uc.content || '' });
              }
            }
          }
          if (Array.isArray(p.citations)) {
            for (const c of p.citations) {
              const u = typeof c === 'string' ? c : c?.url;
              if (u && !seen.has(u)) {
                seen.add(u);
                chunks.push({ query: qText, title: (typeof c === 'object' ? c.title : '') || u, url: u, snippet: '' });
              }
            }
          }
        } catch (e) {}
      }
      extractUrlsFromText(ans, qText, chunks, seen);
      if (ans.trim() || chunks.length) {
        const viaLabel = apiType === 'grok' ? 'groq_netlify' : 'openrouter_netlify';
        return {
          ok: true,
          via: `${viaLabel} (${modelId})`,
          queries,
          results: chunks.slice(0, 12),
          summary: ans.trim().slice(0, 4000)
        };
      }
    } catch (e) {
    } finally {
      clearTimeout(timer);
    }
    return null;
  }

  async function googleSearchGroundingFallback(queries, context = {}) {
    const apis = (typeof savedApis !== 'undefined' && Array.isArray(savedApis))
      ? savedApis
      : (Array.isArray(global.savedApis) ? global.savedApis : []);
    const qText = queries.join(' | ');

    // 1. Gemini Search Grounding (robotics -> 2.5 flash)
    let gemKey = context?.geminiApiKey ? String(context.geminiApiKey).trim() : '';
    if (!gemKey) {
      const gemApi = apis.find(a => (a.type || 'gemini') === 'gemini' && a.key && String(a.key).trim());
      gemKey = gemApi ? String(gemApi.key).trim() : '';
    }
    if (gemKey) {
      for (const modelId of ['gemini-robotics-er-2-preview', 'gemini-2.5-flash']) {
        try {
          const r = await fetch(CF_WORKER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: `Search the web and list the most recent, factual information with dates, details, and sources for:\n${qText}` }] }],
              model: modelId,
              webSearch: true,
              key: gemKey,
              apiType: 'gemini',
              systemPrompt: 'You are a live Google Search tool. Always execute googleSearch and return concise, accurate facts with dates and sources based ONLY on search results.',
              thinkingLevel: 'off'
            })
          });
          if (!r.ok) continue;
          const sseText = await r.text();
          let ans = '';
          const chunks = [];
          const seen = new Set();
          for (const line of sseText.split('\n')) {
            const t = line.trim();
            if (!t.startsWith('data:')) continue;
            const js = t.slice(5).trim();
            if (!js || js === '[DONE]') continue;
            try {
              const p = JSON.parse(js);
              const cand = p.candidates?.[0];
              const parts = cand?.content?.parts || [];
              for (const pt of parts) {
                if (pt.text && !pt.thought) ans += pt.text;
              }
              const gChunks = cand?.groundingMetadata?.groundingChunks || [];
              for (const gc of gChunks) {
                const u = gc?.web?.uri;
                if (u && !seen.has(u)) {
                  seen.add(u);
                  chunks.push({ query: qText, title: gc.web.title || u, url: u, snippet: '' });
                }
              }
            } catch (e) {}
          }
          if (ans.trim() || chunks.length) {
            return {
              ok: true,
              via: `google_grounding (${modelId})`,
              queries,
              results: chunks.slice(0, 12),
              summary: ans.trim().slice(0, 4000)
            };
          }
        } catch (e) {}
      }
    }

    // 2. Groq fast search models via Netlify Proxy (30s limit -> fastest first)
    let groqKey = context?.groqApiKey ? String(context.groqApiKey).trim() : '';
    if (!groqKey) {
      const gApi = apis.find(a => a.type === 'grok' && a.key && String(a.key).trim().toLowerCase().startsWith('gsk_'));
      groqKey = gApi ? String(gApi.key).trim() : '';
    }
    if (groqKey) {
      for (const modelId of ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']) {
        const res = await runOpenAiProxySearch('grok', modelId, groqKey, qText, queries);
        if (res && res.ok) return res;
      }
    }

    // 3. OpenRouter fast search models via Netlify Proxy (30s limit -> fastest first)
    let orKey = context?.openrouterApiKey ? String(context.openrouterApiKey).trim() : '';
    if (!orKey) {
      const oApi = apis.find(a => a.type === 'openrouter' && a.key && String(a.key).trim());
      orKey = oApi ? String(oApi.key).trim() : '';
    }
    if (orKey) {
      for (const modelId of ['nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'nvidia/nemotron-3.5-super-vl:free']) {
        const res = await runOpenAiProxySearch('openrouter', modelId, orKey, qText, queries);
        if (res && res.ok) return res;
      }
    }

    return { ok: false, error: 'All fallback AI search options (Gemini, Groq Netlify, OpenRouter Netlify) failed or lacked API keys' };
  }

  async function invokeBridgeDirect(toolName, args, context) {
    if (global.WibecoderBridge && typeof global.WibecoderBridge.invoke === 'function') {
      try {
        return await global.WibecoderBridge.invoke(toolName, args, context);
      } catch (err) {
        return { ok: false, bridgeError: true, tool: toolName, error: err?.message || String(err) };
      }
    }
    if (extPostMessageReady) {
      try {
        return await invokeViaPostMessage(toolName, args);
      } catch (err) {
        return { ok: false, bridgeError: true, tool: toolName, error: err?.message || String(err) };
      }
    }
    return null;
  }

  const SEARCH_PROVIDERS = ['you', 'firecrawl', 'tavily'];
  let searchProviderCursor = 0;

  function getSearchKeys(context = {}) {
    const keys = {};
    const ctxKeys = (context && typeof context.searchKeys === 'object' && context.searchKeys) ? context.searchKeys : {};
    const apis = (typeof savedApis !== 'undefined' && Array.isArray(savedApis))
      ? savedApis
      : (Array.isArray(global.savedApis) ? global.savedApis : []);
    let allowed = SEARCH_PROVIDERS;
    if (Array.isArray(context?.enabledSearchProviders)) {
      allowed = context.enabledSearchProviders;
    } else if (global.AgentRuntime && typeof global.AgentRuntime.getAgentSearchProviders === 'function') {
      allowed = global.AgentRuntime.getAgentSearchProviders();
    }
    const allowedSet = new Set(allowed);
    for (const p of SEARCH_PROVIDERS) {
      if (!allowedSet.has(p)) continue;
      let k = ctxKeys[p] ? String(ctxKeys[p]).trim() : '';
      if (!k && p === 'tavily' && context?.tavilyApiKey) {
        k = String(context.tavilyApiKey).trim();
      }
      if (!k) {
        const found = apis.find(a => a.type === p && a.key && String(a.key).trim());
        if (found) k = String(found.key).trim();
      }
      if (k) keys[p] = k;
    }
    return keys;
  }

  function getOrderedConfiguredProviders(keysObj) {
    const configured = SEARCH_PROVIDERS.filter(p => Boolean(keysObj[p]));
    if (!configured.length) return [];
    const start = searchProviderCursor % configured.length;
    searchProviderCursor = (searchProviderCursor + 1) % configured.length;
    return configured.slice(start).concat(configured.slice(0, start));
  }

  async function searchWithProvider(provider, queries, maxResults, apiKey) {
    if (!apiKey) return { ok: false, provider, error: `No ${provider} API key configured` };

    const wf = await invokeWorkerWeb('searchApi', { provider, apiKey, queries, maxResults });
    if (wf && wf.ok) return { ...wf, via: `${provider} (worker)` };

    if (provider === 'tavily' && (wf?.workerStatus === 404 || wf?.workerStatus === 0)) {
      try {
        const perQueryMax = queries.length > 1 ? Math.min(5, Math.max(2, Number(maxResults) || 4)) : Math.min(10, Math.max(1, Number(maxResults) || 6));
        const batches = await Promise.all(queries.map(async (qStr) => {
          const r = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
            body: JSON.stringify({ query: qStr, search_depth: 'basic', max_results: perQueryMax, include_answer: false })
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) return { ok: false, error: d?.detail?.error || d?.error || `HTTP ${r.status}`, results: [] };
          return {
            ok: true,
            results: (d.results || []).map(it => ({
              query: qStr,
              title: String(it.title || '').trim(),
              url: String(it.url || '').trim(),
              snippet: String(it.content || '').replace(/\s+/g, ' ').trim().slice(0, 320)
            }))
          };
        }));
        const seen = new Set();
        const merged = [];
        for (const b of batches) {
          for (const it of b.results) {
            if (!it.url || seen.has(it.url)) continue;
            seen.add(it.url);
            merged.push(it);
            if (merged.length >= 14) break;
          }
          if (merged.length >= 14) break;
        }
        if (merged.length) return { ok: true, provider: 'tavily', via: 'tavily (direct)', queries, results: merged };
        return { ok: false, provider: 'tavily', error: batches.find(b => !b.ok)?.error || 'Tavily returned 0 results' };
      } catch (e) {
        return { ok: false, provider: 'tavily', error: `Tavily direct failed: ${e?.message || e}` };
      }
    }
    return wf ? { ...wf, provider } : { ok: false, provider, error: `${provider} search failed` };
  }

  async function extractWithProvider(provider, urlList, goal, apiKey, rawArgs) {
    if (!apiKey) return null;

    const wf = await invokeWorkerWeb('extractApi', { provider, apiKey, urls: urlList, goal });
    if (wf && wf.ok) return { ...wf, via: `${provider}_extract (worker)` };

    if (provider === 'tavily' && (wf?.workerStatus === 404 || wf?.workerStatus === 0)) {
      try {
        const perPageMax = Math.floor(24000 / urlList.length);
        const r = await fetch('https://api.tavily.com/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
          body: JSON.stringify({ urls: urlList, extract_depth: 'basic', format: 'markdown' })
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok && Array.isArray(d.results) && d.results.length) {
          const pages = d.results.map(it => ({
            ok: true,
            status: 200,
            url: it.url || '',
            content: String(it.raw_content || '').slice(0, perPageMax)
          }));
          if (urlList.length === 1 && !Array.isArray(rawArgs?.urls)) {
            return { ...pages[0], via: 'tavily_extract (direct)' };
          }
          return { ok: true, via: 'tavily_extract (direct)', goal: goal || '', pages, failed: d.failed_results || [] };
        }
      } catch (e) {}
    }
    return null;
  }

  async function executeTool(toolName, args = {}, context = {}) {
    if (toolName === 'web_search') {
      const rawQueries = Array.isArray(args.queries)
        ? args.queries.map(q => String(q || '').trim()).filter(Boolean).slice(0, 5)
        : (args.query ? [String(args.query).trim()] : []);
      if (!rawQueries.length) {
        return { ok: false, queries: [], results: [], error: 'No search query provided' };
      }

      // 1. Primary: configured Search APIs alternating first place (round-robin)
      const searchKeys = getSearchKeys(context);
      const orderedProviders = getOrderedConfiguredProviders(searchKeys);
      const providerDebug = [];
      for (const p of orderedProviders) {
        const res = await searchWithProvider(p, rawQueries, args.maxResults, searchKeys[p]);
        if (res && res.ok) {
          return providerDebug.length ? { ...res, providerDebug } : res;
        }
        providerDebug.push({ provider: p, error: res?.error || 'Failed', workerStatus: res?.workerStatus });
      }

      // 2. Fallback: real Google Search via Gemini search-capable models (robotics -> 2.5 flash)
      const gRes = await googleSearchGroundingFallback(rawQueries, context);
      if (gRes && gRes.ok) return providerDebug.length ? { ...gRes, providerDebug } : gRes;

      return {
        ok: false,
        queries: rawQueries,
        results: [],
        error: gRes?.error || providerDebug[0]?.error || 'Web search failed (add a Search API key or Gemini API key).',
        providerDebug,
        groundingDebug: gRes
      };
    } else if (toolName === 'web_fetch' || toolName === 'web_extractor') {
      let urlList = Array.isArray(args.urls) ? args.urls : (args.url ? [String(args.url)] : []);
      urlList = urlList.map(u => String(u || '').trim()).filter(Boolean).slice(0, 5);
      const searchKeys = getSearchKeys(context);
      const orderedProviders = getOrderedConfiguredProviders(searchKeys);
      if (urlList.length && orderedProviders.length) {
        for (const p of orderedProviders) {
          const ext = await extractWithProvider(p, urlList, args.goal, searchKeys[p], args);
          if (ext && ext.ok) return ext;
        }
      }
      const cfRes = await invokeWorkerWeb('webFetch', args);
      if (cfRes && cfRes.ok) return { ...cfRes, via: 'cf_worker' };
    } else if (toolName === 'semantic_search') {
      if (!global.RagEngine || typeof global.RagEngine.semanticSearch !== 'function') {
        return { ok: false, error: 'RagEngine is not loaded.' };
      }
      const query = String(args.query || '').trim();
      if (!query) return { ok: false, error: 'semantic_search requires a non-empty query.' };
      const rawMap = {};
      const ws = context.workspaceFiles || {};
      const needPaths = [];
      for (const [p, val] of Object.entries(ws)) {
        if (typeof val === 'string') rawMap[p] = val;
        else if (val && typeof val === 'object') needPaths.push(p);
      }
      // Fallback to active project snapshot if workspaceFiles is empty
      if (!Object.keys(rawMap).length && !needPaths.length && global.ContextEngine) {
        Object.assign(rawMap, global.ContextEngine.getWorkspaceFilesSnapshot());
      }
      // Batch-load raw contents from PC Bridge if needed (150 files per batch, up to 600 files)
      if (needPaths.length && isBridgeConnected()) {
        const cache = context.rawFilesCache || (context.rawFilesCache = {});
        const missing = [];
        for (const p of needPaths) {
          if (typeof cache[p] === 'string') rawMap[p] = cache[p];
          else missing.push(p);
        }
        for (let i = 0; i < missing.length; i += 150) {
          if (context.signal?.aborted) break;
          const batchRes = await invokeBridgeDirect('read_files_batch', { paths: missing.slice(i, i + 150) }, context);
          if (batchRes && batchRes.ok && batchRes.files) {
            for (const [fp, fc] of Object.entries(batchRes.files)) {
              cache[fp] = fc;
              rawMap[fp] = fc;
            }
          }
        }
      }
      return await global.RagEngine.semanticSearch(query, rawMap, context.geminiApiKey || '', {
        topK: Number(args.topK) || 8,
        signal: context.signal
      });
    }

    // 1. If the PC Bridge extension is installed & connected, delegate directly
    const directRes = await invokeBridgeDirect(toolName, args, context);
    if (directRes !== null) return directRes;

    // 2. Local virtual-project fallback for read_file / list_dir when a Wibecoder project is active
    const snapshot = (global.ContextEngine && typeof global.ContextEngine.getWorkspaceFilesSnapshot === 'function')
      ? global.ContextEngine.getWorkspaceFilesSnapshot()
      : {};
    const hasSnapshot = Object.keys(snapshot).length > 0;

    switch (toolName) {
      case 'read_file': {
        const p = String(args.path || '');
        if (hasSnapshot && Object.prototype.hasOwnProperty.call(snapshot, p)) {
          let lines = snapshot[p].split('\n');
          const start = Math.max(1, Number(args.startLine) || 1);
          const end = Math.min(lines.length, Number(args.endLine) || lines.length);
          const slice = lines.slice(start - 1, end).join('\n');
          return { ok: true, source: 'active_project', path: p, startLine: start, endLine: end, content: slice };
        }
        return stubResponse(toolName, args);
      }

      case 'list_dir': {
        if (hasSnapshot && (!args.path || args.path === '.' || args.path === '/' || args.path === '/workspace')) {
          return { ok: true, source: 'active_project', entries: Object.keys(snapshot) };
        }
        return stubResponse(toolName, args);
      }

      case 'write_file':
      case 'edit_file':
      case 'create_dir':
      case 'delete_path':
      case 'search_files': {
        if (toolName === 'search_files' && hasSnapshot && args.query) {
          const hits = [];
          const q = String(args.query).toLowerCase();
          for (const [file, content] of Object.entries(snapshot)) {
            const lines = content.split('\n');
            lines.forEach((l, idx) => {
              if (l.toLowerCase().includes(q) && hits.length < 40) {
                hits.push({ file, line: idx + 1, text: l.trim().slice(0, 140) });
              }
            });
          }
          return { ok: true, source: 'active_project', hits };
        }
        return stubResponse(toolName, args);
      }

      case 'execute_command':
      case 'code_interpreter':
        return stubResponse(toolName, args, { stdout: '', stderr: 'No PC shell bridge connected.', exitCode: null });

      case 'web_search':
      case 'web_fetch':
      case 'web_extractor':
        return stubResponse(toolName, args, { note: 'Enable Web Search or connect PC Bridge for live web access.' });

      case 'analyze_image': {
        const imgs = Array.isArray(context.attachedImages) ? context.attachedImages : [];
        if (imgs.length > 0) {
          return {
            ok: true,
            source: 'chat_attachments',
            imageCount: imgs.length,
            note: 'Attached images are included in the multimodal model context for visual inspection.'
          };
        }
        return stubResponse(toolName, args, { note: 'No attached images in chat and no PC Bridge for screenshots.' });
      }

      case 'computer_use':
        return stubResponse(toolName, args, {
          actionsRequested: Array.isArray(args.actions) ? args.actions.length : 0,
          note: 'Computer Use GUI automation requires the PC Bridge extension.'
        });

      default:
        return { ok: false, error: `Unknown tool: ${toolName}` };
    }
  }

  global.AgentTools = {
    TOOL_DEFINITIONS,
    getToolPromptBlock,
    parseToolCalls,
    diagnoseUnparsedToolCalls,
    stripToolCalls,
    isBridgeConnected,
    executeTool
  };
})(window);
