import fs from 'node:fs';
import path from 'node:path';
import { UsageError } from './config.mjs';
import { gitOutput, gitBranch, gitStatus, isGitRepo } from './git-utils.mjs';

const maxSourceBytes = 512 * 1024;
const ignoredDirs = new Set([
  '.git', 'node_modules', 'dist', 'build', 'Library', 'Temp', 'Obj', 'Logs',
  'UserSettings', '.venv', '__pycache__', '.syntect-tmp',
]);
const languageByExtension = new Map(Object.entries({
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript',
  mjs: 'JavaScript', cjs: 'JavaScript', cs: 'C#', asmdef: 'Unity asmdef',
  py: 'Python', lua: 'Lua', go: 'Go', rs: 'Rust', h: 'C/C++', hpp: 'C/C++',
  c: 'C/C++', cpp: 'C/C++', md: 'Markdown', json: 'JSON',
}));
const binaryExtension = /\.(?:png|jpe?g|gif|ico|webp|pdf|zip|gz|dll|exe|wasm|class|woff2?|ttf|mp[34]|ogg|wav|fbx|psd)$/i;

function lineSymbol(language, line) {
  switch (language) {
    case 'TypeScript':
    case 'JavaScript': {
      const match = line.match(/^(?:\s*export\s+(?:default\s+)?(?:(?:declare|abstract|async)\s+)*(?:const\s+enum|class|interface|type|enum|function\s*\*?|const|let|var)|(?:async\s+|abstract\s+)?(?:class|function\s*\*?))\s+([$\w]+)/);
      return match?.[1];
    }
    case 'C#': {
      const namespace = line.match(/^\s*namespace\s+([\w.]+)/);
      if (namespace) return `namespace ${namespace[1]}`;
      const type = line.match(/^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|internal|protected|private|static|sealed|abstract|partial|readonly|ref|new|unsafe)\s+)*(class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+(\w+)/);
      if (type) {
        const unity = line.slice(type.index + type[0].length).split('{')[0].match(/:\s*[^/]*?\b(MonoBehaviour|ScriptableObject)\b/);
        return `${type[1]} ${type[2]}${unity ? ` : ${unity[1]}` : ''}`;
      }
      const member = line.match(/^\s*(?:\[[^\]]*\]\s*)*(?:public|internal|protected)\s+[^(){};=]+?\b(\w+)(?:<[^>{}()]+>)?\s*(?:\(|\{|=>|$)/);
      return member?.[1];
    }
    case 'Python':
      return line.match(/^(?:async\s+def|class|def)\s+(\w+)/)?.[1];
    case 'Lua': {
      const fn = line.match(/^\s*(?:local\s+)?function\s+([\w.:]+)/);
      if (fn) return fn[1];
      const lib = line.match(/^\s*(?!-).*?\brequire\s*\(?\s*["']([^"']+)["']/);
      return lib && `require(${lib[1]})`;
    }
    case 'Go':
      return line.match(/^\s*(?:type\s+|func\s+(?:\([^()]*\)\s*)?)(\w+)/)?.[1];
    case 'Rust':
      return line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|const|extern(?:\s+"[^"]+")?)\s+)*(?:struct|enum|trait|type|fn|union)\s+(\w+)/)?.[1];
    case 'C/C++': {
      const type = line.match(/^\s*(?:typedef\s+)?(?:class|struct|union|enum(?:\s+class)?|namespace)\s+(\w+)/);
      if (type) return type[1];
      const open = line.indexOf('(');
      if (open < 0 || /^\s*(?:return|if|while|for|switch|else)\b/.test(line)) return null;
      return line.slice(0, open).match(/^\s*[\w:<>][\w:<>, \t*&]*[\s*&]([\w:~]+)\s*$/)?.[1];
    }
    default:
      return null;
  }
}

function extractSymbols(file, language, lines, limit) {
  const symbols = [];
  let fence = null;
  for (const source of lines) {
    if (symbols.length >= limit) break;
    const line = source.slice(0, 2048);
    if (language === 'Markdown') {
      if (file.includes('/') && !file.startsWith('docs/')) break;
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1].startsWith(fence)) fence = null;
        continue;
      }
      if (!fence && /^#{1,2}\s+\S/.test(line)) symbols.push(line.trim());
    } else {
      const symbol = lineSymbol(language, line);
      if (symbol) symbols.push(symbol);
    }
  }
  return symbols;
}

