// rate_limiter.js — Multi-provider rate limit, cooldown, circuit breaker & periodic probe manager
(function (global) {
  'use strict';

  const STORAGE_KEY = 'wibecoder_rate_limit_cache_v1';
  const LOG_HISTORY_LIMIT = 200;

  // Exact model & provider metadata from free-tier specifications
  const PROVIDER_LIMITS = {
    gemini:     { sharedDaily: false, resetUtcMidnight: false },
    openrouter: { sharedDaily: true,  rpm: 20, rpd: 50, resetUtcMidnight: true },
    grok:       { sharedDaily: true,  rpm: 10, rpd: 100, tpm: 8000, tpd: 200000, resetUtcMidnight: true },
    cloudflare: { sharedDaily: true,  rpm: 300, dailyNeurons: 10000, resetUtcMidnight: true },
    zai:        { sharedDaily: false, resetUtcMidnight: false },
    ovh:        { sharedDaily: false, rpmPerModelPerIp: 2, maxBodyMb: 2, maxVisionBodyMb: 10 },
    cohere:     { sharedDaily: true,  rpmPerModel: 20, monthlyCalls: 1000 }
  };

  // Context window, max output, rate limits, and coding quality tier (higher = better for coding)
  const MODEL_SPECS = {
    // GEMINI
    'antigravity-preview-09-2026': { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 60, tpm: Infinity, rpd: 100, ignoreTpm: true, penaltyCooldownMs: 30 * 60 * 1000, codingRank: 98, agent: true },
    'gemini-4-hydrogen':           { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 5,  tpm: 250000, rpd: 20, codingRank: 96 },
    'gemini-3.8-flash':            { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 5,  tpm: 250000, rpd: 20, codingRank: 99 },
    'gemini-3.6-flash':            { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 5,  tpm: 250000, rpd: 20, codingRank: 95 },
    'gemini-3.5-flash':            { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 15, tpm: 250000, rpd: 500, codingRank: 92 },
    'gemini-3.5-flash-lite':       { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 15, tpm: 250000, rpd: 500, codingRank: 84, isLight: true },
    'gemini-3.1-flash-lite':       { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 15, tpm: 250000, rpd: 500, codingRank: 82, isLight: true },
    'gemini-3-flash-preview':      { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 5,  tpm: 250000, rpd: 20, codingRank: 93 },
    'gemini-2.5-flash':            { api: 'gemini', ctx: 1048576, maxOut: 65536, rpm: 10, tpm: 250000, rpd: 20, codingRank: 80 },
    'gemini-robotics-er-2-preview':{ api: 'gemini', ctx: 131072,  maxOut: 16384, rpm: 5,  tpm: 250000, rpd: 20, codingRank: 45 },
    'gemma-4-31b-it':              { api: 'gemini', ctx: 262144,  maxOut: 16384, rpm: 30, tpm: 16000,  rpd: 14400, codingRank: 15, isGemmaFallback: true },
    'gemma-4-26b-a4b-it':          { api: 'gemini', ctx: 262144,  maxOut: 16384, rpm: 30, tpm: 16000,  rpd: 14400, codingRank: 12, isGemmaFallback: true },

    // GROQ (api: 'grok') — shared 100 RPD / 200K TPD / 8K TPM
    'qwen/qwen3.8-27b':            { api: 'grok', ctx: 131072, maxOut: 16384, rpm: 10, tpm: 8000, rpd: 100, tpd: 200000, codingRank: 91 },
    'openai/gpt-oss-120b':         { api: 'grok', ctx: 131072, maxOut: 65536, rpm: 10, tpm: 8000, rpd: 100, tpd: 200000, codingRank: 87 },
    'openai/gpt-oss-20b':          { api: 'grok', ctx: 131072, maxOut: 65536, rpm: 10, tpm: 8000, rpd: 100, tpd: 200000, codingRank: 81, isLight: true },

    // OPENROUTER
    'nvidia/nemotron-3.5-super-vl:free':               { api: 'openrouter', ctx: 1048576, maxOut: 32768, rpm: 20, rpd: 50, codingRank: 89 },
    'nvidia/nemotron-3.5-lightning:free':              { api: 'openrouter', ctx: 1048576, maxOut: 32768, rpm: 20, rpd: 50, codingRank: 78 },
    'nvidia/nemotron-3-ultra-550b-a55b:free':          { api: 'openrouter', ctx: 1048576, maxOut: 32768, rpm: 20, rpd: 50, codingRank: 90 },
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': { api: 'openrouter', ctx: 1048576, maxOut: 32768, rpm: 20, rpd: 50, codingRank: 79 },

    // CLOUDFLARE
    '@cf/qwen/qwen3.8-27b':                  { api: 'cloudflare', ctx: 262144, maxOut: 16384, rpm: 300, neuronsIn: 40909, neuronsOut: 290909, codingRank: 90 },
    '@cf/qwen/qwen2.5-coder-32b-instruct':   { api: 'cloudflare', ctx: 32768,  maxOut: 8192,  rpm: 300, neuronsIn: 60000, neuronsOut: 90909,  codingRank: 76 },
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { api: 'cloudflare', ctx: 24000, maxOut: 8192, rpm: 300, neuronsIn: 26668, neuronsOut: 204805, codingRank: 74 },
    '@cf/openai/gpt-oss-120b':               { api: 'cloudflare', ctx: 128000, maxOut: 16384, rpm: 300, neuronsIn: 31818, neuronsOut: 68182,  codingRank: 85 },
    '@cf/mistralai/mistral-small-3.1-24b-instruct': { api: 'cloudflare', ctx: 128000, maxOut: 16384, rpm: 300, neuronsIn: 31876, neuronsOut: 50488, codingRank: 77 },
    '@cf/aisingapore/gemma-sea-lion-v4-27b-it': { api: 'cloudflare', ctx: 128000, maxOut: 16384, rpm: 300, neuronsIn: 31876, neuronsOut: 50488, codingRank: 72 },
    '@cf/meta/llama-4-scout-17b-16e-instruct': { api: 'cloudflare', ctx: 131000, maxOut: 16384, rpm: 300, neuronsIn: 24545, neuronsOut: 77273, codingRank: 75 },
    '@cf/openai/gpt-oss-20b':                { api: 'cloudflare', ctx: 128000, maxOut: 16384, rpm: 300, neuronsIn: 18182, neuronsOut: 27273,  codingRank: 80 },
    '@cf/google/gemma-4-26b-a4b-it':         { api: 'cloudflare', ctx: 256000, maxOut: 16384, rpm: 300, neuronsIn: 9091,  neuronsOut: 27273,  codingRank: 83 },
    '@cf/zai-org/glm-4.7-flash':             { api: 'cloudflare', ctx: 131072, maxOut: 16384, rpm: 300, neuronsIn: 5500,  neuronsOut: 36400,  codingRank: 84 },
    '@cf/ibm-granite/granite-4.0-h-micro':   { api: 'cloudflare', ctx: 131000, maxOut: 8192,  rpm: 300, neuronsIn: 1542,  neuronsOut: 10158,  codingRank: 60 },
    '@cf/meta/llama-3.2-3b-instruct':        { api: 'cloudflare', ctx: 80000,  maxOut: 4096,  rpm: 300, neuronsIn: 4625,  neuronsOut: 30475,  codingRank: 55 },
    '@cf/mistral/mistral-7b-instruct-v0.2-lora': { api: 'cloudflare', ctx: 15000, maxOut: 4096, rpm: 300, neuronsIn: 15000, neuronsOut: 30000, codingRank: 50 },

    // Z.AI (often overloaded, lower priority fallback)
    'glm-4.7-flash':  { api: 'zai', ctx: 200000, maxOut: 128000, rpm: 10, codingRank: 42 },
    'glm-4.5-flash':  { api: 'zai', ctx: 128000, maxOut: 32768,  rpm: 10, codingRank: 35 },
    'glm-4.6v-flash': { api: 'zai', ctx: 128000, maxOut: 32768,  rpm: 10, codingRank: 38 },

    // OVHCLOUD
    'DeepSeek-V4.1-Flash-1017':          { api: 'ovh', ctx: 1048576, maxOut: 262144, rpm: 2, codingRank: 97 },
    'Qwen3.8-27B':                       { api: 'ovh', ctx: 262144,  maxOut: 262144, rpm: 2, codingRank: 91 },
    'qwen3.6-35b-a3b':                   { api: 'ovh', ctx: 262144,  maxOut: 65536,  rpm: 2, codingRank: 86 },
    'gemma-4-26b-a4b':                   { api: 'ovh', ctx: 262144,  maxOut: 65536,  rpm: 2, codingRank: 83 },
    'gpt-oss-120b':                      { api: 'ovh', ctx: 131072,  maxOut: 131072, rpm: 2, codingRank: 87 },
    'gpt-oss-20b':                       { api: 'ovh', ctx: 131072,  maxOut: 65536,  rpm: 2, codingRank: 81 },
    'Mistral-Small-3.2-24B-Instruct-2506': { api: 'ovh', ctx: 131072, maxOut: 131072, rpm: 2, codingRank: 77 },
    'Meta-Llama-3_3-70B-Instruct':       { api: 'ovh', ctx: 131072,  maxOut: 131072, rpm: 2, codingRank: 76 },
    'qwen3-vl-30b-a3b':                  { api: 'ovh', ctx: 32768,   maxOut: 16384,  rpm: 2, codingRank: 40 },
    'Olala-v1.0-mini-7A1B':              { api: 'ovh', ctx: 32768,   maxOut: 16384,  rpm: 2, codingRank: 30 },

    // COHERE
    'command-a-plus-05-2026':     { api: 'cohere', ctx: 131072, maxOut: 65536, rpm: 20, codingRank: 84 },
    'command-a-reasoning-08-2025':{ api: 'cohere', ctx: 262144, maxOut: 32768, rpm: 20, codingRank: 78 },
    'command-a-vision-07-2025':   { api: 'cohere', ctx: 131072, maxOut: 8192,  rpm: 20, codingRank: 73 },
    'command-a-03-2025':          { api: 'cohere', ctx: 262144, maxOut: 8192,  rpm: 20, codingRank: 75 },
    'north-mini-code-1.0':        { api: 'cohere', ctx: 262144, maxOut: 65536, rpm: 20, codingRank: 88 },
    'command-r7b-12-2024':        { api: 'cohere', ctx: 131072, maxOut: 4096,  rpm: 20, codingRank: 68 }
  };

  // Silent-by-default logger: only emits to console on errors or rate-limit model switches
  const AgentLogger = {
    entries: [],
    _push(level, msg, data) {
      const entry = { ts: new Date().toISOString(), level, msg, data: data || null };
      this.entries.push(entry);
      if (this.entries.length > LOG_HISTORY_LIMIT) this.entries.shift();
      if (level === 'error') {
        console.error(`[AgentError] ${msg}`, data || '');
      } else if (level === 'warn') {
        console.warn(`[AgentSwitch] ${msg}`, data || '');
      }
    },
    error(msg, data) { this._push('error', msg, data); },
    switchModel(fromModel, toModel, reason) {
      this._push('warn', `Switching model ${fromModel} -> ${toModel} (${reason})`, { fromModel, toModel, reason });
    },
    getEntries() { return this.entries.slice(); },
    clear() { this.entries.length = 0; }
  };

  function nextUtcMidnightMs(now = Date.now()) {
    const d = new Date(now);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 5, 0);
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { models: {}, providers: {} };
      const parsed = JSON.parse(raw);
      return {
        models: parsed && typeof parsed.models === 'object' ? parsed.models : {},
        providers: parsed && typeof parsed.providers === 'object' ? parsed.providers : {}
      };
    } catch (e) {
      return { models: {}, providers: {} };
    }
  }

  function saveCache(cache) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
    } catch (e) {}
  }

  function getModelSpec(modelId) {
    if (MODEL_SPECS[modelId]) return MODEL_SPECS[modelId];
    const entry = (typeof AVAILABLE_MODELS !== 'undefined') ? AVAILABLE_MODELS.find(m => m.id === modelId) : null;
    return {
      api: entry ? entry.api : 'gemini',
      ctx: 128000,
      maxOut: 16384,
      rpm: 10,
      codingRank: 70
    };
  }

  /**
   * Classify an API error response and decide whether it's a rate limit,
   * provider-wide exhaustion, temporary overload, auth error, or model error.
   */
  function classifyError(status, errText, provider, modelId, headers) {
    const text = String(errText || '');
    const lower = text.toLowerCase();
    const spec = getModelSpec(modelId);
    const apiType = provider || spec.api;

    // Parse Retry-After header if provided
    let retryAfterMs = 0;
    if (headers && typeof headers.get === 'function') {
      const ra = headers.get('retry-after');
      if (ra) {
        const secs = Number(ra);
        if (!Number.isNaN(secs) && secs > 0) retryAfterMs = secs * 1000;
        else {
          const dt = Date.parse(ra);
          if (!Number.isNaN(dt)) retryAfterMs = Math.max(0, dt - Date.now());
        }
      }
    }

    // Cloudflare specific error codes
    if (apiType === 'cloudflare' || /\b3036\b|\b5035\b|\b3040\b/.test(text)) {
      if (status === 429 && /\b3036\b/.test(text)) {
        return { kind: 'rate_limit', scope: 'provider', reason: 'CF 3036: Daily 10,000 neurons exhausted', cooldownMs: nextUtcMidnightMs() - Date.now() };
      }
      if (status === 403 && /\b5035\b/.test(text)) {
        return { kind: 'paid_required', scope: 'model', reason: 'CF 5035: Model requires paid plan', cooldownMs: 24 * 60 * 60 * 1000 };
      }
      if (status === 429 && /\b3040\b/.test(text)) {
        return { kind: 'overloaded', scope: 'model', reason: 'CF 3040: Temporary capacity shortage', cooldownMs: 60 * 1000 };
      }
    }

    // Z.ai: almost always overloaded/unavailable -> randomized 3..10 minute cooldown
    if (apiType === 'zai' && status !== 401 && status !== 403 && status !== 413) {
      const zaiRandMs = (180 + Math.floor(Math.random() * 421)) * 1000;
      const reasonTxt = /temporarily overloaded|overloaded|busy|1302|1305/i.test(text)
        ? 'Z.ai service temporarily overloaded'
        : `Z.ai unavailable (${status || 'err'})`;
      return { kind: 'overloaded', scope: 'model', reason: reasonTxt, cooldownMs: zaiRandMs, skipBackoff: true };
    }

    // Rate limits (429 or explicit quota/rate-limit text)
    const isRateLimit = status === 429 ||
      /rate[_\s-]?limit|too many requests|resource_exhausted|quota exceeded|requests per minute|requests per day|tokens per minute/i.test(lower);

    if (isRateLimit) {
      // Check if it's a daily/monthly provider-wide cap
      const isDaily = /per day|daily|rpd|00:00 utc|exhausted|free-models-per-day/i.test(lower);
      if (apiType === 'openrouter' && isDaily) {
        return { kind: 'rate_limit', scope: 'provider', reason: 'OpenRouter 50 RPD cap reached', cooldownMs: nextUtcMidnightMs() - Date.now() };
      }
      if (apiType === 'grok' && (isDaily || /tpd|tokens per day/i.test(lower))) {
        return { kind: 'rate_limit', scope: 'provider', reason: 'Groq 100 RPD / 200K TPD cap reached', cooldownMs: nextUtcMidnightMs() - Date.now() };
      }
      if (apiType === 'cohere' && /month|monthly|1000/i.test(lower)) {
        return { kind: 'rate_limit', scope: 'provider', reason: 'Cohere monthly call limit reached', cooldownMs: 6 * 60 * 60 * 1000 };
      }
      if (modelId === 'antigravity-preview-09-2026') {
        return { kind: 'rate_limit', scope: 'model', reason: 'Antigravity rate limit / 30m penalty', cooldownMs: retryAfterMs || (30 * 60 * 1000) };
      }
      if (isDaily) {
        return { kind: 'rate_limit', scope: 'model', reason: 'Daily quota exhausted', cooldownMs: retryAfterMs || Math.min(4 * 60 * 60 * 1000, nextUtcMidnightMs() - Date.now()) };
      }
      // Standard RPM/TPM 429
      const defaultRpmCd = apiType === 'ovh' ? 35 * 1000 : 65 * 1000;
      return { kind: 'rate_limit', scope: 'model', reason: `HTTP ${status || 429} rate limit`, cooldownMs: retryAfterMs || defaultRpmCd };
    }

    if (status === 401 || status === 403 || /invalid api key|unauthorized|forbidden|permission_denied/i.test(lower)) {
      return { kind: 'auth_error', scope: 'provider', reason: `Auth error (${status})`, cooldownMs: 10 * 60 * 1000 };
    }

    if (status === 413 || /context length|too many tokens|maximum context|payload too large|2 mb/i.test(lower)) {
      return { kind: 'context_too_long', scope: 'model', reason: 'Context or payload too large', cooldownMs: 0 };
    }

    if (status === 502 || status === 503 || status === 504 || status === 524 || /overloaded|timeout|unavailable/i.test(lower)) {
      return { kind: 'overloaded', scope: 'model', reason: `Upstream ${status || 'unavailable'}`, cooldownMs: 45 * 1000 };
    }

    return { kind: 'model_error', scope: 'model', reason: `HTTP ${status || 'error'}`, cooldownMs: 20 * 1000 };
  }

  const RateLimitManager = {
    /**
     * Soft advisory: record a request attempt without blocking future calls.
     * Per user requirement: never hard-block before an actual error occurs.
     */
    recordRequest(modelId, estTokens = 0) {
      const spec = getModelSpec(modelId);
      const cache = loadCache();
      const now = Date.now();
      const cutoff = now - 60000;
      const tok = Math.max(0, Number(estTokens) || 0);

      if (!cache.models[modelId]) cache.models[modelId] = {};
      const m = cache.models[modelId];
      m.recentRequests = (m.recentRequests || []).filter(t => t > cutoff);
      m.recentRequests.push(now);
      m.recentTokens = (m.recentTokens || []).filter(x => x && x.t > cutoff);
      if (tok > 0) m.recentTokens.push({ t: now, k: tok });

      if (!cache.providers[spec.api]) cache.providers[spec.api] = {};
      const p = cache.providers[spec.api];
      p.recentRequests = (p.recentRequests || []).filter(t => t > cutoff);
      p.recentRequests.push(now);
      p.recentTokens = (p.recentTokens || []).filter(x => x && x.t > cutoff);
      if (tok > 0) p.recentTokens.push({ t: now, k: tok });

      saveCache(cache);
    },

    /**
     * Record an actual rate-limit or model/provider error and enter cooldown.
     */
    recordError(modelId, status, errText, headers) {
      const spec = getModelSpec(modelId);
      const apiType = spec.api;
      const cls = classifyError(status, errText, apiType, modelId, headers);
      const cache = loadCache();
      const now = Date.now();

      const targetBucket = cls.scope === 'provider' ? cache.providers : cache.models;
      const targetKey = cls.scope === 'provider' ? apiType : modelId;
      const prev = targetBucket[targetKey] || {};
      const errCount = (prev.errorCount || 0) + 1;

      // Exponential backoff with jitter for repeated short cooldowns, capped at 30m
      let duration = cls.cooldownMs;
      if (!cls.skipBackoff && duration > 0 && duration < 15 * 60 * 1000 && errCount > 1) {
        const mult = Math.min(8, Math.pow(1.6, errCount - 1));
        const jitter = 1 + (Math.random() * 0.2 - 0.1);
        duration = Math.min(30 * 60 * 1000, Math.round(duration * mult * jitter));
      }

      if (duration > 0) {
        targetBucket[targetKey] = {
          ...prev,
          cooldownUntil: now + duration,
          lastErrorAt: now,
          errorCount: errCount,
          reason: cls.reason,
          kind: cls.kind,
          scope: cls.scope,
          probeResult: prev.probeResult || null
        };
        saveCache(cache);
      }

      AgentLogger.error(`${modelId} [${apiType}] ${cls.reason}`, { status, scope: cls.scope, cooldownSec: Math.round(duration / 1000) });
      return cls;
    },

    /**
     * Clear cooldown on success or successful probe.
     */
    recordSuccess(modelId, viaProbe = false) {
      const spec = getModelSpec(modelId);
      const cache = loadCache();
      let changed = false;

      if (cache.models[modelId]?.cooldownUntil) {
        cache.models[modelId].cooldownUntil = 0;
        cache.models[modelId].errorCount = 0;
        cache.models[modelId].probeResult = viaProbe ? 'recovered' : null;
        if (viaProbe) cache.models[modelId].lastProbeAt = Date.now();
        changed = true;
      }
      if (cache.providers[spec.api]?.cooldownUntil) {
        cache.providers[spec.api].cooldownUntil = 0;
        cache.providers[spec.api].errorCount = 0;
        cache.providers[spec.api].probeResult = viaProbe ? 'recovered' : null;
        if (viaProbe) cache.providers[spec.api].lastProbeAt = Date.now();
        changed = true;
      }
      if (changed) saveCache(cache);
    },

    getOvhReadyRoute(modelId, preferWorker = false) {
      const cache = loadCache();
      const now = Date.now();
      const order = preferWorker ? ['worker', 'direct'] : ['direct', 'worker'];
      for (const r of order) {
        const st = cache.models[`ovh:${r}:${modelId}`];
        if (!st || !st.cooldownUntil || st.cooldownUntil <= now) return r;
      }
      return null;
    },

    recordOvhRouteError(modelId, route, status, errText, headers) {
      const cls = classifyError(status, errText, 'ovh', modelId, headers);
      const cache = loadCache();
      const now = Date.now();
      const key = `ovh:${route}:${modelId}`;
      const prev = cache.models[key] || {};
      const errCount = (prev.errorCount || 0) + 1;
      let duration = Math.min(cls.cooldownMs || 35000, 3 * 60 * 1000);
      if (duration > 0 && errCount > 1) {
        duration = Math.min(5 * 60 * 1000, Math.round(duration * Math.min(4, Math.pow(1.5, errCount - 1))));
      }
      if (duration > 0) {
        cache.models[key] = {
          ...prev,
          cooldownUntil: now + duration,
          lastErrorAt: now,
          errorCount: errCount,
          reason: `[${route}] ${cls.reason}`,
          kind: cls.kind,
          scope: 'model'
        };
        saveCache(cache);
      }
      AgentLogger.error(`${modelId} [ovh:${route}] ${cls.reason}`, { status, cooldownSec: Math.round(duration / 1000) });
      return cls;
    },

    recordOvhRouteSuccess(modelId, route) {
      const cache = loadCache();
      const key = `ovh:${route}:${modelId}`;
      let changed = false;
      if (cache.models[key]?.cooldownUntil) {
        cache.models[key].cooldownUntil = 0;
        cache.models[key].errorCount = 0;
        changed = true;
      }
      if (cache.models[modelId]?.cooldownUntil) {
        cache.models[modelId].cooldownUntil = 0;
        cache.models[modelId].errorCount = 0;
        changed = true;
      }
      if (changed) saveCache(cache);
    },

    /**
     * Check if a model (or its provider) is currently in cooldown.
     */
    getCooldownState(modelId) {
      const spec = getModelSpec(modelId);
      const cache = loadCache();
      const now = Date.now();

      if (spec.api === 'ovh') {
        const dSt = cache.models[`ovh:direct:${modelId}`];
        const wSt = cache.models[`ovh:worker:${modelId}`];
        const dCd = dSt && dSt.cooldownUntil > now ? dSt.cooldownUntil - now : 0;
        const wCd = wSt && wSt.cooldownUntil > now ? wSt.cooldownUntil - now : 0;
        if (dCd > 0 && wCd > 0) {
          const minCd = Math.min(dCd, wCd);
          return {
            inCooldown: true,
            scope: 'model',
            until: now + minCd,
            remainingMs: minCd,
            reason: `Both OVH routes limited (${dSt.reason} / ${wSt.reason})`,
            lastProbeAt: Math.max(dSt.lastProbeAt || 0, wSt.lastProbeAt || 0),
            probeResult: null
          };
        }
        return { inCooldown: false, remainingMs: 0 };
      }

      const pState = cache.providers[spec.api];
      if (pState && pState.cooldownUntil && pState.cooldownUntil > now) {
        return {
          inCooldown: true,
          scope: 'provider',
          until: pState.cooldownUntil,
          remainingMs: pState.cooldownUntil - now,
          reason: pState.reason || `${spec.api} cooldown`,
          lastProbeAt: pState.lastProbeAt || 0,
          probeResult: pState.probeResult || null
        };
      }

      const mState = cache.models[modelId];
      if (mState && mState.cooldownUntil && mState.cooldownUntil > now) {
        return {
          inCooldown: true,
          scope: 'model',
          until: mState.cooldownUntil,
          remainingMs: mState.cooldownUntil - now,
          reason: mState.reason || 'Model cooldown',
          lastProbeAt: mState.lastProbeAt || 0,
          probeResult: mState.probeResult || null
        };
      }

      return { inCooldown: false, remainingMs: 0 };
    },

    /**
     * Soft headroom score (0..1) using the rate-limit table as a preference hint,
     * NOT a hard block.
     */
    getSoftHeadroomScore(modelId) {
      const spec = getModelSpec(modelId);
      const cache = loadCache();
      const now = Date.now();
      const cutoff = now - 60000;
      const mRecent = (cache.models[modelId]?.recentRequests || []).filter(t => t > cutoff).length;
      const rpm = spec.rpm || 10;
      const ratio = mRecent / rpm;
      return Math.max(0.1, 1 - Math.min(0.9, ratio * 0.8));
    },

    /**
     * Proactive pre-call budget check: penalizes models whose TPM or context window
     * cannot comfortably handle `estInputTokens` right now (e.g. Groq 8K TPM vs 250K TPM models).
     */
    getProactiveFitScore(modelId, estInputTokens = 0) {
      const est = Math.max(0, Number(estInputTokens) || 0);
      if (!est) return 1.0;
      const spec = getModelSpec(modelId);
      const ctx = spec.ctx || 128000;
      if (est > ctx * 0.85) return 0.08;

      if (!spec.ignoreTpm && spec.tpm && spec.tpm < Infinity) {
        const cache = loadCache();
        const cutoff = Date.now() - 60000;
        const usedModelTok = (cache.models[modelId]?.recentTokens || [])
          .filter(x => x && x.t > cutoff)
          .reduce((s, x) => s + (x.k || 0), 0);
        const usedProvTok = (PROVIDER_LIMITS[spec.api]?.sharedDaily && cache.providers[spec.api]?.recentTokens)
          ? cache.providers[spec.api].recentTokens.filter(x => x && x.t > cutoff).reduce((s, x) => s + (x.k || 0), 0)
          : usedModelTok;
        const used = Math.max(usedModelTok, usedProvTok);
        if (est > spec.tpm * 0.92) return 0.12;
        if (used + est > spec.tpm * 0.95) return 0.25;
      }
      return 1.0;
    },

    /**
     * Determine if a cooled-down model should be periodically probed to see if the limit lifted.
     */
    shouldProbe(modelId) {
      const cd = this.getCooldownState(modelId);
      if (!cd.inCooldown) return false;
      // Don't probe permanent/paid-only errors frequently
      if (/5035|paid plan|auth error/i.test(cd.reason)) return false;
      const now = Date.now();
      const probeInterval = cd.remainingMs > 15 * 60 * 1000 ? 5 * 60 * 1000 : 90 * 1000;
      return (now - (cd.lastProbeAt || 0)) >= probeInterval;
    },

    /**
     * Lightweight probe call to test if a rate limit is still active.
     */
    async probeModel(modelId, apiObj, callFn) {
      const spec = getModelSpec(modelId);
      const cache = loadCache();
      const now = Date.now();
      if (!cache.models[modelId]) cache.models[modelId] = {};
      cache.models[modelId].lastProbeAt = now;
      if (!cache.providers[spec.api]) cache.providers[spec.api] = {};
      cache.providers[spec.api].lastProbeAt = now;
      saveCache(cache);

      try {
        const res = await callFn(modelId, apiObj);
        if (res && res.ok) {
          this.recordSuccess(modelId, true);
          AgentLogger.switchModel('cooldown', modelId, 'Periodic probe succeeded — rate limit lifted');
          return true;
        }
        if (res) {
          const errText = await res.text().catch(() => '');
          const c = loadCache();
          if (c.models[modelId]) c.models[modelId].probeResult = 'still_limited';
          if (c.providers[spec.api]) c.providers[spec.api].probeResult = 'still_limited';
          saveCache(c);
          this.recordError(modelId, res.status, errText, res.headers);
        }
        return false;
      } catch (e) {
        return false;
      }
    },

    clearAllCooldowns() {
      saveCache({ models: {}, providers: {} });
    },

    getCacheSnapshot() {
      return loadCache();
    }
  };

  global.MODEL_SPECS = MODEL_SPECS;
  global.PROVIDER_LIMITS = PROVIDER_LIMITS;
  global.getModelSpec = getModelSpec;
  global.RateLimitManager = RateLimitManager;
  global.AgentLogger = AgentLogger;
})(window);
