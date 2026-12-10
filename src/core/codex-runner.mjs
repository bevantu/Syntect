import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { UsageError } from './config.mjs';

export const desktopCodex = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
const tailLimit = 64 * 1024;

export function executable(file) {
  if (!file) return null;
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

export function findProgram(name, env, cwd) {
  const extensions = process.platform === 'win32' ? ['', '.exe', '.com'] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    for (const ext of extensions) {
      const file = executable(path.resolve(cwd, dir, name + ext));
      if (file) return file;
    }
  }
  return null;
}

export function discoverCodex({ options, env, config, cwd }, desktop = desktopCodex) {
  const override = options['codex-bin'] || env.SYNTECT_CODEX_BIN || config.codexBin;
  if (override) {
    const selected = executable(path.resolve(cwd, override))
      || (!override.includes('/') && !override.includes('\\') && findProgram(override, env, cwd));
    if (!selected) throw new UsageError(`指定的 Codex 不存在或不可执行：${override}`);
    return selected;
  }
  return executable(desktop) || findProgram('codex', env, cwd);
}

export function codexEnvironment({ options, env, config }) {
  const override = options.proxy || env.SYNTECT_PROXY || config.proxy;
  const protocols = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
  const inherited = protocols.map(key => env[key] || env[key.toLowerCase()]);
  const fallback = override || inherited.find(Boolean);
  if (!fallback) return { ...env };

  const result = { ...env };
  for (const [index, key] of protocols.entries()) {
    result[key] = result[key.toLowerCase()] = override || inherited[index] || fallback;
  }
  result.NO_PROXY = result.no_proxy = 'localhost,127.0.0.1,::1,[::1]';
  return result;
}

// Show just the active endpoints. Proxy credentials and query strings stay in the child environment.
export function proxyEndpoints(env) {
  const result = {};
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) {
    if (!env[key]) continue;
    try {
      const url = new URL(env[key]);
      result[key] = url.host ? `${url.protocol}//${url.host}` : '已配置';
    } catch {
      result[key] = '已配置';
    }
  }
  return result;
}

export function probe(file, args, cwd, env) {
  const result = spawnSync(file, args, { cwd, env, encoding: 'utf8', timeout: 3000, windowsHide: true });
  return { ok: result.status === 0, stdout: result.stdout?.trim(), stderr: result.stderr?.trim() };
}

export function codexVersion(file, cwd, env) {
  const { ok, stdout, stderr } = probe(file, ['--version'], cwd, env);
  const match = ok && (stdout || stderr || '').match(/\b(\d+)\.(\d+)\.(\d+)(?:-[\w.-]+)?(?:\+[\w.-]+)?/);
  const version = match ? match[0] : null;
  const outdated = match ? Number(match[1]) === 0 && Number(match[2]) < 166 : null;
  if (outdated) {
    process.stderr.write(`警告：Codex ${version} 低于建议版本 0.166.0；请升级或用 --codex-bin 指向 ${desktopCodex}\n`);
  }
  return { version, outdated };
}

function tokenCounts(usage) {
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  return { input, cachedInput: count(usage.cached_input_tokens), output, total: count(usage.total_tokens ?? (input + output)) };
}

function messageText(item) {
  if (!item) return '';
  if (item.type === 'agent_message') return item.text || item.message || '';
  if (item.role !== 'assistant') return '';
  if (typeof item.content === 'string') return item.content;
  return Array.isArray(item.content)
    ? item.content.filter(block => ['text', 'output_text'].includes(block.type)).map(block => block.text).join('\n')
    : item.text || '';
}

// Consume JSONL one line at a time so command/tool transcripts never accumulate in memory.
class EventReader {
  message = '';
  diagnostic = '';
  plain = '';
  tokens = tokenCounts({});
  completed = tokenCounts({});
  seenUsage = false;

