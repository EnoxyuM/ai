(function (global) {
  'use strict';

  /**
   * DSHTokenMeter — оценка токенов, профили контекстных окон и расчёт давления контекста
   * для всех моделей из AVAILABLE_MODELS (включая Gemini 3.5/3.1 Flash Lite, OVH, Groq,
   * OpenRouter, Cloudflare, Z.ai, Cohere).
   */

  const MODEL_PROFILES = {
    // Gemini
    'gemini-4-hydrogen':           { contextWindow: 1048576, maxOutput: 65536, tier: 'smart', weakToolCalling: false },
    'gemini-3.8-flash':            { contextWindow: 1048576, maxOutput: 65536, tier: 'smart', weakToolCalling: false },
    'gemini-3.6-flash':            { contextWindow: 1048576, maxOutput: 65536, tier: 'smart', weakToolCalling: false },
    'gemini-3.5-flash':            { contextWindow: 1048576, maxOutput: 65536, tier: 'smart', weakToolCalling: false },
    'gemini-3.5-flash-lite':       { contextWindow: 1048576, maxOutput: 65536, tier: 'fast',  weakToolCalling: true },
    'gemini-3.1-flash-lite':       { contextWindow: 1048576, maxOutput: 65536, tier: 'fast',  weakToolCalling: true },
    'gemini-3-flash-preview':      { contextWindow: 1048576, maxOutput: 65536, tier: 'fast',  weakToolCalling: false },
    'gemini-2.5-flash':            { contextWindow: 1048576, maxOutput: 65536, tier: 'fast',  weakToolCalling: false },
    'gemini-robotics-er-2-preview':{ contextWindow: 1048576, maxOutput: 65536, tier: 'fast',  weakToolCalling: true },
    'gemma-4-31b-it':              { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'gemma-4-26b-a4b-it':          { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    // Groq
    'qwen/qwen3.8-27b':            { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: false, maxInputTokens: 7000 },
    'openai/gpt-oss-120b':         { contextWindow: 131072,  maxOutput: 16384, tier: 'smart', weakToolCalling: false, maxInputTokens: 8000 },
    'openai/gpt-oss-20b':          { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true,  maxInputTokens: 8000 },
    // OpenRouter
    'nvidia/nemotron-3.5-super-vl:free':               { contextWindow: 131072, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'nvidia/nemotron-3.5-lightning:free':              { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'nvidia/nemotron-3-ultra-550b-a55b:free':          { contextWindow: 131072, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free':{ contextWindow: 131072, maxOutput: 16384, tier: 'fast', weakToolCalling: true },
    // Cloudflare
    '@cf/openai/gpt-oss-120b':                 { contextWindow: 131072, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    '@cf/meta/llama-4-scout-17b-16e-instruct': { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    '@cf/mistralai/mistral-small-3.1-24b-instruct':{ contextWindow: 128000, maxOutput: 16384, tier: 'fast', weakToolCalling: true },
    '@cf/qwen/qwen2.5-coder-32b-instruct':     { contextWindow: 32768,  maxOutput: 8192,  tier: 'fast',  weakToolCalling: true },
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast':{ contextWindow: 131072, maxOutput: 8192,  tier: 'smart', weakToolCalling: false },
    '@cf/meta/llama-3.2-3b-instruct':          { contextWindow: 32768,  maxOutput: 4096,  tier: 'fast',  weakToolCalling: true },
    '@cf/mistral/mistral-7b-instruct-v0.2-lora':{ contextWindow: 32768, maxOutput: 4096,  tier: 'fast',  weakToolCalling: true },
    '@cf/google/gemma-4-26b-a4b-it':           { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    '@cf/zai-org/glm-4.7-flash':               { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: false },
    '@cf/ibm-granite/granite-4.0-h-micro':     { contextWindow: 32768,  maxOutput: 4096,  tier: 'fast',  weakToolCalling: true },
    '@cf/aisingapore/gemma-sea-lion-v4-27b-it':{ contextWindow: 131072, maxOutput: 8192,  tier: 'fast',  weakToolCalling: true },
    '@cf/openai/gpt-oss-20b':                  { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    '@cf/qwen/qwen3.8-27b':                    { contextWindow: 131072, maxOutput: 16384, tier: 'fast',  weakToolCalling: false },
    // Z.ai
    'glm-4.7-flash':  { contextWindow: 131072, maxOutput: 16384, tier: 'fast', weakToolCalling: false },
    'glm-4.5-flash':  { contextWindow: 131072, maxOutput: 16384, tier: 'fast', weakToolCalling: false },
    'glm-4.6v-flash': { contextWindow: 131072, maxOutput: 16384, tier: 'fast', weakToolCalling: true },
    // OVH
    'gpt-oss-120b':                      { contextWindow: 131072,  maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'gpt-oss-20b':                       { contextWindow: 131072,  maxOutput: 32768, tier: 'fast',  weakToolCalling: true },
    'DeepSeek-V4.1-Flash-1017':          { contextWindow: 1000000, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'Qwen3.8-27B':                       { contextWindow: 131072,  maxOutput: 32768, tier: 'fast',  weakToolCalling: false },
    'qwen3.6-35b-a3b':                   { contextWindow: 131072,  maxOutput: 32768, tier: 'fast',  weakToolCalling: false },
    'gemma-4-26b-a4b':                   { contextWindow: 131072,  maxOutput: 32768, tier: 'fast',  weakToolCalling: true },
    'Mistral-Small-3.2-24B-Instruct-2506':{ contextWindow: 131072, maxOutput: 32768, tier: 'fast',  weakToolCalling: true },
    'Meta-Llama-3_3-70B-Instruct':       { contextWindow: 131072,  maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'qwen3-vl-30b-a3b':                  { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'Olala-v1.0-mini-7A1B':              { contextWindow: 65536,   maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    // Cohere
    'command-a-plus-05-2026':      { contextWindow: 256000, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'command-a-reasoning-08-2025': { contextWindow: 256000, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'command-a-vision-07-2025':    { contextWindow: 128000, maxOutput: 16384, tier: 'fast',  weakToolCalling: false },
    'command-a-03-2025':           { contextWindow: 256000, maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'north-mini-code-1.0':         { contextWindow: 128000, maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'command-r7b-12-2024':         { contextWindow: 128000, maxOutput: 8192,  tier: 'fast',  weakToolCalling: true },
    // TokenHarbor
    'deepseek-v4.1-flash:free':    { contextWindow: 1000000, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'mimo-v2.6-flash:free':        { contextWindow: 1000000, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    // Kilo Gateway
    'kilo-auto/free':                                          { contextWindow: 256000,  maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    'prime-intellect/intellect-4:free':                        { contextWindow: 1048576, maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    'recursive/flint-v1.1:free':                               { contextWindow: 262144,  maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    'kilo:nvidia/nemotron-3.5-super-vl:free':                  { contextWindow: 1000000, maxOutput: 32000, tier: 'fast',  weakToolCalling: false },
    'kilo:nvidia/nemotron-3.5-lightning:free':                 { contextWindow: 1000000, maxOutput: 32000, tier: 'fast',  weakToolCalling: false },
    'kilo:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free': { contextWindow: 256000,  maxOutput: 32000, tier: 'fast',  weakToolCalling: false },
    'upstage/solar-mini-4-5-free':                             { contextWindow: 524288,  maxOutput: 32000, tier: 'fast',  weakToolCalling: false },
    'liquid/lfm-3-1.7b:free':                                  { contextWindow: 262144,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    // GigaChat (AI Studio)
    'GigaChat-4-708B-A41B':                                    { contextWindow: 1048576, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'GigaChat-4-37B-A4B':                                      { contextWindow: 1048576, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'GigaChat-3.5-Omni-435B-A28B':                             { contextWindow: 131072,  maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    // NaraRouter
    'glm-5.3-flash-free':                                      { contextWindow: 262144,  maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    'lfm3-1.7b':                                               { contextWindow: 262144,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'mistral-medium-free':                                     { contextWindow: 131072,  maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    'subq-savant-1.4':                                         { contextWindow: 131072,  maxOutput: 16384, tier: 'smart', weakToolCalling: false },
    // Mixlayer
    'qwen/qwen3.5-4b-free':                                    { contextWindow: 262144,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    // OrcaRouter
    'orcarouter/free':                                         { contextWindow: 256000,  maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    'deepseek/deepseek-v4.1-flash-1214-free':                  { contextWindow: 1000000, maxOutput: 32768, tier: 'smart', weakToolCalling: false },
    'z-ai/glm-5.3-flash-free':                                 { contextWindow: 262144,  maxOutput: 32000, tier: 'smart', weakToolCalling: false },
    // CLōD
    'clod/gemma-4-31b-it':                                     { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'clod/qwen3p5-9b':                                         { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    // AI Horde
    'Qwen/Qwen3.8-Flash-Next':                                 { contextWindow: 65536,   maxOutput: 8192,  tier: 'smart', weakToolCalling: false },
    'Qwen/Qwen4-35B-A3B':                                      { contextWindow: 65536,   maxOutput: 8192,  tier: 'smart', weakToolCalling: false },
    'koboldcpp/Qwen3-Coder-Next':                              { contextWindow: 65536,   maxOutput: 8192,  tier: 'smart', weakToolCalling: false },
    'koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic':     { contextWindow: 131072,  maxOutput: 16384, tier: 'fast',  weakToolCalling: true },
    'koboldcpp/L3-8B-Stheno-v3.2':                             { contextWindow: 8192,    maxOutput: 2048,  tier: 'fast',  weakToolCalling: true },
    'koboldcpp/Llama-3.2-3B-Instruct':                         { contextWindow: 12288,   maxOutput: 2048,  tier: 'fast',  weakToolCalling: true },
    'koboldcpp/gemma-4-E4B-it':                                { contextWindow: 4096,    maxOutput: 512,   tier: 'fast',  weakToolCalling: true }
  };

  const DEFAULT_PROFILE = { contextWindow: 128000, maxOutput: 16384, tier: 'fast', weakToolCalling: true };

  function getModelProfile(modelId) {
    if (!modelId) return { ...DEFAULT_PROFILE, id: 'unknown' };
    const exact = MODEL_PROFILES[modelId];
    if (exact) return { ...exact, id: modelId };
    const lower = String(modelId).toLowerCase();
    if (lower.includes('gemini')) {
      return { contextWindow: 1048576, maxOutput: 65536, tier: lower.includes('lite') ? 'fast' : 'smart', weakToolCalling: lower.includes('lite'), id: modelId };
    }
    if (lower.includes('deepseek')) {
      return { contextWindow: 131072, maxOutput: 32768, tier: 'smart', weakToolCalling: false, id: modelId };
    }
    return { ...DEFAULT_PROFILE, id: modelId };
  }

  /**
   * Консервативная оценка токенов текста:
   * - ASCII/код ~ 3.5 символа/токен
   * - Не-ASCII (кириллица/CJC/эмодзи) ~ 1.7 символа/токен
   */
  function estimateTokens(text) {
    if (!text) return 0;
    const str = typeof text === 'string' ? text : JSON.stringify(text);
    if (!str) return 0;
    let nonAscii = 0;
    for (let i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) > 127) nonAscii++;
    }
    const ascii = str.length - nonAscii;
    return Math.ceil(ascii / 3.5 + nonAscii / 1.7);
  }

  function estimateMessageTokens(msg) {
    if (!msg) return 0;
    let total = 6; // ролевой оверхед
    if (typeof msg.content === 'string') {
      total += estimateTokens(msg.content);
    } else if (Array.isArray(msg.parts)) {
      for (const p of msg.parts) {
        if (p && typeof p.text === 'string') total += estimateTokens(p.text);
        else if (p && p.inlineData) total += 258;
      }
    } else if (Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (!b) continue;
        if (typeof b.text === 'string') total += estimateTokens(b.text);
        else total += estimateTokens(b);
      }
    }
    if (Array.isArray(msg.toolCalls)) {
      total += estimateTokens(JSON.stringify(msg.toolCalls));
    }
    if (msg.toolResult) {
      total += estimateTokens(typeof msg.toolResult === 'string' ? msg.toolResult : JSON.stringify(msg.toolResult));
    }
    return total;
  }

  function estimateHistoryTokens(messages, systemPromptText = '') {
    let sum = estimateTokens(systemPromptText);
    if (!Array.isArray(messages)) return sum;
    for (const m of messages) {
      sum += estimateMessageTokens(m);
    }
    return sum;
  }

  /**
   * Расчёт бюджета контекста по аналогии с deepseek-harness `compaction-basic`:
   * - Для слабых/1M моделей ограничиваем рабочий потолок (effectiveWindow),
   *   чтобы Flash Lite / 32K модели не деградировали от гигантского шума:
   *   при 1M окне рабочий порог компакции — 160K токенов (достаточно для огромного контекста,
   *   но предотвращает потерю фокуса на слабых моделях). Для <=131K моделей — 80% от (window - headroom).
   */
  function computeBudget(modelId, usedTokens, opts = {}) {
    const profile = getModelProfile(modelId);
    const thresholdRatio = typeof opts.thresholdRatio === 'number' ? opts.thresholdRatio : 0.8;
    const retainRatio = typeof opts.retainRatio === 'number' ? opts.retainRatio : 0.16;
    const headroomTokens = typeof opts.headroomTokens === 'number'
      ? opts.headroomTokens
      : Math.min(profile.maxOutput, Math.floor(profile.contextWindow * 0.15));

    const usableWindow = Math.max(4096, profile.contextWindow - headroomTokens);
    // Для моделей с 1M окном ставим адаптивный рабочий потолок для качества рассуждений
    const softCap = profile.weakToolCalling
      ? Math.min(usableWindow, 120000)
      : Math.min(usableWindow, 220000);
    const effectiveWindow = opts.strictWindow ? usableWindow : softCap;

    const triggerAtTokens = Math.floor(effectiveWindow * thresholdRatio);
    const pruneTriggerTokens = Math.floor(effectiveWindow * 0.55);
    const retainTokens = Math.max(2048, Math.floor(effectiveWindow * retainRatio));
    const pressureRatio = effectiveWindow > 0 ? usedTokens / effectiveWindow : 1;

    return {
      modelId: profile.id,
      profile,
      contextWindow: profile.contextWindow,
      effectiveWindow,
      headroomTokens,
      triggerAtTokens,
      pruneTriggerTokens,
      retainTokens,
      usedTokens,
      pressureRatio,
      needsPrune: usedTokens >= pruneTriggerTokens,
      needsCompaction: usedTokens >= triggerAtTokens
    };
  }

  global.DSHTokenMeter = {
    MODEL_PROFILES,
    getModelProfile,
    estimateTokens,
    estimateMessageTokens,
    estimateHistoryTokens,
    computeBudget
  };
})(typeof window !== 'undefined' ? window : globalThis);
