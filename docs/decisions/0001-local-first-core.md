# ADR 0001 — 独立 IDE、本地优先、模块化借用

状态：建议采纳，待 runtime spike 通过。日期：2026-12-10。

## 背景
用户希望独立的 AI Agent 优先型 IDE，不是 T3 Code 的插件。不同模型负责不同开发阶段；稀缺设计模型依靠项目地图和按需证据而非全量扫描。

## 决策
Cindy 是主要源码供体，不是整体产品 fork；优先复用文件浏览、项目知识、低层 Codex 与 ACP transport/terminal。T3 Code、Orca 分别提供运行时/工作流及 Git/协议兼容参考和低耦合模块。将上游候选放入 vendor，核心代码独立。

建议 Electron + React + TypeScript，Monaco、xterm.js、Node 本地运行时、SQLite、Git、ripgrep、Tree-sitter、MCP/ACP。暂不纳入云端、移动端、远程控制、在线插件市场、全量向量数据库、完整传统 IDE 插件生态。

单一任务状态机拥有任务、阶段、证据、契约与审批；Agent 的原生会话是执行载体而非事实源。IPC/API 对 renderer 暴露最小权限，用户批准与 Agent tool call 不能共用同一信任身份。

## 代价与替代方案
完全 fork Cindy 可短期获得 UI 但带入大量产品专用依赖和服务；整体移植 T3 Code 的 Effect runtime 会牵连 contracts/shared/orchestration；整体移植 Orca 会牵连多平台/远程/工作区 graph。均不在当前范围。若低层候选不兼容实际官方 Harness 版本，以最薄可替换协议适配器或官方 SDK 替代，保留核心 DTO。

## 验收
本地启动不依赖第三方产品云后台；实际账号可枚举用户有权使用的模型；验证只读调研、可取消执行、审批拦截、无凭证日志泄露、断线恢复。禁止未测先宣称可用。
