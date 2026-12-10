import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverRipgrep } from '../src/cli/doctor.mjs';
import { codexEnvironment, discoverCodex, findProgram, runCodex } from '../src/core/codex-runner.mjs';

const cli = fileURLToPath(new URL('../bin/syntect.mjs', import.meta.url));
const binaryGit = findProgram('git', process.env, process.cwd());
const runTask = { prompt: '独立测试', model: 'gpt-6.2-sol', effort: 'medium', sandbox: 'read-only' };

// Each test uses a fresh home and isolated PATH. All Codex and quota calls terminate locally.
function script(file, source) {
  writeFileSync(file, '#!/usr/bin/env node\n' + source);
  chmodSync(file, 0o755);
  return file;
}

function fixture(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'syntect-runner-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const cwd = path.join(dir, 'workspace');
  const home = path.join(dir, 'home');
  for (const sub of [bin, cwd, home]) mkdirSync(sub);
  const stub = script(path.join(bin, 'codex'), `
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
const env = process.env;
fs.appendFileSync(env.TRACE, JSON.stringify(args) + '\\n');
if (args[0] === '--version') { console.log('codex-cli ' + env.STUB_VERSION); process.exit(0); }
if (args[0] === 'login') { console.error('Logged in'); process.exit(0); }
if (args[0] !== 'exec') process.exit(12);
const prompt = fs.readFileSync(0, 'utf8');
const proxy = {};
for (const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NO_PROXY']) proxy[key] = env[key];
fs.writeFileSync(env.TRACE + '.task', JSON.stringify({args,prompt,proxy}));
const file = args[args.indexOf('-o') + 1];
let workspace = process.cwd();
if (args.includes('--worktree') && !env.NO_WORKTREE) {
  const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], {encoding:'utf8'}).trimEnd();
  workspace = path.join(env.FIXTURE, env.WORKTREE_NAME || 'codex tree');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', workspace]);
  workspace = path.join(workspace, prefix);
}
if (env.EDIT) fs.writeFileSync(path.join(workspace, 'feature.txt'), 'new feature');
const log = event => console.log(JSON.stringify(event));
switch (env.EVENTS) {
  case 'legacy':
    fs.writeFileSync(file, 'last-message fallback');
    if (env.TOKEN_STDOUT) console.log('tokens used\\n1,234');
    else console.error('tokens used\\n1,234');
    break;
  case 'snapshot':
    log({type:'event_msg', payload:{type:'token_count',info:{total_token_usage:{input_tokens:9,cached_input_tokens:3,output_tokens:4,total_tokens:13}}}});
    log({type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:'legacy assistant'}]}});
    break;
  default:
    log({type:'item.completed',item:{type:'agent_message',text:'first'}});
    log({type:'turn.completed',usage:{input_tokens:2,output_tokens:1}});
    log({type:'item.completed',item:{type:'agent_message',text:'all tests passed, according to the model'}});
    log({type:'turn.completed',usage:{input_tokens:38,cached_input_tokens:8,output_tokens:4}});
}
if (env.FAIL) { log({type:'turn.failed',error:{message:'offline test error'}}); process.exit(23); }
`);
  script(path.join(bin, 'agy'), "if (process.argv.slice(2).join(' ') !== 'usage --json') process.exit(1); console.log(JSON.stringify({remaining:7}));");
  const env = {
    PATH: [bin, path.dirname(process.execPath), path.dirname(binaryGit)].join(path.delimiter),
    HOME: home, USERPROFILE: home, SYNTECT_CODEX_BIN: stub, STUB_VERSION: '0.176.0-alpha.10',
    FIXTURE: dir, TRACE: path.join(dir, 'trace'), TMPDIR: dir, GIT_CONFIG_NOSYSTEM: '1',
  };
  return { dir, bin, cwd, home, env, stub, ctx: { options: {}, config: {}, cwd, env } };
}

function call(f, ...args) {
  return spawnSync(process.execPath, [cli, ...args, '--cwd', f.cwd, '--json'], { env: f.env, encoding: 'utf8' });
}

