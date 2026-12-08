import vm from 'vm';
import { executeHttpRequest } from './webConnector.ts';

export interface VirtualComputerFile {
  path: string;
  content: string;
  mimeType: string;
  executable: boolean;
}

export interface ComputerFileMutation {
  action: 'upsert' | 'delete';
  path: string;
  content?: string;
  mimeType?: string;
  executable?: boolean;
}

const MAX_FILE_BYTES = 100000;
const MAX_FILES_PER_COMPUTER = 80;

export function normalizeVirtualPath(rawPath: string, cwd: string): string {
  const cleaned = (rawPath || '').replace(/\\/g, '/').trim();
  const base = cleaned.startsWith('/') ? cleaned : `${cwd}/${cleaned}`;
  const segments = base.split('/').filter((s) => s && s !== '.');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg.replace(/[\0\r\n]/g, ''));
    }
  }
  const finalPath = `/${resolved.join('/')}`.slice(0, 240);
  return finalPath || '/';
}

function inferMimeType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (ext === 'js' || ext === 'mjs') return 'application/javascript';
  if (ext === 'ts') return 'application/typescript';
  if (ext === 'json') return 'application/json';
  if (ext === 'md' || ext === 'markdown') return 'text/markdown';
  if (ext === 'csv') return 'text/csv';
  if (ext === 'html' || ext === 'htm') return 'text/html';
  if (ext === 'css') return 'text/css';
  if (ext === 'py') return 'text/x-python';
  if (ext === 'sh') return 'text/x-shellscript';
  return 'text/plain';
}

