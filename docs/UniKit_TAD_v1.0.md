# UniKit 技术架构设计（TAD）

修订：1.2 · 日期：2026-12-16 · 状态：桌面应用设计基线，安全原型待验证

项目名称已由 DayDeck 统一调整为 UniKit；原始 PRD 保留原文件名作为需求来源。

依据：[当前需求基线](UniKit_Product_Baseline.md)、[原始 PRD 快照](sources/DayDeck_PRD_v1.0.md)。配套：[插件协议与 SDK](UniKit_Plugin_Protocol_SDK_v1.0.md)、[数据库设计](UniKit_Database_Design_v1.0.md)、[开发与验收计划](UniKit_Development_Plan.md)、[决策记录](UniKit_Decisions.md)。

## 1. PRD 分析与设计范围

UniKit 的核心是本地优先的 Windows 桌面集成平台：Dashboard 展示信息，Toolbox 承载工具，Launcher 发现并调用能力，Plugin Hub 管理扩展，AI Assistant 提供可选外部服务，Core Data 管理共享数据。Registry 是这些模块的共同基础。

PRD 的功能范围与 M0–M5 交付节奏合理，但还没有确定执行边界、插件来源、权限身份、数据一致性和流式任务生命周期。本设计补齐这些内容，并将用户新增的 **iOS 苹果 Liquid Glass（液态玻璃）风格**作为界面约束。目标系统仍为 Windows 10/11。

本文将 PRD 中的需求作为产品输入；PRD 第 16 节的 AI 执行约定仅作为原文背景，不将其当作本次任务的执行指令。本文新增的数值限制、库选择、接口和数据模型属于专项设计决策；性能数字除明确引用 PRD 外均为待验证的初始预算。工作区已出现 M0 工程文件，实现完成度仍须以实际验证记录为准。

范围：确定架构和开发契约，不交付应用代码或视觉稿。v1.0 完整范围与工具语义以需求基线为准；趋势、应用使用统计和多工作区仅定义扩展位置，不计入首版。插件安全门槛未通过时可继续内置功能预览，但不满足完整 v1.0 发布条件。

## 2. 核心决策及取舍

| 决策 | 选择与原因 | 代价及替代方案 |
| --- | --- | --- |
| 架构 | Windows 桌面应用，Rust 主进程加 WebView2 渲染子进程，按领域模块组织 | 安装和本机运行路径清晰，但不提供插件独立进程级故障隔离 |
| 数据访问 | rusqlite，专用数据库线程与有界请求队列 | 相比 SQLx 少一层连接池与异步驱动配置；必须避免同步调用阻塞 Tokio |
| Registry | Rust 内存中统一权威状态，React 持有版本化只读投影 | 前端纯本地工具也需要注册描述；避免前后端各维护一份清单 |
| 插件 UI | 每个运行实例使用不透明来源 sandbox iframe，受控资源快照和消息 Bridge | 相比独立插件 WebView 更利于嵌入卡片；依赖原生框架网络与导航拦截，须先做安全原型 |
| IPC | Commands 处理请求；定向 Events 处理状态失效；Channel 处理 AI 流 | 三类语义需统一协议；避免把广播事件当可靠业务队列 |
| 凭据 | Windows Credential Manager，数据库仅存引用 | 备份不包含可用密钥，恢复后需要重新输入 |
| 前端 | React + TypeScript；业务模块、共享组件和 IPC 客户端分层 | 不让 React 组件持有原生权限与 SQL |
| UI | 苹果液态玻璃风格的 Windows 适配 | WebView2 内只能近似 Apple 材质，不能调用 iOS 原生 Liquid Glass |

插件 iframe 方案与独立 WebView 方案均可行：前者嵌入成本低、资源共享多；后者可绑定原生窗口身份，但多个 Widget 的窗口裁切、焦点、滚动与资源开销更复杂。v1 选择前者，以安全原型通过为启用前提。若原生拦截无法完整覆盖 frame 的导航、下载与网络请求，暂停外部插件执行，保留扫描和管理界面；不得仅凭 CSP 宣称网络隔离完成。

## 3. 总体结构与信任边界

### 3.1 应用的交付与运行方式

正式产物是 Windows 应用可执行文件与 NSIS 安装程序。用户从开始菜单、桌面快捷方式或托盘操作应用，不需要打开浏览器网址。Tauri 将 React 构建生成的 HTML/CSS/JS 作为本地资源随应用打包，并由内嵌 WebView2 显示；WebView2 是 UI 渲染运行时，不是对用户开放的网站。

| 环境 | 界面加载方式 | 原生能力与持久化 |
| --- | --- | --- |
| 开发 | Tauri 桌面窗口可加载 Vite devUrl 以热更新；开发服务只绑定 loopback | 本机 Rust 核心，经 Tauri IPC 调用 |
| 发布 | 打包的本地资源，通过 Tauri 资源机制加载；不依赖 Vite/Node/localhost 业务服务 | 安装后的 Rust 主程序、SQLite、Windows API 与凭据存储 |

应用内部不建立用于 UI/核心通信的 HTTP/REST/WebSocket 服务，不需要 Web 后端部署、反向代理、云数据库或 Windows Service。Tauri 自身资源/IPC 使用的内部 URL 或协议由桌面框架管理，不代表应用监听业务 HTTP 端口。AI SSE 和插件 HTTP 是用户触发的出站请求，不改变本机应用形态。测试用 mock SSE server 只属于测试设施。

本文 Rust Core Services/Application Services 均指 Rust 进程内的业务组件；“前端”指内嵌界面，“Channel/Event”指应用 IPC。React Router 用于窗口内切换视图，TanStack Query 缓存 Rust 查询结果，不要求网络服务器。

### 3.2 逻辑结构与边界

```mermaid
flowchart TB
  User[用户 / 托盘 / 快捷键] --> Shell[Tauri Desktop Adapter]
  Shell --> UI[React 主窗口与 Launcher]
  UI --> IPC[Commands / 定向 Events / Channel]
  IPC --> Services[Rust Application Services]
  Services --> Registry[Registry / Command Dispatcher]
  Services --> Plugin[Plugin Manager / Permission Manager]
  Services --> Collect[Collectors / Memory Buffer]
  Services --> AI[AI Adapter / Credential Store]
  Services --> Repo[Repository / DB Worker]
  Repo --> DB[(SQLite)]
  Plugin --> Bridge[Host Bridge / Instance Session]
  Bridge <--> Frame[不透明来源 sandbox iframe]
  AI --> Provider[用户配置的 AI 服务]
```

