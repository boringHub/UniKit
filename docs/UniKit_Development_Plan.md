# UniKit 开发与验收计划

修订：1.2 · 日期：2026-12-16 · 当前状态：M0 工程预览，独立启动已验证

关联：[需求基线](UniKit_Product_Baseline.md)、[TAD](UniKit_TAD_v1.0.md)、[插件协议](UniKit_Plugin_Protocol_SDK_v1.0.md)、[数据库设计](UniKit_Database_Design_v1.0.md)、[决策记录](UniKit_Decisions.md)。

## 1. 推进原则与依赖

每阶段交付可运行的桌面应用切片，同时维护测试与说明。工程按模块边界和实现契约逐阶段交付，阶段状态以对应的实际验收记录为准。

交付目标固定为 Windows 应用程序。开发启动应通过 Tauri 启动本机窗口，浏览器中的 Vite 页面仅用于界面调试；正式发布使用打包资源与本机 Rust 核心，不要求用户运行 Node、Vite、HTTP 后端或 Windows Service。M0 验收至少包含独立 release 可执行程序，M5 完成安装器验证。

```mermaid
flowchart LR
  M0[M0 桌面与数据底座] --> M1[M1 Dashboard / Launcher]
  M1 --> M2[M2a / M2b 工具]
  M0 --> S1[S1 插件隔离原型]
  M0 --> S2[S2 凭据原型]
  M2 --> M3[M3 Plugin Hub / SDK]
  S1 --> M3
  M2 --> M4[M4 AI Assistant]
  S2 --> M4
  M3 --> M5[M5 交付验证]
  M4 --> M5
```

原型可作为独立任务与主工程迭代交错进行，不以本文要求额外并行 agent。S1 不通过就记录证据、修订架构并重新验证；M4 可以继续，但 M5 完整 v1.0 发布仍需要 M3。

## 2. M0：桌面、数据、契约底座

| 任务 | 产物与行为 | 验收 |
| --- | --- | --- |
| M0-01 工程 | 根 workspace，src/ 与 src-tauri/ 分层，pnpm + Rust stable；记录 node/pnpm/rust/MSVC/SDK/WebView2 版本 | 新环境按 README 可安装依赖与运行，提交 pnpm-lock.yaml/Cargo.lock，固定 toolchain/packageManager |
| M0-02 桌面 | main/launcher 固定标签，单实例、托盘、隐藏/退出与快捷键 | 二次启动聚焦已有窗口；关闭到托盘；退出结束进程；快捷键占用有反馈且旧配置保留 |
| M0-03 数据 | appLocalDataDir、DB Worker 有界队列、迁移 runner、0001_core | 首次建库、重复启动、checksum/未来版本/磁盘满/写入失败可诊断；不删除原库 |
| M0-04 契约 | 最小内置 Registry、IPC DTO→TS、错误码、hostEpoch、日志与取消机制 | Rust/TS 生成一致，非许可窗口/参数拒绝，日志无敏感正文 |
| M0-05 主题 | ThemeProvider、GlassSurface/ContentSurface、主导航与 Settings 壳 | 浅/深、高对比、关闭透明与减少动态有实色回退；800×600/DPI 下可操作 |
| M0-06 独立应用 | 构建加载本地打包资源的 release 可执行程序 | 关闭 Vite/开发终端后直接启动应用，主窗口/托盘/基础设置可用；无业务 HTTP 监听，无浏览器页面替代原生窗口 |

M0 明确的文件范围：package.json、pnpm-workspace.yaml、vite/tsconfig、src/app、src/core/ipc/registry/theme、src-tauri 工程及 storage/desktop/core、相应 tests 和本文。暂不实现 AI、插件执行、全部工具或伪造系统卡片。空页面用“尚未实现”明确说明。

首个安装包前在工程配置记录应用 identifier、数据根路径解析结果和显示名 UniKit；不擅自使用未拥有的生产域名作为可信发布身份。SDK 包名为设计标识，实际发布前核查包名可用性。

### M0 工程预览验证记录

