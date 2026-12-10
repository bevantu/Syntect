# Syntect — AGENTS.md

> 本文件仅记录代码静态扫描无法提取的架构红线、边界约束与工程约定（控制在 150 行以内）。

## 1. 产品定位（方案 A · P0/v0.1）

Syntect 方案 A 是一个**极轻量的跨模型协作 CLI 与 Skill 套件**，用于连接 **Architect（Antigravity · Gemini 4 Neon/Carbon）** 与 **Executor / Locator（ChatGPT · Codex CLI）**，目标是在不牺牲工程质量的前提下验证跨模型协作能否真实降低 Antigravity 额度消耗。

三阶段闭环：
1. **Plan & Spec**：Architect 使用动态 RepoMap（`syntect map`）与按需只读定位（`syntect locate`）产出纯 Markdown Spec。
2. **Implement & Test**：Executor（`syntect exec`）按 Spec 编码并跑通真实测试/构建命令。
3. **Diff Review**：`syntect review-pack` 汇总 `git diff` + 验收标准 + 独立测试输出，交回 Architect 验收。

## 2. 架构红线（严格禁止）

- **禁止引入任何运行时第三方 npm 依赖**：核心代码必须仅使用 Node.js >= 22 标准库（`node:fs`、`node:path`、`node:child_process`、`node:os`、`node:util`、`node:test` 等），确保零安装、离线可测、毫秒级启动。
- **禁止将动态地图写入 Git 跟踪目录**：`syntect map` 仅输出到 stdout 或被 `.gitignore` 忽略的临时目录，不得在目标项目生成 `.ai/project-map/` 或 `manifest.json`。
- **禁止建立证据缓存库（SQLite / SHA-256 缓存失效）**：每次 `locate` 直接针对当前工作区实时检索并由程序从磁盘切片源码，绝不复用过时总结。
- **禁止对 Spec 做密码学哈希锁定或复杂状态机审批**：Spec 就是普通 Markdown 文件，变更靠 Git Diff 追踪。
- **禁止让 Locator 模型复述源码**：`syntect locate` 必须由 Node.js 程序按模型返回的 `path + lineStart + lineEnd` 从本地磁盘直接切片原文，并对不存在的路径或越界行号做显式校验与标注。
- **禁止引入桌面 IDE / UI 框架或上游 `vendor/` 碎片**：本分支不包含 Electron、React、Monaco、SQLite、或从 Cindy/T3 Code/Orca 拷贝的文件。
- **禁止静默执行 `git commit` / `git push` / 破坏性 Git 操作**：`syntect exec` 默认仅在工作区修改文件，不自动提交或推送。

## 3. 代码组织约定

- 模块格式：Node.js ESM（`"type": "module"`，`.mjs` 或 `.js`），清晰拆分：
  - `bin/syntect.mjs`：CLI 入口与参数解析
  - `src/cli/`：各子命令处理器（`init`、`map`、`locate`、`exec`、`review-pack`、`stats`、`doctor`、`install-skill`）
  - `src/core/`：无副作用或可单测的核心模块（`codex-runner.mjs`、`repo-map.mjs`、`source-slicer.mjs`、`git-utils.mjs`、`telemetry.mjs`、`config.mjs`）
  - `src/schemas/`：供 `codex exec --output-schema` 使用的 JSON Schema（仅 Locator 输出格式）
  - `skills/syntect-collab/SKILL.md`：可直接安装到 Antigravity 的协作 Skill
  - `test/`：使用 `node --test` 的自动化单元与集成测试（通过 mock stub 测试 Codex CLI 交互，不依赖外网）

## 4. 关键平台兼容约定

- **Codex CLI 自动发现优先级**：
  1. 环境变量 `SYNTECT_CODEX_BIN` 或配置文件指定路径
  2. macOS ChatGPT 桌面端内置版本：`/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`
  3. 系统 `PATH` 中的 `codex`（若检测到版本低于 `0.166.0`，必须输出明确警告提示升级或指向桌面端内置路径）
- **Codex 非交互执行**：调用 `codex exec` 时显式传入 `-c approval_policy="never"`，避免非交互模式直接拒绝所有命令审批；支持 `--model`、`--effort`（映射 `-c model_reasoning_effort=<effort>`）、`--proxy` / 继承 `HTTP_PROXY`/`HTTPS_PROXY`。
- **文档同步**：任何 CLI 命令、参数、退出码或输出格式的变更，必须同步更新 `README.md` 与 `skills/syntect-collab/SKILL.md`。

## 5. 验证命令

```bash
npm test
node bin/syntect.mjs --help
node bin/syntect.mjs map --cwd .
```
