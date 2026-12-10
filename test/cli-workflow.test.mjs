import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { commands } from '../src/cli/args.mjs';
import { loadConfig } from '../src/core/config.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'bin', 'syntect.mjs');
const skill = readFileSync(join(root, 'skills/syntect-collab/SKILL.md'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'syntect-workflow-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const cwd = join(temp, 'my project');
  const home = join(temp, 'home');
  for (const dir of [home, cwd]) mkdirSync(dir);
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1' };
  function run(args, expected = 0) {
    const result = spawnSync(process.execPath, [cli, '--cwd', cwd, ...args], { encoding: 'utf8', env });
    assert.equal(result.status, expected, result.stderr + '\n' + result.stdout);
    assert.doesNotMatch(result.stderr, /\n\s+at (async |file:|Module\.)/);
    return result;
  }
  return { temp, cwd, home, env, run };
}

test('package, bilingual help, version, README and installed skill agree on every public command and option', t => {
  const { run } = fixture(t);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.engines.node, '>=22.0.0');
  for (const key of ['dependencies', 'devDependencies']) assert.equal(Object.hasOwn(pkg, key), false);
  assert.equal(pkg.scripts.test, 'node --test');
  assert.equal(pkg.bin.syntect, './bin/syntect.mjs');
  assert.equal(run(['-V']).stdout.trim(), pkg.version);
  const help = run(['-h']).stdout;
  for (const [name, { options }] of Object.entries(commands)) {
    assert.ok(help.includes(name));
    const localHelp = run([name, '--help']).stdout;
    for (const doc of [localHelp, readme, skill]) {
      assert.ok(doc.includes(name), name);
      for (const option of Object.keys(options)) assert.ok(doc.includes('--' + option), name + ' --' + option);
    }
  }
});

test('init is idempotent, preserves ignore rules and only replaces templates with --force', t => {
  const { cwd, run } = fixture(t);
  const agents = join(cwd, 'AGENTS.md');
  const spec = join(cwd, 'docs/specs/_TEMPLATE.md');
  const ignore = join(cwd, '.gitignore');
  assert.match(run(['init']).stdout, /已创建/);
  assert.ok(!existsSync(ignore));
  assert.ok(readFileSync(agents, 'utf8').split('\n').length < 80);
  const template = readFileSync(spec, 'utf8');
  for (const heading of ['目标', '非目标', '设计决策', '改动范围预期', '验收标准', '验证命令', '架构升级上报条件']) {
    assert.ok(template.includes('## ' + heading));
  }
  writeFileSync(agents, '保留我\n');
  writeFileSync(spec, '已经商定的需求');
  assert.match(run(['init', '--gitignore']).stdout, /已跳过已有 AGENTS.md/);
  assert.equal(readFileSync(ignore, 'utf8'), '.syntect-tmp/\n');
  writeFileSync(ignore, '# 本地规则\r\ncache/');
  run(['init']);
  run(['init']);
  assert.equal(readFileSync(ignore, 'utf8'), '# 本地规则\r\ncache/\r\n.syntect-tmp/\r\n');
  assert.equal(readFileSync(agents, 'utf8'), '保留我\n');
  assert.equal(readFileSync(spec, 'utf8'), '已经商定的需求');
  run(['init', '--force']);
  assert.equal(readFileSync(spec, 'utf8'), template);
  assert.notEqual(readFileSync(agents, 'utf8'), '保留我\n');
});

test('install-skill installs complete copies into the default and custom skills directories', t => {
  const { cwd, home, run } = fixture(t);
  run(['install-skill']);
  const defaultPath = join(home, '.gemini/antigravity/skills/syntect-collab/SKILL.md');
  assert.equal(readFileSync(defaultPath, 'utf8'), skill);
  run(['install-skill', '--target', 'skills with spaces']);
  const file = join(cwd, 'skills with spaces/syntect-collab/SKILL.md');
  assert.equal(readFileSync(file, 'utf8'), skill);
  writeFileSync(file, 'older release');
  run(['install-skill', '--target', dirname(dirname(file))]);
  assert.equal(readFileSync(file, 'utf8'), skill);
});