信任层级：Rust 核心与打包前端属于宿主；插件文件、manifest、HTML、脚本、Bridge 载荷、Provider 响应和导入的备份均视为外部输入。即使打包前端属于宿主，Rust 仍要做参数、窗口、业务状态和权限检查。前端按钮是否显示不构成授权。

插件不能调用 Tauri IPC、直接连接 SQLite、读取凭据或自行联网。插件执行敏感行为必须经过 Bridge → Rust 权限管理器。原生 WebView2 拦截器是防止插件旁路联网的重要边界，必须通过独立验证。

## 4. 模块边界

| 层 / 模块 | 负责 | 禁止承担 |
| --- | --- | --- |
| React app | 路由、窗口布局、用户动作、错误展示、主题 | SQL、明文凭据持久化、插件最终授权 |
| Dashboard | 布局编辑、实时快照呈现、卡片错误态 | 定时轮询写入原始系统指标 |
| Toolbox | 工具 UI；纯转换在 Web Worker 执行 | 默认上传输入；长任务占用 React 主线程 |
| Launcher | 搜索投影、键盘交互、发起执行 | 硬编码独立工具清单、跳过 Dispatcher |
| Plugin Hub | 列表、授权说明、启停、错误详情 | 依据插件提交的 pluginId 判定身份 |
| AI Assistant | Provider 配置、会话展示、取消与重试 | 保存或回显已存 API Key；直接访问 Provider |
| Tauri adapter | 窗口、托盘、快捷键、IPC 接线、平台事件 | 领域逻辑、拼接 SQL、直接处理插件声明 |
| Rust services | Registry、权限、插件生命周期、AI、采集、备份协调 | 依赖 React 组件与 DOM |
| Repository | SQL、事务、约束、分页、数据转换 | UI 业务交互、执行插件脚本 |
| Platform adapter | sysinfo、Windows API、Credential Manager、WebView2 原生拦截 | 向插件暴露通用系统句柄 |

React 的 settings/query cache 管理 Rust 本机核心返回的状态快照；临时交互状态留在模块内部，不复制一套业务真相。所有 IPC 经 `src/core/ipc` 的类型化客户端调用。Rust DTO 是宿主 IPC 的源定义，在 M0 选择兼容的生成工具导出 TypeScript，禁止手改生成物；manifest/Bridge 的严格 Schema 则在 M3 生成 Rust/TS 校验代码。CI 比较重新生成后的差异；TypeScript 类型不能代替 Rust 反序列化与语义校验。

前端采用 Vite、React Router、TanStack Query；交互状态优先 useState/useReducer，不提前引入第二套全局状态框架。UI 使用语义化 HTML、可访问的行为原语与自有 CSS Token；M0 选择一套可访问组件原语后统一使用，避免混用多个视觉组件库。Node LTS、Rust stable、具体库版本与包管理器版本在 M0 锁定；使用 pnpm 管理前端及 SDK workspace，不同时提交 npm/yarn 锁文件。

目录建议：

```text
src/app/                    路由、主窗口、Launcher window
src/core/{ipc,registry,plugin-bridge,theme,components}/
src/modules/{dashboard,toolbox,launcher,plugins,ai,settings}/
src/workers/                大文本转换
src/shared/                 DTO 生成物、通用纯函数
src-tauri/src/desktop/      Tauri Commands、窗口与平台接线
src-tauri/src/core/         服务、错误、取消、事件与 Registry
src-tauri/src/plugins/      校验、快照、会话、权限、Bridge
src-tauri/src/collectors/   sysinfo 与 Windows 适配
src-tauri/src/ai/           Provider、SSE、凭据接口
src-tauri/src/storage/      DB Worker、Repository、迁移与备份
packages/plugin-sdk/        对外 SDK 与 manifest schema
plugins/hello-world/        示例源码；不作为运行时可信目录
```

## 5. 通信契约

### 5.1 三种通道

| 方式 | 用途 | 约定 |
| --- | --- | --- |
| Command / invoke | 查询、修改、启动任务、取消任务 | 有请求 ID、参数校验、超时、可识别错误 |
| 定向 Event | Registry 版本变化、插件状态变化、主题变化、采集快照 | 只发到允许的窗口；接收方失联后重新查询快照 |
| Tauri Channel | AI token 流、长导出进度 | 与 jobId、窗口和调用生命周期绑定；有序 seq 与结束消息 |

请求 DTO 示例（设计契约）：

```ts
type Request<T> = { apiVersion: 1; requestId: string; payload: T };
type Result<T> =
  | { ok: true; requestId: string; data: T }
  | { ok: false; requestId: string; error: {
      code: string; message: string; retryable: boolean; traceId: string
    }};
type Event<T> = {
  eventVersion: 1; hostEpoch: string; topic: string; seq: number;
  occurredAt: number; payload: T
};
```

所有时间为 UTC Unix 毫秒；ID 为字符串。错误码统一包括 `INVALID_ARGUMENT`、`PERMISSION_DENIED`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`TIMEOUT`、`CANCELLED`、`UNAVAILABLE`、`STORAGE_ERROR`、`INTERNAL`。错误展示返回可理解文案和 traceId，日志不返回密钥、SQL 全文或插件宿主路径。

### 5.2 最小 Command 清单

