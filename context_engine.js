// context_engine.js — 2026 Context Compression, PageRank Repo Map & Token Budget Manager
(function (global) {
  'use strict';

  function estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(String(text).length / 3.6);
  }

  function truncateToTokenBudget(text, maxTokens, notice = '\n...[elided to fit token budget]...') {
    if (!text) return '';
    if (estimateTokens(text) <= maxTokens) return text;
    const lines = String(text).split('\n');
    if (lines.length <= 12) {
      const maxChars = Math.max(120, Math.floor(maxTokens * 3.4));
      const head = Math.floor(maxChars * 0.65);
      const tail = Math.floor(maxChars * 0.25);
      return text.slice(0, head) + notice + text.slice(text.length - tail);
    }

    // Structural line-level pruning (2026 LaMR-style): keep head, tail, and high-signal structural lines
    const maxChars = Math.max(240, Math.floor(maxTokens * 3.4));
    const headCount = Math.min(lines.length, Math.max(8, Math.floor(lines.length * 0.22)));
    const tailCount = Math.min(lines.length - headCount, Math.max(6, Math.floor(lines.length * 0.14)));
    const structuralRe = /^\s*(export|import|from\s+\S+\s+import|class\s+|function\s+|async\s+function|def\s+|const\s+[A-Z0-9_]+|interface\s+|type\s+|error|err:|exception|traceback|===)/i;

    const kept = [];
    let chars = 0;
    for (let i = 0; i < headCount && chars < maxChars * 0.55; i++) {
      kept.push(lines[i]);
      chars += lines[i].length + 1;
    }

    let skipped = 0;
    const midEnd = lines.length - tailCount;
    for (let i = headCount; i < midEnd; i++) {
      if (structuralRe.test(lines[i]) && chars < maxChars * 0.8) {
        if (skipped > 0) { kept.push(`// ... [${skipped} lines elided]`); skipped = 0; }
        kept.push(lines[i]);
        chars += lines[i].length + 1;
      } else {
        skipped++;
      }
    }
    if (skipped > 0) kept.push(`// ... [${skipped} lines elided]`);

    for (let i = midEnd; i < lines.length && chars < maxChars; i++) {
      kept.push(lines[i]);
      chars += lines[i].length + 1;
    }
    return kept.join('\n');
  }

  /**
   * Extract structural definitions (functions, classes, constants, exports, imports)
   * and referenced identifiers from source code without heavy WASM parsers.
   */
  function extractFileSymbols(path, content) {
    const ext = (path.split('.').pop() || '').toLowerCase();
    const lines = String(content || '').split('\n');
    const defs = [];
    const imports = [];
    const identifiers = new Set();

    const addDef = (lineNum, sig, kind, weight = 1) => {
      const clean = sig.trim().replace(/\s+/g, ' ');
      if (clean && clean.length <= 160) defs.push({ line: lineNum, sig: clean, kind, weight });
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#')) continue;

      if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts'].includes(ext)) {
        let m;
        if ((m = trimmed.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/))) {
          addDef(i + 1, `function ${m[1]}(${m[2].slice(0, 60)})`, 'fn', 3);
        } else if ((m = trimmed.match(/^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([A-Za-z_$][\w$]*))?/))) {
          addDef(i + 1, `class ${m[1]}${m[2] ? ' extends ' + m[2] : ''}`, 'class', 4);
        } else if ((m = trimmed.match(/^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/)) || (m = trimmed.match(/^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/))) {
          addDef(i + 1, trimmed.slice(0, 100), 'type', 2.5);
        } else if ((m = trimmed.match(/^(?:export\s+)?const\s+([A-Z][A-Z0-9_]{2,})\s*=/))) {
          addDef(i + 1, `const ${m[1]} = ...`, 'const', 2);
        } else if ((m = trimmed.match(/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/))) {
          addDef(i + 1, `const ${m[1]} = (${m[2].slice(0, 50)}) =>`, 'fn', 2.5);
        } else if ((m = trimmed.match(/import\s+.*?from\s+['"]([^'"]+)['"]/)) || (m = trimmed.match(/require\(['"]([^'"]+)['"]\)/))) {
          imports.push(m[1]);
        }
      } else if (ext === 'py') {
        let m;
        if ((m = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(([^)]*)\)/))) {
          addDef(i + 1, `def ${m[1]}(${m[2].slice(0, 60)})`, 'fn', 3);
        } else if ((m = trimmed.match(/^class\s+([A-Za-z_][\w]*)(?:\(([^)]*)\))?/))) {
          addDef(i + 1, `class ${m[1]}${m[2] ? '(' + m[2] + ')' : ''}`, 'class', 4);
        } else if ((m = trimmed.match(/^([A-Z][A-Z0-9_]{2,})\s*=/))) {
          addDef(i + 1, `${m[1]} = ...`, 'const', 2);
        } else if ((m = trimmed.match(/^(?:from\s+([\w.]+)\s+)?import\s+([\w.,\s]+)/))) {
          imports.push(m[1] || m[2]);
        }
      } else if (ext === 'html' || ext === 'htm') {
        const idMatches = trimmed.matchAll(/id=["']([^"']+)["']/g);
        for (const im of idMatches) addDef(i + 1, `#${im[1]}`, 'dom', 1.5);
        let sm;
        if ((sm = trimmed.match(/<script[^>]+src=["']([^"']+)["']/i)) || (sm = trimmed.match(/<link[^>]+href=["']([^"']+)["']/i))) {
          imports.push(sm[1]);
        }
      } else if (ext === 'css' || ext === 'scss') {
        let m;
        if ((m = trimmed.match(/^(--[A-Za-z0-9_-]+)\s*:/))) addDef(i + 1, m[1], 'var', 1.5);
        else if ((m = trimmed.match(/^([.#][A-Za-z0-9_-]+(?:\s*,\s*[.#][A-Za-z0-9_-]+)*)\s*\{/))) {
          addDef(i + 1, m[1].slice(0, 80), 'css', 1.2);
        }
      } else if (ext === 'json' && path.endsWith('package.json')) {
        try {
          const pkg = JSON.parse(content);
          if (pkg.name) addDef(1, `package: ${pkg.name}`, 'meta', 3);
          if (pkg.dependencies) addDef(1, `deps: ${Object.keys(pkg.dependencies).slice(0, 12).join(', ')}`, 'dep', 2);
          if (pkg.scripts) addDef(1, `scripts: ${Object.keys(pkg.scripts).join(', ')}`, 'meta', 2);
        } catch (e) {}
        break;
      }

      // Collect identifiers for cross-file reference graph
      const tokens = trimmed.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g);
      if (tokens) {
        for (let t = 0; t < tokens.length && identifiers.size < 250; t++) {
          identifiers.add(tokens[t]);
        }
      }
    }

    return { path, defs, imports, identifiers, lineCount: lines.length };
  }

  /**
   * Build a PageRank-ranked repository map fitted into `tokenBudget` via binary search.
   */
  function buildRepoMap(filesMap, queryText = '', tokenBudget = 1500) {
    const entries = Object.entries(filesMap || {});
    if (!entries.length) return '';

    const parsed = entries.map(([path, content]) => extractFileSymbols(path, content));
    const n = parsed.length;

    // Map symbol names -> defining file indices
    const symbolOwners = new Map();
    parsed.forEach((f, idx) => {
      f.defs.forEach(d => {
        const nameMatch = d.sig.match(/(?:function|class|const|def|interface|type)\s+([A-Za-z_$][\w$]*)/);
        if (nameMatch) {
          const sym = nameMatch[1];
          if (!symbolOwners.has(sym)) symbolOwners.set(sym, []);
          symbolOwners.get(sym).push(idx);
        }
      });
    });

    // Build adjacency (outEdges[i] -> Set of target file indices)
    const outEdges = Array.from({ length: n }, () => new Set());
    parsed.forEach((f, i) => {
      f.imports.forEach(imp => {
        const base = imp.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
        parsed.forEach((other, j) => {
          if (i !== j && other.path.toLowerCase().includes(base)) outEdges[i].add(j);
        });
      });
      f.identifiers.forEach(id => {
        const owners = symbolOwners.get(id);
        if (owners) owners.forEach(j => { if (i !== j) outEdges[i].add(j); });
      });
    });

    // Personalization vector boosted by query keywords & file path matches
    const qLower = String(queryText || '').toLowerCase();
    const qTokens = (qLower.match(/[a-z0-9_.-]{3,}/g) || []);
    const personal = parsed.map(f => {
      let score = 1.0;
      const pLower = f.path.toLowerCase();
      for (const qt of qTokens) {
        if (pLower.includes(qt)) score += 4.0;
        if (f.identifiers.has(qt)) score += 1.5;
      }
      return score;
    });
    const pSum = personal.reduce((a, b) => a + b, 0) || 1;
    const pNorm = personal.map(v => v / pSum);

    // 12 iterations of Personalized PageRank
    let rank = pNorm.slice();
    const damping = 0.85;
    for (let iter = 0; iter < 12; iter++) {
      const next = pNorm.map(v => (1 - damping) * v);
      for (let i = 0; i < n; i++) {
        const outs = outEdges[i];
        if (outs.size === 0) {
          for (let j = 0; j < n; j++) next[j] += damping * rank[i] * pNorm[j];
        } else {
          const share = (damping * rank[i]) / outs.size;
          outs.forEach(j => { next[j] += share; });
        }
      }
      rank = next;
    }

    // Sort files by PageRank descending
    const rankedFiles = parsed
      .map((f, idx) => ({ ...f, score: rank[idx] }))
      .sort((a, b) => b.score - a.score);

    const renderTopK = (kFiles, defsPerFile) => {
      const lines = ['[Project Repo Map — Ranked by Structural Centrality & Task Relevance]'];
      const slice = rankedFiles.slice(0, kFiles);
      for (const f of slice) {
        lines.push(`• ${f.path} (${f.lineCount}L)`);
        const sortedDefs = f.defs.slice().sort((a, b) => b.weight - a.weight).slice(0, defsPerFile);
        sortedDefs.sort((a, b) => a.line - b.line);
        for (const d of sortedDefs) {
          lines.push(`  L${d.line}: ${d.sig}`);
        }
        if (f.defs.length > sortedDefs.length) {
          lines.push(`  ... (+${f.defs.length - sortedDefs.length} more symbols)`);
        }
      }
      if (rankedFiles.length > slice.length) {
        lines.push(`... (+${rankedFiles.length - slice.length} lower-ranked files: ${rankedFiles.slice(slice.length, slice.length + 12).map(x => x.path).join(', ')})`);
      }
      return lines.join('\n');
    };

    // Binary search for max files/symbols fitting into tokenBudget
    let lo = 1, hi = rankedFiles.length, best = renderTopK(Math.min(3, rankedFiles.length), 3);
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const defsCap = mid <= 8 ? 16 : (mid <= 20 ? 8 : 4);
      const candidate = renderTopK(mid, defsCap);
      if (estimateTokens(candidate) <= tokenBudget) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return truncateToTokenBudget(best, tokenBudget);
  }

  /**
   * Compress conversation history into a token-budgeted window:
   * - Recent turns kept intact (with oversized tool outputs elided)
   * - Older turns compacted into a concise summary block
   */
  function compressHistory(messages, historyTokenBudget) {
    if (!Array.isArray(messages) || !messages.length) return [];
    const clean = messages.map(m => {
      const parts = Array.isArray(m.parts) ? m.parts.map(p => {
        if (p && typeof p.text === 'string') {
          return { text: truncateToTokenBudget(p.text, Math.max(400, Math.floor(historyTokenBudget * 0.35))) };
        }
        return p;
      }) : [];
      return { role: m.role, parts };
    });

    const totalTok = clean.reduce((acc, m) => acc + estimateTokens(m.parts.map(p => p.text || '').join('\n')), 0);
    if (totalTok <= historyTokenBudget) return clean;

    // Keep last N turns that fit in 75% of budget, summarize older turns into 25%
    const recentBudget = Math.floor(historyTokenBudget * 0.75);
    const summaryBudget = Math.max(250, historyTokenBudget - recentBudget);
    const kept = [];
    let used = 0;
    let splitIdx = clean.length;

    for (let i = clean.length - 1; i >= 0; i--) {
      const t = estimateTokens(clean[i].parts.map(p => p.text || '').join('\n'));
      if (used + t > recentBudget && kept.length >= 2) break;
      kept.unshift(clean[i]);
      used += t;
      splitIdx = i;
    }

    if (splitIdx > 0) {
      const older = clean.slice(0, splitIdx);
      const bullets = older.map(m => {
        const txt = m.parts.map(p => p.text || (p.inlineData ? '[image]' : '')).join(' ').replace(/\s+/g, ' ').trim();
        return `- ${m.role}: ${txt.slice(0, 180)}${txt.length > 180 ? '...' : ''}`;
      });
      const summaryText = truncateToTokenBudget(`[Compacted Earlier Context (${older.length} turns)]\n` + bullets.join('\n'), summaryBudget);
      kept.unshift({ role: 'user', parts: [{ text: summaryText }] });
    }
    return kept;
  }

  /**
   * Compute dynamic token budgets for a given modelId.
   */
  function getTokenBudgets(modelId) {
    const spec = (typeof getModelSpec === 'function') ? getModelSpec(modelId) : { ctx: 128000, maxOut: 16384 };
    const ctx = spec.ctx || 128000;
    const maxOut = Math.min(spec.maxOut || 16384, Math.floor(ctx * 0.25));
    const usableInput = Math.max(4000, ctx - maxOut - 512);

    const repoMapBudget = Math.min(4000, Math.max(600, Math.floor(usableInput * 0.04)));
    const toolResultBudget = Math.min(32000, Math.max(1500, Math.floor(usableInput * 0.25)));
    const historyBudget = Math.max(2000, usableInput - repoMapBudget - 2500);

    return { ctx, maxOut, usableInput, repoMapBudget, toolResultBudget, historyBudget };
  }

  /**
   * Collect workspace files from Wibecoder's active project (projects.js) if present.
   */
  function getWorkspaceFilesSnapshot() {
    const files = {};
    try {
      if (typeof projects !== 'undefined' && typeof selectedProjectId !== 'undefined' && selectedProjectId) {
        const proj = projects.find(p => p.id === selectedProjectId);
        if (proj) {
          const ver = (typeof selectedVersionId !== 'undefined' && selectedVersionId && Array.isArray(proj.versions))
            ? proj.versions.find(v => v.id === selectedVersionId)
            : (Array.isArray(proj.versions) ? proj.versions[proj.versions.length - 1] : null);
          const fileList = ver?.files || proj.files || [];
          if (Array.isArray(fileList)) {
            fileList.forEach(f => {
              if (f && f.name && typeof f.content === 'string') files[f.name] = f.content;
            });
          }
        }
      }
    } catch (e) {}
    return files;
  }

  global.ContextEngine = {
    estimateTokens,
    truncateToTokenBudget,
    extractFileSymbols,
    buildRepoMap,
    compressHistory,
    getTokenBudgets,
    getWorkspaceFilesSnapshot
  };
})(window);
