import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sliceSources } from '../src/core/source-slicer.mjs';

function workspace(t) {
  const temp = mkdtempSync(path.join(tmpdir(), 'syntect-slices-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const cwd = path.join(temp, 'project');
  mkdirSync(cwd);
  return cwd;
}

function location(path, lineStart, lineEnd) {
  return { path, lineStart, lineEnd, reason: 'Cross-reference', relevance: 'primary' };
}

test('slices verbatim UTF-8 lines, retaining whitespace and real line numbers', t => {
  const cwd = workspace(t);
  writeFileSync(path.join(cwd, 'unit.txt'), 'heading\r\n\t 你好  \r\n\r\n');
  const result = sliceSources(cwd, [location('unit.txt', 2, 3), location('unit.txt', 4, 4)]);
  assert.deepEqual(result.slices[0].lines, [{ number: 2, text: '\t 你好  ' }, { number: 3, text: '' }]);
  assert.match(result.invalidLocations[0].warning, /共 3 行/);

  writeFileSync(path.join(cwd, 'unit.txt'), 'changed');
  assert.deepEqual(sliceSources(cwd, [location('unit.txt', 1, 1)]).slices[0].lines, [{ number: 1, text: 'changed' }]);
});

test('normalizes equivalent paths, merges overlapping intervals and up to five intervening lines', t => {
  const cwd = workspace(t);
  const file = path.join(cwd, 'unit.txt');
  writeFileSync(file, Array.from({ length: 20 }, (_, i) => 'L' + (i + 1)).join('\n'));
  const locations = [location('./unit.txt', 3, 4), location('unit.txt', 2, 3), location(file, 10, 11), location('unit.txt', 18, 20)];
  const { slices } = sliceSources(cwd, locations);
  assert.deepEqual(slices.map(s => [s.path, s.lineStart, s.lineEnd, s.locations.length]),
    [['unit.txt', 2, 11, 3], ['unit.txt', 18, 20, 1]]);
  assert.equal(slices[0].lines[3].text, 'L5');
});

test('annotates partial ranges, missing files, invalid ranges, non-files and non-UTF-8', t => {
  const cwd = workspace(t);
  writeFileSync(path.join(cwd, 'unit.txt'), 'one\ntwo\n');
  writeFileSync(path.join(cwd, 'empty'), '');
  writeFileSync(path.join(cwd, 'binary'), Buffer.from([0, 255]));
  writeFileSync(path.join(cwd, 'invalid-encoding'), Buffer.from([255]));
  const rows = [
    location('unit.txt', 2, 4), location('unit.txt', 8, 10), location('unit.txt', 2, 1),
    location('unit.txt', 0, 1), location('missing', 1, 1), location('.', 1, 2),
    location('binary', 1, 1), location('invalid-encoding', 1, 1), location('empty', 1, 1),
  ];
  const result = sliceSources(cwd, rows);
  assert.deepEqual(result.slices[0].lines, [{ number: 2, text: 'two' }]);
  assert.equal(result.slices.length, 1);
  assert.equal(result.invalidLocations.length, rows.length - 1);
  assert.deepEqual(result.truncations, [{ path: 'unit.txt', lineStart: 3, lineEnd: 4, reason: '超出文件末尾' }]);
});

test('refuses project escapes and symlinks to sibling files or directories', t => {
  const cwd = workspace(t);
  const sibling = path.join(path.dirname(cwd), 'project-extra');
  mkdirSync(sibling);
  const external = path.join(sibling, 'other.txt');
  writeFileSync(external, 'outside');
  symlinkSync(external, path.join(cwd, 'alias'));
  symlinkSync(sibling, path.join(cwd, 'dir-alias'), 'dir');
  const paths = ['../../etc/passwd', '../project-extra/other.txt', external, 'alias', 'dir-alias/other.txt'];
  const result = sliceSources(cwd, paths.map(name => location(name, 1, 1)));
  assert.deepEqual(result.slices, []);
  assert.deepEqual(result.invalidLocations.map(row => row.path), paths);
  for (const row of result.invalidLocations) assert.match(row.warning, /项目之外/);
});

test('enforces per-slice and total limits and identifies all omitted ranges', t => {
  const cwd = workspace(t);
  for (const name of ['one', 'two', 'three']) writeFileSync(path.join(cwd, name), 'a\nb\nc\nd');
  const requests = ['one', 'two', 'three'].map(name => location(name, 1, 4));
  const result = sliceSources(cwd, requests, { maxLines: 2, maxTotalLines: 3 });
  assert.deepEqual(result.slices.map(s => [s.path, s.lines.length]), [['one', 2], ['two', 1]]);
  assert.deepEqual(result.truncations.map(s => [s.path, s.lineStart, s.lineEnd, s.reason]), [
    ['one', 3, 4, '单片段行数上限'], ['two', 2, 4, '总行数上限'], ['three', 1, 4, '总行数上限'],
  ]);
});