function json(result, code = 0) {
  assert.equal(result.status, code, result.stderr + '\n' + result.stdout);
  return JSON.parse(result.stdout);
}

function taskLog(f) {
  return JSON.parse(readFileSync(f.env.TRACE + '.task', 'utf8'));
}

test('Codex discovery honors CLI, environment, config, desktop and PATH in order', t => {
  const f = fixture(t);
  const config = { codexBin: script(path.join(f.bin, 'config'), '') };
  const options = { 'codex-bin': script(path.join(f.bin, 'cli'), '') };
  const env = { ...f.env, SYNTECT_CODEX_BIN: script(path.join(f.bin, 'environment'), '') };
  const desktop = script(path.join(f.bin, 'desktop'), '');
  const ctx = { options, config, env, cwd: f.cwd };
  assert.equal(discoverCodex(ctx, desktop), options['codex-bin']);
  delete options['codex-bin'];
  assert.equal(discoverCodex(ctx, desktop), env.SYNTECT_CODEX_BIN);
  delete env.SYNTECT_CODEX_BIN;
  assert.equal(discoverCodex(ctx, desktop), config.codexBin);
  delete config.codexBin;
  assert.equal(discoverCodex(ctx, desktop), desktop);
  chmodSync(desktop, 0o600);
  assert.equal(discoverCodex(ctx, desktop), f.stub);
  env.PATH = '';
  assert.equal(discoverCodex(ctx, desktop), null);
  options['codex-bin'] = 'missing-override';
  assert.throws(() => discoverCodex(ctx, desktop), { exitCode: 2 });
});

test('proxy inheritance preserves protocol-specific endpoints and explicit overrides take priority', () => {
  const ctx = { config: {}, options: {}, env: { http_proxy: 'http://first', HTTPS_PROXY: 'http://second' } };
  let env = codexEnvironment(ctx);
  assert.equal(env.HTTP_PROXY, 'http://first');
  assert.equal(env.https_proxy, 'http://second');
  assert.equal(env.all_proxy, 'http://first');
  ctx.config.proxy = 'http://config';
  ctx.env.SYNTECT_PROXY = 'http://environment';
  assert.equal(codexEnvironment(ctx).ALL_PROXY, 'http://environment');
  ctx.options.proxy = 'http://command';
  env = codexEnvironment(ctx);
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
    assert.equal(env[key], 'http://command');
  }
  assert.equal(env.NO_PROXY, 'localhost,127.0.0.1,::1,[::1]');
});

test('doctor finds rg on PATH, in desktop resources and in the selected Codex installation', t => {
  const f = fixture(t);
  const resources = path.join(f.dir, 'Resources');
  const dirs = [path.join(f.dir, 'system'), resources, path.join(resources, 'codex-cli/codex-path'),
    path.join(f.dir, 'codex-path'), f.bin];
  const candidates = dirs.map(dir => {
    mkdirSync(dir, { recursive: true });
    return script(path.join(dir, process.platform === 'win32' ? 'rg.exe' : 'rg'), '');
  });
  const env = { PATH: dirs[0] };
  for (const expected of candidates) {
    assert.equal(discoverRipgrep(env, f.cwd, f.stub, resources), expected);
    rmSync(expected);
  }
  assert.equal(discoverRipgrep(env, f.cwd, f.stub, resources), null);
});

test('runner reads JSONL assistant text and usage, and cleans its private fallback file', async t => {
  const f = fixture(t);
  const result = await runCodex(f.ctx, runTask);
  assert.equal(result.message, 'all tests passed, according to the model');
  assert.deepEqual(result.tokens, { input: 40, cachedInput: 8, output: 5, total: 45 });
  const { args, prompt } = taskLog(f);
  assert.equal(prompt, runTask.prompt);
  assert.ok(!existsSync(path.dirname(args[args.indexOf('-o') + 1])));
  f.env.EVENTS = 'snapshot';
  const legacy = await runCodex(f.ctx, runTask);
  assert.equal(legacy.message, 'legacy assistant');
  assert.deepEqual(legacy.tokens, { input: 9, cachedInput: 3, output: 4, total: 13 });
});

