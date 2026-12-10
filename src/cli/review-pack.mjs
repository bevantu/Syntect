import { spawn } from 'node:child_process';
import { lstatSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { readSpec, UsageError } from '../core/config.mjs';
import { git, gitBranch, gitOutput, gitStatus, isGitRepo, runShell } from '../core/git-utils.mjs';
import { recordRun } from '../core/telemetry.mjs';

const lockfiles = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json', 'bun.lock', 'Cargo.lock', 'poetry.lock', 'composer.lock', 'Gemfile.lock']);
const diffOptions = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];

function comparisons(cwd, base) {
  const head = git(cwd, ['rev-parse', '--verify', 'HEAD']);
  const comparisons = [];
  if (base !== undefined) {
    const commit = git(cwd, ['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]);
    if (commit.status !== 0) throw new UsageError(`找不到 Git 基准版本：${base}`);
    if (head.status !== 0) throw new UsageError('仓库尚无 HEAD，无法比较提交。');
    comparisons.push({ label: `${base}...HEAD`, ref: commit.stdout.trim() + '...HEAD' });
  }
  // Git recognizes its empty tree even before the first commit, in SHA-1 and SHA-256 repositories.
  const ref = head.status === 0 ? 'HEAD' : gitOutput(cwd, ['hash-object', '-t', 'tree', '--stdin']).trim();
  comparisons.push({ label: '工作区', ref });
  return comparisons;
}

// Stop reading a file as soon as the pack's remaining line budget is exhausted.
async function readDiff(cwd, args, limit, noIndex) {
  const child = spawn('git', ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.quotePath=false', 'diff', ...diffOptions, ...args], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
  let failure;
  child.on('error', error => { failure = error; });
  const ended = new Promise(done => child.on('close', done));
  const lines = [];
  let truncated = false;
  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (lines.length === limit) {
      truncated = true;
      child.kill();
      break;
    }
    lines.push(line);
  }
  const status = await ended;
  if (failure || (!truncated && status !== 0 && !(noIndex && status === 1))) {
    throw new Error(`无法读取 Git 差异：${failure?.message || stderr}`);
  }
  return { lines, truncated };
}

function fileStats(cwd, ref) {
  const raw = gitOutput(cwd, ['diff', ...diffOptions, '--relative', '--numstat', '-z', ref, '--', '.']);
  return raw.split('\0').filter(Boolean).map(row => {
    const [, added, removed, path] = /^([^\t]+)\t([^\t]+)\t([\s\S]*)$/.exec(row);
    return { path, added, removed, binary: added === '-' };
  });
}

function newFile(cwd, path) {
  // Embedded repositories and special files have no ordinary untracked text body.
  const entry = lstatSync(resolve(cwd, path));
  if (!entry.isFile() && !entry.isSymbolicLink()) return { path, skipped: '目录或特殊文件' };
  const args = ['--no-index', '--', '/dev/null', './' + path];
  const stat = git(cwd, ['diff', ...diffOptions, '--numstat', ...args]);
  if (stat.status !== 1 && stat.status !== 0) throw new Error(`无法读取新文件 ${path}：${stat.error?.message || stat.stderr}`);
  const [added = '0', removed = '0'] = stat.stdout.trimEnd().split('\t');
  return { path, added: added || '0', removed, binary: added === '-', args };
}

async function collect(ctx) {
  const { cwd, options } = ctx;
  const spec = options.spec ? readSpec(cwd, options.spec) : null;
  if (!isGitRepo(cwd)) throw new Error(`生成评审包需要 Git 工作区：${cwd}`);
  const groups = comparisons(cwd, options.base);
  const verify = options['test-cmd'] ? await runShell(options['test-cmd'], cwd, ctx.env) : null;
  const status = gitStatus(cwd);
  let remaining = options['max-diff-lines'] ?? 1500;
  const stats = [];
  const files = [];
  async function addFile(file, section, args, noIndex = false) {
    let skipped = file.skipped;
    if (file.binary) skipped = '二进制文件';
    else if (lockfiles.has(basename(file.path))) skipped = '锁文件';
    let diff = { lines: [], truncated: false };
    if (!skipped) diff = remaining ? await readDiff(cwd, args, remaining, noIndex) : { lines: [], truncated: true };
    remaining -= diff.lines.length;
    files.push({ section, path: file.path, added: file.added, removed: file.removed, skipped, truncated: diff.truncated, diff: diff.lines.join('\n') });
  }
  for (const group of groups) {
    const args = ['diff', ...diffOptions, '--relative', '--stat', '--stat-count=0', group.ref, '--', '.'];
    stats.push({ section: group.label, text: gitOutput(cwd, args).trimEnd() });
    for (const file of fileStats(cwd, group.ref)) {
      await addFile(file, group.label, ['--relative', group.ref, '--', file.path]);
    }
  }
  const newPaths = gitOutput(cwd, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']).split('\0').filter(Boolean);
  const newStats = [];
  for (const path of newPaths) {
    if (options.out && resolve(cwd, options.out) === resolve(cwd, path)) continue;
    const file = newFile(cwd, path);
    newStats.push(`${path} | ${file.skipped ?? (file.binary ? 'Bin' : '+' + file.added)}`);
    await addFile(file, '未跟踪文件', file.args, true);
  }
  if (newStats.length) stats.push({ section: '未跟踪文件', text: newStats.join('\n') });
  return { cwd, branch: gitBranch(cwd), base: options.base ?? groups.at(-1).ref, generatedAt: new Date().toISOString(),
    spec, status, stats, verify, files };
}

function fence(source, language = '') {
  let length = 3;
  for (const match of source.matchAll(/^ {0,3}(`+)/gm)) length = Math.max(length, match[1].length + 1);
  const marker = '`'.repeat(length);
  return `${marker}${language}\n${source}\n${marker}`;
}

function render(data) {
  const lines = ['# Syntect Diff 评审包', '', `仓库：${data.cwd}`, `分支：${data.branch}`, `基准：${data.base}`, `生成时间：${data.generatedAt}`];
  if (data.spec !== null) lines.push('', '## 关联 Spec', '', data.spec);
  lines.push('', '## 变更文件总览', '', fence(data.status.join('\n') || '工作区干净'));
  for (const stat of data.stats) lines.push('', `### ${stat.section}`, '', fence(stat.text || '无变更'));
  lines.push('', '## 独立验证', '');
  if (data.verify) {
    const v = data.verify;
    lines.push(`命令：${v.command}`, `退出码：${v.exitCode}`, '', 'stdout', fence(v.stdout), '', 'stderr', fence(v.stderr));
  } else lines.push('本次未指定 --test-cmd。');
  lines.push('', '## 代码变更');
  for (const f of data.files) {
    lines.push('', `### ${f.section} · ${f.path}`, '');
    if (f.diff) lines.push(fence(f.diff, 'diff'));
    if (f.skipped) lines.push(`已跳过${f.skipped}的内容，见上方统计。`);
    if (f.truncated) lines.push(`已截断 ${f.path}，达到 --max-diff-lines 上限。`);
  }
  lines.push('', '## 审查清单', '', '- [ ] 逐项核对 Spec 的验收标准。', '- [ ] 确认改动范围及原因。',
    '- [ ] 确认命令与文档同步。', '- [ ] 检查边界条件与独立测试结果。');
  return lines.join('\n');
}

export async function reviewPack(ctx) {
  const start = Date.now();
  let data;
  let exitCode = 1;
  try {
    data = await collect(ctx);
    const markdown = render(data);
    if (ctx.options.out) writeFileSync(resolve(ctx.cwd, ctx.options.out), markdown + '\n');
    exitCode = data.verify && data.verify.exitCode !== 0 ? 1 : 0;
    return { data, markdown, exitCode };
  } catch (error) {
    exitCode = error.exitCode ?? 1;
    throw error;
  } finally {
    recordRun(ctx, { command: 'review-pack', durationMs: Date.now() - start, exitCode, changedFiles: data?.status ?? [],
      verify: data?.verify ? { command: data.verify.command, exitCode: data.verify.exitCode } : null });
  }
}
