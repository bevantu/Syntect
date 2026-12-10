import { parseArgs } from 'node:util';
import { efforts, UsageError } from '../core/config.mjs';

const globalOptions = { cwd: '<dir>', help: '', version: '' };
const codex = { 'codex-bin': '<path>', proxy: '<url>' };
const model = { model: '<model>', effort: '<level>' };

export const commands = {
  doctor: { about: '检查工具、登录状态、代理与项目环境', options: { json: '', ...codex } },
  init: { about: '初始化架构约定与需求模板', options: { force: '', gitignore: '' } },
  map: { about: '查看当前项目地图与多语言符号', options: { json: '', path: '<subpath>', 'max-files': '<n>', 'max-symbols-per-file': '<n>',
    'max-tokens': '<n>', 'include-agents': '', 'no-include-agents': '' } },
  locate: { about: '只读定位问题，并从磁盘截取源码原文', argument: ' "<question>"', options: { json: '', ...codex, ...model,
    'max-lines': '<n>', 'max-total-lines': '<n>', out: '<file>' } },
  exec: { about: '按已确认的需求实施并独立验证', options: { json: '', ...codex, ...model, spec: '<file>', prompt: '<text>',
    sandbox: '<mode>', worktree: '', verify: '<cmd>', 'dry-run': '' } },
  'review-pack': { about: '收集变更、验收标准与独立测试输出', options: { json: '', spec: '<file>', base: '<ref>',
    'test-cmd': '<cmd>', 'max-diff-lines': '<n>', out: '<file>' } },
  stats: { about: '汇总本机运行次数、耗时和用量', options: { json: '', repo: '<name>', since: '<days>', clear: '' } },
  'install-skill': { about: '安装 Antigravity 协作指南', options: { target: '<dir>' } },
};

export function help(command) {
  const usage = opts => Object.entries(opts).map(([key, value]) => `--${key}${value ? ' ' + value : ''}`).join('  ');
  const lines = ['Syntect · Antigravity × Codex', '', '用法：syntect <command> [选项]', '通用：--cwd <dir>  --help / -h  --version / -V'];
  for (const [name, { about, options, argument = '' }] of Object.entries(commands)) {
    if (!command || name === command) lines.push('', `  ${name}${argument}  ${about}`, '    ' + usage(options));
  }
  lines.push('', '输出：默认可读文本；支持 --json 的命令可输出 JSON。',
    '退出码：0 成功，1 运行或验证失败，2 参数、Spec 或配置有误。');
  return lines.join('\n');
}

export function parse(argv) {
  const all = Object.assign({}, globalOptions, ...Object.values(commands).map(c => c.options));
  const definitions = Object.fromEntries(Object.entries(all).map(([key, placeholder]) => [key, { type: placeholder ? 'string' : 'boolean' }]));
  definitions.help.short = 'h';
  definitions.version.short = 'V';
  let result;
  try {
    result = parseArgs({ args: argv, options: definitions, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(`参数错误：${error.message}。请用 --help 查看用法。`);
  }
  const { values: options, positionals: [command, ...positionals] } = result;
  if (!command) {
    if (Object.keys(options).some(k => !Object.hasOwn(globalOptions, k))) throw new UsageError('请指定子命令。');
    return { command, options, positionals };
  }
  if (!Object.hasOwn(commands, command)) throw new UsageError(`未知命令：${command}。请用 --help 查看用法。`);
  if (options.help || options.version) return { command, options, positionals };
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(globalOptions, key) && !Object.hasOwn(commands[command].options, key)) {
      throw new UsageError(`${command} 不支持 --${key}。`);
    }
    if (typeof value === 'string' && !value.trim()) throw new UsageError(`--${key} 需要非空参数。`);
    if (key.startsWith('max-') || key === 'since') {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new UsageError(`--${key} 需要非负整数。`);
      options[key] = Number(value);
    }
  }
  if (options['no-include-agents']) options['include-agents'] = false;
  if (options.effort && !efforts.includes(options.effort)) throw new UsageError(`--effort 可选值：${efforts.join(', ')}`);
  if (options.sandbox && !['read-only', 'workspace-write'].includes(options.sandbox)) {
    throw new UsageError('--sandbox 可选值：read-only、workspace-write');
  }
  if (command === 'locate' ? positionals.length !== 1 || !positionals[0].trim() : positionals.length > 0) {
    throw new UsageError(command === 'locate' ? 'locate 需要一个问题；请把包含空格的问题放在引号内。' : `${command} 收到多余的位置参数。`);
  }
  return { command, options, positionals };
}
