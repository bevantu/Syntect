import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/syntect.mjs', import.meta.url));
const location = { path: 'code.js', lineStart: 2, lineEnd: 3, reason: '公开入口', relevance: 'primary' };
const answer = {
  overview: '候选入口在 code.js', searchScope: '项目内的 JavaScript',
  locations: [location, { ...location, path: 'missing.js' }],
  suspectedHiddenCouplings: ['事件总线'], gaps: ['运行时配置'],
};

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'syntect-locate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'project');
  mkdirSync(cwd);
  writeFileSync(path.join(cwd, 'code.js'), '// abc\nexport const actual = 21;\nexport const final = 42;\n');
  const binary = path.join(dir, 'codex');
  const capture = path.join(dir, 'call.json');
  writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.176.0-alpha.10');
} else {
  const prompt = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(process.env.CAPTURE, JSON.stringify({ args, prompt }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: process.env.ANSWER } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 7, cached_input_tokens: 2, output_tokens: 3 } }));
  if (process.env.STUB_EXIT) {
    console.error('locator unavailable');
    process.exitCode = 9;
  }
}
`, { mode: 0o755 });
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, SYNTECT_CODEX_BIN: binary, CAPTURE: capture };
  function run(args, response = JSON.stringify(answer), extraEnv = {}) {
    return spawnSync(process.execPath, [cli, 'locate', '--cwd', cwd, ...args], {
      env: { ...env, ANSWER: response, ...extraEnv }, encoding: 'utf8',
    });
  }
  function log() {
    return readFileSync(path.join(dir, '.syntect/runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }
  return { cwd, capture, run, log };
}

test('locate invokes an ephemeral read-only Codex with schema and map, writes local evidence, and records usage', t => {
  const { cwd, capture, run, log } = fixture(t);
  const result = run(['公开入口在哪里？', '--json', '--out', 'pack.md', '--max-lines', '1']);
  assert.equal(result.status, 0, result.stderr);
  const pack = JSON.parse(result.stdout);
  assert.equal(pack.overview, answer.overview);
  assert.deepEqual(pack.suspectedHiddenCouplings, answer.suspectedHiddenCouplings);
  assert.deepEqual(pack.gaps, answer.gaps);
  assert.deepEqual(pack.slices[0].lines, [{ number: 2, text: 'export const actual = 21;' }]);
  assert.equal(pack.invalidLocations[0].path, 'missing.js');
  assert.equal(pack.truncations[0].lineStart, 3);
  const saved = readFileSync(path.join(cwd, 'pack.md'), 'utf8');
  assert.match(saved, /```text\n2 \| export const actual = 21;\n```/);
  assert.match(saved, /Invalid \/ Unverified Locations/);
  assert.match(saved, /missing\.js/);
  assert.match(saved, /已截断/);
  assert.doesNotMatch(saved, /final = 42/);
  const { args, prompt } = JSON.parse(readFileSync(capture, 'utf8'));
  assert.equal(args[0], 'exec');
  assert.ok(args.includes('--ephemeral'));
  assert.ok(args.includes('approval_policy="never"'));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6.2-astra');
  assert.ok(args.includes('model_reasoning_effort=medium'));
  const schema = JSON.parse(readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.locations.items.required, Object.keys(location));
  for (const term of ['公开入口在哪里', 'code.js', 'actual', '只读', '反射', 'Prefab', '依赖注入', 'gaps']) {
    assert.ok(prompt.includes(term), term);
  }
  const [runRow] = log();
  assert.equal(runRow.command, 'locate');
  assert.equal(runRow.exitCode, 0);
  assert.deepEqual(runRow.tokens, { input: 7, cachedInput: 2, output: 3, total: 10 });
});

test('locate rejects bad Codex responses and preserves failure status and usage', t => {
  const { run, log } = fixture(t);
  const cases = [
    ['unstructured response', /JSON/],
    [JSON.stringify({ locations: [] }), /字段/],
    [JSON.stringify({ ...answer, locations: [{ ...location, source: 'invented source' }] }), /格式/],
  ];
  for (const [message, diagnostic] of cases) {
    const result = run(['where'], message);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.doesNotMatch(result.stderr, /at (Module|async)/);
  }
  const failed = run(['where'], JSON.stringify(answer), { STUB_EXIT: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /locator unavailable/);
  assert.deepEqual(log().map(row => [row.exitCode, row.tokens.total]), Array(4).fill([1, 10]));
});

test('locate requires a question and honors project settings and command-line overrides', t => {
  const { cwd, run, log } = fixture(t);
  assert.equal(run([]).status, 2);
  writeFileSync(path.join(cwd, '.syntect.json'), JSON.stringify({ locatorModel: 'local-locator', locatorEffort: 'low' }));
  const configured = run(['first']);
  assert.equal(configured.status, 0, configured.stderr);
  const overridden = run(['second', '--model', 'other', '--effort', 'xhigh']);
  assert.equal(overridden.status, 0, overridden.stderr);
  assert.deepEqual(log().map(row => [row.model, row.effort]), [['local-locator', 'low'], ['other', 'xhigh']]);
});
