(function (global) {
  'use strict';

  /**
   * dsh_spill_and_compaction.js
   * Реализация двухуровневой системы удержания контекста из deepseek-harness:
   * 1. SpillStore (packages/spill/spill-policy) — выгрузка огромных выводов во внешнее
   *    хранилище `spill://<id>` с ограниченным inline-превью и чтением по частям.
   * 2. ToolResultPruner (packages/compaction/compaction-tool-result-pruner) — быстрый
   *    детерминированный проход (без LLM) по старым tool_result с Unicode-безопасной обрезкой.
   * 3. CompactionEngine (packages/compaction/compaction-basic) — безопасный выбор границ
   *    (не разрывая пары tool_call / tool_result), cache-friendly суммаризация (инструкция
   *    последним user-сообщением) и <compacted-summary> без вложенности.
   */

  // =========================================================================
  // 1. Unicode-safe slicing (по compaction-tool-result-pruner)
  // =========================================================================

  function safeSliceStart(str, maxChars) {
    if (!str || str.length <= maxChars) return str || '';
    let end = maxChars;
    if (end > 0 && end < str.length) {
      const code = str.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end--; // не разрывать high surrogate
    }
    return str.slice(0, end);
  }

  function safeSliceEnd(str, maxChars) {
    if (!str || str.length <= maxChars) return str || '';
    let start = str.length - maxChars;
    if (start > 0 && start < str.length) {
      const code = str.charCodeAt(start);
      if (code >= 0xDC00 && code <= 0xDFFF) start++; // не разрывать low surrogate
    }
    return str.slice(start);
  }

  function utf8ByteLength(str) {
    return new TextEncoder().encode(str).length;
  }

  // =========================================================================
  // 2. SpillStore (packages/spill/spill-policy)
  // =========================================================================

  class SpillStore {
    constructor(opts = {}) {
      this.items = new Map();
      this.seq = 0;
      this.defaultMaxInlineChars = opts.maxInlineChars || 14000;
      this.headChars = opts.headChars || 5500;
      this.tailChars = opts.tailChars || 3500;
    }

    clear() {
      this.items.clear();
      this.seq = 0;
    }

    save(text, meta = {}) {
      const id = `spill_${++this.seq}_${Date.now().toString(36)}`;
      const content = String(text || '');
      const lines = content.split('\n');
      const record = {
        id,
        uri: `spill://${id}`,
        content,
        bytes: utf8ByteLength(content),
        chars: content.length,
        totalLines: lines.length,
        meta,
        createdAt: Date.now()
      };
      this.items.set(id, record);
      return record;
    }

    resolveId(uriOrId) {
      const s = String(uriOrId || '').trim();
      return s.startsWith('spill://') ? s.slice('spill://'.length) : s;
    }

    get(uriOrId) {
      return this.items.get(this.resolveId(uriOrId)) || null;
    }

    /**
     * Если текст превышает maxInlineChars — сохраняет в SpillStore и возвращает
     * head + spill notice + tail.
     */
    maybeSpill(text, opts = {}) {
      const str = String(text || '');
      const maxChars = opts.maxInlineChars || this.defaultMaxInlineChars;
      if (str.length <= maxChars) {
        return { spilled: false, text: str, uri: null };
      }
      const record = this.save(str, opts.meta || {});
      const headLen = Math.min(this.headChars, Math.floor(maxChars * 0.6));
      const tailLen = Math.min(this.tailChars, Math.floor(maxChars * 0.3));
      const head = safeSliceStart(str, headLen);
      const tail = safeSliceEnd(str, tailLen);
      const omittedChars = Math.max(0, str.length - head.length - tail.length);
      const notice = `\n\n... [Omitted ${omittedChars} chars (${record.bytes} bytes total, ${record.totalLines} lines). Full result stored at: ${record.uri}. Use read_spill(uri="${record.uri}", offset=1, limit=200) or grep_spill(uri="${record.uri}", pattern="...") to inspect.] ...\n\n`;
      return {
        spilled: true,
        text: head + notice + tail,
        uri: record.uri,
        record
      };
    }

    readSpill(uriOrId, offset = 1, limit = 200) {
      const rec = this.get(uriOrId);
      if (!rec) return { ok: false, error: `Spill not found: ${uriOrId}` };
      const lines = rec.content.split('\n');
      const start = Math.max(1, Math.floor(Number(offset) || 1));
      const count = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 200)));
      const slice = lines.slice(start - 1, start - 1 + count);
      const numbered = slice.map((l, idx) => `${start + idx} | ${l}`).join('\n');
      return {
        ok: true,
        uri: rec.uri,
        offset: start,
        returnedLines: slice.length,
        totalLines: lines.length,
        content: numbered
      };
    }

    grepSpill(uriOrId, pattern, maxMatches = 50) {
      const rec = this.get(uriOrId);
      if (!rec) return { ok: false, error: `Spill not found: ${uriOrId}` };
      let regex;
      try {
        regex = new RegExp(pattern, 'i');
      } catch (e) {
        return { ok: false, error: `Invalid regex: ${e.message}` };
      }
      const lines = rec.content.split('\n');
      const matches = [];
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          matches.push(`${i + 1} | ${lines[i].slice(0, 300)}`);
          if (matches.length >= maxMatches) break;
        }
      }
      return {
        ok: true,
        uri: rec.uri,
        totalLines: lines.length,
        matchCount: matches.length,
        matches: matches.join('\n')
      };
    }
  }

  // =========================================================================
  // 3. ToolResultPruner (packages/compaction/compaction-tool-result-pruner)
  // =========================================================================

  /**
   * Детерминированная обрезка старых результатов инструментов до вызова LLM-компакции.
   * Не трогает последние `preserveRecentMessages` сообщений, чтобы не ломать активный шаг.
   */
  function pruneToolResults(messages, opts = {}) {
    if (!Array.isArray(messages) || !messages.length) return { messages: [], prunedCount: 0, savedChars: 0 };
    const preserveRecent = typeof opts.preserveRecentMessages === 'number' ? opts.preserveRecentMessages : 6;
    const maxResultChars = typeof opts.maxResultChars === 'number' ? opts.maxResultChars : 1800;
    const headChars = Math.floor(maxResultChars * 0.55);
    const tailChars = Math.floor(maxResultChars * 0.35);

    const cutoff = Math.max(0, messages.length - preserveRecent);
    let prunedCount = 0;
    let savedChars = 0;

    const next = messages.map((msg, idx) => {
      if (idx >= cutoff || !msg) return msg;
      // Поддерживаем формат сообщений харнесса: role === 'tool' или role === 'user' с toolResults
      if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > maxResultChars) {
        if (msg.content.includes('[...pruned')) return msg;
        const head = safeSliceStart(msg.content, headChars);
        const tail = safeSliceEnd(msg.content, tailChars);
        const removed = msg.content.length - head.length - tail.length;
        if (removed <= 80) return msg;
        prunedCount++;
        savedChars += removed;
        return {
          ...msg,
          content: `${head}\n\n[...pruned ${removed} chars from earlier tool output...]\n\n${tail}`
        };
      }
      return msg;
    });

    return { messages: next, prunedCount, savedChars };
  }

  // =========================================================================
  // 4. CompactionEngine (packages/compaction/compaction-basic)
  // =========================================================================

  const CHECKPOINT_PREAMBLE =
    'This session is being continued from a compacted conversation checkpoint. ' +
    'Use the structured summary below as authoritative context and continue without re-doing completed work unless verification shows an issue.';

  const COMPACTION_INSTRUCTION = [
    'Summarize the conversation above into a concise, high-density technical checkpoint.',
    'Wrap the entire summary in <compacted-summary>...</compacted-summary>.',
    'You MUST preserve:',
    '1. User Goal & Exact Constraints (what must be built/ported/avoided).',
    '2. Files Read, Created, or Modified (exact paths, key symbols, line ranges, spill:// URIs).',
    '3. Extracted Technical Facts (constants, equations, algorithms, API endpoints, error diagnostics).',
    '4. Current Plan / Todo Progress (completed items, pending items, next immediate step).',
    '5. Verification Status (what was tested and what still needs verification).',
    'Do NOT call any tools in this response. Output ONLY the <compacted-summary>...</compacted-summary> block.'
  ].join('\n');

  /**
   * Проверяет, что на границе `cutIndex` нет незакрытого вызова инструмента:
   * все `toolCalls` из сообщений `< cutIndex` имеют соответствующие `tool` ответы до `cutIndex`.
   */
  function isToolPairingBalancedBefore(messages, cutIndex) {
    const pendingCallIds = new Set();
    for (let i = 0; i < cutIndex; i++) {
      const m = messages[i];
      if (!m) continue;
      if (m.role === 'assistant' && Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          if (tc && tc.id) pendingCallIds.add(tc.id);
        }
      }
      if (m.role === 'tool' && m.toolCallId) {
        pendingCallIds.delete(m.toolCallId);
      }
    }
    return pendingCallIds.size === 0;
  }

  /**
   * Выбирает безопасный индекс `cutIndex` для сжатия префикса `messages[0..cutIndex-1]`,
   * сохраняя хвост `messages[cutIndex..]` объёмом ~`retainTokens` (минимум `minTailMessages`).
   */
  function findSafeCompactionRange(messages, retainTokens = 8000, minTailMessages = 4) {
    if (!Array.isArray(messages) || messages.length <= minTailMessages + 2) {
      return { canCompact: false, cutIndex: 0 };
    }
    const meter = global.DSHTokenMeter;
    let tailTokens = 0;
    let candidate = messages.length - 1;

    for (let i = messages.length - 1; i >= 0; i--) {
      tailTokens += meter ? meter.estimateMessageTokens(messages[i]) : JSON.stringify(messages[i]).length / 3;
      const tailCount = messages.length - i;
      if (tailCount >= minTailMessages && tailTokens >= retainTokens) {
        candidate = i;
        break;
      }
      candidate = i;
    }

    // Двигаем candidate назад, пока не попадём на границу user/assistant без разорванного tool-call
    for (let cut = candidate; cut >= 2; cut--) {
      const msgAtCut = messages[cut];
      if (!msgAtCut || msgAtCut.role === 'tool') continue;
      if (isToolPairingBalancedBefore(messages, cut)) {
        return { canCompact: true, cutIndex: cut };
      }
    }

    return { canCompact: false, cutIndex: 0 };
  }

  function extractCompactedSummary(rawText) {
    const text = String(rawText || '').trim();
    const match = /<compacted-summary>([\s\S]*?)<\/compacted-summary>/i.exec(text);
    const body = match ? match[1].trim() : text;
    return `<compacted-summary>\n${body}\n</compacted-summary>`;
  }

  /**
   * Строит cache-friendly запрос на компакцию:
   * - systemPrompt (тот же префикс)
   * - messages[0..cutIndex-1] (реплей префикса, чтобы сохранить KV-кэш провайдера!)
   * - финальное user-сообщение с COMPACTION_INSTRUCTION
   */
  function buildCompactionMessages(prefixMessages) {
    const cleanPrefix = (prefixMessages || []).map(m => ({ ...m }));
    cleanPrefix.push({
      role: 'user',
      content: COMPACTION_INSTRUCTION,
      meta: { compactionRequest: true }
    });
    return cleanPrefix;
  }

  /**
   * Заменяет сжатый префикс на одно checkpoint-сообщение, сливая старый чекпоинт (не вкладывая).
   */
  function applyCompaction(messages, cutIndex, summaryText) {
    const tail = messages.slice(cutIndex);
    const wrapped = extractCompactedSummary(summaryText);
    const checkpointMsg = {
      role: 'user',
      content: `${CHECKPOINT_PREAMBLE}\n\n${wrapped}`,
      meta: { isCompactionCheckpoint: true, compactedCount: cutIndex, timestamp: Date.now() }
    };
    return [checkpointMsg, ...tail];
  }

  /**
   * Fallback-компакция без вызова LLM (на случай если все модели вернули ошибку или rate-limit при суммаризации).
   */
  function deterministicFallbackSummary(prefixMessages) {
    const lines = ['[Deterministic Compaction Fallback — LLM summary unavailable]'];
    const filesMentioned = new Set();
    for (const m of prefixMessages) {
      if (!m) continue;
      if (m.role === 'user' && typeof m.content === 'string' && !m.meta?.isCompactionCheckpoint) {
        lines.push(`- User: ${m.content.slice(0, 240).replace(/\s+/g, ' ')}`);
      } else if (m.role === 'assistant' && Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          const fp = tc?.args?.file_path || tc?.args?.path || tc?.args?.url || '';
          if (fp) filesMentioned.add(fp);
        }
      }
    }
    if (filesMentioned.size > 0) {
      lines.push(`- Touched paths/URLs: ${Array.from(filesMentioned).slice(0, 30).join(', ')}`);
    }
    return lines.join('\n');
  }

  global.DSHSpill = {
    SpillStore,
    safeSliceStart,
    safeSliceEnd
  };

  global.DSHCompaction = {
    CHECKPOINT_PREAMBLE,
    COMPACTION_INSTRUCTION,
    pruneToolResults,
    isToolPairingBalancedBefore,
    findSafeCompactionRange,
    extractCompactedSummary,
    buildCompactionMessages,
    applyCompaction,
    deterministicFallbackSummary
  };
})(typeof window !== 'undefined' ? window : globalThis);
