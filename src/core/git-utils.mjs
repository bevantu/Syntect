import { spawn, spawnSync } from 'node:child_process';

export function git(cwd, args) {
  return spawnSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true,
  });
}

export function gitOutput(cwd, args) {
  const result = git(cwd, args);
  if (result.status !== 0) {
    throw new Error(`Git 操作失败：${result.error?.message || result.stderr.trim() || args[0]}`);
  }
  return result.stdout;
}

export function isGitRepo(cwd) {
  const result = git(cwd, ['rev-parse', '--is-inside-work-tree']);
  return result.status === 0 && result.stdout.trim() === 'true';
}

export function gitBranch(cwd) {
  const branch = git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (branch.status === 0) return branch.stdout.trim();
  const head = git(cwd, ['rev-parse', '--short', 'HEAD']);
  return head.status === 0 ? head.stdout.trim() : null;
}

export function gitStatus(cwd) {
  if (!isGitRepo(cwd)) return [];
  return gitOutput(cwd, ['status', '--short', '--untracked-files=all', '--', '.']).split('\n').filter(Boolean);
}

// Test runners can print gigabytes. Drain both pipes, retaining a marked tail of each.
export async function runShell(command, cwd, env = process.env) {
  const child = spawn(command, { shell: true, cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const limit = 65536;
  function capture(stream) {
    stream.setEncoding('utf8');
    let tail = '';
    let truncated = false;
    stream.on('data', chunk => {
      tail += chunk;
      if (tail.length > limit) {
        truncated = true;
        tail = tail.slice(-limit);
      }
    });
    return () => (truncated ? '[已截断较早的输出]\n' : '') + tail;
  }
  const stdout = capture(child.stdout);
  const stderr = capture(child.stderr);
  let failure;
  child.on('error', error => { failure = error.message; });
  return new Promise(resolve => child.on('close', (code, signal) => resolve({
    command, exitCode: code ?? 1, stdout: stdout(),
    stderr: [stderr(), failure, signal && `终止信号 ${signal}`].filter(Boolean).join('\n'),
  })));
}
