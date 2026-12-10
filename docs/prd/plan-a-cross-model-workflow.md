# PRD：Syntect 方案 A — 轻量级跨模型协同开发工具链（v0.1 / P0）

- **文档版本**：v0.1
- **起草角色**：Architect（Gemini 4 Neon）
- **执行角色**：Executor（ChatGPT Codex CLI · `gpt-6.2-astra` / `ultra`）
- **目标仓库**：`https://github.com/bevantu/Syntect.git`（开发分支 `feat/plan-a-p0`）
- **状态**：Ready for Implementation

---

## 1. 背景与核心目标

### 1.1 问题陈述
个人开发者在同时持有 **Antigravity（Gemini 4 Neon / Carbon）** 与 **ChatGPT（Codex · GPT-6.2 Astra / Sol）** 订阅时，存在以下实际痛点：
1. **稀缺额度错配**：Neon/Carbon 擅长需求拆解、架构权衡与代码审查，但 Antigravity 额度较紧张；如果让它亲自执行大量编码、编译调试与广泛源码翻找，会迅速耗尽额度。
2. **手工交接失真且繁琐**：靠复制粘贴聊天记录切换客户端，上下文容易遗漏，且容易丢失验收标准。
3. **重型多 Agent IDE / 复杂协议得不偿失**：引入 Electron IDE、SQLite 证据缓存、持久化项目地图与 SHA-256 契约锁，会带来极高的维护成本、静默缓存腐败与开发流程僵化。

### 1.2 核心目标（按优先级）
1. **零失真、低摩擦的 3 阶段跨模型闭环**：复用现有 Antigravity 客户端 + 本地 ChatGPT/Codex CLI，通过极薄的 CLI（`syntect`）和 Antigravity Skill 打通 `Plan & Spec` → `Implement & Test` → `Diff Review`。
2. **用“程序直切原文的定位器（Locator）”消除二手总结幻觉**：允许 Architect 将跨模块源码检索委派给只读 Codex，但 Codex 仅返回“文件 + 行号 + 关联理由 + 潜在盲区”，**所有代码片段必须由本地程序直接从磁盘校验并切片**，不信任模型复述源码。
3. **动态 RepoMap，永不过期、不污染 Git**：项目目录树与多语言符号概览每次实时计算，仅靠仓库内一份 <200 行的 `AGENTS.md` 记录静态分析无法提取的架构红线。
4. **可量化的 P0 实测数据**：每次调用自动记录本地 JSONL 遥测（耗时、Codex Token、退出码、文件改动规模及可选的 `agy usage --json` 快照），支撑在 3 个真实业务需求上做 A/B 实测，用数据决定后续是否投入更多工程化。

### 1.3 明确的非目标（v0.1 严格不做）
- 不开发 Electron / React / Monaco / Web UI 桌面 IDE。
- 不引入 SQLite、ORM、向量数据库或证据缓存失效系统。
- 不在目标项目 Git 中生成持久化 `.ai/project-map/*.md` 或 `manifest.json`。
- 不实现 SHA-256 哈希锁定的 JSON 契约或 7 角色状态机。
- 不引入第三方运行时 npm 依赖（纯 Node.js >= 22 标准库，确保零安装、离线可测）。
- 不从 Cindy / T3 Code / Orca 搬运 `vendor/` 源码。

---

## 2. 总体架构与工作流

```text
┌────────────────────────────────────────────────────────────────────┐
│ Stage 1: Plan & Spec (Antigravity · Gemini 4 Neon / Carbon)        │
│   1. syntect map         -> 动态生成目录树 + 多语言符号图 + AGENTS.md │
│   2. syntect locate      -> 只读 Codex 定位文件/行号 -> 程序直切原文  │
│   3. 与用户确认需求       -> 写入普通 Markdown Spec (docs/specs/*.md) │
└───────────────────────────────────┬────────────────────────────────┘
                                    │ 用户口头/显式批准 Spec
                                    ▼
┌────────────────────────────────────────────────────────────────────┐
│ Stage 2: Implement & Test (ChatGPT Codex CLI · Astra / Sol)        │
│   4. syntect exec --spec docs/specs/<name>.md --verify "<cmd>"     │
│      -> 调用本地 codex exec (--sandbox workspace-write)             │
│      -> 独立运行 --verify 测试/构建命令                              │
│      -> 记录本次运行指标到 ~/.syntect/runs.jsonl                    │
└───────────────────────────────────┬────────────────────────────────┘
                                    │ 改动保留在工作区（不自动 commit）
                                    ▼
┌────────────────────────────────────────────────────────────────────┐
│ Stage 3: Diff Review (Antigravity · Gemini 4 Neon / Carbon)        │
│   5. syntect review-pack --spec docs/specs/<name>.md               │
│      -> 输出 Spec 验收标准 + git diff --stat + git diff + 测试结果   │
│      -> Architect 仅读 Diff 验收；不通过则反馈修改后重跑 Stage 2      │
└────────────────────────────────────────────────────────────────────┘
```

