# UniKit 开发约定

先读 README.md、docs/UniKit_Product_Baseline.md 与当前任务对应专项设计。当前正在推进 M0，工程文件不代表已通过验收；用户要求其他明确任务时按其范围执行。不要把设计片段或 Mock 当作已完成功能。

- 产品交付目标是 Windows 桌面应用程序与安装包。React 在 Tauri 窗口内运行，Rust 是本机核心，通过 IPC 通信；不要改成需要独立部署的 Web 服务、浏览器网站或 PWA。开发期 Vite 仅负责热更新，正式版使用打包资源，不依赖 Node/Vite/业务 HTTP 服务。验收必须包含独立程序和安装后的桌面行为。

- 保持 Rust 权限/存储/原生服务、React UI/Worker、Tauri 桌面适配的边界，工具和页面从统一 Registry 发现。
- 外部插件执行须有 S1 通过证据；凭据使用系统安全存储，不回退明文配置。具体门槛和失败出口见 docs/UniKit_Decisions.md。
- 视觉采用 iOS Liquid Glass 的 Windows 适配；操作层玻璃，内容层清晰，保留无障碍和减少效果回退。
- 需求、接口、权限或数据模型变化时同步更新对应文档；不要修改原始 docs/sources/ PRD。
- 根据改动运行实际存在的相关检查；文档检查为 python scripts/validate_docs.py。应用检查命令须在 M0 实际落地后才可声称通过。
- 提交源码/迁移/lockfiles，排除密钥、运行数据库、日志、备份与构建输出。

## CodeGraph

只有仓库根存在 .codegraph/ 时，需要理解或定位代码先使用 CodeGraph 的 explore/node 工具或 codegraph explore / codegraph node，再使用文本搜索；没有索引则跳过，不自动建索引。