- 构建环境为 Windows 10 Pro 22H2 x64（19045）、Node 24.22.3、pnpm 11.25.0、Rust 1.100.1、MSVC 14.44.35207、Windows SDK 10.0.26100.0、WebView2 Runtime 159.0.4402.55。桌面依赖版本由锁文件记录。
- 前端 lint、类型检查、2 项测试及生产构建通过。Rust 格式检查、Clippy、4 项核心测试和 IPC 类型一致性测试通过。
- Tauri 生成 Windows x64 独立程序与未签名的 NSIS 安装包。在无 Vite 监听时直接启动独立程序，观察到 UniKit 窗口响应，并只读核验运行库中的 Schema 1 及迁移账本。
- 待验收项包括安装和卸载、托盘与快捷键交互、窗口聚焦、设置界面读写、Windows 11 与可访问性矩阵，以及磁盘满和中断注入。S1 与 S2 按各自计划验证。

## 3. S1 / S2：提早验证高风险集成

S1 输出至 `docs/validation/plugin-runtime.md`，按候选 Tauri/wry/WebView2 版本记录：frame 资源和字体加载、经典 IIFE、opaque origin/source/MessagePort、插件直接 IPC 尝试、图片/导航/下载/iframe/WebSocket/WebRTC 外联、重载后旧 token、禁用、CPU 死循环、renderer 崩溃与安全启动。必须包含测试程序、复现步骤、预期/实际、OS/WebView2 版本。不能仅用开发服务器浏览器替代桌面运行时。

S1 通过条件：跨 frame 不能伪造身份，插件无原生旁路，无未经批准的网络副作用，撤销及时生效，失败后可安全恢复。共享渲染器的卡死可能要求重建窗口，必须测量并记录；若不能满足 PRD 的宿主稳定性要求，评估隔离 WebView 或独立受限进程并更新 TAD，不能把未验证路径宣传为安全沙箱。

S2 输出至 `docs/validation/credentials.md`：Credential Manager 写/读/覆盖/删除、拒绝访问、取消、DB 更新前后崩溃与清理重试。记录 ref 规范与错误映射。只用专属测试凭据，验证不落库、不落日志、前端不回显。

上述文件目前不存在，是阶段产物要求，不计为已通过的测试。

## 4. M1：真实数据与统一入口

| 任务 | 必须完成 | 验收 |
| --- | --- | --- |
| M1-01 Registry | 内置页面/工具占位/Widget/命令描述，revision 快照与失效事件，Dispatcher | 所有入口从同一 Registry 读取；失效结果执行前被拒绝 |
| M1-02 采集 | CPU、内存、磁盘容量、网络差分速率；warming/stale/unavailable/paused | 与系统状态量级一致，首帧与网卡重置不伪造 0；睡眠恢复不出现假峰值 |
| M1-03 布局 | 0002_dashboard_launcher、显隐/排序/尺寸、CAS 整体保存 | 重启恢复；过期 revision 冲突；拖拽有键盘替代；窄窗不覆盖常规布局 |
| M1-04 Launcher | Ctrl+Space 建议值、搜索、参数、上下/回车/Esc、最近/收藏 | 输入法冲突可改，焦点恢复明确；导航成功后才记录使用 |

Launcher 搜索采用本地模糊匹配，首次实现只按标题/关键词/描述及最近/收藏权重，暂不引入向量库或云搜索。参数格式初版为“选择命令后显示类型化参数表单”，文本中的 `json` 等用于查找；不自行定义可执行 Shell 命令行语法。

## 5. M2a / M2b：Toolbox

先完成统一工具页面与 Worker 执行器，再逐项注册工具。M2a 交付 JSON、Base64、时间、SQL；M2b 交付 diff、Hash、正则、CSV/JSON，具体语义与大小限制按需求基线第 3 节。

每个工具验收：正常/空/非法/边界输入，Unicode 和 CRLF、复制与清空、取消、离线、超限提示、异常 Worker 销毁重建、Launcher 打开。正则必须验证灾难性回溯超时后 UI 仍可操作；Hash 用公开向量；CSV 用嵌套引号、逗号与换行样例，不只检查 happy path。

工具输入/输出默认仅在当前会话内存保存，切换页面保留与否由页面状态明确实现；退出不保存，不引入工具历史表。复制走内置受控 IPC，插件剪贴板权限独立。

## 6. M3：Plugin Hub 与 SDK

前置：S1 通过，M0 IPC/Registry/DB 稳定。依次交付：