---

## 3. 功能需求详述

### 3.1 CLI 入口与全局约定
- 可执行入口：`bin/syntect.mjs`（`package.json` 中配置 `"bin": { "syntect": "./bin/syntect.mjs" }`，支持 `node bin/syntect.mjs <command>` 与 `npm link`）。
- 运行时要求：Node.js `>= 22.0.0`，纯 ESM，**零运行时外部依赖**。
- 全局通用选项：
  - `--cwd <dir>`：目标项目根目录（默认当前工作目录 `process.cwd()`）。
  - `--json`：以结构化 JSON 输出结果（适用于 `doctor`、`map`、`locate`、`exec`、`review-pack`、`stats`）。
  - `--help` / `-h`：输出清晰中文/双语帮助信息。
  - `--version` / `-V`：输出版本号。
- 退出码约定：
  - `0`：执行成功（且 `--verify` 通过，若指定）。
  - `1`：运行时错误或 `--verify` 校验失败。
  - `2`：参数错误、Spec 文件缺失或配置错误。

---

### 3.2 Codex CLI 自动发现与调用适配（`src/core/codex-runner.mjs`）

必须妥善处理本地多版本 Codex CLI 共存与代理环境问题：

1. **二进制发现顺序**：
   1. 命令行 `--codex-bin <path>` 或环境变量 `SYNTECT_CODEX_BIN`
   2. 配置文件（项目 `.syntect.json` 或全局 `~/.syntect/config.json`）中的 `codexBin`
   3. macOS ChatGPT 客户端内置路径：`/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`（若存在且可执行，**优先于可能老旧的 Homebrew PATH 版本**）
   4. 系统 `PATH` 中的 `codex`
2. **版本检测**：
   - 解析 `codex --version` 输出的语义版本号（支持如 `codex-cli 0.176.0-alpha.10` 或 `codex-cli 0.0.2505291458`）。
   - 若主/次版本低于 `0.166.0`，在 `doctor` 和执行前 stderr 输出明确警告，提醒用户升级或指向 ChatGPT 桌面端内置版本。
3. **代理处理**：
   - 支持 `--proxy <url>`、环境变量 `SYNTECT_PROXY`、或自动继承现有 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`。
   - 若配置了代理，透传 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`、`http_proxy`、`https_proxy`、`all_proxy` 及 `NO_PROXY=localhost,127.0.0.1,::1,[::1]` 给子进程。
4. **模型与推理档位参数**：
   - 默认执行模型可通过配置指定，默认值：`model = "gpt-6.2-astra"`，`effort = "high"`（支持用户通过 `--model` / `--effort` 覆盖为 `gpt-6.2-sol`、`ultra`、`xhigh`、`medium`、`low` 等）。
   - 传参映射：`--model <model>` + `-c model_reasoning_effort=<effort>` + `-c approval_policy="never"`。
5. **输出与 Token 统计解析**：
   - 支持调用 `codex exec --json` 解析 JSONL 事件流中的最后一条 assistant 消息及 token 用量（兼容多种字段路径：`usage.input_tokens` / `usage.cached_input_tokens` / `usage.output_tokens` / `usage.total_tokens` / `info.total_token_usage` 等），同时兼容 `-o <last-message-file>` 作为最终文本保底，兼容纯文本 stderr/stdout 中的 `tokens used\n<N>` 格式提取。

---