test('runner uses last-message file and plain stdout or stderr token totals for older versions', async t => {
  const f = fixture(t);
  f.env.EVENTS = 'legacy';
  const result = await runCodex(f.ctx, runTask);
  assert.equal(result.message, 'last-message fallback');
  assert.equal(result.tokens.total, 1234);
  f.env.TOKEN_STDOUT = '1';
  assert.equal((await runCodex(f.ctx, runTask)).tokens.total, 1234);
});

test('doctor reports tools, config paths, login, version and redacted proxy settings', t => {
  const f = fixture(t);
  f.env.SYNTECT_PROXY = 'http://user:secret@proxy.test:8000';
  const report = json(call(f, 'doctor'));
  assert.equal(report.codex.path, f.stub);
  assert.equal(report.codex.version, f.env.STUB_VERSION);
  assert.equal(report.codex.loggedIn, true);
  assert.equal(report.codex.outdated, false);
  assert.equal(report.ready, false);
  assert.equal(report.git.repository, false);
  assert.equal(report.config.global, path.join(f.home, '.syntect', 'config.json'));
  assert.equal(report.proxy.HTTPS_PROXY, 'http://proxy.test:8000');
  assert.ok(!JSON.stringify(report).includes('secret'));
  assert.equal(report.agy.path, path.join(f.bin, 'agy'));
  assert.equal(report.node.supported, true);
  execFileSync(binaryGit, ['init', '-q'], { cwd: f.cwd, env: f.env });
  assert.equal(json(call(f, 'doctor')).ready, true);
  for (const version of ['0.0.2505291458', '0.165.9']) {
    f.env.STUB_VERSION = version;
    const check = call(f, 'doctor');
    assert.match(check.stderr, /0\.166\.0.*升级/);
    assert.equal(json(check).codex.outdated, true);
  }
  f.env.STUB_VERSION = '0.166.0';
  assert.equal(json(call(f, 'doctor')).codex.outdated, false);
});

test('exec delegates the spec, independently verifies the edit and records the outcome', t => {
  const f = fixture(t);
  execFileSync(binaryGit, ['init', '-q'], { cwd: f.cwd, env: f.env });
  writeFileSync(path.join(f.cwd, 'task.md'), '# Spec\nRead the feature in a fixture.');
  writeFileSync(path.join(f.cwd, 'AGENTS.md'), '# Local guidelines');
  writeFileSync(path.join(f.cwd, 'check.cjs'), "const fs = require('node:fs'); if (fs.readFileSync('feature.txt','utf8') !== 'new feature') process.exit(9); console.log('verified against disk');");
  f.env.EDIT = '1';
  f.env.STUB_VERSION = '0.165.9';
  const result = call(f, 'exec', '--spec', 'task.md', '--prompt', 'Handle the fixture.', '--verify', 'node check.cjs',
    '--model', 'gpt-6.2-sol', '--effort', 'ultra', '--proxy', 'http://cli.test');
  assert.match(result.stderr, /0\.166\.0/);
  const data = json(result);
  assert.equal(data.verify.exitCode, 0);
  assert.equal(data.verify.stdout.trim(), 'verified against disk');
  assert.equal(data.codexExitCode, 0);
  assert.ok(data.changedFiles.some(file => file.includes('feature.txt')));
  const { args, prompt, proxy } = taskLog(f);
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.2-sol');
  assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
  assert.ok(args.includes('--json') && args.includes('model_reasoning_effort=ultra') && args.includes('approval_policy="never"'));
  assert.match(prompt, /Read the feature/);
  assert.match(prompt, /Handle the fixture/);
  for (const required of ['AGENTS.md', 'git commit', 'git push', '架构冲突', '公共接口']) assert.ok(prompt.includes(required));
  for (const [key, value] of Object.entries(proxy)) {
    assert.equal(value, key === 'NO_PROXY' ? 'localhost,127.0.0.1,::1,[::1]' : 'http://cli.test');
  }
  const record = JSON.parse(readFileSync(path.join(f.home, '.syntect/runs.jsonl'), 'utf8').trim());
  assert.equal(record.verify.exitCode, 0);
  assert.equal(record.agyBefore.remaining, 7);
  assert.equal(record.agyAfter.remaining, 7);
  assert.deepEqual(record.tokens, data.tokens);
});

