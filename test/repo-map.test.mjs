import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildRepoMap } from '../src/core/repo-map.mjs';
import { map } from '../src/cli/map.mjs';

function project(t, entries) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'syntect-map-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(entries)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
  return root;
}

test('maps TypeScript/JS exports, C# types and members, Unity assemblies, Python and Lua', async t => {
  const cwd = project(t, {
    'src/api.ts': [
      'export interface Api {}', 'export type Id = string', 'export const enabled = true',
      'export abstract class Base {}', 'export async function start() {}',
    ].join('\r\n'),
    'src/entry.jsx': 'export default function App() {}\nclass Client {}\nfunction helper() {}\n',
    'Assets/Game.cs': [
      'namespace Studio.Play;', 'public sealed class Player : UnityEngine.MonoBehaviour {',
      '  public int Score { get; set; }', '  protected internal void Tick() { }',
      '  internal async Task<T> Load<T>(string id) {}', '  private void Hidden() {}', '}',
      'public partial record struct Ticket(int Id);', 'internal class Item : ScriptableObject {}',
      'public interface IClock {}', 'internal enum Phase {}', 'public struct Vec {}',
    ].join('\n'),
    'Assets/Game.asmdef': JSON.stringify({ name: 'Studio.Play', references: ['Studio.Core', 'GUID:abc'] }),
    'Assets/WIP.asmdef': '{',
    'python/job.py': 'class Job:\n  def method(self): pass\ndef start(): pass\nasync def finish(): pass',
    'lua/main.lua': 'local M = {}\nlocal cache = require("cache")\nfunction M.start()\nend\nlocal function finish() end',
  });
  const { data, markdown } = await map({ cwd, options: {} });
  const symbols = Object.fromEntries(data.files.map(file => [file.path, file.symbols]));
  assert.deepEqual(symbols['src/api.ts'], ['Api', 'Id', 'enabled', 'Base', 'start']);
  assert.deepEqual(symbols['src/entry.jsx'], ['App', 'Client', 'helper']);
  assert.deepEqual(symbols['Assets/Game.cs'], [
    'namespace Studio.Play', 'class Player : MonoBehaviour', 'Score', 'Tick', 'Load', 'record struct Ticket',
    'class Item : ScriptableObject', 'interface IClock', 'enum Phase', 'struct Vec',
  ]);
  assert.deepEqual(symbols['python/job.py'], ['Job', 'start', 'finish']);
  assert.deepEqual(symbols['lua/main.lua'], ['require(cache)', 'M.start', 'finish']);
  assert.deepEqual(data.assemblies, [{ path: 'Assets/Game.asmdef', name: 'Studio.Play', references: ['Studio.Core', 'GUID:abc'] }]);
  assert.equal(data.languages['Unity asmdef'], 2);
  assert.match(markdown, /Studio.Play → Studio.Core, GUID:abc/u);
  assert.match(markdown, /### src\n\n- src\/api.ts \(5\)/);
});

test('indexes Go, Rust, C/C++ and first two levels of Markdown headings in root/docs', t => {
  const cwd = project(t, {
    'lib.go': 'type Game struct {}\nfunc (g *Game) Run() {}\nfunc New[T any]() {}',
    'lib.rs': 'pub(crate) struct Unit {}\npub async fn make() {}\ntrait Render {}',
    'lib.h': 'struct Widget {};\nvoid reset();',
    'lib.cpp': 'enum class State {};\nint Widget::draw() { return 0; }',
    'root.md': '# Heading\n## Subheading\n### Internal\n```sh\n# This is a comment\n```\n',
    'docs/api/guide.md': '# Reading list\n',
    'lib/private.md': '# Hidden title\n',
  });
  const { files } = buildRepoMap(cwd).data;
  const symbols = Object.fromEntries(files.map(file => [file.path, file.symbols]));
  assert.deepEqual(symbols, {
    'lib.go': ['Game', 'Run', 'New'], 'lib.rs': ['Unit', 'make', 'Render'],
    'lib.h': ['Widget', 'reset'], 'lib.cpp': ['State', 'Widget::draw'],
    'root.md': ['# Heading', '## Subheading'], 'docs/api/guide.md': ['# Reading list'], 'lib/private.md': [],
  });
});

test('uses Git ignore rules and current file contents without changing the working tree', t => {
  const cwd = project(t, {
    '.gitignore': '*.local\nignored/\n', 'tracked.local': 'tracked\n',
    'src/app.ts': 'export const current = 1;\n', 'ignored/a.ts': 'ignored',
    'scratch.local': 'untracked and ignored', 'src/消 空.ts': 'export const item = 1;',
  });
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8' });
  git('init', '-q', '-b', 'map-test');
  git('add', '-f', 'tracked.local');
  const status = () => git('status', '--short', '-uall', '--ignored');
  const before = status();
  const filesBefore = fs.readdirSync(cwd);
  const report = buildRepoMap(cwd).data;
  assert.deepEqual(report.files.map(file => file.path), ['.gitignore', 'tracked.local', 'src/app.ts', 'src/消 空.ts']);
  assert.deepEqual(report.git, { branch: 'map-test', dirty: true });
  assert.equal(status(), before);
  assert.deepEqual(fs.readdirSync(cwd), filesBefore);
  fs.writeFileSync(path.join(cwd, 'src/app.ts'), 'export const updated = 2;');
  const scoped = buildRepoMap(cwd, { path: 'src' });
  assert.deepEqual(scoped.data.files.map(file => file.path), ['src/app.ts', 'src/消 空.ts']);
  assert.match(scoped.markdown, /updated/);
  assert.doesNotMatch(scoped.markdown, /current|tracked\.local/);
});

test('fallback skips caches, binary files and links, lists oversized sources by filename', t => {
  const cwd = project(t, {
    'src/app.cjs': 'function live() {}', 'tool.exe': Buffer.from([0, 255, 1]),
    'big.py': 'def skip(): pass\n' + '#'.repeat(512 * 1024), 'odd.txt': Buffer.from([12, 0, 80]),
  });
  const directories = ['.git', 'node_modules', 'dist', 'build', 'Library', 'Temp', 'Obj', 'Logs', 'UserSettings', '.venv', '__pycache__', '.syntect-tmp'];
  for (const dir of directories) {
    fs.mkdirSync(path.join(cwd, 'src', dir));
    fs.writeFileSync(path.join(cwd, 'src', dir, 'noise.py'), 'class Hidden: pass');
  }
  if (process.platform !== 'win32') fs.symlinkSync(path.join(cwd, 'big.py'), path.join(cwd, 'alias.py'));
  const { data, markdown } = buildRepoMap(cwd);
  assert.equal(data.git.branch, null);
  assert.deepEqual(data.files.map(file => file.path), ['big.py', 'src/app.cjs']);
  assert.deepEqual(data.files[0], { path: 'big.py', language: 'Python', lines: null, symbols: [] });
  assert.doesNotMatch(markdown, /skip|noise|odd\.txt|alias/);
  const scoped = buildRepoMap(cwd, { path: 'src' });
  assert.deepEqual(scoped.data.files.map(file => file.path), ['src/app.cjs']);
});

test('reports omitted files under file, symbol and token limits; caps root excerpts at 120 lines', t => {
  const rules = Array.from({ length: 121 }, (_, index) => `rule-${index + 1}`).join('\n');
  const source = 'export class A {}\nexport class B {}\nexport const C = 3;';
  const entries = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`src/types${index}.ts`, source]));
  const cwd = project(t, { 'AGENTS.md': rules, 'ARCHITECTURE.md': 'Architecture text', ...entries });
  const full = buildRepoMap(cwd);
  assert.equal(full.data.instructions[0].excerpt.split('\n').length, 120);
  assert.match(full.markdown, /rule-120\b/);
  assert.doesNotMatch(full.markdown, /rule-121/);
  assert.match(full.markdown, /Architecture text/);
  const capped = buildRepoMap(cwd, { 'max-files': 3, 'max-symbols-per-file': 1, 'include-agents': false });
  assert.equal(capped.data.omittedFiles, 39);
  assert.deepEqual(capped.data.files.at(-1).symbols, ['A']);
  assert.doesNotMatch(capped.markdown, /rule-120|Architecture text/);
  for (const budget of [1, 5, 30, 100, 300]) {
    const result = buildRepoMap(cwd, { 'max-tokens': budget });
    assert.ok(result.markdown.length <= budget * 4, result.markdown);
    assert.equal(result.data.omittedFiles + result.data.files.length, 42);
    assert.match(result.markdown, new RegExp(`省略\\s*${result.data.omittedFiles}\\b`));
  }
});

