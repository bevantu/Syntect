# 开源基座源码审计与模块复用矩阵（P0）

日期：2026-12-10。状态：静态源码抽查及第一批迁移完成；构建/跨平台运行验证未完成。

## 1. 产品与结论

Syntect 是独立的 AI Agent 优先型 IDE，完全本地优先（无 Syntect 自建云后台依赖；模型本身仍经用户的官方认证调用远端服务）。不 fork 三个完整应用，不把三个产品的会话/任务状态库混合。Cindy 为首选主要源码供体；T3 Code 作为 Provider 设计、上下文交接、用量与工作流参考及小型模块供体；Orca 作为 Git/worktree 与 Antigravity 兼容性供体。此选择是模块级而非整仓继承，待端到端 spike 验证后冻结 runtime。

分类：R 原样复用候选；A 必须适配后使用；W 按源码设计参考重写；N 自研新增；X 不进入 MVP。导入只是候选入库，不代表可用或已激活。

## 2. 版本与许可证

| 仓库 | Commit | LICENSE | 访问 |
|---|---|---|---|
| makecindy/cindy | adaba5f5fa4e2ac16700129ffc657457d3c9ff31 | Apache-2.0 | [固定源码](https://github.com/makecindy/cindy/tree/adaba5f5fa4e2ac16700129ffc657457d3c9ff31) |
| pingdotgg/t3code | d0bac93c86162ffbb7aa4bb9adfc0fa8b0b96f3b | MIT | [固定源码](https://github.com/pingdotgg/t3code/tree/d0bac93c86162ffbb7aa4bb9adfc0fa8b0b96f3b) |
| stablyai/orca | c18317f68d99db1dccf1c8138284dbd1d26d0984 | MIT | [固定源码](https://github.com/stablyai/orca/tree/c18317f68d99db1dccf1c8138284dbd1d26d0984) |

完整 Git tree 已读取；审计覆盖核心候选文件和部分入口、package manifest、许可证及 import 关系，不是三套代码全部逐行安全审计。

## 3. Cindy

| 源码路径 / 符号 | 实际职责与依赖 | 决策与目标 |
|---|---|---|
| packages/project-context/src/discovery.ts / discoverModules | Node fs/path、js-yaml、micromatch；workspace/module roots 和有限深度源码发现 | R→A：迁入；增强 Unity、非 monorepo、已有文档检测和 ID 冲突 |
| .../knowledge.ts / readKnowledgeFile, writeKnowledgeFile | gray-matter；frontmatter + Markdown；临时文件替换 | R→A：迁入；校验 schema、路径与并发 |
| .../manifest.ts / findKnowledgeIdsForFile | YAML manifest、covers glob | A：迁入；稳定 ID、依赖反向索引、快照与验证状态；不只比较同步 commit |
| .../toc.ts / renderToc | 按 manifest 生成限长入口文档 | R→A：迁入；去 Cindy 路径绑定、按角色预算加载 |
| .../config.ts, git.ts, ignore.ts | .cindy/project-knowledge；含旧目录迁移；simple-git 比较 from..to；根 gitignore | A：迁入；移除产品旧数据迁移，处理 dirty/staged/untracked/rename/worktree/无 HEAD；排除秘密和大生成目录 |
| .../commands/init.ts, refresh.ts, update.ts, query.ts | 初始化骨架、刷新、更新、查询 | W：参考控制流程；不迁入 CLI 和自动写旧项目机制 |
| .../adapters/factory.ts | 仅 claude-code 分支实现；codex/custom 抛出未实现错误 | W：由 Syntect Router 替代 |
| packages/file-browser-core/src/index.ts, scanner.ts, ignore.ts, listAllFiles.ts, search/RipgrepSearcher.ts, textFileExts.ts, filePathPolicy.ts | Node fs、ripgrep、ignore；文件树、读写、分段、查询、系统路径约束 | R→A：全部十个 src TS 迁入；通过独立 SourceService 暴露只读工具，强化真实路径、symlink、授权根、长度、超时与取消 |
| packages/maker-core/src/agents/codex/app-server/client.ts / AppServerClient | 请求/通知关联、超时与错误、过大消息；本地 Logger/Transport/Protocol/tracing | R→A：迁入低层 client 及静态相对 import 所需文件；编写 CodexHarness |
| .../app-server/stdioTransport.ts / createStdioTransport | spawn 官方 codex app-server；stdio 事件、退出及清理 | A：迁入；可执行文件可信来源、进程所有权、环境变量最小化、取消/重连；不得执行未审核的命令 |
| .../app-server/protocol.ts, list-models.ts, transport.ts, response-timing.ts, rust-tracing.ts | JSON-RPC 和模型分页、进程通信、诊断 | R→A：迁入；协议版本兼容和日志脱敏 |
| .../app-server/host.ts / AppServerHost | 高层 thread/turn、approval、auth、MCP；依赖 BaseAgent 和 external-auth 等 | W：参考，不直接整体导入；保持用户认证，重新实现最薄 host |
| packages/maker-core/src/agents/acp/line-transport.ts / AcpLineDecoder | 按行解析 UTF-8/分块和限长 | R：迁入；需要分块、过长、UTF-8 测试 |
| .../agents/acp/connection.ts, protocol.ts, session.ts, acp-agent.ts | ACP RPC 和 session；connection 依赖 maker-shared error-redaction，protocol 依赖 usage-format 类型；高层 session 依赖插件、权限、BaseAgent、记忆等 | A/W：参考并按官方 ACP 接口做独立 client/适配器；未迁入高层，避免云/插件依赖 |
| .../agents/shared/context-footprint.ts | UTF-8 bytes、系统块和 MCP schema footprint | R：迁入；bytes 不能当成真实 Token |
| apps/desktop/src/main/terminal/ptyFactory.ts, shellResolver.ts, ptyManager.ts | node-pty、平台 shell、滚动缓存、owner 生命周期；ptyManager 依赖 Electron 与上游 logger | R/A：迁入；替换 logger 和 owner/IPC；native ABI/Windows ConPTY/macOS PTY 测试 |
| apps/desktop/src/main/terminal/terminalService.desktop.ts | HostTerminalService + app session lifecycle | W：Syntect 自己实现 local IPC |
| apps/desktop/src/main/local-agent/runtime.ts, server.ts | Maker、会话、provider、grant、配对等本地服务 | W：参考鉴权和事件；不引入配对/设备/云共享 |
| apps/desktop/src/main/git-review/diffParser.ts | raw Git diff / hunks；引用产品 ReviewWire 类型 | A 候选：分离公共 Diff DTO 后再引入；本批未导入 |
| packages/maker-core/src/maker.ts, session.ts；package.json | 零 Electron 依赖的逻辑 core，但依赖 maker-shared、model-providers、Claude SDK 等 | A/W：抽取真正需要的局部，保持单一运行时；不整包拷贝 |
| apps/mobile, device-link, companion-cloud, remote-host / model proxy / IM | 移动、远程及服务集成 | X：先排除，不包含在本批 |

事实来源为固定版本的上表路径；实际迁入源码见 vendor/cindy 及四份 import.json。桌面 UI 仍需验证独立本地启动路径；当前不声称 Cindy 完整 app 可脱离全部后端依赖。

## 4. T3 Code

| 源码路径 / 符号 | 依赖与判断 | 决策 |
|---|---|---|
| packages/provider-core/src/server/ProviderAdapter.ts | 约 37 KB；大量 @t3tools/contracts、Effect Context/Schema/Stream；产品运行状态与 DTO | W：参考能力/生命周期，设计 Syntect AgentHarness 接口 |
| packages/provider-acp/src/server/adapter.ts | 约 599 KB；provider-core、contracts、shared、Effect、diff 等 | A/W：禁止整文件直接进入；先实现所需最小 ACP client 与 dialect |
| packages/effect-acp/src/client.ts, protocol.ts, _generated/schema*.gen.ts | Effect RPC、ACP v1/v2；生成 schema 体量约 1 MB，生成来源及依赖版本需单审 | A 候选：若 Cindy/官方 ACP 最薄方案不满足，才隔离采用；本批不搬整套 |
| packages/effect-codex-app-server | Effect RPC 低层 | A 候选：Cindy 低层已足够作为初始候选，避免重复实现 |
| packages/provider-core/src/server/handoffBudget.ts | 16k 默认配置；原生 session identity、turn/usage projection、T3 contracts | W：参考预算和上下文 handoff 思路；Syntect 使用任务证据，不默认转发完整 transcript |
| packages/provider-core/src/modelShortName.ts | 无内部运行依赖 | R：源码及上游测试迁入；显示名称不作为调用 modelId |
| .../server/pathExpansion.ts | Node path；有限环境路径展开 | R：迁入；限定环境变量/根目录 |
| packages/provider-acp/src/server/stderr.ts | ACP 诊断尾部限制和路径/Token/URL 脱敏 | R→A：源码及上游测试迁入；补充秘密 redaction，不当作完整防泄漏措施 |
| packages/shared/src/grepOutput.ts | 归一化 grep 结果，依赖 assistantCitations.ts 后者依赖 contracts/Effect | A 候选：目前优先 ripgrep JSON；需要时仅抽出 Unicode 截断与解析 |
| packages/provider-core/src/server/usage.ts | UsageRecord、totalTokens（reasoning 是 output 子集） | W：建立 Syntect UsageEvent 和统计规则，不能重复计数 |
| apps/server/src/provider/Drivers/antigravityUsageReader.ts | fs/sqlite/protobuf 字段和 Effect；本地历史扫描 | X/W：不默认读私密历史或依赖非公开数据库格式；优先官方可用统计 |
| apps/server/src/provider/Drivers/codexUsage.ts | schema 校验、history/layout、Effect | A/W：按官方事件/报告采集；保留 provider-reported vs estimate 区分 |
| apps/server/src/workflows/WorkflowEngine.ts, WorkflowStore.ts | Effect cluster/workflow/SqlClient、T3 contracts/MilestoneHub，分别约 76/89 KB | W：参考持久化、外部审批信号、恢复；自研精简任务状态机 |
| apps/web、mobile、cloud/relay、.repos | 产品 UI、远程、第三方 vendored repo | X：避免整体移植 |

## 5. Orca

| 源码路径 / 符号 | 依赖与判断 | 决策 |
|---|---|---|
| src/shared/git/worktrees/git-worktree-porcelain-parser.ts / parseWorktreeList | NUL/行分隔，locked/prunable/main；依赖 Git C-quoted path 和 GitWorktreeInfo 类型 | R→A：源码原样导入；抽出 GitWorktreeInfo 消除无关产品类型依赖 |
| src/shared/git/paths/git-cquoted-path.ts / decodeGitCQuotedPath | 纯解析，Git 八进制转义 UTF-8 | R：迁入 |
| src/main/git/worktrees/creation/git-ref-text.ts | Git ASCII whitespace / HEAD ref / commit id | R：迁入 |
| src/main/ipc/worktrees/creation/packed-refs-parser.ts | Node path、Buffer；refs 查找 | R：迁入候选；不能替代 Git 对所有 ref backend 的支持 |
| src/main/git/source-control/diffs/git-cat-file-batch-framing.ts / GitCatFileBatchParser | 增量二进制帧、限长、desync | R：迁入；用真实 Git 和分块测试后接入 Diff/Evidence |
| src/main/git/worktrees/catalog/worktree-listing.ts | 多层 WSL/path/sparse/read cache/FS semaphore | A/W：保留纯 parser，重写本地列表服务；不得将失败误判为空 |
| .../creation/worktree-add.ts | 依赖 Git runner、ref 维护、worktree preparation/cleanup、WSL routing | W：本地 Git CLI 的受控创建、登记与清理 |
| .../removal/worktree-removal-preflight.ts | Git status porcelain、submodule、untracked、强制删除安全 | W：参考安全约束；不默认强制删除 |
| src/main/pty/process-retirement/pty-process-table-parser.ts | POSIX ps output parser；PID/启动时间 | R：迁入；仅作诊断/所有权校验，不能凭 parser 杀进程 |
| src/main/acp/acp-dialects/antigravity-tool-input-keys.ts | 将 agy 的 Path/Edits 等输入映射为标准字段；依赖 isRecord | R→A：原样导入；依赖文件仅保留 isRecord，检查冲突、危险 key、JSON 边界 |
| .../antigravity-dialect.ts, antigravity-model-families.ts | zod、permission UI、quota errors、child sessions、模型目录及跨产品 DTO | A/W：按必要兼容规则适配；不整套运行时复制 |
| src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity.ts | family/effort ID、launch flag；有产品类型/CLI 依赖 | A 候选：真实 provider catalog 优先，不硬编码模型 |
| src/main/pty、src/renderer、src/cli/orchestration、cloud、mobile | 丰富但强产品耦合 | X/W：不整仓导入；有明确需求才拆取 |

Orca 两处小文件做了最小裁剪，保留原始声明/函数并标注修改。原样代码与上游 hash 比对已通过。

## 6. Syntect 自研/重写边界

| 模块 | 决策 | MVP 责任 |
|---|---|---|
| Desktop Shell / Editor | N + 库复用 | Electron/React、Monaco、xterm.js、Docking；任务中心、代码/Diff/证据/审批 |
| AgentHarness | W | 官方 Codex app-server 和 Antigravity ACP/CLI；模型枚举、session、stream events、cancel、approval、capability |
| Local Runtime / Process Manager | W | 单一本地进程状态源、可信 executable、IPC 鉴权、隔离、重连和审计 |
| Workspace / Git | A/W | 受控 worktree、dirty snapshots、受限 source read/write、真实路径和软链接保护 |
| Project Map | A/N | 文档复用、增量索引、依赖关系、版本、路由与 stale 校验 |
| Context / Evidence | N | ResearchRequest、ContextPackage、证据绑定路径/哈希/范围、摘要与分页、缓存失效 |
| Model Router | N | 用户可配置角色、模型 ID、额度策略、禁止静默 fallback |
| Workflow / Contract | N | Task 聚合、事务状态机、审批哈希锁定、版本、恢复、拒绝非法状态迁移 |
| Quality Gate | N | 独立审查、测试运行、变更范围/证据/文档地图同步、阻塞交付 |
| Usage | N | provider-reported tokens/额度、估算与未知、去重、A/B 指标 |

## 7. 迁入结果与限制

截至本批导入：50 个上游文件，46 个 TypeScript（44 个实现/类型文件、2 个上游测试），另有 4 个许可证/NOTICE；48 个文件的 Git blob SHA 与固定上游完全一致，2 个 Orca 文件做依赖裁剪。清单、报告与工具不计入这 50 个。静态依赖检查覆盖主要低层候选，不能证明所有运行时依赖或安全性。没有安装依赖、编译、执行上游脚本或真实模型调用；本地运行环境不能解析 github.com，使用 GitHub API 读取并写入仓库。没有将任何商业账号凭证迁入仓库。完整 UI/Agent Runtime 集成必须通过下一阶段 spike。 