| Command | 输入 / 输出关键字段 | 窗口 |
| --- | --- | --- |
| registry_snapshot | 当前返回 revision、navigationGroups、entries（含 keywords） | main、launcher、card |
| launcher_get | 空请求 → preferences、revision、favorites、recent | main、launcher、card |
| launcher_change | favorite / move / forget / clear → 空；record 和 configure（value、revision）仅主窗口可用 | main、launcher |
| launcher_preview_opacity | payload 为 10–100 的整数或 null（取消临时预览）→ 空；仅转发 `launcher:preview-opacity` 到 launcher、card，不修改 SQLite | main |
| card_action | open / expand / collapse / `{ command: { id } }` 仅常驻卡片可用；命令只唤出启动器并发送 `launcher:command`，不执行；move 按物理像素增量移动请求窗口自身，限制在工作区 → 空 | card、launcher（仅 move） |
| page_activate | capabilityId → 页面唤起 main 并发送 `page:activate`；工具创建或唤回独立窗口 | main、launcher、card |
| tool_window_info | 空请求 → 当前工具的 [Capability, pinned] | tool-* |
| tool_copy_result | `chunk`（id、offset、total、text）或 `cancel`（id）→ 空；末块写入成功后才返回成功 | Registry 认可的 tool-*，发送内容须在前台 |
| tool_window_pin | 布尔值 → 切换并保存本窗口置顶状态 | tool-* |
| tool_appearance_get | 空请求 → 工具弹窗共享的 value、revision | main、tool-* |
| tool_appearance_save | value、revision → 新快照；成功后向工具窗口发送 `tools:appearance` | main |
| computer_overview | 空请求 → 设备名、系统版本、运行时长、处理器及本地盘容量、读取时间 | main |
| performance_sample | 空请求 → `{paused, sample}`。只读最近缓存，sample 含采样时间、CPU/内存/磁盘/网卡及可选 GPU 快照、最近 60 秒趋势；尚无采样时 sample 为 null | main |
| performance_control | `foreground` / `background` 上报概览是否可见，`pause` / `resume` 控制本次会话的采样，`refresh` 请求尽快更新；不接受前端指定的采样参数 | main |
| performance_analysis | 空请求 → 最近采样快照及本次连续监测最后 15 分钟的趋势；尚无采样时返回 null。只读内存，不触发采集 | main |
| overview_cards_get / overview_cards_save | 空请求或 value、expectedRevision → value、defaults、revision；value 为有序 items 与 intervalSeconds | main |
| command_execute | 当前内置命令：`{ hostEpoch, revision, capabilityId, args }` → 空，使用请求信封的 requestId 关联；args 为 null 或 `{ value: string }`。异步执行计划的 invocationId、result/jobId 留待后续 | 当前仅 launcher |
| command_complete | invocationId、success/error → ack | 计划所属窗口，限内置 Worker/导航计划 |
| dashboard_get/save | layoutId、expectedRevision、items → revision | main |
| metrics_subscribe/unsubscribe | subscriptionId、intervalMs → initial snapshot | main |
| plugin_list/rescan | → inspection result | main |
| plugin_enable/disable | pluginId、expectedContentHash → state | main |
| plugin_grant/revoke | inspected hash、permission/scopes → revision | main |
| plugin_bridge_dispatch | Rust 签发的 sessionToken、Bridge envelope → result | main，受额外会话校验 |
| ai_provider_save | 非敏感配置与可选 write-only secret → providerId | main |
| ai_send | conversationId、clientRequestId、text、Channel → jobId | main |
| job_cancel/status | jobId → state | 发起任务的窗口；main 可管理自身任务 |
| settings_get / settings_patch | 返回 `{ revision, value: { style: AppStyle, reduceTransparency, reduceMotion } }`；写入携带 expectedRevision、完整 value 和 applyToAll（缺省 false）→ 新快照 | 可读 main、launcher、card、tool-*；仅 main 写 |
| backup_create/restore | 用户选定路径的宿主句柄 → jobId | main |

以上为逻辑接口，最终 Rust 命令可按 DTO 拆分，但语义、权限和错误码不得变化。插件 iframe 无命令权限；sessionToken 只留在宿主父页面闭包中，不能发给插件。原生处理器从 IPC 调用上下文取得窗口身份，不接受载荷中的 windowLabel 作为依据。

Command 默认超时 10 秒，插件加载 5 秒；长任务返回 jobId。宿主 IPC 传输上限 1 MiB，AI 输入首版上限 256 KiB，2 MiB 输出消息通过分段流传输与分页读取，单个 delta ≤16 KiB。工具大文本在前端 Worker 处理，不给通用 IPC 放开无限大小。Tauri 配置/反序列化入口与服务层都执行限制，不能只在业务分配内存后检查。各类窗口分别注册 capability，禁止默认启用 shell、fs、sql 等通用插件权限；自定义 Commands 同样做显式调用者校验。

固定窗口标签为 `main`、`launcher`、`card`。内置工具按需创建 `tool-<slug>`，Rust 用调用窗口的原生标签反查 Registry 中可用的 `builtin.toolbox.<slug>`，不接受前端声明窗口身份。工具窗口只能读取自身工具信息和外观、监听事件、操作自身窗控与置顶，不能读取启动器数据、激活其他能力或修改共享外观。

远程导航一律拒绝，所有 Provider/插件 HTTP 由 Rust 发出。插件运行与 Bridge 中继固定由 main 的受控区域承载：Launcher 选择插件命令时 Rust 将任务交给 main 的运行管理器（必要时唤起/重建 main），不在 launcher 动态创建另一套宿主。安全提示出现时 main 必须可见且位于前台，不能由隐藏窗口静默同意。

每次进程启动生成 hostEpoch，事件 seq 在该 epoch 的每个 topic 内单调增加，跨窗口共享同一序列；订阅后查询快照含 epoch 与 topic 水位。Registry 另外含 revision，布局等含各自 revision，三者用途不能混用。事件允许丢失/合并；跳号或 epoch 改变重新查询。采集快照采用 latest-wins；AI Channel 是有序增量，检测丢失后通过 messageId 查询已保存文本并订阅任务当前状态，不直接重复发送请求。

事件 topic 固定为 `registry.changed`（revision）、`plugins.changed`（pluginId/state/reason）、`metrics.snapshot`（subscriptionId/observedAt/status/values）、`appearance.changed`（浅深色/对比/透明/动画语义）、`settings.changed`（key/revision）；不广播对话正文、密钥、用户工具内容或可执行处理器。完整载荷 Schema 在各阶段与 Rust DTO 一起交付。

