# 第三方源码归属与许可

本次仅引入下列上游源文件和必要类型，未引入其完整应用、品牌资产、二进制、安装包或云服务。原样文件保留上游内容；Orca 两个依赖类型/守卫文件裁剪并在文件头标明来源和修改。

| 项目 | 固定版本 | 许可证 | 原始归属 |
|---|---|---|---|
| Cindy | adaba5f5fa4e2ac16700129ffc657457d3c9ff31 | Apache-2.0 | XD Inc. |
| T3 Code | d0bac93c86162ffbb7aa4bb9adfc0fa8b0b96f3b | MIT | T3 Tools Inc. |
| Orca | c18317f68d99db1dccf1c8138284dbd1d26d0984 | MIT | Lovecast Inc. |

- Cindy：[原始 LICENSE](vendor/cindy/LICENSE)；[NOTICE](vendor/cindy/NOTICE)；[仓库](https://github.com/makecindy/cindy)
- T3 Code：[原始 LICENSE](vendor/t3code/LICENSE)；[仓库](https://github.com/pingdotgg/t3code)
- Orca：[原始 LICENSE](vendor/orca/LICENSE)；[仓库](https://github.com/stablyai/orca)

每批导入的 JSON 清单登记原始文件路径、Git blob SHA 和目标路径。适配文件另有修改描述与目标 blob SHA。正式构建前按实际依赖树重新生成 SBOM 和第三方归属清单，核查所有传递依赖；Cindy 根 NOTICE 指出的上游 notices/SBOM 不自动等同于本项目最终分发清单。第三方源码许可证不授予商业模型服务账号、商标或云服务使用权。

本项目自研代码许可证尚未确定，不能将 vendor 的许可证视为整个 Syntect 项目的许可。
