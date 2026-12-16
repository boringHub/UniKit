# UniKit

本地优先、可通过插件扩展的 Windows 桌面效率工作台，集中提供系统信息、实用工具、快捷命令和可选 AI。界面采用苹果 iOS Liquid Glass 风格的 Windows 适配。

**当前阶段：设计基线 v1.1，尚未创建应用工程。** 本仓库的 SQL、TypeScript 和示例属于设计契约，不代表已运行的产品。下一步从 M0 开始，先完成桌面外壳、最小 Registry、数据库与主题的可运行切片。

## 开发前阅读

| 顺序 | 文档 | 用途 |
| --- | --- | --- |
| 1 | [当前需求与范围](docs/UniKit_Product_Baseline.md) | 交付范围、优先级、原始 PRD 的澄清 |
| 2 | [技术架构 TAD](docs/UniKit_TAD_v1.0.md) | 模块边界、IPC、系统适配、液态玻璃 UI |
| 3 | [插件协议与 SDK](docs/UniKit_Plugin_Protocol_SDK_v1.0.md) | manifest、Registry、Bridge、权限、生命周期 |
| 4 | [数据库设计](docs/UniKit_Database_Design_v1.0.md) | DDL、事务、迁移、备份恢复 |
| 5 | [开发与验收计划](docs/UniKit_Development_Plan.md) | 分阶段任务、依赖、验证门槛与完成定义 |
| 6 | [决策与待验证项](docs/UniKit_Decisions.md) | 已确定的选择、安全原型出口、设计变更规则 |

原始 [DayDeck PRD 快照](docs/sources/DayDeck_PRD_v1.0.md) 按原字节归档，不再依赖个人 Downloads 路径。产品名称已改为 UniKit。设计文档暂保留 `_v1.0` 文件名以稳定链接，当前正文修订版本以文件头与 [CHANGELOG](CHANGELOG.md) 为准。

## 固定技术方向

Rust + Tauri 2 + React + TypeScript + SQLite / rusqlite。Rust 负责权限、持久化与原生能力；React 负责界面与本地工具交互；Tauri 负责桌面窗口和通信适配。运行时 Registry 是统一能力入口。具体依赖版本在 M0 完成兼容验证后锁定并提交 lockfiles。

外部插件的 iframe 方案仍有安全原型门槛。该门槛未通过时，只能交付插件扫描/管理及内置功能的开发预览，不能标记满足完整 v1.0 插件验收。

## 文档校验

使用 Python 3.10+，其 SQLite 要求 3.37+ 且包含 JSON 函数；不需安装第三方包：

```powershell
python scripts/validate_docs.py
```

检查仓库内链接、JSON 示例、代码围栏、PRD 快照 hash，执行文档 DDL 与关键数据库约束。此命令不测试应用、Tauri、WebView2 或 Credential Manager。当前没有应用 dev/build 命令；M0 落地后更新本页。

## 版本管理

默认分支 `main`，任务分支建议 `feat/m0-shell`、`fix/…`、`docs/…`。每个提交只包含一个可说明的变更，提交前检查 `git diff --check` 与相应验证。设计/协议/DDL 同步改动，不修改已发布迁移。

版本库忽略构建输出、依赖、运行时数据库、备份、密钥及插件运行缓存；源码中的迁移 SQL、测试 fixture 与 lockfiles应提交。仅本地版本管理，远程地址由项目所有者另行配置。