test('invalid arguments, missing Spec, inaccessible directories and bad config return usage errors', t => {
  const { cwd, run } = fixture(t);
  for (const args of [['__proto__'], ['map', '--max-files', '3.1'], ['review-pack', '--max-diff-lines=-1'],
    ['locate'], ['stats', '--cwd', join(cwd, 'absent')], ['map', '--force'], ['init', 'extra'], ['--typo'],
    ['exec', '--dry-run', '--spec', 'absent.md'], ['exec', '--effort', 'turbo', '--dry-run']]) {
    assert.ok(run(args, 2).stderr.includes('Syntect'));
  }
  writeFileSync(join(cwd, '.syntect.json'), '{oops');
  assert.match(run(['map', '--json'], 2).stderr, /JSON/);
  writeFileSync(join(cwd, '.syntect.json'), '{"model":2}');
  assert.match(run(['stats'], 2).stderr, /model/);
});

test('global/project config precedence, fallback locator model and command overrides', t => {
  const { cwd, home, env, run } = fixture(t);
  mkdirSync(join(home, '.syntect'));
  writeFileSync(join(home, '.syntect/config.json'), JSON.stringify({ model: 'shared', effort: 'low' }));
  const preview = (...args) => JSON.parse(run(['exec', '--dry-run', '--json', ...args]).stdout);
  assert.equal(preview().model, 'shared');
  writeFileSync(join(cwd, '.syntect.json'), JSON.stringify({ model: 'project' }));
  assert.equal(preview().model, 'project');
  assert.equal(loadConfig(cwd, env).locatorModel, 'project');
  assert.equal(preview().effort, 'low');
  assert.equal(preview('--model', 'one-off').model, 'one-off');
});

test('a complete local handoff from map and locate to exec, independent review and measured runs', t => {
  const { cwd, temp, env, run } = fixture(t);
  execFileSync('git', ['init', '-q'], { cwd, env });
  run(['init', '--gitignore']);
  writeFileSync(join(cwd, 'sample.mjs'), 'export const version = 1;\n');
  writeFileSync(join(cwd, 'docs/specs/update.md'), '# 验收标准\n版本变为 2。');
  writeFileSync(join(cwd, 'verify.mjs'), "import {version} from './sample.mjs'; if (version !== 2) process.exit(5); console.log('verified version 2');");
  const binary = join(temp, 'stub-codex');
  writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.166.0'); process.exit(0); }
fs.readFileSync(0, 'utf8');
let text;
if (args.includes('--output-schema')) {
  text = JSON.stringify({overview:'feature version',locations:[{path:'sample.mjs',lineStart:1,lineEnd:1,reason:'version',relevance:'primary'}],searchScope:'sample.mjs',gaps:[],suspectedHiddenCouplings:[]});
} else {
  fs.writeFileSync('sample.mjs','export const version = 2;\\n');
  text = 'updated version';
}
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:9,output_tokens:2}}));
`, { mode: 0o755 });
  env.SYNTECT_CODEX_BIN = binary;
  // A locally installed agy must never contact a real service in the offline suite.
  writeFileSync(join(temp, 'agy'), '#!/usr/bin/env node\nconsole.log("{}");\n', { mode: 0o755 });
  env.PATH = temp + (process.platform === 'win32' ? ';' : ':') + env.PATH;
  assert.match(run(['map']).stdout, /sample\.mjs.*version/);
  assert.match(run(['locate', 'where is version?']).stdout, /1 \| export const version = 1/);
  const spec = 'docs/specs/update.md';
  assert.match(run(['exec', '--spec', spec, '--verify', 'node verify.mjs']).stdout, /verified version 2/);
  const pack = run(['review-pack', '--spec', spec, '--test-cmd', 'node verify.mjs']).stdout;
  for (const marker of ['版本变为 2', '+export const version = 2', '退出码：0', 'verified version 2']) assert.ok(pack.includes(marker));
  const stats = JSON.parse(run(['stats', '--json']).stdout);
  assert.equal(stats.count, 3);
  assert.equal(stats.verification.rate, 1);
  assert.equal(stats.models.reduce((sum, m) => sum + m.total, 0), 22);
});