  line(line) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      this.plain = (this.plain + line + '\n').slice(-tailLimit);
      return;
    }
    if (!event || typeof event !== 'object') return;
    const payload = event.payload ?? event.msg ?? event;
    const item = event.item ?? payload;
    if (event.type !== 'item.started') {
      this.message = messageText(item) || this.message;
    }
    if (event.type === 'error' || event.type === 'turn.failed') {
      this.diagnostic = event.error?.message || event.message || this.diagnostic;
    }
    // turn.completed counts cover individual turns. info.total_token_usage is cumulative.
    const cumulative = payload.info?.total_token_usage;
    const usage = cumulative ?? payload.usage ?? event.usage;
    if (!usage || typeof usage !== 'object') return;
    const counts = tokenCounts(usage);
    if (event.type === 'turn.completed' && !cumulative) {
      for (const key of Object.keys(counts)) this.completed[key] += counts[key];
      this.tokens = { ...this.completed };
    } else {
      this.tokens = counts;
    }
    this.seenUsage = true;
  }

  result(stderr) {
    const plain = this.plain.trim();
    const report = /tokens used\s*\n\s*([\d,]+)/gi;
    const match = Array.from((plain + '\n' + stderr).matchAll(report)).at(-1);
    if (!this.seenUsage && match) this.tokens.total = Number(match[1].replaceAll(',', ''));
    return { message: this.message, plain, tokens: this.tokens, stderr: [this.diagnostic, stderr].filter(Boolean).join('\n').trim() };
  }
}

export function codexArgs(task, lastMessageFile) {
  const args = ['exec', '--json', '--sandbox', task.sandbox, '--model', task.model,
    '-c', `model_reasoning_effort=${task.effort}`, '-c', 'approval_policy="never"'];
  if (task.ephemeral) args.push('--ephemeral');
  if (task.schema) args.push('--output-schema', task.schema);
  if (task.worktree) args.push('--worktree');
  return [...args, '-o', lastMessageFile, '-'];
}

function worktrees(cwd, env) {
  const result = spawnSync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('无法列出 Git 工作树。请在 Git 仓库内使用 --worktree。');
  return result.stdout.split('\0').filter(field => field.startsWith('worktree ')).map(field => field.slice(9));
}

function projectInWorktree(cwd, worktree, env) {
  const prefix = spawnSync('git', ['rev-parse', '--show-prefix'], { cwd, env, encoding: 'utf8' });
  if (prefix.status !== 0) return null;
  const directory = path.resolve(worktree, prefix.stdout.replace(/\r?\n$/, ''));
  return statSync(directory, { throwIfNoEntry: false })?.isDirectory() ? directory : null;
}

export async function runCodex(ctx, task) {
  const binary = discoverCodex(ctx);
  if (!binary) throw new Error('未找到 Codex，请安装 Codex CLI 或设置 --codex-bin。');
  const env = codexEnvironment(ctx);
  codexVersion(binary, ctx.cwd, env);
  const before = task.worktree ? worktrees(ctx.cwd, env) : [];
  const dir = mkdtempSync(path.join(tmpdir(), 'syntect-codex-'));
  const lastMessage = path.join(dir, 'last-message.txt');

  try {
    const child = spawn(binary, codexArgs(task, lastMessage), { cwd: ctx.cwd, env, windowsHide: true });
    const reader = new EventReader();
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-tailLimit); });
    // A failing or legacy CLI can exit before consuming the entire prompt.
    let inputError;
    child.stdin.on('error', error => { inputError = error; });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => reader.line(line));
    const close = once(child, 'close');
    child.stdin.end(task.prompt);
    const [code, signal] = await close;
    const result = reader.result(stderr);
    if (!result.message) {
      try {
        result.message = readFileSync(lastMessage, 'utf8').trim();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    result.message ||= result.plain;
    result.exitCode = code ?? 1;
    if (inputError && result.exitCode === 0) {
      result.exitCode = 1;
      result.stderr += `\nCodex 未完整读取任务内容：${inputError.message}`;
    }
    if (signal) result.stderr += `\nCodex 因信号 ${signal} 终止。`;
    result.workingDirectory = ctx.cwd;
    if (task.worktree) {
      const added = worktrees(ctx.cwd, env).filter(dir => !before.includes(dir));
      result.workingDirectory = added.length === 1 ? projectInWorktree(ctx.cwd, added[0], env) : null;
      if (!result.workingDirectory) result.stderr += '\n未能唯一确定新工作树中的项目目录，无法核对改动。';
    }
    const { plain, ...output } = result;
    return output;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