### 3.3 子命令 1：`syntect doctor`
检查本地协作环境是否就绪，输出人类可读报告（或 `--json`）：
- Node.js 版本（要求 >= 22）
- Git 可用性及当前目录是否为 Git 仓库
- 检测到的 `codex` 路径、版本号、登录状态（执行 `codex login status`）、是否低于最低建议版本 `0.166.0`
- 检测到的 `rg`（ripgrep）路径（优先 PATH，其次 `/Applications/ChatGPT.app/Contents/Resources/rg` 及 `codex-path/rg`，若均无则标注“已启用纯 Node 回退”）
- 检测到的 `agy` CLI（可选；未安装时标为 `optional / not found`，不影响就绪状态）
- 当前生效的代理配置与配置文件路径（`~/.syntect/config.json`、`<repo>/.syntect.json`）

---

### 3.4 子命令 2：`syntect init`
在目标项目初始化最小协作骨架（**幂等，绝不覆盖已有文件，除非传 `--force`**）：
1. 若 `<cwd>/AGENTS.md` 不存在，生成一份精简模板（< 80 行），引导记录：项目架构红线、核心模块入口、构建与测试命令、常见避坑点。
2. 若 `<cwd>/docs/specs/` 不存在，创建该目录及一份 `docs/specs/_TEMPLATE.md`（精简 Spec 模板，包含：目标、非目标、设计决策、改动范围预期、验收标准、验证命令、架构升级上报条件）。
3. 确保 `.syntect-tmp/` 已被加入 `.gitignore`（若 `.gitignore` 存在且未包含该条，则安全追加；若不存在则不强制创建或仅在 `--gitignore` 时创建）。
4. 打印初始化结果清单（创建了什么、跳过了什么）。

---

### 3.5 子命令 3：`syntect map`（动态 RepoMap，不落盘进 Git）
实时扫描当前工作区，输出一份高信息密度的项目结构与符号路由（默认输出到 stdout）：

- **参数**：
  - `--max-files <n>`（默认 `200`）
  - `--max-symbols-per-file <n>`（默认 `20`）
  - `--max-tokens <n>`（默认 `3000`，按约 4 字符/1 Token 粗估预算做优雅截断并标注省略文件数）
  - `--include-agents`（默认 `true`，若仓库根目录存在 `AGENTS.md` 或 `ARCHITECTURE.md`，附带其前 120 行）
  - `--path <subpath>`（仅扫描指定子目录）
- **文件发现与过滤**：
  - 若在 Git 仓库内，优先通过 `git ls-files --cached --others --exclude-standard` 获取受控与未跟踪但未被忽略的文件，天然遵守 `.gitignore`；非 Git 目录回退到递归遍历并忽略常见构建/缓存目录（`.git`, `node_modules`, `dist`, `build`, `Library`, `Temp`, `Obj`, `Logs`, `UserSettings`, `.venv`, `__pycache__`, `.syntect-tmp`）。
  - 跳过二进制文件与超大单文件（默认 > 512 KB 的源码跳过符号解析，仅列文件名）。
- **确定性多语言符号提取（零外部依赖正则/行扫描）**：
  - **TypeScript / JavaScript**（`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`）：`export` 类/接口/类型/函数/常量、顶层 `class` / `function`。
  - **C#**（`.cs`）：`namespace`、`class` / `struct` / `interface` / `enum` / `record`、`public`/`internal`/`protected` 方法与属性声明（含 Unity `MonoBehaviour` / `ScriptableObject` 继承标注）。
  - **Unity 工程元数据**：`.asmdef`（解析 JSON 的 `name` 与 `references` 依赖关系，让 Architect 一眼看到 Unity 程序集边界！）。
  - **Python**（`.py`）：顶层 `class`、`def` / `async def`。
  - **Lua**（`.lua`）：`function M.foo` / `local function` / `require(...)`。
  - **Go / Rust / C / C++**（`.go`, `.rs`, `.h`, `.hpp`, `.c`, `.cpp`）：基础类型与函数定义提取。
  - **Markdown**（仅顶层与 `docs/` 下 `.md`）：提取 `#` / `##` 标题作为文档索引。