jobId 与 ownerWindow、hostEpoch 绑定。job_status 返回阶段、进度、资源 ID 与终态错误，不返回任意敏感正文；终态任务内存保留 5 分钟或最多 100 项。AI 在主窗口隐藏时可继续，窗口实际销毁/Channel 断开则取消并保存已收内容。备份任务不绑定 Channel 存活，主窗口重开可用 job_status 重连；退出应用统一取消未完成任务。新进程不恢复旧 jobId。

### 5.3 Registry 与执行

M0 注册可导航的内置页面壳。Rust Registry 通过 `registry_snapshot` 给出有序的 `navigationGroups` 和页面条目上的 `navigationGroup`，React 按此投影为树状导航，Launcher 使用同一组页面条目搜索并提交 `page_activate`。Rust 复核能力 ID 后向主窗口发送 `page:activate`。各窗口分别声明命令权限。请求处理器复核来源和版本，在解码业务 DTO 前按 JSON 序列化字节数检查接收体，默认 8 KiB，仅 `tool_copy_result` 放宽至 1 MiB。异步命令执行计划及通用事件信封由后续阶段接入。

M1 快照中内置命令为 `kind: command`、`execution: hostCommand`，无导航路由。`command.choices` 仅暴露选项 value 和 label，空数组表示无参数；非命令的 `command` 为 null。`page_activate` 和主窗口的 `record` 不接受命令。Rust 在 `command_execute` 中校验 hostEpoch 与 Registry revision，重新查找当前能力并匹配固定选项，过期、未知或参数不符时拒绝，不执行搜索文本。执行成功才由宿主更新最近使用，历史写入失败不重试原操作。

`builtin.monitor.pause` 和 `builtin.monitor.resume` 只控制会话内采样并通知 main 刷新；`builtin.monitor.interval` 按当前修订仅改 `dashboard.cards` 的间隔，提交后更新采样器并发送 `overview:changed`。主窗口已有编辑草稿保留原修订，冲突时要求重新载入。`builtin.card.visibility` 只改卡片显隐，沿用偏好修订校验和窗口回滚。`builtin.appearance.preset` 只接受预设 ID，由 Rust 生成完整样式补丁，保留密度、字号、动效和辅助功能。设置页预设也从同一 Rust 定义生成。

全局外观沿用 `settings_get` 与 `settings_patch`。Rust 校验 `AppStyle` 枚举和数值范围，按修订号保存；成功后用 `appearance:changed` 向 main、launcher、card 和已打开的工具窗口发送快照。各窗口订阅后重新取快照、忽略旧修订通知。保存失败时清除临时预览、提示错误并重新读取偏好。字段和旧值兼容规则见数据库设计的 `appearance` 说明。

仅点击主题预设（含重选）传 `applyToAll: true`，在同一事务内恢复各窗口跟随。提交后额外用 `launcher:changed` 通知 main、launcher、card 重新读取偏好，向已打开的工具发送 `tools:appearance` 快照，刷新主窗口的工具外观缓存，不重建窗口或编辑器。全局和独立外观共用 10%、25%、50%、75%、100% 五档不透明度按钮及 1% 步长滑条，只有精确匹配时高亮对应档位。点选不透明度不修改跟随关系。

M2 内置工具以 `kind: tool`、`execution: navigate`、`toolCategory` 注册在同一快照，投影为工具箱卡片和 Launcher 结果，不进入侧栏树。工具箱、Launcher 和桌面卡片只提交能力 ID。Rust 校验后串行检查并创建窗口，已有窗口则还原并聚焦，不唤起主窗口或切换其页面。新窗口加载本地 `index.html?window=tool`，不挂载主窗口路由或启动器数据源。每个窗口只在内存保存自身输入、操作与结果；各次运行使用同源打包的独立 Worker，任务完成、取消、超时或失败时销毁 Worker。除用户主动复制输出外，工具内容不经宿主 IPC，不加入最近使用记录。

点击「复制结果」时客户端生成传输 ID，逐次等待 `tool_copy_result` 确认。`offset` 从 0 开始，`total` 固定，均以 UTF-16 码元计。每块上限 131,072 码元，非末块仅在代理对边界可少发一个码元；总量上限 16,777,216 码元。拒绝空结果、NUL、无效 Unicode、超限、乱序或不完整的内容。全应用只允许一项传输，绑定窗口标签和传输 ID。编辑、重跑或卸载时前端停止发送并尝试取消；宿主在失焦、窗口销毁、匹配的取消请求或首块起 10 秒超时后丢弃未完成的内容。

Rust 在接收文本和发布前检查前台窗口。收齐后准备以 NUL 结尾的 `CF_UNICODETEXT`，保留原换行，在阻塞线程中通过 Win32 写入。无读取命令，不记录或广播正文，不向插件开放。剪贴板忙时保留结果，前台可选中输出后用 `Ctrl+C`；内容无法完整表示时提示原因，不复制截断的前缀。窗口关闭不回收已交给 Windows 的内容。

`builtin.toolbox.sql` 仅向 Worker 提交文本和选定的方言，按固定映射使用本地 `sql-formatter`，不增加 SQLite、网络或数据库执行权限。`builtin.toolbox.diff` 复用双输入草稿，额外保存统一换行与忽略空白选项。每侧分别检查 UTF-8 字节数，按行切分或用 `Intl.Segmenter` 分词，再用 `diff` 比较；差异搜索预算 3 秒，Worker 总时限仍为 10 秒。仅报告变更，按词列号按 Unicode 码点计，从 1 开始。超过 500 条变化时显示完整纯文本，避免逐条创建大量 DOM 节点。

`builtin.toolbox.csv` 逐记录读取 CSV，识别文件开头的 BOM、引号内换行和双引号转义。JSON 方向复用词法遍历器，拒绝解码后重复的字段名、嵌套值和字段不一致的对象，不把数值转成浮点数。按首个对象的字段顺序写出 CRLF 分隔的 CSV，疑似公式仅提示，不改写数据。输出最多 16 × 1024² 个 UTF-16 码元；另传有界表格预览，不以预览替代完整结果。

`builtin.toolbox.hash` 在 Worker 中用打包的 `@noble/hashes` 计算 UTF-8 文本摘要。`builtin.toolbox.regex` 仅在 Worker 内构造和执行 `RegExp`，工具窗口在 1 秒后终止未完成的任务，其他工具仍使用 10 秒时限。匹配范围为从 0 开始的 UTF-16 半开区间，报告最多 5000 项或 1024² 个 UTF-16 码元，超过任一上限即提示缩小范围。

