// bridge-server.js — Zero-dependency Windows 10 PC Bridge Daemon for Wibecoder Agent
// Listens strictly on 127.0.0.1:47821 (loopback only).

'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

function quickSyntaxCheck(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') {
    try {
      JSON.parse(content);
      return Promise.resolve({ ok: true, checker: 'json' });
    } catch (e) {
      return Promise.resolve({ ok: false, checker: 'json', error: e.message });
    }
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return new Promise((resolve) => {
      execFile(process.execPath, ['--check', filePath], { timeout: 4000, windowsHide: true }, (err, _so, se) => {
        if (!err) return resolve({ ok: true, checker: 'node --check' });
        resolve({ ok: false, checker: 'node --check', error: String(se || err.message).slice(0, 400) });
      });
    });
  }
  if (ext === '.py') {
    return new Promise((resolve) => {
      const cmd = process.platform === 'win32' ? 'python' : 'python3';
      execFile(cmd, ['-m', 'py_compile', filePath], { timeout: 4000, windowsHide: true }, (err, _so, se) => {
        if (!err) return resolve({ ok: true, checker: 'py_compile' });
        if (err.code === 'ENOENT') return resolve(null);
        resolve({ ok: false, checker: 'py_compile', error: String(se || err.message).slice(0, 400) });
      });
    });
  }
  return Promise.resolve(null);
}

const HOST = '127.0.0.1';
const PORT = Number(process.env.WIBECODER_BRIDGE_PORT || 47821);
const TOKEN_FILE = path.join(__dirname, '.bridge-token');

function getOrCreateToken() {
  if (process.env.WIBECODER_BRIDGE_TOKEN) return process.env.WIBECODER_BRIDGE_TOKEN.trim();
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch (e) {}
  const fresh = crypto.randomBytes(24).toString('hex');
  try { fs.writeFileSync(TOKEN_FILE, fresh, 'utf8'); } catch (e) {}
  return fresh;
}

const AUTH_TOKEN = getOrCreateToken();

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin === 'https://enoxyum.github.io') return true;
  if (origin.startsWith('chrome-extension://')) return true;
  return false;
}

function setCors(req, res) {
  const origin = req?.headers?.origin || '';
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Bridge-Token');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const WORKSPACE_DIR = path.join(__dirname, 'workspace');
try { fs.mkdirSync(WORKSPACE_DIR, { recursive: true }); } catch (e) {}

function resolveUserPath(inputPath) {
  if (!inputPath || String(inputPath).trim() === '.') return WORKSPACE_DIR;
  let p = String(inputPath).trim();
  if (p.startsWith('~')) p = path.join(os.homedir(), p.slice(1));
  if (path.isAbsolute(p)) return path.resolve(p);
  return path.resolve(WORKSPACE_DIR, p);
}

function runCommand(command, cwd, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const workdir = cwd ? resolveUserPath(cwd) : WORKSPACE_DIR;

    let stdout = '';
    let stderr = '';
    let finished = false;

    const shellCmd = process.platform === 'win32' ? `chcp 65001>nul & ${command}` : command;
    const child = spawn(shellCmd, [], { cwd: workdir, shell: true, windowsHide: true });

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try { child.kill('SIGTERM'); } catch (e) {}
        resolve({ ok: false, exitCode: -1, timedOut: true, stdout, stderr: stderr + '\n[Command timed out]' });
      }
    }, Math.min(300000, Math.max(1000, Number(timeoutMs) || 60000)));

    child.stdout.on('data', (d) => {
      if (stdout.length < 256000) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < 256000) stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ ok: false, exitCode: -1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ ok: code === 0, exitCode: code, stdout, stderr });
      }
    });
  });
}

function runPowerShell(scriptText, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true
    });
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => {
      if (!done) { done = true; try { child.kill(); } catch (e) {} resolve({ ok: false, stdout, stderr: 'PowerShell timeout' }); }
    }, timeoutMs);
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', err => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: false, stdout, stderr: err.message }); } });
    child.on('close', code => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() }); } });
  });
}

async function captureWindowsScreenshot(region = null) {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Desktop screenshot requires Windows 10 host' };
  }
  const regionCode = (region && typeof region.width === 'number' && typeof region.height === 'number')
    ? `$x=${Math.round(region.x || 0)}; $y=${Math.round(region.y || 0)}; $w=${Math.round(region.width)}; $h=${Math.round(region.height)};`
    : `$bounds=[System.Windows.Forms.SystemInformation]::VirtualScreen; $x=$bounds.X; $y=$bounds.Y; $w=$bounds.Width; $h=$bounds.Height;`;

  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