- **输出格式（Markdown）**：
  1. 项目概要（目录、Git 分支与脏工作区状态、语言文件数统计）
  2. Unity `.asmdef` 程序集依赖（若检测到）
  3. 架构红线摘录（来自 `AGENTS.md`，若存在）
  4. 目录与符号地图（按目录分组，紧凑列出 `path (lines) — SymbolA, SymbolB, ...`）

---

### 3.6 子命令 4：`syntect locate "<question>"`（零失真只读定位器）

这是方案 A 改造“跨模型调研”的核心命令：

- **参数**：
  - `<question>`：Architect 提出的定位问题（必填）
  - `--model <model>`（默认使用配置中的 `locatorModel` 或默认模型）
  - `--effort <level>`（默认 `medium` 或配置指定，避免简单定位浪费过多推理时间）
  - `--max-lines <n>`（单片段最大切片行数，默认 `120`）
  - `--max-total-lines <n>`（总切片行数上限，默认 `600`）
  - `--out <file>`（可选，将生成的 Markdown 定位包写入指定文件，同时仍在 stdout 输出摘要或全文）
- **执行流程**：
  1. 内部先生成紧凑版 `RepoMap`（控制预算），拼装给只读 Codex 的提示词，明确约束：
     - **只读，严禁修改任何文件**；
     - **只负责定位**，不要替架构师做最终设计决策，也**不要在 JSON 里大段抄写源码**；
     - 必须主动排查潜在的隐式耦合（事件总线、依赖注入、配置/Prefab/反射/全局拦截器），并如实报告未搜索到的盲区（`gaps`）。
  2. 调用 `codex exec --ephemeral --sandbox read-only --output-schema src/schemas/locate-output.schema.json ...`。
  3. **JSON Schema 约束（`src/schemas/locate-output.schema.json`）**：
     ```json
     {
       "type": "object",
       "additionalProperties": false,
       "required": ["overview", "locations", "suspectedHiddenCouplings", "searchScope", "gaps"],
       "properties": {
         "overview": { "type": "string" },
         "locations": {
           "type": "array",
           "items": {
             "type": "object",
             "additionalProperties": false,
             "required": ["path", "lineStart", "lineEnd", "reason", "relevance"],
             "properties": {
               "path": { "type": "string" },
               "lineStart": { "type": "integer", "minimum": 1 },
               "lineEnd": { "type": "integer", "minimum": 1 },
               "reason": { "type": "string" },
               "relevance": { "type": "string", "enum": ["primary", "supporting", "config_or_asset"] }
             }
           }
         },
         "suspectedHiddenCouplings": {
           "type": "array",
           "items": { "type": "string" }
         },
         "searchScope": { "type": "string" },
         "gaps": {
           "type": "array",
           "items": { "type": "string" }
         }
       }
     }
     ```
  4. **程序确定性校验与原文切片（`src/core/source-slicer.mjs`）**：
     - 严格规范化路径，拒绝任何试图跳出项目根目录的路径穿越（`..` 或绝对路径越界）。
     - 逐条校验文件是否存在、行号是否在 `[1, totalLines]` 范围内；合并同一文件重叠或相邻（间距 <= 5 行）的行区间以消除冗余；按 `--max-lines` 与 `--max-total-lines` 预算裁剪并在截断处显式标注。
     - **对不存在的文件或完全越界的行号**：绝不静默忽略，专门收入 `Invalid / Unverified Locations` 警告区提醒 Architect！
     - 从磁盘读取原始 UTF-8 行内容并带上真实行号输出为标准 Markdown 代码块。
  5. 记录本次运行的遥测到 `~/.syntect/runs.jsonl`。

---

### 3.7 子命令 5：`syntect exec`（按 Spec 委派 Codex 实施并独立验证）

