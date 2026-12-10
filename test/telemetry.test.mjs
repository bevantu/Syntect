import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { agySnapshot, readRuns, recordRun, summarizeRuns } from '../src/core/telemetry.mjs';

const cli = fileURLToPath(new URL('../bin/syntect.mjs', import.meta.url));

function fixture(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'syntect-metrics-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, 'project');
  mkdirSync(cwd);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const log = path.join(home, '.syntect', 'runs.jsonl');
  function stats(...args) {
    return spawnSync(process.execPath, [cli, 'stats', '--cwd', cwd, '--json', ...args], { env, encoding: 'utf8' });
  }
  return { home, cwd, env, log, stats };
}

test('run log stores one JSON object per run and keeps readable runs when neighboring lines are damaged', t => {
  const ctx = fixture(t);
  assert.deepEqual(readRuns(ctx), { runs: [], skipped: 0 });
  assert.equal(existsSync(ctx.log), false);
  const first = { command: 'exec', durationMs: 45, exitCode: 0, changedFiles: [' M cli.js'],
    verify: { command: 'build', exitCode: 0, stdout: 'compile\ncomplete', stderr: '' } };
  recordRun(ctx, first);
  appendFileSync(ctx.log, 'incomplete JSON\n{"timestamp":"invalid","command":"exec"}\n\n');
  recordRun(ctx, { command: 'review-pack', durationMs: 4, exitCode: 1 });
  const lines = readFileSync(ctx.log, 'utf8').split('\n');
  assert.equal(lines.at(-1), '');
  const row = JSON.parse(lines[0]);
  assert.ok(Number.isFinite(Date.parse(row.timestamp)));
  assert.deepEqual(row, { timestamp: row.timestamp, repo: 'project', cwd: ctx.cwd, ...first });
  const { runs, skipped } = readRuns(ctx);
  assert.deepEqual(runs.map(run => run.exitCode), [0, 1]);
  assert.equal(skipped, 2);
  const result = ctx.stats();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).skipped, 2);
});

test('groups durations and tokens, calculates verification pass rate, and pairs quota snapshots', () => {
  const now = Date.parse('2026-08-10T00:00:00Z');
  const defaults = { timestamp: new Date(now).toISOString(), repo: 'engine', durationMs: 20, exitCode: 0 };
  const common = { ...defaults, command: 'exec', model: 'A', effort: 'high' };
  const runs = [
    { ...common, durationMs: 10, tokens: { input: 4, cachedInput: 2, output: 6, total: 10 },
      verify: { exitCode: 0 }, agyBefore: { daily: { remaining: 15 } }, agyAfter: { daily: { remaining: 12 } } },
    { ...common, durationMs: 30, tokens: { input: 6, cachedInput: 3, output: 3, total: 9 }, verify: { exitCode: 1 } },
    { ...common, durationMs: 5, tokens: null, verify: null },
    { ...common, command: 'locate', effort: 'medium', tokens: { input: 8, cachedInput: 0, output: 2, total: 10 } },
    { ...defaults, command: 'review-pack', verify: { exitCode: 0 }, agyBefore: null, agyAfter: null },
  ];
  const report = summarizeRuns(runs, {}, now);
  assert.equal(report.count, 5);
  assert.deepEqual(report.commands, {
    exec: { count: 3, totalMs: 45, averageMs: 15 }, locate: { count: 1, totalMs: 20, averageMs: 20 },
    'review-pack': { count: 1, totalMs: 20, averageMs: 20 },
  });
  assert.deepEqual(report.models, [
    { model: 'A', effort: 'high', input: 10, cachedInput: 5, output: 9, total: 19 },
    { model: 'A', effort: 'medium', input: 8, cachedInput: 0, output: 2, total: 10 },
  ]);
  assert.deepEqual(report.verification, { attempted: 2, passed: 1, rate: 0.5 });
  assert.equal(report.quotaChanges.length, 1);
  assert.deepEqual(report.quotaChanges[0].changes, [{ field: 'daily.remaining', before: 15, after: 12, delta: -3 }]);
});

test('stats filters by repository and age, presents the latest ten, and clears only when requested', t => {
  const ctx = fixture(t);
  const initial = ctx.stats();
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(JSON.parse(initial.stdout).count, 0);
  const now = Date.now();
  for (let i = 0; i < 12; i++) {
    recordRun(ctx, { command: 'exec', durationMs: i, exitCode: 0, timestamp: new Date(now - i * 60_000).toISOString() });
  }
  recordRun(ctx, { command: 'locate', durationMs: 7, exitCode: 0, timestamp: new Date(now - 4 * 86_400_000).toISOString() });
  recordRun({ ...ctx, cwd: path.join(ctx.home, 'other') }, { command: 'locate', durationMs: 7, exitCode: 0 });
  const single = ctx.stats('--repo', 'other');
  assert.equal(single.status, 0, single.stderr);
  assert.equal(JSON.parse(single.stdout).count, 1);
  const filtered = ctx.stats('--repo', 'project', '--since', '2');
  assert.equal(filtered.status, 0, filtered.stderr);
  const data = JSON.parse(filtered.stdout);
  assert.equal(data.count, 12);
  assert.deepEqual(data.recent.map(r => r.durationMs), Array.from({ length: 10 }, (_, i) => i));
  assert.equal(ctx.stats('--repo', 'project', '--clear').status, 2);
  assert.equal(readRuns(ctx).runs.length, 14);
  const cleared = ctx.stats('--clear');
  assert.equal(cleared.status, 0, cleared.stderr);
  assert.deepEqual(JSON.parse(cleared.stdout), { cleared: true });
  assert.deepEqual(readRuns(ctx), { runs: [], skipped: 0 });
});

test('agy usage snapshots tolerate missing, failing, malformed, or stalled tools', async t => {
  const ctx = fixture(t);
  const dir = path.join(ctx.home, 'bin');
  mkdirSync(dir);
  ctx.env.PATH = dir;
  assert.equal(await agySnapshot(ctx), null);
  writeFileSync(path.join(dir, 'agy'), `#!${process.execPath}
if (process.argv.slice(2).join(' ') !== 'usage --json') process.exit(9);
switch (process.env.SNAPSHOT_MODE) {
  case 'fail': process.exit(7); break;
  case 'invalid': console.log('not JSON'); break;
  case 'stalled': setInterval(() => {}, 60_000); break;
  default: console.log('{"remaining":19}');
}
`, { mode: 0o755 });
  assert.deepEqual(await agySnapshot(ctx), { remaining: 19 });
  for (const mode of ['fail', 'invalid', 'stalled']) {
    ctx.env.SNAPSHOT_MODE = mode;
    assert.equal(await agySnapshot(ctx), null, mode);
  }
});

test('first-pass rate counts each spec once even after a successful repair or a date filter', () => {
  const now = Date.now();
  const row = (extra = {}) => ({ command: 'exec', cwd: '/project', repo: 'project',
    spec: 'docs/specs/task.md', timestamp: new Date(now).toISOString(), verify: { exitCode: 0 }, ...extra });
  const runs = [row({ spec: '/project/docs/specs/task.md' }),
    row({ timestamp: new Date(now - 2 * 86400000).toISOString(), verify: { exitCode: 1 } }),
    row({ spec: 'docs/specs/second.md' }), row({ spec: null })];
  assert.deepEqual(summarizeRuns(runs).verification, { attempted: 3, passed: 2, rate: 2 / 3 });
  assert.deepEqual(summarizeRuns(runs, { since: 1 }, now).verification, { attempted: 2, passed: 2, rate: 1 });
});
