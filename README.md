# UniKit

本地优先、可通过插件扩展的 Windows 桌面效率工作台，集中提供系统信息、实用工具、快捷命令和可选 AI。界面采用苹果 iOS Liquid Glass 风格的 Windows 适配。

**当前为 M0 工程预览，沿用设计基线 v1.2。** Windows x64 独立程序和 NSIS 安装包已构建，独立启动和 SQLite 首版迁移已验证。安装流程和桌面交互的验收状态见开发计划。

## 应用程序形态

用户下载安装包，安装后从开始菜单或桌面快捷方式启动 UniKit，使用独立主窗口、系统托盘和全局快捷键。交付物包括 Windows 应用可执行文件与安装程序，首选 NSIS 安装包。核心功能在本机完成，不依赖自建服务器。

React/TypeScript 用于绘制应用窗口内的界面，构建后随 Tauri 应用一起打包；Rust 是同一桌面应用的本机核心。界面与核心通过 Tauri IPC 通信，不通过自行搭建的 REST/HTTP 后端。文档中的“服务”“前端”分别指进程内业务模块和内嵌界面。

正式版不需要用户安装 Node.js、启动 Vite、输入网址或部署后端，也不常驻监听业务 HTTP 端口。开发配置中的 localhost/devUrl 只用于热更新；发布版从打包资源加载界面。WebView2 是 Windows 界面运行时依赖，安装阶段检测处理。可选 AI 或插件网络能力仅在用户授权使用时向外请求。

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

Rust + Tauri 2 + React + TypeScript + SQLite / rusqlite。Rust 负责权限、持久化与原生能力。React 负责应用内界面与本地工具交互。Tauri 负责桌面窗口、资源打包和 IPC。页面由 Rust Registry 提供，依赖版本记录在 pnpm-lock.yaml 和 src-tauri/Cargo.lock。

外部插件的 iframe 方案仍有安全原型门槛。该门槛未通过时，只能交付插件扫描/管理及内置功能的开发预览，不能标记满足完整 v1.0 插件验收。

## Windows 本地开发

安装 Node.js 24 LTS、pnpm 11.25.0、rustup、Visual Studio 2022 Build Tools 的 C++ 桌面工作负载、Windows SDK 和 WebView2 Runtime。工程固定 Rust 1.100.1。

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

运行 `pnpm tauri build` 可生成 Windows 可执行文件和 NSIS 安装包。默认输出目录为 `src-tauri/target/release`，安装包位于其 `bundle/nsis` 子目录。

桌面主窗口关闭后可从托盘重新打开。启动器默认尝试注册 Ctrl+Space，遇到占用时可从托盘或工具栏打开，也可在设置页选择备用组合。设置页支持减少透明度和动效，偏好保存在 SQLite。

开发预览的应用标识为 `local.unikit.desktop`。Tauri 解析 `appLocalDataDir`，Windows 上的默认数据库路径为 `%LOCALAPPDATA%\local.unikit.desktop\data\unikit.sqlite3`。迁移遇到未来版本、校验和异常或非预期结构时保留原库，概览页显示数据库不可用，开发终端输出迁移诊断。

工程检查命令见 [开发与验收计划](docs/UniKit_Development_Plan.md#9-每个任务的完成定义)。修改 Rust IPC DTO 后，运行以下命令并提交重新生成的 TypeScript。

```powershell
$env:UNIKIT_REGENERATE_IPC = '1'
cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test export_ipc
Remove-Item Env:UNIKIT_REGENERATE_IPC
```

## 文档校验

使用 Python 3.10+，其 SQLite 要求 3.37+ 且包含 JSON 函数；不需安装第三方包：

```powershell
python scripts/validate_docs.py
```

检查仓库内链接、JSON 示例、代码围栏、PRD 快照 hash，执行文档 DDL 与关键数据库约束。应用、WebView2 和系统凭据按对应阶段另行验证。

## 版本管理

默认分支 `main`，任务分支建议 `feat/m0-shell`、`fix/…`、`docs/…`。每个提交只包含一个可说明的变更，提交前检查 `git diff --check` 与相应验证。设计/协议/DDL 同步改动，不修改已发布迁移。

版本库忽略构建输出、依赖、运行时数据库、备份、密钥及插件运行缓存；源码中的迁移 SQL、测试 fixture 与 lockfiles应提交。仅本地版本管理，远程地址由项目所有者另行配置。
