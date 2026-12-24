(function (global) {
  'use strict';

  /**
   * dsh_browser_adapter.js
   * Связывает deepseek-harness модули (dsh_*) с браузерной средой Wibecoder:
   * - Вызов моделей через WORKER_URL / NETLIFY_URL / OVH_DIRECT_URL
   * - Веб-поиск и web_fetch через CF_worker (searchApi, extractApi, webFetch)
   * - Полностью локальная работа с файлами через PC Bridge (WibecoderBridge.exe), без браузерной VFS
   * - Рендеринг шагов агента в UI Wibecoder
   */

  function normalizeQueries(queries) {
    let qInput = queries;
    if (typeof qInput === 'string' && qInput.trim().startsWith('[')) {
      try { const p = JSON.parse(qInput); if (Array.isArray(p)) qInput = p; } catch (e) {}
    }
    if (Array.isArray(qInput)) return qInput.map(q => String(q || '').trim()).filter(Boolean).slice(0, 5);
    if (typeof qInput === 'string' && qInput.trim()) return [qInput.trim()];
    return [];
  }

  function stripHtmlText(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function createBrowserWebClient(opts = {}) {
    const workerUrl = opts.workerUrl || WORKER_URL;
    const callProxy = (spec, signal) => proxyFetch(spec, signal, workerUrl);

    function getSearchKeys() {
      const apis = savedApis;
      const enabled = global.AgentRuntime && typeof global.AgentRuntime.getAgentSearchProviders === 'function'
        ? global.AgentRuntime.getAgentSearchProviders()
        : ['you', 'firecrawl', 'tavily'];
      const list = [];
      for (const p of enabled) {
        const found = apis.find(a => (a.type || '') === p && a.key && a.key.trim());
        if (found) list.push({ provider: p, apiKey: found.key.trim() });
      }
      return list;
    }

    return {
      async search(queries, maxResults = 6, signal) {
        const keys = getSearchKeys();
        if (!keys.length) {
          return { ok: false, error: 'No enabled search API keys (you / firecrawl / tavily) found in savedApis.' };
        }
        const rawQueries = normalizeQueries(queries);
        if (!rawQueries.length) return { ok: false, error: 'No search query provided', results: [] };
        const perQueryMax = rawQueries.length > 1
          ? Math.min(5, Math.max(2, Number(maxResults) || 4))
          : Math.min(10, Math.max(1, Number(maxResults) || 6));

        let lastErr = '';
        for (const { provider, apiKey } of keys) {
          try {
            const batches = await Promise.all(rawQueries.map(async (qStr) => {
              try {
                let r, data;
                if (provider === 'tavily') {
                  r = await callProxy({
                    url: 'https://api.tavily.com/search',
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                    body: { query: qStr, search_depth: 'basic', max_results: perQueryMax, include_answer: false }
                  }, signal);
                  data = await r.json().catch(() => ({}));
                  if (!r.ok) return { ok: false, error: data?.detail?.error || data?.error || `HTTP ${r.status}`, results: [] };
                  return { ok: true, results: (data.results || []).map(it => ({ query: qStr, title: String(it.title || '').trim(), url: String(it.url || '').trim(), snippet: String(it.content || '').replace(/\s+/g, ' ').trim().slice(0, 320) })) };
                }
                if (provider === 'you') {
                  r = await callProxy({
                    url: 'https://ydc-index.io/v1/search',
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
                    body: { query: qStr, count: perQueryMax }
                  }, signal);
                  data = await r.json().catch(() => ({}));
                  if (!r.ok) return { ok: false, error: data?.error || data?.message || `HTTP ${r.status}`, results: [] };
                  const webList = data?.results?.web || data?.hits || [];
                  return { ok: true, results: webList.map(it => ({ query: qStr, title: String(it.title || '').trim(), url: String(it.url || '').trim(), snippet: String((Array.isArray(it.snippets) ? it.snippets.join(' ') : '') || it.description || '').replace(/\s+/g, ' ').trim().slice(0, 320) })) };
                }
                if (provider === 'firecrawl') {
                  r = await callProxy({
                    url: 'https://api.firecrawl.dev/v2/search',
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                    body: { query: qStr, limit: perQueryMax }
                  }, signal);
                  data = await r.json().catch(() => ({}));
                  if (!r.ok) return { ok: false, error: data?.error || data?.message || `HTTP ${r.status}`, results: [] };
                  const list = Array.isArray(data?.data?.web) ? data.data.web : (Array.isArray(data?.data) ? data.data : []);
                  return { ok: true, results: list.map(it => ({ query: qStr, title: String(it.title || '').trim(), url: String(it.url || '').trim(), snippet: String(it.description || it.markdown || '').replace(/\s+/g, ' ').trim().slice(0, 320) })) };
                }
                return { ok: false, error: `Unsupported search provider: ${provider}`, results: [] };
              } catch (e) {
                if (signal?.aborted) throw e;
                return { ok: false, error: e.message, results: [] };
              }
            }));
            const seenUrls = new Set();
            const merged = [];
            for (const b of batches) {
              for (const item of b.results) {
                if (!item.url || seenUrls.has(item.url)) continue;
                seenUrls.add(item.url);
                merged.push(item);
                if (merged.length >= 14) break;
              }
              if (merged.length >= 14) break;
            }
            if (merged.length) return { ok: true, provider, queries: rawQueries, results: merged };
            lastErr = batches.find(b => !b.ok)?.error || `${provider} returned 0 results`;
          } catch (e) {
            if (signal?.aborted) throw e;
            lastErr = e.message;
          }
        }
        return { ok: false, error: lastErr || 'All search providers failed', results: [] };
      },

      async fetch(urls, goal = '', signal) {
        const urlList = (Array.isArray(urls) ? urls : [urls]).map(u => String(u || '').trim()).filter(Boolean).slice(0, 5);
        if (!urlList.length) return { ok: false, error: 'No URL provided' };
        const perPageMax = Math.floor(24000 / urlList.length);
        const keys = getSearchKeys().filter(k => k.provider === 'tavily' || k.provider === 'firecrawl' || k.provider === 'you');
        for (const { provider, apiKey } of keys) {
          try {
            let pages = [];
            if (provider === 'tavily') {
              const r = await callProxy({
                url: 'https://api.tavily.com/extract',
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                body: { urls: urlList, extract_depth: 'basic', format: 'markdown' }
              }, signal);
              const d = await r.json().catch(() => ({}));
              if (r.ok) pages = (d.results || []).map(it => ({ ok: true, status: 200, url: it.url || '', content: String(it.raw_content || '').slice(0, perPageMax) }));
            } else if (provider === 'you') {
              const r = await callProxy({
                url: 'https://ydc-index.io/v1/contents',
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
                body: { urls: urlList, format: 'markdown' }
              }, signal);
              const d = await r.json().catch(() => ([]));
              if (r.ok) pages = (Array.isArray(d) ? d : (d.results || [])).map(it => ({ ok: true, status: 200, url: it.url || '', content: String(it.markdown || it.html || '').slice(0, perPageMax) }));
            } else if (provider === 'firecrawl') {
              pages = await Promise.all(urlList.map(async (u) => {
                const r = await callProxy({
                  url: 'https://api.firecrawl.dev/v2/scrape',
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                  body: { url: u, formats: ['markdown'] }
                }, signal);
                const d = await r.json().catch(() => ({}));
                if (!r.ok || !d?.data?.markdown) return { ok: false, status: r.status, url: u, error: d?.error || `HTTP ${r.status}`, content: '' };
                return { ok: true, status: 200, url: u, content: String(d.data.markdown).slice(0, perPageMax) };
              }));
            }
            if (pages.some(p => p.ok)) {
              return (urlList.length === 1 && !Array.isArray(urls) && pages.length === 1)
                ? pages[0]
                : { ok: true, provider, goal: goal ? String(goal) : '', pages };
            }
          } catch (e) {
            if (signal?.aborted) throw e;
          }
        }
        // Fallback: raw GET through generic proxy + client-side HTML strip
        const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
        const pages = await Promise.all(urlList.map(async (u) => {
          try {
            const r = await callProxy({
              url: u,
              method: 'GET',
              headers: { 'User-Agent': ua, 'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7' },
              redirect: 'follow'
            }, signal);
            const text = await r.text();
            return { ok: r.ok, status: r.status, url: u, content: stripHtmlText(text).slice(0, perPageMax) };
          } catch (err) {
            if (signal?.aborted) throw err;
            return { ok: false, status: 0, url: u, error: err?.message || String(err), content: '' };
          }
        }));
        return (urlList.length === 1 && !Array.isArray(urls))
          ? pages[0]
          : { ok: pages.some(p => p.ok), goal: goal ? String(goal) : '', pages };
      }
    };
  }

  function createBrowserModelCaller(opts = {}) {
    const workerUrl = opts.workerUrl || WORKER_URL;
    const netlifyUrl = opts.netlifyUrl || NETLIFY_URL;
    const vercelUrl = opts.vercelUrl || VERCEL_URL;
    const ovhDirectUrl = opts.ovhDirectUrl || OVH_DIRECT_URL;

    return async function callModel({ candidate, systemPrompt, contents, signal, onText, onThought, functionDeclarations, openaiTools }) {
      const activeType = candidate.apiType || 'gemini';
      const ovhDirect = activeType === 'ovh' && !ovhViaWorker;
      // Follow the user's selected Proxy mode (Netlify / Vercel / Off = CF Worker) for Groq and OpenRouter.
      const useVercel = proxyMode === 'vercel' && (activeType === 'grok' || activeType === 'openrouter');
      const useNetlify = proxyMode === 'netlify' && (activeType === 'grok' || activeType === 'openrouter');
      const endpoint = ovhDirect ? ovhDirectUrl : (useVercel ? vercelUrl : (useNetlify ? netlifyUrl : workerUrl));

      const headers = ovhDirect
        ? { 'Content-Type': 'application/json' }
        : { 'Content-Type': 'text/plain;charset=UTF-8' };
      if (ovhDirect && candidate.key) headers['Authorization'] = `Bearer ${candidate.key}`;

      const sendGptOssTools = activeType === 'grok' && String(candidate.modelId || '').startsWith('openai/gpt-oss') && Array.isArray(openaiTools) && openaiTools.length > 0;
      let payload;
      if (ovhDirect) {
        payload = {
          model: candidate.modelId,
          messages: buildOpenAiMessages(contents, systemPrompt),
          stream: true,
          max_tokens: 16384
        };
      } else if (useNetlify) {
        payload = {
          contents,
          model: candidate.modelId,
          webSearch: false,
          key: candidate.key,
          apiType: activeType,
          accountId: candidate.accountId || '',
          systemPrompt: systemPrompt || '',
          thinkingLevel
        };
        if (sendGptOssTools) {
          payload.tools = openaiTools;
          payload.tool_choice = 'auto';
        }
      } else {
        const reqSpec = buildUpstreamRequest({
          apiType: activeType,
          key: candidate.key,
          accountId: candidate.accountId || '',
          model: candidate.modelId,
          contents,
          systemPrompt: systemPrompt || '',
          level: thinkingLevel,
          webSearch: false,
          functionDeclarations: activeType === 'gemini' ? functionDeclarations : undefined,
          openaiTools: sendGptOssTools ? openaiTools : undefined
        });
        if (reqSpec.error) throw new Error(`${reqSpec.error} [${candidate.modelId}]`);
        payload = { url: reqSpec.url, method: reqSpec.method, headers: reqSpec.headers, body: reqSpec.body };
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status} [${candidate.modelId}]: ${errText.slice(0, 260)}`);
      }

      // Чтение SSE потока (совместимо с Gemini SSE, OpenAI SSE и одиночным JSON-ответом)
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let rawAll = '';
      let fullText = '';
      let fullThought = '';
      let finishReason = '';
      let finishMessage = '';
      let blockReason = '';
      let streamError = '';
      const oaiToolCalls = new Map(); // index -> { name, arguments }

      const processDataPayload = (dataStr) => {
        if (!dataStr || dataStr === '[DONE]') return;
        let parsed;
        try {
          parsed = JSON.parse(dataStr);
        } catch (e) {
          return;
        }
        if (parsed?.error) {
          const em = typeof parsed.error === 'string' ? parsed.error : (parsed.error.message || JSON.stringify(parsed.error));
          streamError = streamError || em;
          return;
        }
        // Gemini promptFeedback / blockReason
        if (parsed?.promptFeedback?.blockReason) {
          blockReason = parsed.promptFeedback.blockReason;
        }
        // Gemini формат
        const cand0 = parsed?.candidates?.[0];
        if (cand0) {
          if (cand0.finishReason) finishReason = cand0.finishReason;
          if (cand0.finishMessage) finishMessage = cand0.finishMessage;
          const candParts = cand0?.content?.parts;
          if (Array.isArray(candParts)) {
            for (const p of candParts) {
              if (!p) continue;
              if (p.functionCall && typeof p.functionCall.name === 'string') {
                const tcStr = `<tool_call>${JSON.stringify({ name: p.functionCall.name, arguments: p.functionCall.args || {} })}</tool_call>`;
                fullText += (fullText ? '\n' : '') + tcStr;
                if (onText) onText(tcStr);
                continue;
              }
              if (typeof p.text !== 'string') continue;
              if (p.thought) {
                fullThought += p.text;
                if (onThought) onThought(p.text);
              } else {
                fullText += p.text;
                if (onText) onText(p.text);
              }
            }
          }
          return;
        }
        // OpenAI формат (stream delta или non-stream message)
        const choice0 = parsed?.choices?.[0];
        if (choice0) {
          if (choice0.finish_reason) finishReason = choice0.finish_reason;
          const delta = choice0.delta || choice0.message;
          if (delta) {
            const r = delta.reasoning_content || delta.reasoning;
            if (typeof r === 'string' && r) {
              fullThought += r;
              if (onThought) onThought(r);
            }
            if (typeof delta.content === 'string' && delta.content) {
              fullText += delta.content;
              if (onText) onText(delta.content);
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                if (!tc) continue;
                const idx = typeof tc.index === 'number' ? tc.index : 0;
                const cur = oaiToolCalls.get(idx) || { name: '', arguments: '' };
                if (tc.function?.name) cur.name += tc.function.name;
                if (typeof tc.function?.arguments === 'string') cur.arguments += tc.function.arguments;
                oaiToolCalls.set(idx, cur);
              }
            }
          }
        }
      };

      const processLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) return;
        if (line.startsWith('data:')) {
          processDataPayload(line.slice(5).trim());
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (rawAll.length < 4000) rawAll += chunk;
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) processLine(rawLine);
      }
      // Обязательный flush хвоста декодера и последнего буфера без trailing '\n'!
      const tail = decoder.decode();
      if (tail) {
        if (rawAll.length < 4000) rawAll += tail;
        buffer += tail;
      }
      if (buffer.trim()) {
        for (const rawLine of buffer.split('\n')) processLine(rawLine);
      }

      // Fallback: если сервер вернул чистый JSON вместо SSE
      if (!fullText && !fullThought && !streamError && rawAll.trim().startsWith('{')) {
        processDataPayload(rawAll.trim());
      }

      // Превращаем накопленные OpenAI native tool_calls в читаемые <tool_call> блоки
      if (oaiToolCalls.size > 0) {
        const sorted = Array.from(oaiToolCalls.entries()).sort((a, b) => a[0] - b[0]);
        for (const [, tc] of sorted) {
          if (!tc.name) continue;
          let parsedArgs = {};
          try { parsedArgs = tc.arguments ? JSON.parse(tc.arguments) : {}; } catch (e) { parsedArgs = { _raw: tc.arguments }; }
          const tcStr = `<tool_call>${JSON.stringify({ name: tc.name, arguments: parsedArgs })}</tool_call>`;
          fullText += (fullText ? '\n' : '') + tcStr;
          if (onText) onText(tcStr);
        }
      }

      // Если Gemini вернул MALFORMED_FUNCTION_CALL и положил <tool_call>...</tool_call> в finishMessage вместо text — восстанавливаем!
      if (!fullText && finishMessage) {
        const recovered = finishMessage.match(/<tool_call>\s*\{[\s\S]*?\}\s*<\/tool_call>/i);
        if (recovered) {
          fullText = recovered[0];
          if (onText) onText(fullText);
        }
      }

      if (streamError && !fullText) {
        throw new Error(`Stream error [${candidate.modelId}]: ${streamError}`);
      }

      return {
        text: fullText,
        thought: fullThought,
        finishReason,
        finishMessage,
        blockReason,
        rawPreview: (!fullText || (finishReason && finishReason !== 'STOP')) ? rawAll.trim().slice(0, 2000) : ''
      };
    };
  }

  async function runWibecoderAgent({ history, userSystemPrompt, signal, onProgress, onFinalChunk, onThoughtChunk }) {
    if (!global.DSHBridge) {
      throw new Error('PC Bridge client (dsh_bridge_client.js) is not loaded.');
    }
    const bridge = global.DSHBridge.getSharedBridge();
    const conn = await bridge.checkConnection();
    if (!conn || !conn.ok || !bridge.connected) {
      const reason = conn?.error || 'unknown error';
      throw new Error(`PC Bridge is NOT connected (${reason}). Make sure WibecoderBridge.exe is running and the Chrome extension is enabled.`);
    }
    const activeFs = new global.DSHBridge.LocalBridgeFs(bridge);

    // Конвертируем предыдущую историю чата (кроме последнего user-сообщения, которое пойдёт как userPrompt)
    const prior = [];
    let lastUserText = '';
    for (let i = 0; i < history.length; i++) {
      const m = history[i];
      const txt = (Array.isArray(m.parts) ? m.parts : [])
        .filter(p => p && typeof p.text === 'string')
        .map(p => p.text)
        .join('\n')
        .trim();
      if (i === history.length - 1 && m.role !== 'model') {
        lastUserText = txt || 'Continue.';
      } else if (txt) {
        prior.push({ role: m.role === 'model' ? 'assistant' : 'user', content: txt });
      }
    }

    const loop = new global.DSHOrchestrator.AgentLoop({
      fs: activeFs,
      bridge,
      userSystemPrompt: userSystemPrompt || '',
      callModel: createBrowserModelCaller(),
      webClient: createBrowserWebClient(),
      onEvent: (ev) => {
        if (onProgress) onProgress(ev);
        if (ev.type === 'stream_thought' && onThoughtChunk) onThoughtChunk(ev.chunk);
      }
    });

    const result = await loop.run(lastUserText, {
      initialMessages: prior,
      preferredTier: 'fast',
      signal
    });

    if (onFinalChunk && result.finalText) {
      onFinalChunk(result.finalText);
    }
    return result;
  }

  global.DSHBrowserAdapter = {
    createBrowserWebClient,
    createBrowserModelCaller,
    runWibecoderAgent
  };
})(typeof window !== 'undefined' ? window : globalThis);
