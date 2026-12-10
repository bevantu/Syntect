import { homedir } from 'node:os';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export class UsageError extends Error {
  exitCode = 2;
}

export const efforts = ['low', 'medium', 'high', 'xhigh', 'ultra'];
const defaults = { model: 'gpt-6.2-astra', effort: 'high', locatorEffort: 'medium' };

export function userHome(env = process.env) {
  return (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir();
}

function readConfig(file) {
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new UsageError(`无法读取配置 ${file}（${error.message}）`);
  }
  let config;
  try {
    config = JSON.parse(source);
  } catch {
    throw new UsageError(`配置文件不是有效 JSON：${file}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new UsageError(`配置文件应为 JSON 对象：${file}`);
  }
  const values = {};
  for (const key of ['model', 'locatorModel', 'effort', 'locatorEffort', 'codexBin', 'proxy']) {
    if (!Object.hasOwn(config, key)) continue;
    const value = config[key];
    if (typeof value !== 'string' || !value.trim()) throw new UsageError(`${file} 的 ${key} 需要非空文本`);
    if (key.toLowerCase().endsWith('effort') && !efforts.includes(value)) {
      throw new UsageError(`${file} 的 ${key} 可选值：${efforts.join(', ')}`);
    }
    values[key] = value;
  }
  return values;
}

export function loadConfig(cwd, env = process.env) {
  const home = userHome(env);
  const paths = { global: join(home, '.syntect', 'config.json'), project: join(cwd, '.syntect.json') };
  const config = { ...defaults, ...readConfig(paths.global), ...readConfig(paths.project), paths, home };
  config.locatorModel ??= config.model;
  return config;
}

export function readSpec(cwd, file) {
  const path = resolve(cwd, file);
  try {
    if (!statSync(path).isFile()) throw new Error('需要普通文件');
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new UsageError(`无法读取 Spec ${path}（${error.message}）`);
  }
}
