import { isUtf8 } from 'node:buffer';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

function isInside(root, file) {
  const route = path.relative(root, file);
  return route !== '..' && !route.startsWith('..' + path.sep) && !path.isAbsolute(route);
}

function resolveSource(root, cwd, name) {
  if (typeof name !== 'string' || !name.trim() || name.includes('\0')) {
    throw new Error('文件路径无效');
  }
  // A path from another platform must not be interpreted as a local filename.
  if (path.sep === '/' && path.win32.isAbsolute(name) && !path.isAbsolute(name)) {
    throw new Error('路径位于项目之外');
  }
  const candidate = path.resolve(cwd, name);
  if (!isInside(cwd, candidate) && !isInside(root, candidate)) {
    throw new Error('路径位于项目之外');
  }
  const file = realpathSync(candidate);
  if (!isInside(root, file)) throw new Error('链接指向项目之外');
  return file;
}

function readLines(file) {
  if (!statSync(file).isFile()) throw new Error('该路径不是普通文件');
  const bytes = readFileSync(file);
  if (bytes.includes(0) || !isUtf8(bytes)) throw new Error('无法作为 UTF-8 文本读取');
  const lines = bytes.toString('utf8').split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function describe(error) {
  if (['ENOENT', 'ENOTDIR'].includes(error.code)) return '文件不存在';
  if (error.code) return '无法读取文件 (' + error.code + ')';
  return error.message;
}

function mergeRanges(locations, totalLines, invalidLocations, truncations, name) {
  const merged = [];
  for (const location of locations.sort((a, b) => a.lineStart - b.lineStart)) {
    const { lineStart, lineEnd } = location;
    if (!Number.isSafeInteger(lineStart) || !Number.isSafeInteger(lineEnd) ||
        lineStart < 1 || lineStart > lineEnd || lineStart > totalLines) {
      invalidLocations.push({ ...location, warning: `无效行号，文件共 ${totalLines} 行` });
      continue;
    }
    const end = Math.min(lineEnd, totalLines);
    if (end < lineEnd) {
      truncations.push({ path: name, lineStart: end + 1, lineEnd, reason: '超出文件末尾' });
    }
    const previous = merged.at(-1);
    // Include up to five intervening source lines as context.
    if (previous && lineStart - previous.end - 1 <= 5) {
      previous.end = Math.max(previous.end, end);
      previous.locations.push(location);
    } else {
      merged.push({ start: lineStart, end, locations: [location] });
    }
  }
  return merged;
}

export function sliceSources(cwd, locations, { maxLines = 120, maxTotalLines = 600 } = {}) {
  const base = path.resolve(cwd);
  const root = realpathSync(base);
  const files = new Map();
  const slices = [];
  const invalidLocations = [];
  const truncations = [];
  let remaining = maxTotalLines;

  for (const location of locations) {
    try {
      const file = resolveSource(root, base, location.path);
      if (!files.has(file)) files.set(file, []);
      files.get(file).push(location);
    } catch (error) {
      invalidLocations.push({ ...location, warning: describe(error) });
    }
  }
  for (const [file, requests] of files) {
    let source;
    try {
      source = readLines(file);
    } catch (error) {
      for (const location of requests) invalidLocations.push({ ...location, warning: describe(error) });
      continue;
    }
    const name = path.relative(root, file).split(path.sep).join('/');
    for (const range of mergeRanges(requests, source.length, invalidLocations, truncations, name)) {
      const count = Math.min(range.end - range.start + 1, maxLines, remaining);
      const end = range.start + count - 1;
      if (end < range.end) {
        const reason = remaining <= maxLines ? '总行数上限' : '单片段行数上限';
        truncations.push({ path: name, lineStart: end + 1, lineEnd: range.end, reason });
      }
      if (count === 0) continue;
      const lines = source.slice(range.start - 1, end).map((text, i) => ({ number: range.start + i, text }));
      slices.push({ path: name, lineStart: range.start, lineEnd: end, lines, locations: range.locations });
      remaining -= count;
    }
  }
  return { slices, invalidLocations, truncations };
}
