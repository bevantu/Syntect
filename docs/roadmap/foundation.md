# MVP 开发路线（源码基座阶段后）

## P0：源码选型及导入（本批部分完成）
固定三个 commit；审计核心入口和 import；按原许可迁入候选；保持清单哈希和变更记录。已完成静态导入/哈希核对；依赖安装、构建和功能测试尚未运行。

## P0.1：可执行技术 spike（先于全量 UI 开发）
1. 从正式官方 CLI/SDK 启动 Codex app-server、Antigravity ACP/受支持 CLI；以 mock transport 测 initialize、list models、session/turn、notifications、request/approval、cancel、timeout、disconnect、错误和日志脱敏。不得用未经许可的内部账号代理。
2. 真实账号只做最小只读测试：发现实际模型 ID（包括账号可用时的 Neon/Carbon/Sol），比较选定与实际使用模型；测试能力缺失、quota exhaustion，不静默降级。
3. Windows/macOS/Linux Git/路径/PTY 基础验证；Git -z 特殊字符、lock/prunable、symlink、dirty/未跟踪、submodule，避免隐式删除；终端处理 owner 与 process group，限制日志。
4. 验证 file browser 和 project-context 的依赖、静态检查、单元测试。测试上下文项目不得访问真实凭证或私人历史。
5. 通过上述测试后锁定 runtime 选型和具体依赖版本。若某项失败，记录原因并替换对应 adapter。

## P1：本地运行时与独立 UI
pnpm monorepo；本地 Desktop Shell、项目/任务列表、编辑器、Diff、终端；typed IPC、权限与任务/会话持久化。AgentHarness 由官方 provider 能力驱动；Cindy/T3/Orca 代码按实际需要纳入 packages，不自动构建 vendor。

## P2：项目地图
初始化模型可选、已有文档复用、入口索引、模块路由、增量校验、文件哈希与工作区 snapshot。验证 staged/unstaged/untracked/rename、无 HEAD、worktree、Unity assets/meta/asmdef 预留 adapter。地图错误可报告和重验。

## P3：上下文引擎
ResearchRequest、ContextPackage、EvidenceItem、原始 source.read、source.search；摘要默认、证据按需加载。证据必须实际匹配文件和快照，推断不能假装为事实。缓存以规范化请求/范围/解析版本/相关文件与覆盖范围指纹/权限为键；新文件可能改变负向查询，不能只追踪命中路径。支持多轮质疑与校验。

## P4：工作流与契约
可配置 Initializer/Researcher/Architect/Executor/Reviewer 等职责；角色与 provider 分离。Task 状态机、失败/取消/恢复、PRD/设计/验收、canonical contract hash 和用户批准。契约变化/工作区相关变化触发重新确认，不让 Agent 自己批准。

## P5：执行与独立审查
审批后生成隔离工作区；执行任务、测试、Diff、独立工程审查、设计验收、文档/地图更新；失败返工，重大方案变更回到 Architect。未经用户授权不发布/合并/部署。

## P6：额度与质量统计
按 role/task/provider/model 捕获实际可用 token、cached input、output/reasoning 子集、额度快照、耗时与证据复用率。指标未知则标记 unknown；不能把 bytes、估算或平台额度直接当真实 tokens。A/B 同类任务比较设计质量、回归失败、遗漏率和返工。

## 完成定义
十项 MVP 原定能力全部覆盖：角色配置；自动地图与增量校验；跨模型调研；分层证据；原始源码查证；缓存失效；契约审批；独立审查及文档同步；额度与 Token 统计。端到端完成从需求到交付，至少有可复现测试、安装与使用文档。没有真实测试不宣布可用。
