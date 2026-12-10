import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/syntect.mjs', import.meta.url));

function fixture(t, initialize = true) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'syntect-review-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const cwd = path.join(dir, 'project');
  const home = path.join(dir, 'home');
  fs.mkdirSync(cwd);
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' };
  const git = (args, input) => execFileSync('git', args, { cwd, env, input, encoding: 'utf8' });
  if (initialize) git(['init', '-q', '-b', 'unborn']);
  function write(file, text) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  }
  function review(...args) {
    const result = spawnSync(process.execPath, [cli, 'review-pack', '--cwd', cwd, ...args], {
      env, cwd: dir, encoding: 'utf8', timeout: 15000,
    });
    assert.ifError(result.error);
    return result;
  }
  return { cwd, home, git, write, review };
}

// Build a known branch graph directly in a disposable repository.
function history(branch, mark, parent, files) {
  const record = [
    `commit refs/heads/${branch}`, `mark :${mark}`, 'committer Fixture <test@example.invalid> 1000000000 +0000',
    'data <<END', branch, 'END',
  ];
  if (parent) record.push(`from :${parent}`);
  for (const [file, content] of Object.entries(files)) {
    record.push(`M 100644 inline ${file}`, 'data <<END', content, 'END');
  }
  return record.join('\n') + '\n\n';
}

function json(result, status = 0) {
  assert.equal(result.status, status, result.stderr);
  return JSON.parse(result.stdout);
}

test('review-pack reports original spec, staged/unstaged diff, untracked text, and independent test output', t => {
  const { cwd, git, write, review } = fixture(t);
  git(['fast-import', '--quiet'], history('main', 1, null, {
    '.gitignore': 'ignored/', 'source.js': 'original text', 'package-lock.json': 'prior lock value',
    'check.mjs': 'console.log("independent success"); console.error("checked diagnostics");',
  }));
  git(['switch', '--quiet', 'main']);
  write('source.js', 'staged text\n');
  git(['add', 'source.js']);
  write('source.js', 'staged text\nworking text\n');
  write('package-lock.json', 'tracked lock noise\n'.repeat(1100));
  write('docs/spec.md', '# Specification\n\n## Acceptance\nReturn a complete review.\n');
  write('新增 file.js', 'untracked source text\n');
  write('ignored/private.js', 'ignored source text\n');
  write('picture.bin', Buffer.from([0, 255, 255, 0, 2]));
  write('yarn.lock', 'untracked lock noise\n'.repeat(300));
  const verify = `"${process.execPath}" check.mjs`;
  const report = json(review('--json', '--spec', 'docs/spec.md', '--out', 'report.md', '--test-cmd', verify));
  assert.equal(report.branch, 'main');
  assert.equal(report.base, 'HEAD');
  assert.ok(Number.isFinite(Date.parse(report.generatedAt)));
  assert.equal(report.spec, fs.readFileSync(path.join(cwd, 'docs/spec.md'), 'utf8'));
  assert.equal(report.verify.command, verify);
  assert.equal(report.verify.exitCode, 0);
  assert.match(report.verify.stdout, /independent success/);
  assert.match(report.verify.stderr, /checked diagnostics/);
  const files = Object.fromEntries(report.files.map(item => [item.path, item]));
  assert.match(files['source.js'].diff, /-original text\n\+staged text\n\+working text/);
  assert.match(files['新增 file.js'].diff, /\+untracked source text/);
  assert.ok(report.status.some(item => item.includes('MM source.js')));
  assert.equal(files['package-lock.json'].diff, '');
  assert.equal(files['yarn.lock'].diff, '');
  assert.equal(files['picture.bin'].diff, '');
  assert.ok(files['package-lock.json'].skipped && files['yarn.lock'].skipped && files['picture.bin'].skipped);
  assert.ok(!Object.hasOwn(files, 'ignored/private.js'));
  const pack = fs.readFileSync(path.join(cwd, 'report.md'), 'utf8');
  for (const wanted of ['Return a complete review.', '+working text', '+untracked source text', '独立验证',
    'independent success', 'checked diagnostics', '审查清单']) assert.ok(pack.includes(wanted), wanted);
  assert.doesNotMatch(pack, /tracked lock noise|ignored source text/);
  assert.deepEqual(json(review('--out', 'report.md', '--json')).files.map(file => file.path).sort(), Object.keys(files).sort());
});

