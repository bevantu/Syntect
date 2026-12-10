# Syntect

独立、本地优先、以开发任务为中心的 AI Agent IDE。

目标：让不同模型分担项目初始化、定向调研、需求设计、代码实施和独立验收，通过持久化项目地图、分层证据与审批后的实施契约减少稀缺模型的重复上下文消耗。

## 当前状态

P0：上游源码筛选与第一批基础模块迁入。已有 Cindy、T3 Code、Orca 的可追溯源码候选；尚未实现可启动的 IDE 或通过真实模型联调。正式产品名称为 Syntect。

- [源码审计与模块复用矩阵](docs/architecture/upstream-reuse-audit.md)
- [ADR 0001：本地优先与模块复用边界](docs/decisions/0001-local-first-core.md)
- [开发路线和验收门槛](docs/roadmap/foundation.md)
- [第三方许可与归属](THIRD_PARTY_NOTICES.md)
- [迁入源码说明](vendor/README.md)

通过 Git blob SHA 核对原样迁入文件及适配文件的固定版本；本地检验命令：`node scripts/verify-vendor.mjs`。该脚本只读，不启动上游程序，不访问模型服务。

自研源码许可证待项目所有者决定。第三方组件继续适用原许可证。