Registry 中每条能力都有稳定 ID、kind、owner、版本、参数 Schema、执行类型和可用状态。Rust 保存一个 revision；一次插件激活或移除在单次写锁内更新全部贡献项，再发布 revision 变化事件。前端先订阅事件再查询快照，按 revision 去重；遇到版本跳变重新拉取。

内置执行类型为 `hostCommand`、`frontendWorker`、`navigate`；插件使用 `pluginCommand` 或插件页面入口。Rust Dispatcher 先解析当前能力状态、校验参数、确认授权，再返回可执行计划或直接执行 Rust handler。Worker 与导航计划带 invocationId，前端执行成功后调用 command_complete（只允许当前 ownerWindow、当前 invocation、一次性且 30 秒内），成功后才更新 recent_items；失败/超时不计为成功使用。插件与 Rust handler 的完成由宿主直接确认，不能让插件自行写使用统计。Registry 不接受插件任意注册 handler 或覆盖内置 ID。

收藏与最近使用保存 capabilityId；插件暂不可用时显示失效占位，不删除用户偏好。搜索使用 Registry 投影加本地排序，执行时重新查询 Rust 状态，防止搜索结果过期后仍执行禁用插件。

普通页面由 main 在匹配已提交路由后按 location key 去重记录，忽略初始首页。内置工具由 Rust 在每次成功打开或唤回窗口后记录一次，工具窗口不另行计数。搜索按规范化后的多词交集匹配，标题、Registry 关键词（含拼音首字母）、描述、路径及标题有序子序列分级；相同分数使用智能权重或近期/高频排序，完全相同保持 Registry 顺序。收藏与历史视图保留各自顺序。写入成功后以 `launcher:changed` 通知相关窗口重新读取 SQLite 快照；`appearance:changed` 同时通知启动器、卡片和工具窗口。卡片有独立权限清单，只读外观和启动器数据、拖动和受限窗口动作、通过 Registry 导航，不可更改设置、热键或使用记录。

## 6. 生命周期、并发与异常

启动顺序：单实例锁 → 数据目录与日志 → 检查迁移/恢复标记 → DB Worker 初始化和迁移 → 基础设置与内置 Registry → 窗口/托盘/快捷键 → 后台插件扫描 → 按需采集与 AI。插件不得阻塞主窗口首次可用。

主窗口关闭时隐藏到托盘，托盘的「退出 UniKit」终止进程。Launcher 在 M0 启动时预建并保持隐藏，可从托盘或全局快捷键呼出。快捷键注册失败时在设置页显示原因，托盘仍可呼出。替换快捷键先尝试新组合，成功后注销旧组合，失败保留旧设置。

并发模型：Tokio 承载网络与异步任务；数据库在单独线程处理短事务；sysinfo 的阻塞采样运行于专用任务；CPU 密集转换在 Worker 或有界 blocking pool。DB 队列初始容量 256 且累计载荷预算 16 MiB，任一满时返回可重试忙错误；同一消息 checkpoint 与采样状态合并，不能让 256 个大请求耗尽内存。服务锁内只更新元数据，不跨 await 持锁、不在 DB 回调中等待其他服务。关闭时先进入 quiescing 拒绝新业务请求，允许既有任务提交最终 checkpoint/清理，再取消插件与网络任务、最多等待 3 秒刷新关键数据，最后关闭 DB 队列；不能先关闭数据库再保存任务终态。

每个任务携带 cancellation token。插件的实例会话管理器拥有其请求、订阅、iframe、定时任务与注册租约；禁用先撤销会话和执行权限，再取消任务、移除 Registry、销毁上下文。即使前端没有成功移除 iframe，Rust 也必须拒绝旧会话的调用与迟到响应。详细状态机见插件文档。

错误隔离以请求、插件实例和前端 Error Boundary 为单位。iframe 的脚本错误不会直接成为 Rust panic；但同一 WebView2 中死循环或渲染器崩溃仍可能影响宿主 UI，不能承诺操作系统级隔离。必须验证渲染器重建及插件安全启动模式；反复出错插件默认禁用。

## 7. 数据、采集与 AI 流

数据根为 Tauri appLocalDataDir（Windows LocalAppData 下按 identifier 派生），所有模块共用同一解析结果，禁止按显示名手拼路径或依赖工作目录。包含 `data/unikit.sqlite3`、`plugins/`（用户安装源）、`plugin-cache/`（校验后不可变快照）、`logs/`、`backups/`。快照目录由宿主管理，内容变化生成新 hash，不允许插件写入。

Rust 专用线程 `unikit-sampler` 在应用启动时读取已保存的卡片配置，保存成功后更新采样策略。概览默认每 1 秒采样，允许 1、2、5、10、30 秒；切换页面、窗口隐藏或最小化时改为 `max(5, 已选周期)` 秒，不依赖 WebView 定时器。暂停或隐藏全部实时卡片时线程休眠，退出时终止。手动刷新遵循最短 1 秒间隔。差分指标首帧预热，概览可见时首帧后约 1 秒再采一次，不输出假的 0。Rust 在内存中保留截至最后采样的 15 分钟数据，重建基线或退出时清空。常规快照只返回最近 60 秒，支持悬停与键盘查看读数；采样失败时标注最后一次成功快照。P0 不写原始指标。P1 历史聚合按完整分钟写入，缺失值不参与平均，记录 sample_count 与 coverage。

概览卡片将最近 60 秒内的首尾有效读数对齐绘图区左右边缘，中间按实际时间间隔定位。同一卡片的折线和读数指示线共用横轴，缺失处断线，只有一个有效读数时只画点。「监测分析」的横轴仍固定为所选回看时长。

「监测分析」打开或手动更新时调用 `performance_analysis`，固定快照时间，支持回看 1、5、15 分钟。仅显示已开启的实时卡片。最新值、样本算术平均值、峰值与有效点数分序列展示，空值不计入统计。排行取快照中有效的逻辑处理器利用率、网卡收发速率之和或显卡负载各自的前五项；本地卷排行按独立低频快照的空间占用率并标注时间。内存展示已用和可用空间。逻辑处理器计数器按 NUMA 节点和节点内序号定位，不能把处理器组编号当作节点编号。

