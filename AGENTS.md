# Syntect 项目工程约定

## 当前任务
P0 是源码审计与可移植基础模块验证，不是已经完成的 IDE。正式产品名称为 Syntect；仍应避免将品牌字符串散落到核心协议和存储键中。

## 架构边界
- 单一本地任务与运行时状态源；核心协议不得依赖 Cindy、T3 Code 或 Orca 的产品数据模型。
- Provider 使用官方认证及运行接口。模型 ID 来自实际模型目录，失败不可静默替代模型。
- 上游源码放在 vendor，隔离于正式 workspace；必须保留许可证、来源 Commit、源文件哈希、修改记录。
- 新增适配模块前验证依赖闭包、授权边界、取消、超时、进程回收、日志脱敏与平台兼容性。
- Architect/Researcher/Reviewer 默认只读业务源码；写入权限只在用户批准后的实施阶段授予。Worktree 不是安全沙箱。
- 项目地图是索引，不是事实源；证据绑定实际源码和工作区快照。地图错误须经原始证据确认。
- 不读取或提交凭证、环境秘密、私密项目内容、模型会话全文作为测试数据。使用合成 fixtures。
- 每次功能变更同步维护相关设计、协议、路线文档。更新测试和验收记录；不把未运行测试写成已通过。
- 不擅自推送用户项目代码、合并 PR 或部署；本仓库的开发提交依照用户授权执行。

## 路由
先阅读 README、docs/architecture/upstream-reuse-audit.md、docs/decisions/0001-local-first-core.md 与 docs/roadmap/foundation.md。核对 vendor/*/*-import.json 了解第三方源码来源。执行 node scripts/verify-vendor.mjs 检查已登记源码完整性。
