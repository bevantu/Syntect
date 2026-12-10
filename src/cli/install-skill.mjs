import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { userHome } from '../core/config.mjs';

export function installSkill({ cwd, env, options }) {
  const root = options.target ? resolve(cwd, options.target) : join(userHome(env), '.gemini', 'antigravity', 'skills');
  const directory = join(root, 'syntect-collab');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'SKILL.md');
  copyFileSync(new URL('../../skills/syntect-collab/SKILL.md', import.meta.url), path);
  return { data: { path }, markdown: `协作指南已安装到 ${path}` };
}