${regionCode}
$bmp = New-Object System.Drawing.Bitmap $w, $h
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$gfx.Dispose()
$bmp.Dispose()
[Convert]::ToBase64String($ms.ToArray())
`;
  const res = await runPowerShell(ps, 15000);
  if (!res.ok || !res.stdout) return { ok: false, error: res.stderr || 'Screenshot failed' };
  return { ok: true, mimeType: 'image/png', base64: res.stdout };
}

async function executeComputerUseWin(actions = []) {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Computer Use GUI automation requires Windows 10 host' };
  }
  const results = [];
  let lastScreenshot = null;

  for (const act of actions) {
    const type = act?.type;
    if (type === 'screenshot' || type === 'zoom') {
      const shot = await captureWindowsScreenshot(type === 'zoom' ? act.region : null);
      if (shot.ok) lastScreenshot = shot;
      results.push({ type, ok: shot.ok, error: shot.error });
      continue;
    }
    if (type === 'wait') {
      const ms = Math.min(10000, Math.max(50, Number(act.durationMs) || 500));
      await new Promise(r => setTimeout(r, ms));
      results.push({ type, ok: true, durationMs: ms });
      continue;
    }

    const x = Math.round(Number(act.x) || 0);
    const y = Math.round(Number(act.y) || 0);
    let ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinInput {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
}
"@
`;
    if (type === 'move') {
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n`;
    } else if (type === 'click') {
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n[WinInput]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)\n[WinInput]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)\n`;
    } else if (type === 'double_click') {
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n[WinInput]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero);[WinInput]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60;[WinInput]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero);[WinInput]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero)\n`;
    } else if (type === 'right_click') {
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n[WinInput]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)\n[WinInput]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)\n`;
    } else if (type === 'drag') {
      const ex = Math.round(Number(act.endX) || x);
      const ey = Math.round(Number(act.endY) || y);
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n[WinInput]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero)\nStart-Sleep -Milliseconds 50\n[WinInput]::SetCursorPos(${ex}, ${ey}) | Out-Null\nStart-Sleep -Milliseconds 50\n[WinInput]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero)\n`;
    } else if (type === 'scroll') {
      const dy = Math.round(Number(act.deltaY) || -120);
      ps += `[WinInput]::SetCursorPos(${x}, ${y}) | Out-Null\n[WinInput]::mouse_event(0x0800, 0, 0, ${dy}, [UIntPtr]::Zero)\n`;
    } else if (type === 'type') {
      const safe = String(act.text || '').replace(/([+^%~(){}\[\]])/g, '{$1}').replace(/'/g, "''");
      ps += `[System.Windows.Forms.SendKeys]::SendWait('${safe}')\n`;
    } else if (type === 'keypress') {
      const key = String(act.key || '').replace(/'/g, "''");
      ps += `[System.Windows.Forms.SendKeys]::SendWait('${key}')\n`;
    } else {
      results.push({ type, ok: false, error: `Unsupported action: ${type}` });
      continue;
    }

    const r = await runPowerShell(ps, 12000);
    results.push({ type, ok: r.ok, error: r.stderr || undefined });
  }

  return { ok: true, results, screenshot: lastScreenshot };
}

async function listDirRecursive(dirPath, maxDepth = 2, curDepth = 0) {
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  const out = [];
  for (const ent of entries) {
    if (ent.name === 'node_modules' || ent.name === '.git') continue;
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      out.push({ name: ent.name, path: full, type: 'dir' });
      if (curDepth + 1 < maxDepth) {
        const sub = await listDirRecursive(full, maxDepth, curDepth + 1).catch(() => []);
        out.push(...sub);
      }
    } else {
      const st = await fsp.stat(full).catch(() => null);
      out.push({ name: ent.name, path: full, type: 'file', size: st ? st.size : 0 });
    }
    if (out.length >= 300) break;
  }
  return out;
}

async function searchInFiles(dirPath, query, maxHits = 60) {
  const hits = [];
  const qStr = String(query || '');
  const qLower = qStr.toLowerCase();
  let regex = null;
  if (qStr) {
    try {
      const m = qStr.match(/^\/(.+)\/([gimsuy]*)$/);
      regex = m ? new RegExp(m[1], m[2].replace('g', '')) : new RegExp(qStr, 'i');
    } catch (e) { regex = null; }
  }
  async function walk(cur, depth) {
    if (depth > 6 || hits.length >= maxHits) return;
    const entries = await fsp.readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (hits.length >= maxHits) break;
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'dist') continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else {
        const st = await fsp.stat(full).catch(() => null);
        if (!st || st.size > 1024 * 1024) continue;
        const txt = await fsp.readFile(full, 'utf8').catch(() => null);
        if (!txt) continue;
        const lines = txt.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const matched = regex ? regex.test(lines[i]) : lines[i].toLowerCase().includes(qLower);
          if (matched) {
            hits.push({ file: full, line: i + 1, text: lines[i].trim().slice(0, 160) });
            if (hits.length >= maxHits) break;
          }
        }
      }
    }
  }
  await walk(dirPath, 0);
  return hits;
}

async function handleToolInvoke(tool, args = {}) {
  switch (tool) {
    case 'read_file': {
      const p = resolveUserPath(args.path);
      const raw = await fsp.readFile(p, 'utf8');
      const lines = raw.split('\n');
      const start = Math.max(1, Number(args.startLine) || 1);
      const end = Math.min(lines.length, Number(args.endLine) || lines.length);
      return { ok: true, path: p, totalLines: lines.length, startLine: start, endLine: end, content: lines.slice(start - 1, end).join('\n') };
    }
    case 'write_file': {
      const p = resolveUserPath(args.path);
      const text = String(args.content ?? '');
      await fsp.mkdir(path.dirname(p), { recursive: true });
      await fsp.writeFile(p, text, 'utf8');
      const syntaxCheck = await quickSyntaxCheck(p, text);
      return { ok: true, path: p, bytes: Buffer.byteLength(text, 'utf8'), ...(syntaxCheck ? { syntaxCheck } : {}) };
    }
    case 'edit_file': {
      const p = resolveUserPath(args.path);
      const raw = await fsp.readFile(p, 'utf8');
      const oldText = String(args.oldText ?? '');
      const newText = String(args.newText ?? '');
      if (!oldText) return { ok: false, path: p, error: 'oldText must be non-empty' };

      let updated = null;
      let matchMode = 'exact';
      if (raw.includes(oldText)) {
        updated = raw.replace(oldText, newText);
      } else {
        const rawNorm = raw.replace(/\r\n/g, '\n');
        const oldNorm = oldText.replace(/\r\n/g, '\n');
        if (rawNorm.includes(oldNorm)) {
          updated = rawNorm.replace(oldNorm, newText.replace(/\r\n/g, '\n'));
          matchMode = 'crlf_normalized';
        } else {
          // Line-trimmed block match fallback
          const rawLines = rawNorm.split('\n');
          const oldLines = oldNorm.split('\n').map(l => l.trim());
          while (oldLines.length && !oldLines[0]) oldLines.shift();
          while (oldLines.length && !oldLines[oldLines.length - 1]) oldLines.pop();
          if (oldLines.length >= 1) {
            for (let i = 0; i <= rawLines.length - oldLines.length; i++) {
              let allMatch = true;
              for (let j = 0; j < oldLines.length; j++) {
                if (rawLines[i + j].trim() !== oldLines[j]) { allMatch = false; break; }
              }
              if (allMatch) {
                const before = rawLines.slice(0, i);
                const after = rawLines.slice(i + oldLines.length);
                updated = before.concat(newText.replace(/\r\n/g, '\n').split('\n'), after).join('\n');
                matchMode = 'whitespace_tolerant';
                break;
              }
            }
          }
        }
      }

      if (updated === null) {
        return { ok: false, path: p, error: 'Target oldText not found in file (even after newline/whitespace normalization). Call read_file to inspect exact lines.' };
      }
      await fsp.writeFile(p, updated, 'utf8');
      const syntaxCheck = await quickSyntaxCheck(p, updated);
      return { ok: true, path: p, matchMode, content: updated, ...(syntaxCheck ? { syntaxCheck } : {}) };
    }
    case 'create_dir': {
      const p = resolveUserPath(args.path);
      await fsp.mkdir(p, { recursive: true });
      return { ok: true, path: p };
    }
    case 'delete_path': {
      const p = resolveUserPath(args.path);
      await fsp.rm(p, { recursive: !!args.recursive, force: false });
      return { ok: true, path: p };
    }
    case 'list_dir': {
      const p = resolveUserPath(args.path || '.');
      const entries = await listDirRecursive(p, Number(args.maxDepth) || 2);
      return { ok: true, path: p, entries };
    }
    case 'scan_workspace_code': {
      const rootDir = resolveUserPath(args.path || '.');
      const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', '.cache', 'target', 'bin', 'obj']);
      const CODE_EXT = new Set([
        '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.html', '.htm', '.css', '.scss',
        '.json', '.md', '.txt', '.yaml', '.yml', '.sql', '.sh', '.ps1',
        '.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.cs', '.java', '.rs', '.go', '.lua', '.php', '.rb'
      ]);
      const CACHE_FILE = path.join(__dirname, '.wibecoder-symbols-cache.json');
      let diskCache = {};
      try {
        if (fs.existsSync(CACHE_FILE)) {
          diskCache = JSON.parse(await fsp.readFile(CACHE_FILE, 'utf8')) || {};
        }
      } catch (e) { diskCache = {}; }

      // Lazy Tree-sitter WASM AST engine (falls back cleanly to regex if not installed)
      if (!global.__wibeTreeSitter) {
        global.__wibeTreeSitter = {
          ready: false,
          failed: false,
          Parser: null,
          wasmDir: '',
          parsers: new Map(),
          initPromise: null,
          EXT_TO_LANG: {
            js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
            ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
            py: 'python', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp',
            cs: 'c_sharp', java: 'java', rs: 'rust', go: 'go', lua: 'lua', php: 'php',
            rb: 'ruby', html: 'html', htm: 'html', css: 'css', scss: 'css'
          },
          async ensureInit() {
            if (this.ready) return true;
            if (this.failed) return false;
            if (!this.initPromise) {
              this.initPromise = (async () => {
                try {
                  const Parser = require('web-tree-sitter');
                  await Parser.init();
                  const wasmDir = path.join(path.dirname(require.resolve('tree-sitter-wasms/package.json')), 'out');
                  this.Parser = Parser;
                  this.wasmDir = wasmDir;
                  this.ready = true;
                  return true;
                } catch (e) {
                  this.failed = true;
                  return false;
                }
              })();
            }
            return this.initPromise;
          },
          async getParserForExt(ext) {
            const langName = this.EXT_TO_LANG[ext];
            if (!langName) return null;
            if (!(await this.ensureInit())) return null;
            if (this.parsers.has(langName)) return this.parsers.get(langName);
            try {
              const wasmPath = path.join(this.wasmDir, `tree-sitter-${langName}.wasm`);
              if (!fs.existsSync(wasmPath)) { this.parsers.set(langName, null); return null; }
              const Lang = await this.Parser.Language.load(wasmPath);
              const p = new this.Parser();
              p.setLanguage(Lang);
              this.parsers.set(langName, p);
              return p;
            } catch (e) {
              this.parsers.set(langName, null);
              return null;
            }
          }
        };
      }

      const TS_DEF_CLASS = new Set([
        'class_declaration', 'class_definition', 'class_specifier', 'struct_specifier',
        'struct_item', 'enum_specifier', 'enum_item', 'interface_declaration',
        'type_alias_declaration', 'trait_item', 'impl_item', 'type_declaration'
      ]);
      const TS_DEF_FN = new Set([
        'function_declaration', 'function_definition', 'method_definition', 'method_declaration',
        'function_item', 'function_signature_item', 'func_literal'
      ]);
      const TS_IMPORT_NODES = new Set([
        'import_statement', 'import_from_statement', 'import_declaration',
        'preproc_include', 'use_declaration', 'using_directive'
      ]);
      const TS_IDENT_NODES = new Set([
        'identifier', 'type_identifier', 'property_identifier', 'field_identifier'
      ]);

      function extractSymbolsRegex(relPath, content) {
        const ext = (relPath.split('.').pop() || '').toLowerCase();
        const lines = String(content || '').split('\n');
        const defs = [];
        const imports = [];
        const identifiers = new Set();
        const addDef = (lineNum, sig, kind, weight = 1) => {
          const clean = sig.trim().replace(/\s+/g, ' ');
          if (clean && clean.length <= 160) defs.push({ line: lineNum, sig: clean, kind, weight });
        };
        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
          if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext)) {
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
          } else if (['c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'cs', 'java', 'rs', 'go', 'lua', 'php'].includes(ext)) {
            let m;
            if ((m = trimmed.match(/^(?:public|private|protected|internal|static|virtual|override|async|pub|export|local)?\s*(?:class|struct|enum|interface|trait|impl)\s+([A-Za-z_][\w:<>]*)/))) {
              addDef(i + 1, trimmed.slice(0, 100), 'class', 4);
            } else if ((m = trimmed.match(/^(?:pub\s+)?(?:async\s+)?(?:fn|func|function)\s+([A-Za-z_][\w.:]*)\s*\(([^)]*)\)/))) {
              addDef(i + 1, `${m[1]}(${m[2].slice(0, 60)})`, 'fn', 3);
            } else if ((m = trimmed.match(/^(?:[A-Za-z_][\w:<>*&\s]{1,40})\s+([A-Za-z_][\w:]*)\s*\(([^;]{0,60})\)\s*(?:\{|$)/)) && !/^(?:if|for|while|switch|catch|return)\b/.test(trimmed)) {
              addDef(i + 1, `${m[1]}(${m[2].slice(0, 60)})`, 'fn', 2.5);
            } else if ((m = trimmed.match(/^#include\s+[<"]([^>"]+)[>"]/)) || (m = trimmed.match(/^(?:using|use)\s+([^;]+);/))) {
              imports.push(m[1]);
            }
          } else if (ext === 'html' || ext === 'htm') {
            for (const im of trimmed.matchAll(/id=["']([^"']+)["']/g)) addDef(i + 1, `#${im[1]}`, 'dom', 1.5);
            let sm;
            if ((sm = trimmed.match(/<script[^>]+src=["']([^"']+)["']/i)) || (sm = trimmed.match(/<link[^>]+href=["']([^"']+)["']/i))) imports.push(sm[1]);
          } else if (ext === 'css' || ext === 'scss') {
            let m;
            if ((m = trimmed.match(/^(--[A-Za-z0-9_-]+)\s*:/))) addDef(i + 1, m[1], 'var', 1.5);
            else if ((m = trimmed.match(/^([.#][A-Za-z0-9_-]+(?:\s*,\s*[.#][A-Za-z0-9_-]+)*)\s*\{/))) addDef(i + 1, m[1].slice(0, 80), 'css', 1.2);
          } else if (ext === 'json' && relPath.endsWith('package.json')) {
            try {
              const pkg = JSON.parse(content);
              if (pkg.name) addDef(1, `package: ${pkg.name}`, 'meta', 3);
              if (pkg.dependencies) addDef(1, `deps: ${Object.keys(pkg.dependencies).slice(0, 12).join(', ')}`, 'dep', 2);
              if (pkg.scripts) addDef(1, `scripts: ${Object.keys(pkg.scripts).join(', ')}`, 'meta', 2);
            } catch (e) {}
            break;
          }
          const tokens = trimmed.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g);
          if (tokens) {
            for (let t = 0; t < tokens.length && identifiers.size < 250; t++) identifiers.add(tokens[t]);
          }
        }
        return { path: relPath, defs, imports, identifiers: Array.from(identifiers), lineCount: lines.length, parser: 'regex' };
      }

      async function extractSymbolsNode(relPath, content) {
        const ext = (relPath.split('.').pop() || '').toLowerCase();
        const parser = await global.__wibeTreeSitter.getParserForExt(ext);
        if (!parser) return extractSymbolsRegex(relPath, content);

        const text = String(content || '');
        const lines = text.split('\n');
        const defs = [];
        const imports = [];
        const identifiers = new Set();
        let tree = null;
        try {
          tree = parser.parse(text);
          const cursor = tree.walk();
          let reachedRoot = false;
          while (!reachedRoot) {
            const node = cursor.currentNode;
            const nType = node.type;
            const row = node.startPosition.row;

            if (TS_DEF_CLASS.has(nType)) {
              const sigLine = (lines[row] || '').trim().replace(/\{.*$/, '').replace(/\s+/g, ' ').slice(0, 140);
              if (sigLine) defs.push({ line: row + 1, sig: sigLine, kind: 'class', weight: 4 });
            } else if (TS_DEF_FN.has(nType)) {
              const sigLine = (lines[row] || '').trim().replace(/\{.*$/, '').replace(/\s+/g, ' ').slice(0, 140);
              if (sigLine) defs.push({ line: row + 1, sig: sigLine, kind: 'fn', weight: 3 });
            } else if ((nType === 'lexical_declaration' || nType === 'variable_declaration') && node.parent && node.parent.type === 'program') {
              const sigLine = (lines[row] || '').trim().replace(/\s+/g, ' ');
              if (/^(?:export\s+)?const\s+[A-Z][A-Z0-9_]{2,}/.test(sigLine) || /=>/.test(sigLine)) {
                defs.push({ line: row + 1, sig: sigLine.slice(0, 120), kind: /=>/.test(sigLine) ? 'fn' : 'const', weight: 2.5 });
              }
            } else if (TS_IMPORT_NODES.has(nType)) {
              const rawImp = (lines[row] || '').trim();
              const m = rawImp.match(/['"<]([^'">]+)['">]/) || rawImp.match(/(?:import|use|using)\s+([^;]+)/);
              if (m && m[1]) imports.push(m[1].trim());
            } else if (TS_IDENT_NODES.has(nType) && identifiers.size < 250) {
              const idText = text.slice(node.startIndex, node.endIndex);
              if (idText.length >= 3 && idText.length <= 64) identifiers.add(idText);
            }

            if (cursor.gotoFirstChild()) continue;
            if (cursor.gotoNextSibling()) continue;
            while (true) {
              if (!cursor.gotoParent()) { reachedRoot = true; break; }
              if (cursor.gotoNextSibling()) break;
            }
          }
          return { path: relPath, defs, imports, identifiers: Array.from(identifiers), lineCount: lines.length, parser: 'tree-sitter' };
        } catch (e) {
          return extractSymbolsRegex(relPath, content);
        } finally {
          if (tree) try { tree.delete(); } catch (e) {}
        }
      }

      const symbolsMap = {};
      const nextCache = {};
      let totalBytes = 0;
      let count = 0;
      let cacheHits = 0;
      let treeSitterFiles = 0;
      let cacheDirty = false;
      const CACHE_VERSION = 2;

      async function walkScan(dir) {
        if (count >= 5000) return;
        const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const ent of entries) {
          if (count >= 5000) break;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            if (!IGNORE_DIRS.has(ent.name)) await walkScan(full);
          } else if (ent.isFile()) {
            const ext = path.extname(ent.name).toLowerCase();
            if (!CODE_EXT.has(ext)) continue;
            const st = await fsp.stat(full).catch(() => null);
            if (!st || st.size === 0 || st.size > 1024 * 1024) continue;
            const rel = path.relative(rootDir, full).replace(/\\/g, '/');
            const cached = diskCache[rel];
            if (cached && cached.v === CACHE_VERSION && cached.mtimeMs === st.mtimeMs && cached.size === st.size && cached.sym) {
              symbolsMap[rel] = cached.sym;
              nextCache[rel] = cached;
              cacheHits++;
              if (cached.sym.parser === 'tree-sitter') treeSitterFiles++;
            } else {
              const txt = await fsp.readFile(full, 'utf8').catch(() => null);
              if (txt === null) continue;
              const sym = await extractSymbolsNode(rel, txt);
              symbolsMap[rel] = sym;
              nextCache[rel] = { v: CACHE_VERSION, mtimeMs: st.mtimeMs, size: st.size, sym };
              cacheDirty = true;
              if (sym.parser === 'tree-sitter') treeSitterFiles++;
            }
            totalBytes += st.size;
            count++;
          }
        }
      }
      await walkScan(rootDir);
      if (cacheDirty || Object.keys(diskCache).length !== Object.keys(nextCache).length) {
        fsp.writeFile(CACHE_FILE, JSON.stringify(nextCache), 'utf8').catch(() => {});
      }

      // Start background fs.watch for external edits (debounced)
      if (!global.__wibecoderWatchers) global.__wibecoderWatchers = new Map();
      global.__wibecoderLiveCache = nextCache;
      if (!global.__wibecoderWatchers.has(rootDir)) {
        try {
          const pendingFiles = new Set();
          let flushTimer = null;
          const flushChanges = async () => {
            const batch = Array.from(pendingFiles);
            pendingFiles.clear();
            const live = global.__wibecoderLiveCache || {};
            let changed = false;
            for (const rel of batch) {
              const full = path.join(rootDir, rel);
              try {
                const st = await fsp.stat(full);
                if (st.isFile() && st.size > 0 && st.size <= 1024 * 1024) {
                  const txt = await fsp.readFile(full, 'utf8');
                  live[rel] = { v: CACHE_VERSION, mtimeMs: st.mtimeMs, size: st.size, sym: await extractSymbolsNode(rel, txt) };
                  changed = true;
                }
              } catch (e) {
                if (live[rel]) { delete live[rel]; changed = true; }
              }
            }
            if (changed) {
              global.__wibecoderLiveCache = live;
              fsp.writeFile(CACHE_FILE, JSON.stringify(live), 'utf8').catch(() => {});
            }
          };
          const watcher = fs.watch(rootDir, { recursive: true }, (_ev, filename) => {
            if (!filename) return;
            const rel = String(filename).replace(/\\/g, '/');
            const parts = rel.split('/');
            if (parts.some(p => IGNORE_DIRS.has(p))) return;
            const ext = path.extname(rel).toLowerCase();
            if (!CODE_EXT.has(ext)) return;
            pendingFiles.add(rel);
            clearTimeout(flushTimer);
            flushTimer = setTimeout(flushChanges, 500);
          });
          watcher.on('error', () => {});
          global.__wibecoderWatchers.set(rootDir, watcher);
        } catch (e) {}
      }

      return { ok: true, root: rootDir, count, totalBytes, cacheHits, treeSitterFiles, symbolsMap, watching: global.__wibecoderWatchers.has(rootDir) };
    }
    case 'search_files': {
      const p = resolveUserPath(args.path || '.');
      const hits = await searchInFiles(p, args.query);
      return { ok: true, path: p, hits };
    }
    case 'execute_command': {
      return await runCommand(String(args.command || ''), args.cwd, args.timeoutMs);
    }
    case 'code_interpreter': {
      const code = String(args.code || '');
      if (!code.trim()) return { ok: false, error: 'No Python code provided' };
      const tmpPy = path.join(os.tmpdir(), `wibecoder_ci_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.py`);
      await fsp.writeFile(tmpPy, code, 'utf8');
      const runPy = (bin, binArgs) => new Promise((resolve) => {
        const workdir = args.cwd ? resolveUserPath(args.cwd) : WORKSPACE_DIR;
        let stdout = '', stderr = '', finished = false;
        const child = spawn(bin, binArgs, { cwd: workdir, windowsHide: true });
        const timer = setTimeout(() => {
          if (!finished) { finished = true; try { child.kill('SIGTERM'); } catch (e) {} resolve({ ok: false, exitCode: -1, timedOut: true, stdout, stderr: stderr + '\n[Timed out]' }); }
        }, Math.min(300000, Math.max(1000, Number(args.timeoutMs) || 30000)));
        child.stdout.on('data', d => { if (stdout.length < 256000) stdout += d.toString('utf8'); });
        child.stderr.on('data', d => { if (stderr.length < 256000) stderr += d.toString('utf8'); });
        child.on('error', err => { if (!finished) { finished = true; clearTimeout(timer); resolve({ ok: false, exitCode: -1, notFound: err.code === 'ENOENT', stdout, stderr: err.message }); } });
        child.on('close', exitCode => { if (!finished) { finished = true; clearTimeout(timer); resolve({ ok: exitCode === 0, exitCode, stdout, stderr }); } });
      });
      try {
        let res = await runPy('python', [tmpPy]);
        if (res.notFound || (!res.ok && /not recognized|not found|ENOENT/i.test(res.stderr || ''))) {
          res = await runPy('py', ['-3', tmpPy]);
        }
        if (res.notFound || (!res.ok && /not recognized|not found|ENOENT/i.test(res.stderr || ''))) {
          res = await runPy('python3', [tmpPy]);
        }
        return res;
      } finally {
        try { await fsp.unlink(tmpPy); } catch (e) {}
      }
    }
    case 'web_fetch':
    case 'web_extractor': {
      let urlList = [];
      if (Array.isArray(args.urls)) {
        urlList = args.urls;
      } else if (typeof args.urls === 'string' && args.urls.trim().startsWith('[')) {
        try { const p = JSON.parse(args.urls); if (Array.isArray(p)) urlList = p; } catch (e) {}
      } else if (typeof args.urls === 'string' && args.urls.trim()) {
        urlList = [args.urls.trim()];
      } else if (args.url) {
        urlList = [String(args.url)];
      }
      urlList = urlList.map(u => String(u || '').trim()).filter(Boolean).slice(0, 5);
      if (!urlList.length) return { ok: false, error: 'No URL provided' };

      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
      const perPageMax = Math.floor(24000 / urlList.length);
      const fetchOne = async (u) => {
        try {
          const r = await fetch(u, {
            headers: { 'User-Agent': ua, 'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7' },
            redirect: 'follow',
            signal: AbortSignal.timeout(15000)
          });
          const text = await r.text();
          const stripped = text
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          return { ok: r.ok, status: r.status, url: r.url || u, content: stripped.slice(0, perPageMax) };
        } catch (err) {
          return { ok: false, status: 0, url: u, error: err?.message || String(err), content: '' };
        }
      };

      const pages = await Promise.all(urlList.map(fetchOne));
      if (urlList.length === 1 && !Array.isArray(args.urls)) {
        return pages[0];
      }
      return {
        ok: pages.some(p => p.ok),
        goal: args.goal ? String(args.goal) : '',
        pages
      };
    }
    case 'web_search': {
      return { ok: false, error: 'Local Bing/DDG scraper removed; web_search runs via Tavily or Gemini Search.' };
    }
    case 'analyze_image':
    case 'capture_screenshot': {
      return await captureWindowsScreenshot(args.region || null);
    }
    case 'computer_use': {
      return await executeComputerUseWin(Array.isArray(args.actions) ? args.actions : []);
    }
    case 'open_folder': {
      const p = resolveUserPath(args.path || '.');
      if (process.platform === 'win32') {
        const exists = fs.existsSync(p);
        const isFile = exists && fs.statSync(p).isFile();
        if (isFile) {
          spawn('explorer.exe', [`/select,${p}`], { detached: true, windowsHide: false, stdio: 'ignore' }).unref();
        } else {
          const dir = exists ? p : (fs.existsSync(path.dirname(p)) ? path.dirname(p) : WORKSPACE_DIR);
          spawn('explorer.exe', [dir], { detached: true, windowsHide: false, stdio: 'ignore' }).unref();
        }
        return { ok: true, path: p };
      }
      return { ok: false, error: 'open_folder is only supported on Windows', path: p };
    }
    case 'bundle_wibecoder': {
      const wsCandidate = path.join(WORKSPACE_DIR, 'Wibecoder');
      const rootDir = fs.existsSync(wsCandidate) ? wsCandidate : path.resolve(__dirname, '..');
      const IGNORE_DIRS = new Set(['pc-bridge', '.git', 'node_modules', '.vscode', 'dist', 'build']);
      const BIN_EXT = new Set(['.exe', '.dll', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.zip', '.tar', '.gz', '.pdf', '.woff', '.woff2', '.mp3', '.mp4', '.bin']);
      const files = [];
      async function walkBundle(dir) {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const ent of entries) {
          if (ent.name === '.bridge-token') continue;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            if (!IGNORE_DIRS.has(ent.name)) await walkBundle(full);
          } else if (ent.isFile()) {
            const ext = path.extname(ent.name).toLowerCase();
            if (BIN_EXT.has(ext)) continue;
            const st = await fsp.stat(full);
            if (st.size > 1024 * 1024) continue;
            const content = await fsp.readFile(full, 'utf8');
            files.push({ name: path.relative(rootDir, full).replace(/\\/g, '/'), content });
          }
        }
      }
      await walkBundle(rootDir);
      return { ok: true, root: rootDir, files };
    }
    case 'read_files_batch': {
      const paths = Array.isArray(args.paths) ? args.paths.slice(0, 150) : [];
      const files = {};
      for (const rel of paths) {
        try {
          const p = resolveUserPath(rel);
          const st = await fsp.stat(p);
          if (st.isFile() && st.size <= 512 * 1024) {
            files[String(rel)] = await fsp.readFile(p, 'utf8');
          }
        } catch (e) {}
      }
      return { ok: true, count: Object.keys(files).length, files };
    }
    default:
      return { ok: false, error: `Unknown tool: ${tool}` };
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  if (origin && !isAllowedOrigin(origin)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
  }
  setCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, platform: process.platform, pid: process.pid, version: '1.0.0' });
  }

  if (req.url === '/token' && req.method === 'GET') {
    if (origin && !origin.startsWith('chrome-extension://')) {
      return sendJson(res, 403, { ok: false, error: 'Token endpoint is only available to the browser extension' });
    }
    return sendJson(res, 200, { ok: true, token: AUTH_TOKEN });
  }

  if (req.url === '/invoke' && req.method === 'POST') {
    const token = req.headers['x-bridge-token'] || '';
    if (token !== AUTH_TOKEN) {
      return sendJson(res, 401, { ok: false, error: 'Invalid or missing X-Bridge-Token' });
    }
    try {
      const body = await readJsonBody(req);
      const result = await handleToolInvoke(body.tool, body.args || {});
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`Wibecoder PC Bridge listening on http://${HOST}:${PORT}`);
  console.log(`Platform: ${process.platform}`);
  console.log(`Auth Token: ${AUTH_TOKEN}`);
});
