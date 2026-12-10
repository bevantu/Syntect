import { appendFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const agents = `# 项目协作约定

## 架构红线
记录从源码中无法直接看出的设计决定、模块边界和禁止事项。

## 核心入口
列出启动入口、核心模块，以及它们分别负责什么。

## 构建与测试
给出本项目真实可执行的构建、测试与验证命令。

## 常见避坑点
说明环境要求、兼容约束和容易遗漏的边界条件。
`;
const spec = `# 需求名称

## 目标
描述用户期望看到的结果。

## 非目标
列出本次范围之外的工作。

## 设计决策
记录已确认的方案及理由。

## 改动范围预期
列出可能涉及的模块、接口和文档。

## 验收标准
- [ ] 写出可观察、可验证的成功条件。

## 验证命令
填入从项目根目录可直接执行的命令。

## 架构升级上报条件
遇到架构红线冲突、公共接口变化或超出范围的阻塞时，停止实施并交回 Architect 确认。
`;

export function init({ cwd, options }) {
  const actions = [];
  function template(path, content) {
    const file = join(cwd, path);
    try {
      writeFileSync(file, content, { flag: 'wx' });
      actions.push(`已创建 ${path}`);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (options.force && lstatSync(file).isFile()) {
        writeFileSync(file, content);
        actions.push(`已更新 ${path}`);
      } else actions.push(`已跳过已有 ${path}`);
    }
  }
  template('AGENTS.md', agents);
  const dir = 'docs/specs';
  const created = mkdirSync(join(cwd, dir), { recursive: true });
  actions.push(`${created ? '已创建' : '已存在'} ${dir}/`);
  template('docs/specs/_TEMPLATE.md', spec);
  const path = join(cwd, '.gitignore');
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info?.isFile()) {
    const existing = readFileSync(path, 'utf8');
    if (existing.split(/\r?\n/).some(line => /^\/?\.syntect-tmp\/?$/.test(line.trim()))) {
      actions.push('已跳过已有 .syntect-tmp/ 忽略规则');
    } else {
      const eol = existing.includes('\r\n') ? '\r\n' : '\n';
      appendFileSync(path, (existing && !existing.endsWith('\n') ? eol : '') + '.syntect-tmp/' + eol);
      actions.push('已将 .syntect-tmp/ 加入 .gitignore');
    }
  } else if (!info && options.gitignore) template('.gitignore', '.syntect-tmp/\n');
  else actions.push('已跳过 .gitignore');
  return { data: { actions }, markdown: actions.join('\n') };
}
