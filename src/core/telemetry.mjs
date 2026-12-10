import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { userHome } from './config.mjs';

const execFileAsync = promisify(execFile);
const tokenFields = ['input', 'cachedInput', 'output', 'total'];

function logPath(ctx) {
  return join(userHome(ctx.env), '.syntect', 'runs.jsonl');
}

export function recordRun(ctx, run) {
  const path = logPath(ctx);
  const row = { timestamp: new Date().toISOString(), repo: basename(ctx.cwd), cwd: ctx.cwd, ...run };
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, JSON.stringify(row) + '\n', { mode: 0o600 });
  } catch (error) {
    // A read-only home must not discard an already produced review or mask a verification failure.
    process.stderr.write(`警告：运行记录未能保存到 ${path}（${error.message}）\n`);
  }
}

export function readRuns(ctx) {
  let content;
  try {
    content = readFileSync(logPath(ctx), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { runs: [], skipped: 0 };
    throw error;
  }
  const runs = [];
  let skipped = 0;
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    try {
      const run = JSON.parse(line);
      if (run && ['locate', 'exec', 'review-pack'].includes(run.command) && Number.isFinite(Date.parse(run.timestamp))) {
        runs.push(run);
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
  }
  return { runs, skipped };
}

export function clearRuns(ctx) {
  rmSync(logPath(ctx), { force: true });
}

export async function agySnapshot(ctx) {
  try {
    const { stdout } = await execFileAsync('agy', ['usage', '--json'], {
      cwd: ctx.cwd, env: ctx.env, timeout: 3000, killSignal: 'SIGKILL', windowsHide: true,
    });
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

function numericChanges(before, after, path = []) {
  if (Number.isFinite(before) && Number.isFinite(after)) {
    return [{ field: path.join('.') || 'value', before, after, delta: after - before }];
  }
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return [];
  return Object.keys(after).flatMap(key => Object.hasOwn(before, key)
    ? numericChanges(before[key], after[key], [...path, key]) : []);
}

export function summarizeRuns(runs, { repo, since } = {}, now = Date.now()) {
  const start = since == null ? -Infinity : now - since * 86400000;
  const filtered = runs.filter(run => (!repo || run.repo === repo || run.cwd === repo) && Date.parse(run.timestamp) >= start);
  const commands = {};
  const models = new Map();
  const quotaChanges = [];
  // A repair of the same Spec must not turn an initial failure into a first-pass success.
  const firstBySpec = new Map();
  for (const run of runs) {
    if (run.command !== 'exec' || run.verify?.exitCode == null || typeof run.spec !== 'string') continue;
    const project = run.cwd ?? run.repo ?? '.';
    const key = JSON.stringify([project, resolve(project, run.spec)]);
    const previous = firstBySpec.get(key);
    if (!previous || Date.parse(run.timestamp) < Date.parse(previous.timestamp)) firstBySpec.set(key, run);
  }
  const firstChecks = new Set(firstBySpec.values());
  let passed = 0;
  let attempted = 0;
  for (const run of filtered) {
    const group = commands[run.command] ??= { count: 0, totalMs: 0, averageMs: 0 };
    group.count++;
    group.totalMs += Number.isFinite(run.durationMs) ? run.durationMs : 0;
    group.averageMs = group.totalMs / group.count;
    if (run.model && run.tokens) {
      const key = JSON.stringify([run.model, run.effort]);
      const sums = models.get(key) ?? { model: run.model, effort: run.effort, input: 0, cachedInput: 0, output: 0, total: 0 };
      for (const field of tokenFields) {
        if (Number.isFinite(run.tokens[field])) sums[field] += run.tokens[field];
      }
      models.set(key, sums);
    }
    if (run.command === 'exec' && run.verify?.exitCode != null && (!run.spec || firstChecks.has(run))) {
      attempted++;
      if (run.verify.exitCode === 0) passed++;
    }
    if (run.agyBefore != null && run.agyAfter != null) {
      quotaChanges.push({ timestamp: run.timestamp, repo: run.repo, before: run.agyBefore, after: run.agyAfter,
        changes: numericChanges(run.agyBefore, run.agyAfter) });
    }
  }
  const recent = filtered.toReversed().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 10)
    .map(({ timestamp, command, repo, durationMs, model, effort, exitCode, changedFiles }) => ({
      timestamp, command, repo, durationMs, model, effort, exitCode, changedFiles: changedFiles?.length ?? null,
    }));
  return { count: filtered.length, commands, models: [...models.values()],
    verification: { passed, attempted, rate: attempted ? passed / attempted : null }, quotaChanges, recent };
}
