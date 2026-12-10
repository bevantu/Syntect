---
name: syntect-collab
description: 在 Antigravity 中用 Syntect 与 Codex 协作开发。适用于用户希望由 Architect 确认需求、由 Codex 实施并依据真实改动和独立测试验收的任务。
---

# Syntect 协作流程

在目标项目根目录运行以下命令，也可以用 `--cwd <dir>` 指定项目。首次使用时运行 `syntect doctor` 查看工具和登录状态。需要协作模板时运行 `syntect init`。

1. **梳理项目。** 先运行 `syntect map`，阅读根目录架构约定和相关模块入口。小范围查看直接读取对应文件。
2. **定位跨模块影响。** 需要广泛检索时运行 `syntect locate "问题"`。以带行号的本机源码为依据，核对隐式耦合、搜索盲区、截断提示和 Invalid / Unverified Locations。证据不足时缩小问题继续定位。
3. **确认需求。** 与用户讨论后，把目标、非目标、设计决策、预期改动范围、验收标准、验证命令和需要上报的架构变化写入 `docs/specs/<slug>.md`。用户确认 Spec 后才能进入实施阶段。
4. **委派实施。** 运行 `syntect exec --spec docs/specs/<slug>.md --verify "<项目的验证命令>"`。检查 Codex 的退出码及独立验证输出。遇到架构冲突、公共接口变更或范围外阻塞时，与用户确认新方案。工作区改动留给评审。
5. **独立验收。** 运行 `syntect review-pack --spec docs/specs/<slug>.md --test-cmd "<项目的验证命令>"`。若启用了 `--worktree`，使用执行报告中的工作目录作为评审的 `--cwd`。若隔离工作区内没有新写的 Spec，`--spec` 填原工作区中该文件的绝对路径。依据真实差异和独立测试逐条核对验收标准。截断时调高预算或查看对应差异。未通过时把具体问题通过 `exec --spec ... --prompt "..." --verify "..."` 交给 Codex 修复，再生成评审包。

## 命令速查

运行 `syntect <command> --help` 查看该命令的用法。`--help` / `-h` 列出所有命令，`--version` / `-V` 显示版本。退出码 0 表示成功，1 表示执行或验证失败，2 表示参数、Spec 或配置有误。

| 命令 | 选项与输出 |
| --- | --- |
| doctor | 报告 Node、Git、Codex 版本与登录状态、rg、可选 agy、代理和配置路径。`--json` 中的 `ready` 表示环境是否就绪。 |
| init | 创建 AGENTS.md 和 docs/specs/_TEMPLATE.md，列出处理结果。`--force` 更新已有模板。`--gitignore` 允许新建忽略文件，已有文件会补充临时目录规则。 |
| map | 按目录输出项目概况、程序集依赖、架构约定和符号。`--path <subpath>` 缩小范围。`--max-files`、`--max-symbols-per-file`、`--max-tokens` 默认 200、20、3000。`--include-agents` 默认开启，`--no-include-agents` 关闭摘录。 |
| locate "问题" | 输出源码定位包。`--max-lines`、`--max-total-lines` 默认 120、600。`--out <file>` 同时保存 Markdown。 |
| exec | 正式实施需要 `--spec <file>` 或 `--prompt <text>`，可同时提供。`--sandbox` 接受 workspace-write（默认）或 read-only。`--worktree` 隔离实施，`--verify "<cmd>"` 独立验证。`--dry-run` 预览命令、任务摘要和配置。 |
| review-pack | 输出工作区评审包。`--spec` 附加需求，`--base <ref>` 加入从共同祖先到 HEAD 的变更，`--test-cmd "<cmd>"` 现场验证。`--max-diff-lines` 默认 1500，保留文件统计并标注截断。`--out <file>` 保存 Markdown。 |
| stats | 按命令、模型和档位汇总记录，显示首次验证通过率、额度变化和最近十次运行。`--repo <name>`、`--since <days>` 筛选，单独使用 `--clear` 清空全部运行记录。 |
| install-skill | `--target <dir>` 指定技能根目录，安装到其中的 syntect-collab/SKILL.md。默认根目录为 ~/.gemini/antigravity/skills。 |

doctor、map、locate、exec、review-pack 和 stats 支持 `--json`。locate 与 review-pack 的 `--out` 文件均为 Markdown。exec 报告包含助手回复、改动文件、用量和独立验证的退出码及输出。review-pack 另外列出未跟踪文件内容，锁文件和二进制文件保留统计。

locate 与 exec 支持 `--model` 和 `--effort`。默认模型为 gpt-6.2-astra，定位默认 medium，实施默认 high；其他档位有 low、xhigh、ultra。doctor、locate 和 exec 可用 `--codex-bin`、`--proxy` 覆盖当前环境。全局配置 ~/.syntect/config.json 可由项目 .syntect.json 覆盖。运行指标写入 ~/.syntect/runs.jsonl，写入失败会显示警告。首次通过率按同一项目中每份 Spec 的第一次独立验证计算，提示词任务按次计算。