- **参数**：
  - `--spec <path>`：已确认的 Markdown Spec 文件路径（与 `--prompt` 至少提供其一）
  - `--prompt <text>`：补充指令或快速任务指令
  - `--model <model>`：执行模型（默认配置值 `gpt-6.2-astra`）
  - `--effort <level>`：推理档位（默认配置值 `high`，支持 `ultra` / `xhigh` / `high` / `medium` / `low`）
  - `--sandbox <mode>`：默认 `workspace-write`（允许 `read-only` / `workspace-write`）
  - `--worktree`：透传给 `codex exec --worktree` 在隔离 Git worktree 中实施
  - `--verify "<cmd>"`：Codex 完成后，由 `syntect` **独立在子进程中重新执行**的构建/测试命令（不盲信模型声称测试通过）
  - `--dry-run`：仅打印将要调用的完整命令、Prompt 摘要和配置，不实际调用 Codex（方便调试和单测）
- **执行流程**：
  1. 校验 `--spec` 文件可读；检查项目根目录是否有 `AGENTS.md`（如有则提示 Codex 必须遵守）。
  2. 可选采集前置 `agy usage --json`（若本机存在 `agy` 命令，超时 3 秒失败则静默记为 `null`）。
  3. 构造清晰的执行 Prompt，要求 Codex：
     - 严格阅读并遵守 `AGENTS.md` 与指定 Spec 文件；
     - 允许自行处理合理的局部实现细节，但若遇到架构冲突、公共接口变更或超出 Spec 范围的阻塞项，停止并明确上报，不要私自篡改 Spec；
     - 不要执行 `git commit` 或 `git push`；
     - 完成后输出精简实施报告（改动文件、自测结果、遗留风险）。
  4. 执行 `codex exec`（带 `-c approval_policy="never"`），记录耗时与 Token 用量。
  5. 若提供 `--verify "<cmd>"`，独立运行验证命令并捕获退出码、stdout/stderr。
  6. 汇总本次变更文件列表（`git status --short`）与可观测指标写入 `~/.syntect/runs.jsonl`。
  7. 若 Codex 退出码非 0 或 `--verify` 退出码非 0，整体返回非 0 退出码。

---

### 3.8 子命令 6：`syntect review-pack`（零失真 Diff 验收包）

生成供 Antigravity（Neon / Carbon）独立审查的紧凑 Markdown 包，避免审查模型重新搜索全仓：

- **参数**：
  - `--spec <path>`（可选，附带 Spec 内容或验收标准对照）
  - `--base <ref>`（可选，默认对比当前工作区未提交变更 `git diff HEAD` + 未跟踪新文件；指定 `--base main` 则对比 `<ref>...HEAD` + 工作区改动）
  - `--test-cmd "<cmd>"`（可选，现场独立跑一次测试并将结果附入验收包）
  - `--max-diff-lines <n>`（默认 `1500`，超出时保留完整 `--stat` 与按文件截断提示，并自动跳过常见锁文件如 `package-lock.json`/`pnpm-lock.yaml`/`yarn.lock` 的大段 diff）
  - `--out <file>`（可选，输出到文件；默认输出到 stdout）
- **输出内容结构**：
  1. 评审元信息（仓库、分支、基准 ref、生成时间）
  2. 关联 Spec（全文或验收标准摘要）
  3. 变更文件总览（`git status --short` + `git diff --stat`）
  4. 独立验证命令输出（退出码 + 输出尾部，如指定 `--test-cmd`）
  5. 完整代码变更（`git diff` + 新增未跟踪文本文件内容，排除二进制/锁文件）
  6. 审查清单提示（是否满足全部验收标准、是否越界改动、是否同步更新文档、是否存在未覆盖边界条件）

---

### 3.9 子命令 7：`syntect stats`（P0 实测统计）

读取 `~/.syntect/runs.jsonl`（支持 `--repo <name>`、`--since <days>`、`--clear`），输出简洁汇总报告：
- 按命令类型（`locate` / `exec` / `review-pack`）统计调用次数、平均耗时、总耗时
- 按模型 + 推理档位统计 Codex Token 消耗（`input`、`cachedInput`、`output`、`total`）
- `--verify` 首次验证通过率
- Antigravity 额度快照变化（若有记录）
- 最近 10 次运行明细表

---

### 3.10 Antigravity Skill 集成（`skills/syntect-collab/SKILL.md` + `syntect install-skill`）