资源提醒仅在概览内显示，不发系统通知。可见卡片的 CPU、内存或 GPU 利用率 ≥90%、磁盘活动时间 ≥95% 连续至少 30 秒时提示；缺值、低于阈值或相邻采样间隔超过周期的 1.5 倍加 0.5 秒时中断判断。本地卷可用比例 ≤10% 时提示。暂停和采集失败时不以旧数据告警。

需要低频快照的卡片通过 `computer_overview` 在进入页面、每 60 秒或手动刷新时读取设备、系统运行时长、处理器型号、核数与本地固定卷类型和容量。概览可见时，宿主仅向 main 发送无数据的 `performance:updated` 通知，界面通过 `performance_sample` 读取缓存，重新进入或恢复窗口时立即读取，丢失通知时定时补读。后台不推送采样更新。采集无需安装驱动、提权、数据库或网络访问。

CPU 负载与频率、物理磁盘总吞吐与活动时间使用 Windows PDH；sysinfo 读取内存和容量，GetPerformanceInfo 补充系统缓存和提交量。网络按活动非环回接口 LUID 和单调时钟取差，优先合计硬件接口，没有硬件接口时仅选累计流量最大的一个，避免重复相加。计入接口变化或计数回退时合计暂不可用；采样间隔超过 `max(15, 周期 × 2 + 5)` 秒时重建基线。

