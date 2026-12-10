import { statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig, UsageError } from '../core/config.mjs';
import { help, parse } from './args.mjs';

export async function main(argv = process.argv.slice(2)) {
  try {
    const { command, options, positionals } = parse(argv);
    if (options.version) {
      console.log(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version);
      return 0;
    }
    if (!command || options.help) {
      console.log(help(command));
      return 0;
    }
    const cwd = resolve(options.cwd ?? '.');
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`工作目录不存在或不是目录：${cwd}`);
    const env = process.env;
    const config = loadConfig(cwd, env);
    const handlerName = { 'review-pack': 'reviewPack', 'install-skill': 'installSkill' }[command] ?? command;
    const module = await import(`./${command}.mjs`);
    const result = await module[handlerName]({ cwd, env, options, positionals, config });
    console.log(options.json ? JSON.stringify(result.data, null, 2) : result.markdown);
    return result.exitCode ?? 0;
  } catch (error) {
    const message = 'Syntect 错误：' + error.message;
    console.error(argv.includes('--json') ? JSON.stringify({ error: message }) : message);
    return error.exitCode ?? 1;
  }
}
