#!/usr/bin/env node
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error('Syntect 需要 Node.js 22 或更新版本。');
  process.exitCode = 1;
} else {
  const { main } = await import('../src/cli/index.mjs');
  process.exitCode = await main();
}