1. `manifest.schema.json`、受限参数 Schema、CLI validator 与无效包 fixtures；重复 JSON key 在解析层拒绝，不能仅靠 Schema。
2. 磁盘扫描、句柄路径防护、内容 hash、不可变快照、目录变化失效和 0003_plugins。
3. 权限 UI、Permission Manager/session fence、原生 frame 拦截、单实例 MessagePort、会话撤销。
4. 静态贡献激活、按需视图和命令实例、ready/register/execute/dispose、存储 CAS/tombstone/配额。
5. 完整 SDK .d.ts、错误通道、IIFE 打包、Hello World 工具/卡片/命令。
6. 可选网络/通知/剪贴板代理和确认，权限/限流/热加载故障矩阵，来源标识及禁用入口。

验收以插件规范第 13 节为准。iframe 占用 CPU、共享 renderer 崩溃、撤权发生在数据库排队/提交前等情况必须测试。网络白名单每个请求确认，v1 无后台轮询或开发模式安全豁免。没有 Node/DLL/任意 fs/shell API。

## 7. M4：AI Assistant

前置：S2 通过；创建 0004_ai。实现 Provider API 根规范化、模型配置、写密钥/引用交换、SSE decoder、取消与错误归一化，再接入会话 UI。

要求用本地 mock SSE 服务重放任意字节切片、CRLF、多行 data、UTF-8 边界、限流、401、网络断开与无结束标识；不要依赖每次调用真实付费模型。至少一个真实兼容 Provider 做人工验收，密钥仅存测试环境安全存储。

验证：重复 requestId 及不同 fingerprint、同会话并发、跨会话任务、窗口隐藏/销毁、删除会话/Provider 时在途请求、重启 interrupted、失败轮次成对排除、Prompt 变量校验、Markdown XSS 与远程图片阻断。上下文长度超限显示说明，由用户减少历史/新建会话，首版不偷偷截断或付费总结。

## 8. M5：稳定性、数据与发行

完成逻辑导出、Backup API、staging 恢复状态机与各 phase 故障注入，验证未来版本、损坏 hash/数据库、恶意额外 schema 拒绝。清理前明确数据范围，凭据与插件 grant 恢复后不自动复用。

首发平台：Windows 10 22H2 x64 / Windows 11 x64。至少记录两种 OS，100/150/200% DPI，浅深/高对比/减少效果，断网/代理/权限不足、中文用户名与含空格路径、多显示器/睡眠唤醒。优先 NSIS 安装器；M0 验证后固定，M5 测试全新安装、升级保留数据、卸载保留/清除选项与 WebView2 缺失引导。没有发布签名证书时在发行说明列出实际签名状态，不能声称已签名。

必须在未安装项目 Node/pnpm、没有源码/Vite 和业务服务器的测试环境中，使用安装包安装并从开始菜单启动；WebView2 已满足依赖时，断网后本地功能仍可用。检查安装后的资源包、数据目录、卸载入口和进程退出，确认关闭应用后没有遗留自建服务。AI 外部网络失败不得阻止主窗口与本地工具启动。

性能按 release 构建测量：冷启动至可交互、快捷键至 Launcher 可输入、主进程和 WebView2 总内存、玻璃开启/关闭、0/3/10 个活动插件实例。冷启动<2秒、呼出<300ms、空闲<150MB 为优化目标；记录硬件、OS、运行时、样本数及 p50/p95、插件数，未达标必须有测量记录和原因，不能只修改文案宣称达标。

## 9. 每个任务的完成定义

任务说明至少有目标、前置、文件范围、接口变化、实现行为、失败行为、验收和实际结果。实现后报告：完成内容、检查命令/结果、未验证项、风险/遗留；不以截图、Mock 数据或代码编译成功替代真实能力验收。

执行下列 M0 工程检查：

```powershell
python scripts/validate_docs.py
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm tauri build
```

按变更运行相关检查；正式阶段出口运行全部适用检查并存档。UI 用组件/端到端测试覆盖关键路径，原生集成在 Windows 实机测试。PRD 变更、协议变更、生成类型和 Schema 必须同提交更新，代码评审检查权限边界、数据兼容和生命周期。

上述 pnpm build 仅生成内嵌界面资源，不是 Windows 应用最终产物；pnpm tauri build 才编译本机核心并执行桌面打包。pnpm tauri dev 用于开发期运行完整桌面程序。Vite devUrl 及 mock SSE 测试端口必须限定开发/测试环境，不写入发布运行的依赖路径。

Git 建议保持 main 可用，任务分支短周期提交；初始文档基线与代码里程碑分开。标签如 `design-v1.1` 表示文档基线，产品 `v1.0.0` 只能在完整验收后创建。
