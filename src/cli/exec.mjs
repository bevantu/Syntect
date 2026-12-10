import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { codexArgs, codexEnvironment, discoverCodex, proxyEndpoints, runCodex } from '../core/codex-runner.mjs';
import { readSpec, UsageError } from '../core/config.mjs';
import { gitStatus, runShell } from '../core/git-utils.mjs';
import { agySnapshot, recordRun } from '../core/telemetry.mjs';

function executionPrompt(ctx) {
  const { cwd, options } = ctx;
  const prompt = [
    '按已确认的任务在当前工作区实施。合理的局部细节可自行决定。',
    '遇到架构冲突、公共接口变更或超出 Spec 范围的阻塞项时停止并上报。勿自行修改 Spec。',
    '禁止执行 git commit、git push 或破坏性 Git 操作。完成后列出改动文件、自测结果与遗留风险。',
  ];
  const agents = path.join(cwd, 'AGENTS.md');
  if (existsSync(agents)) {
    prompt.push('先阅读并严格遵守项目根目录 AGENTS.md。');
    // The fresh worktree may not have the user's uncommitted project instructions.
    if (options.worktree) prompt.push('本次任务使用的 AGENTS.md\n\n' + readFileSync(agents, 'utf8'));
  }
  if (options.spec) prompt.push(`阅读并遵守 Spec（${options.spec}）\n\n${readSpec(cwd, options.spec)}`);
  if (options.prompt) prompt.push(options.prompt);
  if (!options.spec && !options.prompt?.trim()) prompt.push('正式执行时，用 --spec 或 --prompt 提供任务内容。');
  if (options.verify) prompt.push(`请自行验证改动。Syntect 还会独立运行：${options.verify}`);
  return prompt.join('\n\n');
}

function displayArg(arg) {
  return /^[\w./:=+-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'";
}

function dryRun(ctx, task) {
  const binary = discoverCodex(ctx) ?? 'codex';
  const args = codexArgs(task, '<temporary-directory>/last-message.txt');
  const promptPreview = task.prompt.length > 1500 ? task.prompt.slice(0, 1500) + '\n…' : task.prompt;
  const proxy = proxyEndpoints(codexEnvironment(ctx));
  const command = [binary, ...args].map(displayArg).join(' ');
  const data = { dryRun: true, cwd: ctx.cwd, binary, args, command, model: task.model, effort: task.effort,
    sandbox: task.sandbox, worktree: task.worktree, verify: ctx.options.verify ?? null, proxy, promptPreview };
  const markdown = [
    '# Syntect 执行预览', `工作目录 ${ctx.cwd}`, command,
    '最后的 - 从标准输入读取任务。临时目录名称会在运行时分配。',
    `代理 ${Object.entries(proxy).map(([key, value]) => `${key}=${value}`).join(' ') || '未设置'}`,
    `独立验证 ${data.verify ?? '未指定'}`, '## 任务摘要', promptPreview,
  ].join('\n\n');
  return { data, markdown };
}

export async function exec(ctx) {
  const { cwd, options, config } = ctx;
  if (!options.spec && !options.prompt?.trim() && !options['dry-run']) {
    throw new UsageError('exec 需要 --spec <文件> 或 --prompt <任务>。');
  }
  const sandbox = options.sandbox ?? 'workspace-write';
  if (!['read-only', 'workspace-write'].includes(sandbox)) {
    throw new UsageError('--sandbox 只接受 read-only 或 workspace-write。');
  }
  const task = { model: options.model ?? config.model, effort: options.effort ?? config.effort,
    sandbox, worktree: Boolean(options.worktree), prompt: executionPrompt(ctx) };
  if (options['dry-run']) return dryRun(ctx, task);

  const started = Date.now();
  const agyBefore = await agySnapshot(ctx);
  let result, verify = null, changedFiles = [];
  let exitCode = 1;
  try {
    result = await runCodex(ctx, task);
    if (result.workingDirectory) {
      if (options.verify) verify = await runShell(options.verify, result.workingDirectory, ctx.env);
      changedFiles = gitStatus(result.workingDirectory);
    }
    exitCode = result.workingDirectory && result.exitCode === 0 && (!verify || verify.exitCode === 0) ? 0 : 1;
  } catch (error) {
    exitCode = error instanceof UsageError ? 2 : 1;
    throw error;
  } finally {
    const agyAfter = await agySnapshot(ctx);
    recordRun(ctx, { command: 'exec', spec: options.spec ?? null, model: task.model, effort: task.effort,
      durationMs: Date.now() - started, tokens: result?.tokens ?? null, exitCode, verify, changedFiles, agyBefore, agyAfter,
      workingDirectory: result?.workingDirectory ?? null });
  }
  const data = { model: task.model, effort: task.effort, sandbox, workingDirectory: result.workingDirectory,
    message: result.message, codexExitCode: result.exitCode, stderr: result.stderr, tokens: result.tokens,
    verify, changedFiles, exitCode };
  const markdown = [
    '# Syntect 实施报告', `Codex 退出码 ${result.exitCode}`, `工作目录 ${result.workingDirectory ?? '未确定'}`,
    result.message, result.stderr, verify && `## 独立验证 · 退出码 ${verify.exitCode}\n\n${verify.command}\n\n${verify.stdout}\n${verify.stderr}`,
    '## 工作区改动', changedFiles.join('\n') || '未发现 Git 改动',
    `Codex token 用量 ${result.tokens.total}`,
  ].filter(Boolean).join('\n\n');
  return { data, markdown, exitCode };
}
