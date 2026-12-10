// Read-only, dependency-free Git blob verification for the pinned vendor snapshots.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const vendor = resolve(root, 'vendor');
const seen = new Set();
const errors = [];
let exact = 0;
let adapted = 0;

function inside(base, candidate) {
  const p = relative(base, candidate);
  return p !== '' && p !== '..' && !p.startsWith('..' + sep) && !isAbsolute(p);
}
function blobSha(bytes) {
  return createHash('sha1').update(Buffer.from('blob ' + bytes.length + '\0')).update(bytes).digest('hex');
}
for (const source of ['cindy', 't3code', 'orca']) {
  const sourceDir = join(vendor, source);
  for (const name of readdirSync(sourceDir).filter(n => n.endsWith('-import.json'))) {
    const manifest = JSON.parse(readFileSync(join(sourceDir, name), 'utf8'));
    for (const file of manifest.files) {
      try {
        const dest = resolve(root, file.destinationPath);
        if (!inside(sourceDir, dest) || !inside(sourceDir, realpathSync(dest))) throw new Error('outside source root');
        if (seen.has(dest)) throw new Error('duplicate path');
        seen.add(dest);
        const expected = file.modified ? file.destinationBlobSha : file.blobSha;
        if (!/^[0-9a-f]{40}$/.test(expected ?? '')) throw new Error('missing/invalid expected SHA');
        if (file.modified && !file.modification) throw new Error('missing modification note');
        const actual = blobSha(readFileSync(dest));
        if (actual !== expected) throw new Error('blob SHA mismatch: ' + actual + ' != ' + expected);
        if (file.modified) adapted++; else exact++;
      } catch (error) {
        errors.push(file.destinationPath + ': ' + error.message);
      }
    }
  }
}
if (!seen.size) errors.push('No vendored files found');
console.log(JSON.stringify({ files: seen.size, exact, adapted, errors }, null, 2));
if (errors.length) process.exitCode = 1;