仅显卡卡片启用时请求 GPU 数据。DXGI 枚举硬件适配器，按 LUID 匹配 PDH 引擎与显存计数器。使用同一引擎各实例之和，取最繁忙引擎为显卡利用率；总览取各显卡最大值。不输出进程明细，缺少硬件或计数器时显示不可用。展示方式参考 [Argus](https://github.com/Ray-lea/Argus) 的性能页，未纳入其代码或驱动。

「卡片设置」提供六张内置卡片的显隐、拖动或键盘排序、三种尺寸、采样间隔和恢复默认，允许全部隐藏。SQLite `dashboard.cards` 以 revision 做 CAS，兼容旧版显隐。窄窗自适应不回写布局。各尺寸卡片的明细统一使用独立 Popover，不参与网格排版，限高滚动，支持 Esc 和点击外部收起。多布局和 Widget Registry 继续走后续 `dashboard_get/save` 设计。

暂停状态由 Rust 维护，切换页面、最小化或隐藏到托盘都不会解除暂停。暂停期间仍可读取最后快照与分析；重新启动应用不继承暂停状态。所有卡片显示时间和 unavailable/stale 状态，GPU 不可用时显示原因。

前台应用统计留在 P1：使用 windows crate 调用 GetForegroundWindow、GetWindowThreadProcessId 与 GetLastInputInfo，进程标识读取失败时标记未知；不采集窗口标题。锁屏、睡眠、空闲和时钟回拨必须拆段，持续时间按单调时钟计算。GetLastInputInfo 仅反映当前交互会话，不宣称全机所有用户统计。

AI v1 仅冻结 OpenAI 兼容 `/chat/completions`、文本 messages、SSE `data:` 与 `[DONE]`，不自动兼容 Responses API、工具调用或多模态。Rust 使用 reqwest + rustls 流式读取；按 SSE 帧解码后累加文本，兼容不同网络分块和 UTF-8 边界。首字节超时初始 30 秒、空闲超时 30 秒、总时限 5 分钟，可按 Provider 设置调整。

用户消息和 pending assistant 行先入库；任务启动后标记 streaming。Channel 发 `started/delta/completed/failed/cancelled`，含 jobId、seq、messageId。每条活跃消息最多每 1 秒提交一次累计 checkpoint；4 KiB 仅触发内存增量合并，不额外提高落库频率，终态立即保存。重启将 pending/streaming 转为 interrupted。客户端用 clientRequestId 去重，重复 ID 但正文/模型不同返回 CONFLICT。中途断线不自动重发；首版重试显式创建新 user+assistant 轮次与新 requestId，历史保留失败轮次，构造上下文排除失败轮次的 user/assistant，防止重复问题。v1 同一会话一次只允许一个活跃请求。

SSE 除任意字节分块外还需处理多行 data、注释、CRLF、error 帧和结束前断连。首版以 `[DONE]` 为正常结束必需标记，finish_reason 用于解释停止原因但不能单独替代结束标记；error 帧或 DONE 前断连为 failed。未知帧忽略且单帧≤64KiB，不能无限缓冲。assistant 正文以安全 Markdown 渲染，禁用原始 HTML，远程图片默认禁用，外链点击由宿主确认协议和目标后交系统浏览器，不能在应用内导航。

Credential Manager 只由 Rust 读写，Provider 请求临时取得密钥；前端只能看到“已配置”状态。baseUrl 表示不含末尾 slash 的 API 根（如 https://service.example/v1），宿主追加 /chat/completions；不允许 query、fragment 或 URL 内嵌凭据。默认 HTTPS，显式配置本地模型时可允许 loopback HTTP，并显示此例外。首版拒绝所有重定向，避免 Authorization 被带到意外目标；不做默认连通性探测，用户点击测试才发请求。密钥提交字段始终 write-only，前端保存后清空，不进入 Query cache/localStorage。插件 network 权限不继承 AI Provider 配置。

## 8. UI 设计方向：iOS 液态玻璃的 Windows 适配

### 8.1 视觉原则

明确采用 **Apple iOS Liquid Glass 风格**：轻盈的浮动控制层、柔和圆角、细边缘高光、克制的色彩和短促反馈。UniKit 的视觉特征是“清晰的工作卡片 + 悬浮的统一操作入口”，让资源读数和文本处理保持可读。

依据 Apple HIG `materials.md › Liquid Glass`：

> “Don’t use Liquid Glass in the content layer.”

侧栏、顶栏、Launcher 面板、弹出菜单与授权对话框使用 regular 风格玻璃；Dashboard 数据卡片、JSON/SQL 编辑器、AI 对话正文和插件详情使用实色或标准弱材质。侧栏更高不透明度，禁止玻璃面板连续叠加。首版没有图片/视频悬浮控制需求，因此不引入 clear 变体。

窗口控件沿用 Windows 右上角布局与图标，权限弹窗在宿主 UI，插件区域始终带来源标识。自绘外框的具体行为见 8.4。

### 8.2 建议设计 Token

以下是 UniKit 工程起点，**不是 Apple 发布的参数**；正式 UI 设计需在实际半透明背景上验证。

| Token | 浅色 | 深色 |
| --- | --- | --- |
| canvas | #F4F6FA | #101318 |
| contentSurface | #FFFFFF | #1B2028 |
| textPrimary | #172033 | #F2F5FA |
| textSecondary | #4D596B | #B7C0CE |
| accent | #005FCC | #8AB8FF |
| glassFill | rgba(255,255,255,.78) | rgba(24,29,38,.86) |

玻璃操作层参考 blur 24px、saturation 1.25、边缘 1px。默认窗口圆角 24px、卡片圆角 18px、胶囊按钮；间距用 4/8/12/16/24/32px。字体用 `Segoe UI Variable, Segoe UI, Microsoft YaHei UI, system-ui`，正文 14px、辅助文字 12px、标题 22px；数值与代码用等宽字体并启用 tabular numbers。以上均为本项目建议。

默认跟随系统浅/深色；应用内可提供减少透明度和动效选项。正文目标对比度 ≥4.5:1，大字与关键非文本控件 ≥3:1；玻璃上的文字必须按合成后的最差背景验证，不把纯色 Token 检查等同最终合格。控制命中区建议至少 32×32 CSS px，重要按钮 40px 高，触控模式 44px；焦点环清晰，图标有可访问名称，拖拽排序有键盘替代。支持 200% 文本放大与 Narrator。

### 8.3 渲染与降级

React `ThemeProvider` 管理语义 Token、`GlassSurface` 和 `ContentSurface`。玻璃采用 CSS backdrop-filter；它只模糊 WebView 内的背后内容，不能自动获得桌面壁纸。Windows 原生 Mica/Acrylic 仅作为可选窗口背景增强，通过平台适配器按 OS build、WebView2 和兼容库验证，不能当作所有 Windows 版本可用的能力。

Rust 平台适配器读取 Windows 高对比度、透明效果、动画与主题状态并通知 React；同时监听 CSS forced-colors、prefers-contrast、prefers-reduced-motion 等媒体查询。对减少透明度媒体查询只做能力检测，不能假设所有 WebView2 版本实现一致。

优先级：系统高对比度/关闭透明 > 用户减少效果 > 正常玻璃。降级到实色填充、清晰边框、无 blur；减少动态关闭位移/弹性/形变，只保留必要状态反馈。建议过渡 120–180ms，避免实时图表下的大面积 blur 与持续折射动画。低性能设备可选择静态模式。

参考：[Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)、[Layout](https://developer.apple.com/design/human-interface-guidelines/layout)、[Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)、[Color](https://developer.apple.com/design/human-interface-guidelines/color)。已参考技能本地 HIG 文本与跨平台指南；尚无视觉稿或渲染结果，不声明最终界面对比度或性能已达标。

### 8.4 窗口与工作台导航

各窗口关闭 Tauri 原生装饰及外框阴影，主窗口和工具窗口由 React 绘制标题栏和边框。主窗口右上依次提供最小化、最大化或还原、关闭到托盘，图标随宿主最大化状态更新。标题区支持拖动和双击最大化或还原，窗口边角缩放由 Tauri 处理。Launcher 使用透明原生窗口，只显示圆角搜索卡片，搜索栏内置设置、关闭，支持 Esc，放大镜、标签空白区和底部提示区可拖动。原生系统菜单、Snap 与 Windows 11 悬停布局需要按目标系统实测。

主窗口和工具窗口均使用透明 WebView 底层与一体式圆角卡片。最大化去除外边距、阴影和圆角，还原时恢复。融合标题栏保留拖动区域和圆形窗控，低不透明度下为标题和提示增加局部衬底。主窗口使用浮动侧栏、线性图标和胶囊选中态；概览和工具目录内容保持稳定底面。

「个性化外观」由 `builtin.appearance.settings` 注册到 `/settings/appearance`。预设由明暗、强调色、材质、不透明度、窗口和卡片圆角、按钮及阴影字段推导，不匹配时显示自定义。密度与字号仅调整主窗口；动效关闭复用减少动效开关。恢复默认只重置 style。全局滑条拖动时预览主窗口，松开或失焦才提交，取消或离开时清除预览。

窗口和卡片圆角用两组独立按钮展示，弧线按同一比例绘制，显示 px 值和勾选标记，用 `aria-pressed` 标识当前项。窗口档位为 0、8、14、22、24、28、32、40 px，卡片档位为 0、6、10、16、18、20、24、32 px。已有非预设值追加为当前项，不擅自取整或写回。沿用原整数范围和修订协议。

工具窗口初始 840×600，最小 400×340，按工作区限制并错开新窗口。操作采用按钮及分段选择器。输入和结果使用随窗口联动的圆角底面，空间不足时从并排切换为上下排列。

工具标题栏另有置顶按钮，最小化保留草稿，关闭直接销毁该窗口而非隐藏到托盘。每款工具分别保存置顶和普通窗口逻辑尺寸，忽略最小化及最大化尺寸，按 350 毫秒合并缩放写入，关闭时提交待保存的尺寸。所有工具共用 `tools.appearance`，与启动器共用外观控件但不共用数据。拖动独立不透明度只在设置页预览，提交后按 revision 同步各弹窗，不重建编辑器。全局减少效果设置优先。

M0 主窗口初始 1040×720，最小 640×460。Launcher 初始 620×516，最小 390×340。尺寸以 Tauri 逻辑像素计。主窗口标题栏固定，树状侧栏和内容区可各自滚动。窄窗口缩减边距，放大文字后空间不足时将树状导航放到内容上方，长内容在所属区域滚动。

新启动器和工具弹窗默认跟随全局外观，常驻卡片默认与启动器一致。卡片解除绑定后可直接跟随全局或独立设置。各自关闭跟随后使用本地明暗、强调色、材质和不透明度，窗口形状回到对应的默认值；独立明暗仍可选「跟随应用」。启动器不透明度预览仅发送给启动器及与其绑定的卡片，独立卡片只在设置页预览。

液态玻璃用强调色渐变和边缘高光，磨砂玻璃用细颗粒与低饱和底色，纯色简约无滤镜。WebView 内的 CSS 模糊不保证能模糊窗口后的桌面。

每个窗口和预览独立解析外框不透明度 α（0.10–1.00）。侧栏、列表、概览、设置卡片、弹窗输入和结果面板、搜索与收藏列表的底色不透明度为 `0.60 + 0.40 × α`，面板内编辑底色为 `0.30 + 0.70 × α`。只混合背景色，不对容器整体应用 opacity，不额外存储派生值。低不透明度下为标题和提示增加衬底，弱化分隔线并提高次要文字对比。减少透明度、高对比度或强制颜色下按 α = 1 处理，不覆盖偏好。

概览是侧栏第一项，点击直接进入默认首页。Registry 中 `navigationGroup: null` 的页面作为独立一级入口，其他页面进入对应分组。分组可展开或折叠，进入其子页时展开对应分组。当前页高亮，Tab 在可见项间移动，Enter 激活，分组也可用空格展开或折叠。主内容区直接显示操作和功能内容，不重复展示页面名称和简介；页面名称用作主区域的无障碍标签，启动器搜索结果仍保留简介。后续功能在所属页面内用列表、标签或设置区组织。功能归属如下。

| 一级分组 | 二级页面 | 页面内功能与交付阶段 |
| --- | --- | --- |
| 概览 | 直接打开 | M1 设备与系统、CPU、内存、磁盘、网络和显卡；支持卡片布局与采样设置 |
| 工具 | 工具箱 | M2a 文本整理、字数统计、日期计算、JSON、Base64、时间转换、SQL 格式化；M2b 文本比较、Hash、正则、CSV/JSON |
| 扩展 | 插件中心 | M3 本地插件发现、详情、权限、启停与管理，获准的工具和卡片分别在工具箱和概览使用 |
| 扩展 | AI 助手 | M4 对话、历史、Prompt、服务商及模型配置 |
| 设置 | 通用设置 | 辅助功能、本地数据库状态和第三方许可，M5 诊断、备份与恢复、数据导出与清除 |
| 设置 | 个性化外观 | 主题预设、配色与材质、圆角与层次、布局与动效、恢复默认 |
| 设置 | 启动器 | 全局快捷键录制与恢复、常驻卡片、启动器与卡片的跟随或独立外观、搜索偏好 |
| 设置 | 工具弹窗 | 跟随全局或单独调整明暗、强调色、窗口材质和背景不透明度，预览与窗口行为说明 |

Launcher 是独立搜索窗口，通过托盘、快捷键或桌面卡片呼出。快捷键要求 Ctrl 或 Alt，可叠加 Shift，主键为字母、数字、Space、F1–F12，排除 Alt+F4。`card` 在启用时创建，默认靠右上角，恢复时将位置调整到可用工作区。它不是桌面壁纸插件，也不会启动单独的服务。

## 9. 迁移、备份与可观测性

SQLite 的唯一写入路径为 DB Worker。事务完成后发布状态事件，禁止先更新 UI 再假设写入成功。布局、设置使用 revision 做乐观锁。完整 DDL、迁移 checksum、备份校验和跨文件恢复状态机见数据库文档。

日志按大小轮转，默认总量上限 20 MiB、保留 7 天；记录等级、模块、traceId、pluginId、jobId 与错误码，不记录对话正文、工具输入、API Key、Authorization 或完整外部 URL 查询参数。插件日志视为不可信输入并限长限频。

应用异常退出后支持安全启动：不激活外部插件、标记流式消息 interrupted、检查恢复标记，允许导出诊断摘要。诊断导出由用户主动发起并预览，不自动上传。

## 10. 验证门槛与实施顺序

| 阶段 | 交付切片 | 关键验收 |
| --- | --- | --- |
| M0 | Tauri/React、DB Worker、迁移、最小内置 Registry、托盘、主题基础 | Win10/11 启停、快捷键冲突、主题降级、迁移失败保护 |
| M1 | 真实系统采集、布局、统一 Registry、Launcher | 首次指标 warming、离线可用、布局冲突、搜索后禁用能力不可执行 |
| M2 | 工具及 Worker | 8 类工具正确性、非法输入、大文本下 UI 可响应 |
| M0 启动 / M3 前置 | 插件隔离安全原型，独立于业务工程 | frame 来源绑定、Tauri IPC 拒绝、导航/网络/下载阻断、失效会话、热加载清理 |
| M3 | Manifest、Bridge、权限、Hello World | 越权、配额、重载、崩溃/卡死恢复、禁用后无残留 |
| M4 | Provider、凭据、AI 流 | SSE 任意分块、取消、断线、重复提交、重启恢复、密钥不落日志 |
| M5 | 备份恢复、安装与兼容 | WAL 下备份、损坏/未来版本拒绝、回滚恢复、Win10/11 与 DPI 矩阵 |

PRD 的冷启动 <2 秒、Launcher <300ms、空闲内存 <150MB 为优化目标。验收需记录 CPU/RAM、OS build、WebView2、插件数、采集开关及玻璃模式，至少报告多次测试 p50/p95；内存统计宿主及 WebView2 子进程总和。不能只报告 Rust 进程。

开发前需验证而未被本设计冒充已解决的事项：WebView2 frame 网络/导航拦截与 Tauri 自定义 Commands 的 frame 访问控制、iframe 卡死恢复、窗口材质兼容性、Credential Manager 错误处理。其余协议和表结构可按本文与配套设计进入实现；安全原型未通过不得开放外部插件执行。

版本固定与证据归档、完整任务拆分、工具行为及质量门槛分别见开发计划和决策记录。首版支持基线为 Windows 10 22H2 x64 与 Windows 11 x64；arm64、旧 Win10 build 与 Windows Server 暂不宣称支持。WebView2 采用 Evergreen 并在构建/验收记录实际版本；最低可用版本由 M0/M3 原型确定，安装器在 M5 检测并提供联网引导，离线运行以前置运行时已安装为条件，不宣称安装器离线捆绑所有依赖。