test('rejects missing directories and paths outside the project, including linked directories', t => {
  const cwd = project(t, { 'source.js': 'function entry() {}' });
  for (const scope of ['..', '../absent', 'missing', 'source.js']) {
    assert.throws(() => buildRepoMap(cwd, { path: scope }), { exitCode: 2 });
  }
  if (process.platform !== 'win32') {
    const elsewhere = project(t, { 'private.js': 'export const hidden = true' });
    fs.symlinkSync(elsewhere, path.join(cwd, 'outside'), 'dir');
    fs.symlinkSync(path.join(elsewhere, 'private.js'), path.join(cwd, 'AGENTS.md'));
    assert.throws(() => buildRepoMap(cwd, { path: 'outside' }), { exitCode: 2 });
    assert.doesNotMatch(buildRepoMap(cwd).markdown, /hidden|private\.js/);
  }
});

test('a single long symbol leaves room to list other files', t => {
  const cwd = project(t, { 'a.md': '# ' + 'x'.repeat(1800), 'b.py': 'class Widget: pass' });
  const report = buildRepoMap(cwd, { 'max-tokens': 140 });
  assert.deepEqual(report.data.files.map(file => file.path), ['a.md', 'b.py']);
  assert.match(report.markdown, /a\.md \(1\) — …/);
  assert.match(report.markdown, /b\.py \(1\) — Widget/);
  assert.equal(report.data.omittedFiles, 0);
});