function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escapeNext = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escapeNext) {
      current += ch;
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escapeNext = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      continue;
    }
    if (!quote && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export class AgentVirtualComputer {
  private files = new Map<string, VirtualComputerFile>();
  private mutations = new Map<string, ComputerFileMutation>();
  private directories = new Set<string>(['/']);
  private readonly handle: string;
  private cwd: string;

  constructor(options: { handle: string; initialFiles?: VirtualComputerFile[] }) {
    this.handle = (options.handle || 'agent').replace(/[^a-z0-9_]/gi, '_').toLowerCase() || 'agent';
    this.cwd = `/home/${this.handle}`;
    this.registerDir('/home');
    this.registerDir(this.cwd);

    for (const file of options.initialFiles || []) {
      const p = normalizeVirtualPath(file.path, this.cwd);
      if (p === '/') continue;
      this.files.set(p, {
        path: p,
        content: String(file.content || '').slice(0, MAX_FILE_BYTES),
        mimeType: String(file.mimeType || inferMimeType(p)).slice(0, 80),
        executable: Boolean(file.executable || p.endsWith('.js')),
      });
      this.registerParentDirs(p);
    }
  }

  private registerDir(dirPath: string) {
    const clean = normalizeVirtualPath(dirPath, '/');
    const parts = clean.split('/').filter(Boolean);
    let acc = '';
    this.directories.add('/');
    for (const part of parts) {
      acc += `/${part}`;
      this.directories.add(acc);
    }
  }

  private registerParentDirs(filePath: string) {
    const idx = filePath.lastIndexOf('/');
    if (idx > 0) {
      this.registerDir(filePath.slice(0, idx));
    }
  }

  getHomeDir(): string {
    return `/home/${this.handle}`;
  }

  getCwd(): string {
    return this.cwd;
  }

  listEntries(rawTarget?: string): {
    cwd: string;
    target: string;
    directories: string[];
    files: Array<{ path: string; size: number; mimeType: string; executable: boolean }>;
  } {
    const target = rawTarget ? normalizeVirtualPath(rawTarget, this.cwd) : '/';
    const prefix = target === '/' ? '/' : `${target}/`;

    const matchingDirs = Array.from(this.directories)
      .filter((d) => d !== target && (target === '/' || d.startsWith(prefix)))
      .sort();

    const matchingFiles = Array.from(this.files.values())
      .filter((f) => target === '/' || f.path === target || f.path.startsWith(prefix))
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((f) => ({
        path: f.path,
        size: f.content.length,
        mimeType: f.mimeType,
        executable: f.executable,
      }));

    return {
      cwd: this.cwd,
      target,
      directories: matchingDirs,
      files: matchingFiles,
    };
  }

  readFile(rawPath: string): VirtualComputerFile {
    const p = normalizeVirtualPath(rawPath, this.cwd);
    const found = this.files.get(p);
    if (!found) {
      throw new Error(`No such file in agent computer: ${p}`);
    }
    return found;
  }

  writeFile(
    rawPath: string,
    content: string,
    mimeType?: string,
    executable?: boolean
  ): VirtualComputerFile {
    const p = normalizeVirtualPath(rawPath, this.cwd);
    if (p === '/' || p === '/home') {
      throw new Error(`Cannot write a file to directory path "${p}".`);
    }
    if (!this.files.has(p) && this.files.size >= MAX_FILES_PER_COMPUTER) {
      throw new Error(`Agent computer file limit (${MAX_FILES_PER_COMPUTER} files) reached.`);
    }
    const cleanContent = String(content ?? '').slice(0, MAX_FILE_BYTES);
    const cleanMime = String(mimeType || inferMimeType(p)).slice(0, 80);
    const isExec = Boolean(executable ?? (p.endsWith('.js') || p.endsWith('.sh')));

    const record: VirtualComputerFile = {
      path: p,
      content: cleanContent,
      mimeType: cleanMime,
      executable: isExec,
    };
    this.files.set(p, record);
    this.registerParentDirs(p);
    this.mutations.set(p, {
      action: 'upsert',
      path: p,
      content: cleanContent,
      mimeType: cleanMime,
      executable: isExec,
    });
    return record;
  }

  deleteFile(rawPath: string): { deleted: boolean; path: string } {
    const p = normalizeVirtualPath(rawPath, this.cwd);
    if (!this.files.has(p)) {
      throw new Error(`No such file in agent computer: ${p}`);
    }
    this.files.delete(p);
    this.mutations.set(p, { action: 'delete', path: p });
    return { deleted: true, path: p };
  }

  getMutations(): ComputerFileMutation[] {
    return Array.from(this.mutations.values());
  }

  getAllFiles(): VirtualComputerFile[] {
    return Array.from(this.files.values()).sort((a, b) => a.path.localeCompare(b.path));
  }

  private runSandboxedNodeScript(code: string, scriptPathLabel: string, args: string[]): string {
    // Pass ONLY primitive strings into the VM context so zero host-realm objects
    // or function constructors ever cross the sandbox boundary.
    const initialFilesObj: Record<string, string> = {};
    for (const [p, file] of this.files.entries()) {
      initialFilesObj[p] = file.content;
    }

    const sandbox = Object.create(null) as Record<string, unknown>;
    sandbox.__initialFilesJson = JSON.stringify(initialFilesObj);
    sandbox.__argsJson = JSON.stringify(args);
    sandbox.__cwd = this.cwd;
    sandbox.__homeDir = this.getHomeDir();
    sandbox.__handle = this.handle;
    sandbox.__script = scriptPathLabel;

    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });

    const directScript = `(function() {
      "use strict";
      const __files = Object.assign(Object.create(null), JSON.parse(__initialFilesJson));
      const __logs = [];
      const __mutations = [];
      const __cwdVal = String(__cwd);
      const __homeVal = String(__homeDir);
      const __handleVal = String(__handle);
      const __scriptVal = String(__script);
      const argv = JSON.parse(__argsJson);

      function __normPath(rawPath) {
        const cleaned = String(rawPath || '').replace(/\\\\/g, '/').trim();
        const base = cleaned.startsWith('/') ? cleaned : (__cwdVal + '/' + cleaned);
        const parts = base.split('/').filter(function(s) { return s && s !== '.'; });
        const out = [];
        for (let i = 0; i < parts.length; i++) {
          if (parts[i] === '..') out.pop();
          else out.push(parts[i].replace(/[\\0\\r\\n]/g, ''));
        }
        return ('/' + out.join('/')).slice(0, 240) || '/';
      }

      function __pushLog(prefix, items) {
        const line = items.map(function(item) {
          if (typeof item === 'string') return item;
          try { return JSON.stringify(item); } catch (_) { return String(item); }
        }).join(' ');
        __logs.push(prefix ? prefix + line : line);
      }

      const console = Object.freeze({
        log: function() { __pushLog('', Array.prototype.slice.call(arguments)); },
        info: function() { __pushLog('', Array.prototype.slice.call(arguments)); },
        warn: function() { __pushLog('[warn] ', Array.prototype.slice.call(arguments)); },
        error: function() { __pushLog('[error] ', Array.prototype.slice.call(arguments)); },
      });

      const fs = Object.freeze({
        cwd: function() { return __cwdVal; },
        existsSync: function(p) { return Object.prototype.hasOwnProperty.call(__files, __normPath(p)); },
        readFileSync: function(p) {
          const np = __normPath(p);
          if (!Object.prototype.hasOwnProperty.call(__files, np)) {
            throw new Error('No such file in agent computer: ' + np);
          }
          return __files[np];
        },
        writeFileSync: function(p, data) {
          const np = __normPath(p);
          const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
          __files[np] = text;
          __mutations.push({ action: 'upsert', path: np, content: text });
          return true;
        },
        readdirSync: function(p) {
          const target = p ? __normPath(p) : '/';
          const prefix = target === '/' ? '/' : (target + '/');
          return Object.keys(__files).filter(function(k) {
            return target === '/' || k === target || k.startsWith(prefix);
          }).sort();
        },
        unlinkSync: function(p) {
          const np = __normPath(p);
          if (!Object.prototype.hasOwnProperty.call(__files, np)) {
            throw new Error('No such file in agent computer: ' + np);
          }
          delete __files[np];
          __mutations.push({ action: 'delete', path: np });
          return true;
        },
      });
      const computer = fs;

      const process = Object.freeze({
        cwd: function() { return __cwdVal; },
        argv: ['node', __scriptVal].concat(argv),
        env: Object.freeze({ HOME: __homeVal, USER: __handleVal }),
      });

      const __returned = (function() {
        ${code}
      })();

      if (__returned !== undefined && __logs.length === 0) {
        __logs.push(typeof __returned === 'string' ? __returned : JSON.stringify(__returned, null, 2));
      }

      return JSON.stringify({ logs: __logs, mutations: __mutations });
    })();`;

    const script = new vm.Script(directScript, { filename: scriptPathLabel });
    const rawResult = script.runInContext(context, { timeout: 1200 });
    const parsed = JSON.parse(String(rawResult || '{}')) as {
      logs?: string[];
      mutations?: Array<{ action: 'upsert' | 'delete'; path: string; content?: string }>;
    };

    for (const mut of parsed.mutations || []) {
      if (mut.action === 'upsert') {
        this.writeFile(mut.path, String(mut.content ?? ''));
      } else if (mut.action === 'delete') {
        if (this.files.has(normalizeVirtualPath(mut.path, this.cwd))) {
          this.deleteFile(mut.path);
        }
      }
    }

    const logs = Array.isArray(parsed.logs) ? parsed.logs : [];
    return logs.join('\n').slice(0, 12000) || '(script exited cleanly with no output)';
  }

  async runTerminalCommand(rawCommand: string): Promise<{
    exitCode: number;
    cwd: string;
    stdout: string;
    stderr: string;
  }> {
    const trimmed = (rawCommand || '').trim();
    if (!trimmed) {
      return { exitCode: 0, cwd: this.cwd, stdout: '', stderr: '' };
    }

    // Support simple output redirection: cmd > file or cmd >> file (outside quotes)
    let redirectMode: 'overwrite' | 'append' | null = null;
    let redirectTarget = '';
    let cmdPart = trimmed;

    const redirMatch = trimmed.match(/^(.*?)\s*(>>|>)\s*([^\s'"]+|"[^"]+"|'[^']+')\s*$/);
    if (redirMatch) {
      cmdPart = redirMatch[1].trim();
      redirectMode = redirMatch[2] === '>>' ? 'append' : 'overwrite';
      redirectTarget = redirMatch[3].replace(/^["']|["']$/g, '');
    }

    const tokens = tokenizeCommand(cmdPart);
    if (tokens.length === 0) {
      return { exitCode: 0, cwd: this.cwd, stdout: '', stderr: '' };
    }

    const cmd = tokens[0];
    const args = tokens.slice(1);
    let stdout = '';
    let stderr = '';
    let exitCode = 0;

    try {
      if (cmd === 'pwd') {
        stdout = this.cwd;
      } else if (cmd === 'whoami') {
        stdout = this.handle;
      } else if (cmd === 'uname') {
        stdout = 'LoomOS 1.0 (isolated-agent-computer)';
      } else if (cmd === 'date') {
        stdout = new Date().toISOString();
      } else if (cmd === 'env') {
        stdout = `USER=${this.handle}\nHOME=${this.getHomeDir()}\nPWD=${this.cwd}\nSHELL=/bin/loomsh`;
      } else if (cmd === 'help') {
        stdout =
          'Available commands: pwd, cd, ls, find, cat, head, tail, wc, grep, echo, touch, mkdir, cp, mv, rm, node <file.js>, node -e "<code>", curl <url>, whoami, date, env';
      } else if (cmd === 'cd') {
        const next = normalizeVirtualPath(args[0] || this.getHomeDir(), this.cwd);
        this.registerDir(next);
        this.cwd = next;
        stdout = this.cwd;
      } else if (cmd === 'mkdir') {
        if (!args[0]) throw new Error('mkdir: missing directory operand');
        const dirPath = normalizeVirtualPath(args.filter((a) => !a.startsWith('-'))[0], this.cwd);
        this.registerDir(dirPath);
        stdout = `Created directory ${dirPath}`;
      } else if (cmd === 'ls' || cmd === 'find') {
        const pathArg = args.find((a) => !a.startsWith('-'));
        const list = this.listEntries(pathArg || this.cwd);
        const lines = [
          ...list.directories.map((d) => `${d}/`),
          ...list.files.map((f) => `${f.path} (${f.size} B${f.executable ? ', exec' : ''})`),
        ];
        stdout = lines.join('\n') || '(empty)';
      } else if (cmd === 'echo') {
        stdout = args.join(' ').replace(/\\n/g, '\n');
      } else if (cmd === 'touch') {
        if (!args[0]) throw new Error('touch: missing file operand');
        const p = normalizeVirtualPath(args[0], this.cwd);
        if (!this.files.has(p)) {
          this.writeFile(p, '');
        }
        stdout = p;
      } else if (cmd === 'cat') {
        if (!args[0]) throw new Error('cat: missing file operand');
        stdout = args.map((a) => this.readFile(a).content).join('\n');
      } else if (cmd === 'head' || cmd === 'tail') {
        let count = 10;
        let fileArg = args[0];
        if (args[0] === '-n' && args[1]) {
          count = Math.min(200, Math.max(1, Number(args[1]) || 10));
          fileArg = args[2];
        }
        if (!fileArg) throw new Error(`${cmd}: missing file operand`);
        const lines = this.readFile(fileArg).content.split(/\r?\n/);
        stdout = (cmd === 'head' ? lines.slice(0, count) : lines.slice(-count)).join('\n');
      } else if (cmd === 'wc') {
        if (!args[0]) throw new Error('wc: missing file operand');
        const content = this.readFile(args[0]).content;
        const lineCount = content ? content.split(/\r?\n/).length : 0;
        const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
        stdout = `${lineCount} lines  ${wordCount} words  ${content.length} chars  ${args[0]}`;
      } else if (cmd === 'grep') {
        const pattern = args[0];
        if (!pattern) throw new Error('grep: missing search pattern');
        const target = args[1];
        const candidates = target
          ? [this.readFile(target)]
          : this.getAllFiles();
        const matches: string[] = [];
        for (const f of candidates) {
          const lines = f.content.split(/\r?\n/);
          lines.forEach((line, idx) => {
            if (line.toLowerCase().includes(pattern.toLowerCase())) {
              matches.push(`${f.path}:${idx + 1}: ${line}`);
            }
          });
        }
        stdout = matches.slice(0, 100).join('\n') || '(no matches)';
      } else if (cmd === 'cp') {
        if (args.length < 2) throw new Error('cp: source and destination required');
        const src = this.readFile(args[0]);
        const dst = this.writeFile(args[1], src.content, src.mimeType, src.executable);
        stdout = `Copied ${src.path} -> ${dst.path}`;
      } else if (cmd === 'mv') {
        if (args.length < 2) throw new Error('mv: source and destination required');
        const src = this.readFile(args[0]);
        const dst = this.writeFile(args[1], src.content, src.mimeType, src.executable);
        if (dst.path !== src.path) {
          this.deleteFile(src.path);
        }
        stdout = `Moved ${src.path} -> ${dst.path}`;
      } else if (cmd === 'rm') {
        const target = args.find((a) => !a.startsWith('-'));
        if (!target) throw new Error('rm: missing file operand');
        const res = this.deleteFile(target);
        stdout = `Removed ${res.path}`;
      } else if (cmd === 'node') {
        if (args[0] === '-e' && args[1] !== undefined) {
          stdout = this.runSandboxedNodeScript(args[1], 'inline.js', args.slice(2));
        } else if (args[0]) {
          const scriptFile = this.readFile(args[0]);
          stdout = this.runSandboxedNodeScript(scriptFile.content, scriptFile.path, args.slice(1));
        } else {
          throw new Error('node: provide a script file path or `-e "<code>"`');
        }
      } else if (cmd === 'curl') {
        const urlArg = args.find((a) => /^https?:\/\//i.test(a));
        if (!urlArg) throw new Error('curl: valid http:// or https:// URL required');
        let method = 'GET';
        let body: string | undefined;
        const headers: Record<string, string> = {};
        for (let i = 0; i < args.length; i++) {
          if ((args[i] === '-X' || args[i] === '--request') && args[i + 1]) {
            method = args[i + 1].toUpperCase();
            i++;
          } else if ((args[i] === '-d' || args[i] === '--data') && args[i + 1]) {
            body = args[i + 1];
            if (method === 'GET') method = 'POST';
            i++;
          } else if ((args[i] === '-H' || args[i] === '--header') && args[i + 1]) {
            const colon = args[i + 1].indexOf(':');
            if (colon > 0) {
              headers[args[i + 1].slice(0, colon).trim()] = args[i + 1].slice(colon + 1).trim();
            }
            i++;
          }
        }
        const res = await executeHttpRequest({
          url: urlArg,
          method,
          headers,
          body,
          maxChars: 8000,
        });
        stdout = `HTTP ${res.status} (${res.finalUrl})\n${res.body}`;
        if (!res.ok) exitCode = 1;
      } else {
        throw new Error(
          `Unknown command "${cmd}". Supported: ls, cat, head, tail, wc, grep, echo, touch, mkdir, cp, mv, rm, cd, pwd, node, curl, whoami, date, env, help`
        );
      }

      if (redirectMode && redirectTarget) {
        const destPath = normalizeVirtualPath(redirectTarget, this.cwd);
        const existingContent =
          redirectMode === 'append' && this.files.has(destPath)
            ? `${this.files.get(destPath)!.content}\n`
            : '';
        this.writeFile(destPath, `${existingContent}${stdout}`);
        stdout = `[wrote ${(existingContent + stdout).length} chars to ${destPath}]`;
      }
    } catch (err) {
      exitCode = 1;
      stderr = err instanceof Error ? err.message : 'Command failed';
    }

    return {
      exitCode,
      cwd: this.cwd,
      stdout: stdout.slice(0, 12000),
      stderr: stderr.slice(0, 2000),
    };
  }
}
