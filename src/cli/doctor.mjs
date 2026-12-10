import path from 'node:path';
import {
  codexEnvironment, codexVersion, discoverCodex, executable, findProgram, probe, proxyEndpoints,
} from '../core/codex-runner.mjs';

export function discoverRipgrep(env, cwd, codex, resources = '/Applications/ChatGPT.app/Contents/Resources') {
  const name = process.platform === 'win32' ? 'rg.exe' : 'rg';
  return findProgram('rg', env, cwd)
    || executable(path.join(resources, name))
    || executable(path.join(resources, 'codex-cli/codex-path', name))
    || (codex && (executable(path.resolve(path.dirname(codex), '../codex-path', name))
      || executable(path.join(path.dirname(codex), name))));
}

export async function doctor(ctx) {
  const { cwd, config } = ctx;
  const env = codexEnvironment(ctx);
  const git = findProgram('git', env, cwd);
  const codex = discoverCodex(ctx);
  const nodeOk = Number(process.versions.node.split('.')[0]) >= 22;
  const gitOk = Boolean(git && probe(git, ['--version'], cwd, env).ok);
  const repository = gitOk && probe(git, ['rev-parse', '--is-inside-work-tree'], cwd, env).stdout === 'true';
  const version = codex ? codexVersion(codex, cwd, env) : { version: null, outdated: null };
  const loggedIn = codex ? probe(codex, ['login', 'status'], cwd, env).ok : null;
  const rg = discoverRipgrep(env, cwd, codex);
  const agy = findProgram('agy', env, cwd);
  const proxy = proxyEndpoints(env);
  const ready = Boolean(nodeOk && gitOk && repository && version.version && loggedIn);
  const data = { ready, node: { version: process.versions.node, supported: nodeOk },
    git: { path: git, available: gitOk, repository }, codex: { path: codex, ...version, loggedIn },
    rg: { path: rg, nodeFallback: !rg }, agy: { path: agy, optional: true }, proxy, config: config.paths };
  const markdown = [
    `# Syntect 环境检查 · ${ready ? '已就绪' : '尚未就绪'}`,
    `- Node.js ${process.version} · ${nodeOk ? '符合要求' : '需要 22 或更高版本'}`,
    `- Git ${gitOk ? git : '未找到或不可用'} · ${repository ? '当前目录在仓库中' : '当前目录不在 Git 仓库中'}`,
    `- Codex ${codex ?? '未找到，请安装或设置 --codex-bin'} · ${version.version ?? '版本未知'}${version.outdated ? '（建议升级到 0.166.0 或更高版本）' : ''} · ${loggedIn ? '已登录' : '未确认登录'}`,
    `- rg ${rg ?? '未找到，已启用纯 Node 回退'}`,
    `- agy ${agy ?? 'optional / not found'}`,
    `- 代理 ${Object.entries(proxy).map(([key, value]) => `${key}=${value}`).join(' ') || '未设置'}`,
    `- 全局配置 ${config.paths.global}`,
    `- 项目配置 ${config.paths.project}`,
  ].join('\n');
  return { data, markdown };
}
