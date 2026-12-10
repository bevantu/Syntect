# Syntect

Syntect 把一个开发需求交给两个协作者完成。Antigravity 中的 Architect 负责定方案和验收，Codex 在本地查找源码、按已确认的需求修改项目。交接材料是普通 Markdown、磁盘上的源码、Git 差异和独立运行的测试结果。

## 开始使用

需要 Node.js 22 或更高版本。完整工作流还需要 Git 和已登录的 Codex CLI。Syntect 只用 Node 标准库，下载项目后可直接运行。

```sh
node bin/syntect.mjs --help
npm test
npm link
syntect doctor
syntect install-skill
```

以下示例在目标项目根目录运行。每个命令都支持 `--cwd <dir>`。运行 `syntect <command> --help` 查看单个命令的参数，`-h` 等同于 `--help`，`--version` 和 `-V` 显示版本。

## 从需求到验收

```sh
syntect init --gitignore
syntect map
syntect locate "保存文档后，哪些模块会收到通知？"
```

Architect 用地图找入口，需要跨模块排查时再做只读定位。定位包展示程序从本机文件读取的真实行号与原文，也列出未核实的位置和搜索盲区。根据讨论，把需求写入 `docs/specs/<slug>.md`。用户确认后，以本项目为例可这样委派和验收：

```sh
syntect exec --spec docs/specs/save-events.md --verify "npm test"
syntect review-pack --spec docs/specs/save-events.md --test-cmd "npm test"
syntect stats --since 7
```

第一次测试由 Syntect 在 Codex 结束后独立启动。评审命令会按 `--test-cmd` 再跑一次，并把现场结果和变更放在一起。Architect 逐项对照验收标准，有遗漏时用 `exec --spec ... --prompt "需要修复的问题" --verify "..."` 再跑一轮。改动保留在工作区。

## 命令

| 命令 | 用法与结果 |
| --- | --- |
| `doctor` | 检查 Node、Git、当前仓库、Codex 路径、版本及登录状态，同时报告 rg、可选的 agy、代理和配置文件路径。报告生成成功时返回 0，环境是否就绪看 `ready`。 |
| `init` | 创建精简的 AGENTS.md 与 docs/specs/_TEMPLATE.md，列出创建和跳过项。默认保留已有模板，`--force` 可更新。已有 .gitignore 会补充 .syntect-tmp/，`--gitignore` 可在缺失时新建。 |
| `map` | 实时输出仓库、分支、改动状态、语言数量、Unity 程序集依赖、架构约定摘录及按目录分组的符号。`--path <subpath>` 缩小范围。`--max-files <n>`、`--max-symbols-per-file <n>`、`--max-tokens <n>` 默认 200、20、3000。`--include-agents` 默认开启，`--no-include-agents` 关闭。地图输出到终端。 |
| `locate "问题"` | 以只读 Codex 定位，按文件合并行区间并读取当前原文，报告理由、隐式耦合、盲区和无效位置。`--max-lines <n>` 默认 120，`--max-total-lines <n>` 默认 600。`--out <file>` 将定位包另存为 Markdown。 |
| `exec` | `--spec <file>`、`--prompt <text>` 至少提供一个，二者可组合。`--sandbox <mode>` 默认 workspace-write，也支持 read-only。`--worktree` 由 Codex 创建隔离工作区，实际路径见报告。`--verify "<cmd>"` 在实施的工作区独立执行。`--dry-run` 预览命令、输入摘要与配置，可单独运行。 |
| `review-pack` | 在 Git 仓库生成 Markdown 评审包。`--spec <file>` 附上需求，`--test-cmd "<cmd>"` 附上独立验证。`--base <ref>` 在当前工作区变更之外加上 `<ref>...HEAD`。默认比较 HEAD 与工作区并收录未跟踪文本。`--max-diff-lines <n>` 默认 1500，保留完整变更统计，逐文件标注截断。锁文件、二进制文件只列统计。`--out <file>` 保存评审包。 |
| `stats` | `--repo <name>` 按项目名或工作目录筛选，`--since <days>` 筛选最近几天。`--clear` 单独使用会清空本机全部运行记录。报告按命令统计耗时，按模型与档位统计用量，并列出验证通过率、额度变化和最近十次运行。 |
| `install-skill` | 安装到 ~/.gemini/antigravity/skills/syntect-collab/SKILL.md。`--target <dir>` 可指定其他技能根目录，目标文件为 `<dir>/syntect-collab/SKILL.md`。 |

doctor、map、locate、exec、review-pack 和 stats 支持 `--json`。正常结果写到标准输出，错误和警告写到标准错误。locate 与 review-pack 的 `--out` 始终保存 Markdown，终端仍按选定格式输出。exec 的结果同时列出 Codex 和独立验证的退出码、验证输出、改动文件与用量。首次通过率取每个项目中每份 Spec 的第一次独立验证结果；仅提供提示词的任务按次计算。使用 `--worktree` 后，将执行报告中的工作目录传给 `review-pack --cwd`。若新写的 Spec 只在原工作区，`--spec` 使用该文件在原工作区的绝对路径。

| 退出码 | 含义 |
| --- | --- |
| 0 | 命令成功，指定的验证已通过。 |
| 1 | 运行或验证失败。 |
| 2 | 参数、Spec 路径或配置有误。 |

## 本机配置与运行记录

可选的全局配置为 `~/.syntect/config.json`，项目根目录的 `.syntect.json` 覆盖同名项。下列示例展示默认模型和档位。

```json
{
  "model": "gpt-6.2-astra",
  "effort": "high",
  "locatorModel": "gpt-6.2-astra",
  "locatorEffort": "medium"
}
```

- locate 与 exec 支持 `--model <model>` 和 `--effort <level>`，档位可用 low、medium、high、xhigh、ultra。未设置 locatorModel 时定位继承 model。
- doctor、locate 与 exec 按 `--codex-bin <path>`、`SYNTECT_CODEX_BIN`、配置中的 `codexBin`、macOS 桌面内置 Codex、PATH 的顺序选取可执行文件。低于 0.166.0 时会提示升级。内置路径为 `/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`。
- 代理依次取 `--proxy <url>`、`SYNTECT_PROXY`、配置中的 `proxy` 或现有 HTTP_PROXY、HTTPS_PROXY、ALL_PROXY。Syntect 将大小写代理变量传给 Codex，并让 localhost 和本机回环地址直连。
- map 在 Git 仓库遵循 Git 的忽略规则，在普通目录跳过常见依赖和构建目录。支持 JS/TS、C#、Unity .asmdef、Python、Lua、Go、Rust、C/C++ 和 Markdown 标题。源码超过 512 KiB 时只列文件名。默认最多摘录根目录 AGENTS.md 和 ARCHITECTURE.md 各 120 行，整体受输出预算约束。
- locate、exec 和 review-pack 把耗时、结果及可用指标写入 `~/.syntect/runs.jsonl`。exec 会尝试读取运行前后的 `agy usage --json`，每次最多等待 3 秒。若本机运行记录无法写入，终端会提示本次统计缺失，仍会输出任务结果。`exec --dry-run` 只做预览。

软件许可尚未确定。[产品需求](docs/prd/plan-a-cross-model-workflow.md) · [Architect 协作指南](skills/syntect-collab/SKILL.md)
