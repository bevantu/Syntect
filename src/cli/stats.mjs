import { clearRuns, readRuns, summarizeRuns } from '../core/telemetry.mjs';
import { UsageError } from '../core/config.mjs';

export function stats(ctx) {
  const { options } = ctx;
  if (options.clear) {
    if (options.repo !== undefined || options.since !== undefined) {
      throw new UsageError('--clear 会清空所有记录，请单独使用；--repo 与 --since 用于筛选报告。');
    }
    clearRuns(ctx);
    return { data: { cleared: true }, markdown: '已清空本机的 Syntect 运行记录。' };
  }
  const { runs, skipped } = readRuns(ctx);
  const data = { ...summarizeRuns(runs, options), skipped };
  const lines = [`# Syntect 运行统计（${data.count} 次）`, '', '## 命令耗时', '',
    '| 命令 | 次数 | 总耗时 ms | 平均 ms |', '|---|---:|---:|---:|'];
  for (const [name, group] of Object.entries(data.commands)) {
    lines.push(`| ${name} | ${group.count} | ${group.totalMs} | ${Math.round(group.averageMs)} |`);
  }
  lines.push('', '## Codex Token 用量', '', '| 模型 | 推理档位 | 输入 | 缓存输入 | 输出 | 合计 |', '|---|---|---:|---:|---:|---:|');
  for (const m of data.models) lines.push(`| ${m.model} | ${m.effort} | ${m.input} | ${m.cachedInput} | ${m.output} | ${m.total} |`);
  const { passed, attempted, rate } = data.verification;
  lines.push('', `独立验证首次通过率：${attempted ? `${passed}/${attempted}（${(rate * 100).toFixed(1)}%）` : '尚无验证记录'}`,
    '', '## Antigravity 额度变化', '');
  if (!data.quotaChanges.length) lines.push('暂无可比较的额度快照。');
  for (const q of data.quotaChanges) {
    const change = q.changes.map(c => `${c.field} ${c.before} → ${c.after}（${c.delta}）`).join('、');
    lines.push(`- ${q.timestamp} ${q.repo} · ${change || JSON.stringify([q.before, q.after])}`);
  }
  lines.push('', '## 最近 10 次运行', '', '| 时间 | 仓库 | 命令 | 耗时 ms | 退出码 |', '|---|---|---|---:|---:|');
  for (const r of data.recent) lines.push(`| ${r.timestamp} | ${r.repo} | ${r.command} | ${r.durationMs} | ${r.exitCode} |`);
  if (skipped) lines.push('', `已跳过 ${skipped} 条损坏的记录。`);
  return { data, markdown: lines.join('\n') };
}
