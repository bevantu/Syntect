# Vendored source candidates

本目录是 P0 审计导入区，不是已验证的正式 runtime，不作为 pnpm workspace 自动参与构建。

## 已迁入
- Cindy：project-context 的发现、知识文件、manifest、TOC、Git 和忽略规则；file-browser-core；Codex app-server 低层 client、stdio、transport、protocol、model listing 与 tracing；ACP line decoder；本地 terminal PTY 与 shell 基础候选；context footprint。
- T3 Code：modelShortName、pathExpansion、ACP stderr 规范化/脱敏及两个上游测试。
- Orca：worktree porcelain、Git C-quoted path、Git ref、cat-file batch framing、packed refs、PTY process table、Antigravity tool-input aliases；两个内部类型/守卫已做最小依赖裁剪。

## 注意
Cindy ptyManager 仍依赖上游 logger、Electron 与 node-pty；项目知识路径与同步逻辑需要改造。Cindy file browser 是操作能力而非沙箱。上游测试仅迁入 T3 的两个，尚未运行。上游日志、错误、协议和产品私有扩展需要单独审查。高层 Agent、完整终端与 Git worktree 管理尚未导入或接通。

后续在 packages 中实现独立的公开接口与适配器，按需调用经测试的候选模块。不要将 vendor 整体暴露给模型，也不要运行未经审查的上游 CLI。使用 node scripts/verify-vendor.mjs 检验原样及修改后的 Git blob SHA。