test('diff budget records each omitted body while retaining all tracked and untracked stats', t => {
  const { git, write, review } = fixture(t);
  const names = Array.from({ length: 14 }, (_, index) => `source-${String(index).padStart(2, '0')}.txt`);
  git(['fast-import', '--quiet'], history('main', 1, null, Object.fromEntries(names.map(name => [name, 'old']))));
  git(['switch', '--quiet', 'main']);
  for (const name of names) write(name, 'new value\n'.repeat(10));
  write('new.py', 'print("untracked")\n');
  const report = json(review('--json', '--max-diff-lines', '8'));
  assert.equal(report.files.length, 15);
  assert.equal(report.files[0].diff.split('\n').length, 8);
  assert.ok(report.files.every(file => file.truncated));
  assert.ok(report.files.slice(1).every(file => !file.diff));
  const stats = report.stats.map(group => group.text).join('\n');
  for (const name of [...names, 'new.py']) assert.ok(stats.includes(name), name);
  assert.match(stats, /14 files changed/);
  const pack = review('--max-diff-lines', '8');
  assert.equal(pack.status, 0, pack.stderr);
  for (const name of [...names, 'new.py']) assert.ok(pack.stdout.includes('已截断 ' + name), name);
});

test('base uses the common ancestor plus current worktree and untracked changes', t => {
  const { git, write, review } = fixture(t);
  git(['fast-import', '--quiet'], [
    history('common', 1, null, { 'body.txt': 'ancestor content' }),
    history('main', 2, 1, { 'main-only.txt': 'belongs to main' }),
    history('feature', 3, 1, { 'body.txt': 'implemented on feature' }),
  ].join(''));
  git(['switch', '--quiet', 'feature']);
  write('body.txt', 'workspace improvement\n');
  write('new.txt', 'still untracked\n');
  const report = json(review('--base', 'main', '--json'));
  assert.equal(report.branch, 'feature');
  assert.equal(report.base, 'main');
  const diffs = report.files.map(file => file.diff).join('\n');
  assert.match(diffs, /-ancestor content\n\+implemented on feature/);
  assert.match(diffs, /-implemented on feature\n\+workspace improvement/);
  assert.match(diffs, /\+still untracked/);
  assert.doesNotMatch(diffs, /main-only\.txt|belongs to main/);
  const invalid = review('--base', 'does-not-exist');
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /does-not-exist/);
});

test('unborn repository supports staged and untracked files; failed independent test survives in the pack', t => {
  const { cwd, git, write, review } = fixture(t);
  write('stage.txt', 'first staged file\n');
  git(['add', 'stage.txt']);
  write('new.txt', 'first untracked file\n');
  write('check.mjs', 'console.log("actual test ran"); console.error("verification failed"); process.exitCode = 7;');
  const out = json(review('--json', '--out', 'failure.md', '--test-cmd', `"${process.execPath}" check.mjs`), 1);
  assert.equal(out.verify.exitCode, 7);
  assert.match(out.verify.stderr, /verification failed/);
  assert.match(out.verify.stdout, /actual test ran/);
  assert.ok(out.files.find(file => file.path === 'stage.txt').diff.includes('+first staged file'));
  assert.ok(out.files.find(file => file.path === 'new.txt').diff.includes('+first untracked file'));
  assert.match(fs.readFileSync(path.join(cwd, 'failure.md'), 'utf8'), /退出码：7/);
});

test('reports non-Git directories and missing specs with readable errors', t => {
  const { review, git } = fixture(t, false);
  const nonGit = review();
  assert.equal(nonGit.status, 1);
  assert.match(nonGit.stderr, /Git/);
  assert.doesNotMatch(nonGit.stderr, /\n\s+at /);
  git(['init', '-q', '-b', 'unborn']);
  const missing = review('--spec', 'missing.md');
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing\.md/);
  assert.doesNotMatch(missing.stderr, /\n\s+at /);
});

test('an untracked nested repo is listed without reading its contents; log errors preserve the review', t => {
  const { cwd, git, review, home } = fixture(t);
  fs.mkdirSync(path.join(cwd, 'nested'));
  git(['-C', 'nested', 'init', '-q']);
  git(['-C', 'nested', 'fast-import', '--quiet'], history('seed', 1, null, { 'internal.txt': 'nested data' }));
  git(['-C', 'nested', 'switch', '--quiet', 'seed']);
  // A directory at the log's path prevents appending even when the suite runs as root.
  fs.mkdirSync(path.join(home, '.syntect', 'runs.jsonl'), { recursive: true });
  const result = review('--json');
  assert.match(result.stderr, /运行记录未能保存/);
  const report = json(result);
  assert.ok(report.files.some(f => f.path === 'nested/' && f.skipped));
  assert.ok(!JSON.stringify(report).includes('nested data'));
  const failed = review('--spec', 'missing.md');
  assert.equal(failed.status, 2);
  assert.match(failed.stderr, /无法读取 Spec/);
});