function walk(root, subdir) {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const name = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !ignoredDirs.has(entry.name)) visit(name);
      else if (entry.isFile()) files.push(name);
    }
  }
  if (!subdir.split('/').some(dir => ignoredDirs.has(dir))) visit(subdir);
  return files;
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function scopeDirectory(root, subpath) {
  if (!subpath) return '';
  const target = path.resolve(root, subpath);
  if (!inside(root, target) || !fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()
    || !inside(root, fs.realpathSync(target))) {
    throw new UsageError(`--path 必须是项目中的目录：${subpath}`);
  }
  return path.relative(root, fs.realpathSync(target)).split(path.sep).join('/');
}

function projectFiles(root, scope, repository) {
  if (!repository) return walk(root, scope);
  const listing = gitOutput(root, ['--literal-pathspecs', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', scope || '.']);
  return [...new Set(listing.split('\0').filter(Boolean))];
}

function languageOf(file) {
  return languageByExtension.get(path.posix.extname(file).slice(1).toLowerCase()) ?? 'Other';
}

function sourceLines(buffer) {
  if (buffer.includes(0)) return null;
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
  if (!source) return [];
  const lines = source.split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function regularFile(root, file) {
  const full = path.join(root, file);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!stat?.isFile() || !inside(root, fs.realpathSync(full))) return null;
  return { full, size: stat.size };
}

function readPrefix(file, maxBytes) {
  const buffer = Buffer.alloc(Math.min(file.size, maxBytes));
  const fd = fs.openSync(file.full, 'r');
  try {
    return buffer.subarray(0, fs.readSync(fd, buffer));
  } finally {
    fs.closeSync(fd);
  }
}

function assemblyOf(file, lines) {
  try {
    const manifest = JSON.parse(lines.join('\n'));
    if (typeof manifest?.name === 'string') {
      const references = Array.isArray(manifest.references) ? manifest.references.filter(ref => typeof ref === 'string') : [];
      return { path: file, name: manifest.name, references };
    }
  } catch {
    // An unfinished manifest still belongs in the file list.
  }
  return null;
}

function architecture(root) {
  const documents = [];
  for (const name of ['AGENTS.md', 'ARCHITECTURE.md']) {
    const file = regularFile(root, name);
    if (!file) continue;
    const buffer = readPrefix(file, maxSourceBytes);
    if (buffer.includes(0)) continue;
    const excerpt = buffer.toString('utf8').split(/\r\n|\n|\r/, 120).join('\n').trimEnd();
    if (excerpt) documents.push({ path: name, excerpt });
  }
  return documents;
}

function fileRow(file) {
  const suffix = file.symbols.length ? ` — ${file.symbols.join(', ')}` : '';
  const count = file.lines === null ? '' : ` (${file.lines})`;
  return `- ${file.path}${count}${suffix}`;
}

function render(data, budget) {
  const omission = count => count ? `\n\n… 省略 ${count} 个文件。` : '';
  // Reserve enough room to always state the number of files outside either limit.
  const available = budget - omission(data.totalFiles).length;
  const changes = data.git.dirty ? '有改动' : '干净';
  const branch = data.git.branch ? `${data.git.branch}（${changes}）` : '非 Git 目录';
  const counts = Object.entries(data.languages).map(([lang, count]) => `${lang} ${count}`).join('、');
  let markdown = `# 项目地图\n\n目录：${data.cwd}\nGit：${branch}\n文件：${data.totalFiles}（${counts}）`;
  if (markdown.length > available) markdown = '# 项目地图'.slice(0, Math.max(0, available));

  const fileHeading = '\n\n## 目录与符号地图';
  const detailBudget = available - markdown.length - fileHeading.length;
  // Keep space for file routes when lengthy architecture notes compete with them.
  const routeReserve = Math.min(Math.max(0, Math.floor(detailBudget / 2)),
    data.files.reduce((sum, file) => sum + fileRow(file).length + path.posix.dirname(file.path).length + 8, 0));
  const detailLimit = available - fileHeading.length - routeReserve;
  const assemblies = [];
  for (const assembly of data.assemblies) {
    const heading = assemblies.length ? '' : '\n\n## Unity 程序集依赖';
    const row = `${heading}\n- ${assembly.name} → ${assembly.references.join(', ') || '无引用'}（${assembly.path}）`;
    if (markdown.length + row.length > detailLimit) break;
    markdown += row;
    assemblies.push(assembly);
  }
  const instructions = [];
  for (const document of data.instructions) {
    const heading = `\n\n## 架构红线 · ${document.path}\n\n`;
    const room = detailLimit - markdown.length - heading.length;
    if (room < 8) break;
    const excerpt = document.excerpt.length <= room ? document.excerpt : document.excerpt.slice(0, room - 2) + '\n…';
    instructions.push({ path: document.path, excerpt });
    markdown += heading + excerpt;
  }
  if (markdown.length + fileHeading.length <= available) markdown += fileHeading;
  const files = [];
  let group;
  for (const file of data.files) {
    const dir = path.posix.dirname(file.path);
    const heading = dir === group ? '' : `\n\n### ${dir}\n`;
    // A long heading or identifier should not hide the remaining file routes.
    let shown = file;
    let row = `${heading}\n${fileRow(shown)}`;
    if (markdown.length + row.length > available && file.symbols.length) {
      shown = { ...file, symbols: [] };
      row = `${heading}\n${fileRow(shown)} — …`;
    }
    if (markdown.length + row.length > available) continue;
    markdown += row;
    files.push(shown);
    group = dir;
  }
  const omittedFiles = data.totalFiles - files.length;
  markdown += omission(omittedFiles);
  if (markdown.length > budget) {
    markdown = [`省略${omittedFiles}`, `+${omittedFiles}`, String(omittedFiles), '…'].find(text => text.length <= budget) ?? '';
  }
  return { markdown, data: { ...data, assemblies, instructions, files, omittedFiles } };
}

export function buildRepoMap(cwd, options = {}) {
  const root = fs.realpathSync(cwd);
  const scope = scopeDirectory(root, options.path);
  const repository = isGitRepo(root);
  const paths = projectFiles(root, scope, repository).filter(file => !binaryExtension.test(file)).sort();
  const languages = {};
  const files = [];
  const assemblies = [];
  let totalFiles = 0;
  for (const file of paths) {
    const stat = regularFile(root, file);
    if (!stat) continue;
    const language = languageOf(file);
    const selected = files.length < (options['max-files'] ?? 200);
    let lines = null;
    if (selected && stat.size <= maxSourceBytes) {
      lines = sourceLines(fs.readFileSync(stat.full));
      if (!lines) continue;
    } else if (readPrefix(stat, 4096).includes(0)) {
      continue;
    }
    languages[language] = (languages[language] ?? 0) + 1;
    totalFiles++;
    if (!selected) continue;
    const symbols = lines ? extractSymbols(file, language, lines, options['max-symbols-per-file'] ?? 20) : [];
    files.push({ path: file, language, lines: lines?.length ?? null, symbols });
    if (language === 'Unity asmdef' && lines) {
      const assembly = assemblyOf(file, lines);
      if (assembly) assemblies.push(assembly);
    }
  }
  files.sort((a, b) => {
    const dirA = path.posix.dirname(a.path);
    const dirB = path.posix.dirname(b.path);
    return dirA < dirB ? -1 : dirA > dirB ? 1 : 0;
  });
  return render({
    cwd: root, git: { branch: repository ? gitBranch(root) : null, dirty: repository ? gitStatus(root).length > 0 : null },
    totalFiles, languages, assemblies, files, instructions: options['include-agents'] === false ? [] : architecture(root),
  }, (options['max-tokens'] ?? 3000) * 4);
}