提供一份开箱即用的 Antigravity Skill：
- 明确规定 Architect（Neon/Carbon）在收到需求时的标准协作行为：
  1. 先执行 `syntect map` 掌握项目结构与 `AGENTS.md` 红线；
  2. 仅在需要跨模块广泛排查时调用 `syntect locate`，直接查看程序切片的源码原文（对简单单文件查看可直接用内置读取工具，避免杀鸡用牛刀）；
  3. 与用户讨论定稿后写入 `docs/specs/<slug>.md`，**未经用户确认不得进入实施阶段**；
  4. 用户批准后调用 `syntect exec --spec docs/specs/<slug>.md --verify "<cmd>"` 委派给 Codex 执行；
  5. 实施完成后调用 `syntect review-pack --spec docs/specs/<slug>.md` 仅基于真实 Diff 和测试输出做独立验收；若不通过，总结明确问题列表再次调用 `syntect exec` 修复。
- `syntect install-skill [--target <dir>]`：默认复制到 `~/.gemini/antigravity/skills/syntect-collab/SKILL.md`（支持自定义 `--target` 以便测试与 Windows/macOS 通用）。

---

## 4. 目录结构规划

```text
Syntect/
├── AGENTS.md
├── README.md
├── package.json
├── .gitignore
├── bin/
│   └── syntect.mjs
├── docs/
│   └── prd/
│       └── plan-a-cross-model-workflow.md
├── skills/
│   └── syntect-collab/
│       └── SKILL.md
├── src/
│   ├── cli/
│   │   ├── index.mjs
│   │   ├── args.mjs
│   │   ├── doctor.mjs
│   │   ├── init.mjs
│   │   ├── map.mjs
│   │   ├── locate.mjs
│   │   ├── exec.mjs
│   │   ├── review-pack.mjs
│   │   ├── stats.mjs
│   │   └── install-skill.mjs
│   ├── core/
│   │   ├── config.mjs
│   │   ├── codex-runner.mjs
│   │   ├── git-utils.mjs
│   │   ├── repo-map.mjs
│   │   ├── source-slicer.mjs
│   │   └── telemetry.mjs
│   └── schemas/
│       └── locate-output.schema.json
└── test/
    ├── repo-map.test.mjs
    ├── source-slicer.test.mjs
    ├── codex-runner.test.mjs
    ├── cli-workflow.test.mjs
    └── telemetry.test.mjs
```

---

## 5. 验收标准（Acceptance Criteria）

1. **零外部依赖 & 完整测试**：
   - `package.json` 不含任何 `dependencies` / `devDependencies`。
   - `npm test`（调用 `node --test`）在离线环境下 **100% 通过**，覆盖：
     - `repo-map`：多语言符号提取（TS/JS、C#、Unity `.asmdef`、Python、Lua）、`.gitignore` 过滤、token 预算截断、不落盘修改工作区。
     - `source-slicer`：正常切片、重叠区间合并、越界行号与不存在文件告警、路径穿越拦截（如 `../../etc/passwd` 必须被拒绝）。
     - `codex-runner`：二进制发现优先级、版本低于 `0.166.0` 警告、JSONL 与纯文本 token 解析、代理环境变量透传、stub CLI 的 `locate` 与 `exec` 全流程模拟（含 `--verify` 失败时返回非 0 退出码）。
     - `init`：幂等性（二次运行不覆盖已有 `AGENTS.md`）。
     - `review-pack`：包含 Spec、未提交 `git diff`、新增未跟踪文件内容、自动跳过 lockfile 大段 diff。
     - `telemetry` & `stats`：JSONL 写入、读取与聚合统计准确。
     - `install-skill`：安装到临时目标目录成功且内容完整。
2. **命令行可用性**：
   - `node bin/syntect.mjs --help`、`doctor`、`map`、`stats`、`review-pack`、`exec --dry-run` 在当前仓库均可直接运行无报错。
3. **架构红线合规**：
   - 仓库内不引入 `vendor/`、SQLite、Electron、持久化 `.ai/project-map/` 或 SHA-256 契约锁。
   - `README.md` 与 `skills/syntect-collab/SKILL.md` 已与实际 CLI 用法完全同步。
4. **独立 Diff Review 友好**：
   - 代码清晰模块化、无冗余死代码、错误处理明确（对缺失工具、非 Git 目录、无效参数均给出可读中文/双语错误提示而非未捕获栈追踪）。
