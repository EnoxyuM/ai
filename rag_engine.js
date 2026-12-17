// rag_engine.js — 2026 Semantic Code RAG (gemini-embedding-2 + IndexedDB Vector Cache + Hybrid Rerank)
(function (global) {
  'use strict';

  const DB_NAME = 'wibecoder_rag_v1';
  const STORE_NAME = 'chunks';
  const EMBED_DIM = 768;
  const BATCH_SIZE = 24;

  const memoryVectorCache = new Map(); // hash -> Float32Array
  let dbPromise = null;

  function openRagDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'hash' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function dbGetVectors(hashes) {
    const out = new Map();
    const missing = [];
    for (const h of hashes) {
      if (memoryVectorCache.has(h)) out.set(h, memoryVectorCache.get(h));
      else missing.push(h);
    }
    if (!missing.length) return out;
    const db = await openRagDb();
    if (!db) return out;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        let pending = missing.length;
        for (const h of missing) {
          const req = store.get(h);
          req.onsuccess = () => {
            if (req.result && req.result.vec) {
              const arr = new Float32Array(req.result.vec);
              memoryVectorCache.set(h, arr);
              out.set(h, arr);
            }
            if (--pending === 0) resolve();
          };
          req.onerror = () => { if (--pending === 0) resolve(); };
        }
      } catch (e) {
        resolve();
      }
    });
    return out;
  }

  async function dbPutVectors(items) {
    if (!items.length) return;
    for (const it of items) {
      memoryVectorCache.set(it.hash, it.vec);
    }
    const db = await openRagDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const it of items) {
          store.put({ hash: it.hash, vec: Array.from(it.vec), ts: Date.now() });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }

  function fastHash(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + '_' + s.length;
  }

  function normalizeVector(arr) {
    const vec = new Float32Array(arr.length);
    let norm = 0;
    for (let i = 0; i < arr.length; i++) norm += arr[i] * arr[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < arr.length; i++) vec[i] = arr[i] / norm;
    return vec;
  }

  function cosineSimilarity(a, b) {
    const len = Math.min(a.length, b.length);
    let dot = 0;
    for (let i = 0; i < len; i++) dot += a[i] * b[i];
    return dot;
  }

  /**
   * Structural code chunker: splits files along function/class/section boundaries
   * with ~65-line target windows and 5-line overlap.
   */
  function chunkCodeFile(path, content, targetLines = 65, overlapLines = 5) {
    const text = String(content || '');
    if (!text.trim()) return [];
    const lines = text.split('\n');
    const chunks = [];
    const boundaryRe = /^\s*(?:export\s+|async\s+)?(?:function|class|def|fn|func|struct|interface|type|impl|sub|public|private|protected)\b/;

    let start = 0;
    while (start < lines.length) {
      let end = Math.min(lines.length, start + targetLines);
      if (end < lines.length) {
        // Look ahead/back up to 15 lines for a clean structural boundary
        let bestSplit = -1;
        for (let k = Math.max(start + 20, end - 12); k < Math.min(lines.length, end + 12); k++) {
          if (boundaryRe.test(lines[k]) || lines[k].trim() === '') {
            bestSplit = k;
            if (boundaryRe.test(lines[k])) break;
          }
        }
        if (bestSplit > start + 15) end = bestSplit;
      }

      const sliceText = lines.slice(start, end).join('\n').trim();
      if (sliceText.length >= 20) {
        const header = `File: ${path} (L${start + 1}-L${end})\n`;
        const fullText = header + sliceText.slice(0, 3800);
        chunks.push({
          path,
          startLine: start + 1,
          endLine: end,
          text: fullText,
          rawSnippet: sliceText.slice(0, 1800),
          hash: fastHash(path + '|' + EMBED_DIM + '|' + fullText)
        });
      }
      if (end >= lines.length) break;
      start = Math.max(start + 1, end - overlapLines);
    }
    return chunks;
  }

  async function callEmbedBatch(items, apiKey, mode = 'document', signal = null) {
    // Try gemini-embedding-2 first (no task_type; prefix prompt instead; auto-normalized)
    const tryModel = async (modelId, useTaskType) => {
      const requests = items.map(it => {
        const promptText = useTaskType
          ? it.text
          : (mode === 'query'
              ? `task: code search | query: ${it.text}`
              : `title: ${it.path || 'code'} | text: ${it.text}`);
        const reqObj = {
          model: `models/${modelId}`,
          content: { parts: [{ text: promptText }] },
          outputDimensionality: EMBED_DIM
        };
        if (useTaskType) {
          reqObj.taskType = mode === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
        }
        return reqObj;
      });
      const workerUrl = (typeof WORKER_URL === 'string' && WORKER_URL) ? WORKER_URL : '';
      let resp = null;
      if (workerUrl) {
        resp = await fetch(workerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ action: 'geminiEmbed', key: apiKey, model: modelId, payload: { requests } }),
          signal
        }).catch(() => null);
      }
      if (!resp || resp.status === 404 || resp.status === 400) {
        const directUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;
        resp = await fetch(directUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests }),
          signal
        });
      }
      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => '');
        const err = new Error(`Embedding ${modelId} HTTP ${resp.status}: ${errTxt.slice(0, 200)}`);
        err.status = resp.status;
        throw err;
      }
      const data = await resp.json();
      if (!Array.isArray(data.embeddings)) throw new Error(`Embedding ${modelId}: missing embeddings array`);
      return {
        modelUsed: modelId,
        vectors: data.embeddings.map(e => normalizeVector(e.values || []))
      };
    };

    try {
      return await tryModel('gemini-embedding-2', false);
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      return await tryModel('gemini-embedding-001', true);
    }
  }

  /**
   * Perform hybrid semantic + lexical code search across rawFilesMap (path -> string content).
   */
  async function semanticSearch(query, rawFilesMap, apiKey, opts = {}) {
    const topK = Math.max(1, Math.min(20, opts.topK || 8));
    const signal = opts.signal || null;
    if (!apiKey) {
      return { ok: false, error: 'No Gemini API key available for semantic embeddings.' };
    }

    const entries = Object.entries(rawFilesMap || {}).filter(([, c]) => typeof c === 'string' && c.trim().length > 0);
    if (!entries.length) {
      return { ok: false, error: 'No raw file contents available to index for semantic search.' };
    }

    // Build chunks
    const allChunks = [];
    for (const [path, content] of entries) {
      const fc = chunkCodeFile(path, content);
      for (const c of fc) allChunks.push(c);
    }
    if (!allChunks.length) return { ok: true, results: [], stats: { totalChunks: 0, cacheHits: 0, newlyEmbedded: 0 } };

    // Check IndexedDB + memory cache
    const hashes = allChunks.map(c => c.hash);
    const cachedMap = await dbGetVectors(hashes);
    const missingChunks = allChunks.filter(c => !cachedMap.has(c.hash));

    let modelUsed = 'cache';
    let newlyEmbedded = 0;

    // Embed missing chunks in batches with 30K TPM pacing for large codebases
    const tpmWindow = [];
    const paceTpm = async (estTokens) => {
      const limit = 26000;
      while (true) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const now = Date.now();
        while (tpmWindow.length && now - tpmWindow[0].ts > 61000) tpmWindow.shift();
        const used = tpmWindow.reduce((s, x) => s + x.tokens, 0);
        if (used + estTokens <= limit || !tpmWindow.length) {
          tpmWindow.push({ ts: now, tokens: estTokens });
          break;
        }
        const waitMs = Math.min(15000, Math.max(500, 61000 - (now - tpmWindow[0].ts)));
        await new Promise((res, rej) => {
          const t = setTimeout(res, waitMs);
          if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); }, { once: true });
        });
      }
    };

    for (let i = 0; i < missingChunks.length; i += BATCH_SIZE) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const batch = missingChunks.slice(i, i + BATCH_SIZE);
      const batchTokens = batch.reduce((s, c) => s + Math.ceil((c.text || '').length / 3.6), 0);
      await paceTpm(batchTokens);
      let res;
      try {
        res = await callEmbedBatch(batch, apiKey, 'document', signal);
      } catch (err) {
        if (err.status === 429) {
          await new Promise(r => setTimeout(r, 8000));
          res = await callEmbedBatch(batch, apiKey, 'document', signal);
        } else {
          throw err;
        }
      }
      modelUsed = res.modelUsed;
      const toStore = [];
      for (let j = 0; j < batch.length; j++) {
        const vec = res.vectors[j];
        cachedMap.set(batch[j].hash, vec);
        toStore.push({ hash: batch[j].hash, vec });
      }
      await dbPutVectors(toStore);
      newlyEmbedded += batch.length;
    }

    // Embed query
    const qRes = await callEmbedBatch([{ path: 'query', text: String(query || '') }], apiKey, 'query', signal);
    if (modelUsed === 'cache') modelUsed = qRes.modelUsed;
    const qVec = qRes.vectors[0];

    // Hybrid scoring: cosine similarity + lexical identifier boost
    const qTokens = (String(query || '').toLowerCase().match(/[a-z0-9_]{3,}/g) || []);
    const scored = allChunks.map(c => {
      const vec = cachedMap.get(c.hash);
      const cos = vec ? cosineSimilarity(qVec, vec) : 0;
      const hay = (c.path + '\n' + c.rawSnippet).toLowerCase();
      let lexHits = 0;
      for (const qt of qTokens) {
        if (hay.includes(qt)) lexHits++;
      }
      const lexBoost = qTokens.length ? (lexHits / qTokens.length) * 0.14 : 0;
      return {
        path: c.path,
        startLine: c.startLine,
        endLine: c.endLine,
        score: Number((cos + lexBoost).toFixed(4)),
        snippet: c.rawSnippet
      };
    });

    scored.sort((a, b) => b.score - a.score);

    // Deduplicate overlapping chunks from the same file/region
    const picked = [];
    for (const item of scored) {
      if (picked.length >= topK) break;
      const overlaps = picked.some(p => p.path === item.path && Math.abs(p.startLine - item.startLine) < 25);
      if (!overlaps) picked.push(item);
    }

    return {
      ok: true,
      results: picked,
      stats: {
        filesIndexed: entries.length,
        totalChunks: allChunks.length,
        cacheHits: allChunks.length - newlyEmbedded,
        newlyEmbedded,
        modelUsed
      }
    };
  }

  /**
   * Fast task & context triage using Gemini Decision 1 (via Cloudflare Worker to bypass geo-restrictions).
   */
  async function evaluateDecisions({ apiKey, inputText, questions, signal = null }) {
    if (!apiKey || !questions || !Object.keys(questions).length) return null;
    const payload = {
      model: 'gemini-decision-1',
      input: String(inputText || ''),
      questions
    };
    const workerUrl = (typeof WORKER_URL === 'string' && WORKER_URL) ? WORKER_URL : '';
    let resp = null;
    if (workerUrl) {
      resp = await fetch(workerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ action: 'geminiDecisions', key: apiKey, payload }),
        signal
      }).catch(() => null);
    }
    if (!resp || resp.status === 404 || resp.status === 400) {
      resp = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(payload),
        signal
      });
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`Decisions API HTTP ${resp.status}: ${txt.slice(0, 200)}`);
    }
    return await resp.json();
  }

  global.RagEngine = {
    chunkCodeFile,
    semanticSearch,
    evaluateDecisions
  };
})(window);