test('exec returns failure for a failed verification or failed Codex even when the other succeeds', t => {
  const f = fixture(t);
  writeFileSync(path.join(f.cwd, 'fail.cjs'), "console.error('independent check failed'); process.exit(17);");
  const failedTest = json(call(f, 'exec', '--prompt', 'do it', '--verify', 'node fail.cjs'), 1);
  assert.equal(failedTest.codexExitCode, 0);
  assert.equal(failedTest.verify.exitCode, 17);
  assert.match(failedTest.message, /all tests passed/);
  assert.match(failedTest.verify.stderr, /independent check failed/);
  f.env.FAIL = '1';
  const failedModel = json(call(f, 'exec', '--prompt', 'do it', '--verify', 'node --version'), 1);
  assert.equal(failedModel.codexExitCode, 23);
  assert.equal(failedModel.verify.exitCode, 0);
  assert.match(failedModel.stderr, /offline test error/);
});

test('exec dry-run prints command and config with no tool calls, mutations or telemetry', t => {
  const f = fixture(t);
  const dry = json(call(f, 'exec', '--dry-run'));
  assert.equal(dry.dryRun, true);
  assert.ok(dry.command.includes('approval_policy='));
  assert.equal(dry.model, 'gpt-6.2-astra');
  assert.equal(dry.effort, 'high');
  assert.ok(!existsSync(f.env.TRACE));
  assert.ok(!existsSync(path.join(f.home, '.syntect/runs.jsonl')));
  for (const args of [[], ['--dry-run', '--spec', 'missing.md'], ['--prompt', 'go', '--sandbox', 'danger-full-access']]) {
    assert.equal(call(f, 'exec', ...args).status, 2);
  }
});

test('worktree verification and status use the isolated checkout, and reject an unknown worktree', t => {
  const f = fixture(t);
  execFileSync(binaryGit, ['init', '-q', '-b', 'main'], { cwd: f.cwd, env: f.env });
  // Import a tiny historical fixture into the disposable repository.
  execFileSync(binaryGit, ['fast-import', '--quiet'], { cwd: f.cwd, env: f.env,
    input: 'commit refs/heads/main\ncommitter Test <test@example.org> 1 +0000\ndata 4\nseed\nM 100644 inline pkg/tracked\ndata 4\nkeep\n\ndone\n' });
  f.env.EDIT = '1';
  writeFileSync(path.join(f.cwd, 'AGENTS.md'), 'Current uncommitted instructions');
  const verify = 'node -e "require(\'node:fs\').accessSync(\'feature.txt\')"';
  const isolated = json(call(f, 'exec', '--worktree', '--verify', verify, '--prompt', 'task'));
  assert.equal(isolated.workingDirectory, path.join(f.dir, 'codex tree'));
  assert.equal(isolated.verify.exitCode, 0);
  assert.ok(isolated.changedFiles.includes('?? feature.txt'));
  assert.ok(!existsSync(path.join(f.cwd, 'feature.txt')));
  assert.match(taskLog(f).prompt, /Current uncommitted instructions/);
  f.cwd = path.join(f.cwd, 'pkg');
  mkdirSync(f.cwd);
  f.env.WORKTREE_NAME = 'nested checkout';
  const nested = json(call(f, 'exec', '--worktree', '--verify', verify, '--prompt', 'nested task'));
  assert.equal(nested.workingDirectory, path.join(f.dir, f.env.WORKTREE_NAME, 'pkg'));
  assert.equal(nested.verify.exitCode, 0);
  delete f.env.EDIT;
  f.env.NO_WORKTREE = '1';
  const unknown = json(call(f, 'exec', '--worktree', '--verify', 'node --version', '--prompt', 'task'), 1);
  assert.equal(unknown.codexExitCode, 0);
  assert.equal(unknown.verify, null);
  assert.equal(unknown.workingDirectory, null);
});
