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
| registry_snapshot | knownRevision → revision、entries | main、launcher |
| command_execute | invocationId、capabilityId、args → result/jobId | main、launcher |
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
| settings_get/patch | key、expectedRevision、value → revision | main |
| backup_create/restore | 用户选定路径的宿主句柄 → jobId | main |

以上为逻辑接口，最终 Rust 命令可按 DTO 拆分，但语义、权限和错误码不得变化。插件 iframe 无命令权限；sessionToken 只留在宿主父页面闭包中，不能发给插件。原生处理器从 IPC 调用上下文取得窗口身份，不接受载荷中的 windowLabel 作为依据。

Command 默认超时 10 秒，插件加载 5 秒；长任务返回 jobId。宿主 IPC 传输上限 1 MiB，AI 输入首版上限 256 KiB，2 MiB 输出消息通过分段流传输与分页读取，单个 delta ≤16 KiB。工具大文本在前端 Worker 处理，不给通用 IPC 放开无限大小。Tauri 配置/反序列化入口与服务层都执行限制，不能只在业务分配内存后检查。主窗口和 Launcher 各自注册 capability，禁止默认启用 shell、fs、sql 等通用插件权限；自定义 Commands 同样做显式调用者校验。

窗口标签固定 main/launcher；远程导航一律拒绝，所有 Provider/插件 HTTP 由 Rust 发出。插件运行与 Bridge 中继固定由 main 的受控区域承载：Launcher 选择插件命令时 Rust 将任务交给 main 的运行管理器（必要时唤起/重建 main），不在 launcher 动态创建另一套宿主。安全提示出现时 main 必须可见且位于前台，不能由隐藏窗口静默同意。

每次进程启动生成 hostEpoch，事件 seq 在该 epoch 的每个 topic 内单调增加，跨窗口共享同一序列；订阅后查询快照含 epoch 与 topic 水位。Registry 另外含 revision，布局等含各自 revision，三者用途不能混用。事件允许丢失/合并；跳号或 epoch 改变重新查询。采集快照采用 latest-wins；AI Channel 是有序增量，检测丢失后通过 messageId 查询已保存文本并订阅任务当前状态，不直接重复发送请求。

事件 topic 固定为 `registry.changed`（revision）、`plugins.changed`（pluginId/state/reason）、`metrics.snapshot`（subscriptionId/observedAt/status/values）、`appearance.changed`（浅深色/对比/透明/动画语义）、`settings.changed`（key/revision）；不广播对话正文、密钥、用户工具内容或可执行处理器。完整载荷 Schema 在各阶段与 Rust DTO 一起交付。

jobId 与 ownerWindow、hostEpoch 绑定。job_status 返回阶段、进度、资源 ID 与终态错误，不返回任意敏感正文；终态任务内存保留 5 分钟或最多 100 项。AI 在主窗口隐藏时可继续，窗口实际销毁/Channel 断开则取消并保存已收内容。备份任务不绑定 Channel 存活，主窗口重开可用 job_status 重连；退出应用统一取消未完成任务。新进程不恢复旧 jobId。

### 5.3 Registry 与执行

M0 仅注册可导航的内置页面壳。主窗口通过 `registry_snapshot` 取得导航，Launcher 使用同一投影搜索页面并提交 `page_activate`。Rust 复核能力 ID 后向主窗口发送 `page:activate`，外观变更通过 `appearance:changed` 定向通知 Launcher。这两个名称使用 Tauri 支持的事件字符。M0 的请求处理器在解码业务 DTO 前检查来源窗口、版本及 8 KiB 接收体大小，两个窗口分别声明命令权限。命令执行计划及通用事件信封由后续阶段接入。

Registry 中每条能力都有稳定 ID、kind、owner、版本、参数 Schema、执行类型和可用状态。Rust 保存一个 revision；一次插件激活或移除在单次写锁内更新全部贡献项，再发布 revision 变化事件。前端先订阅事件再查询快照，按 revision 去重；遇到版本跳变重新拉取。

内置执行类型为 `hostCommand`、`frontendWorker`、`navigate`；插件使用 `pluginCommand` 或插件页面入口。Rust Dispatcher 先解析当前能力状态、校验参数、确认授权，再返回可执行计划或直接执行 Rust handler。Worker 与导航计划带 invocationId，前端执行成功后调用 command_complete（只允许当前 ownerWindow、当前 invocation、一次性且 30 秒内），成功后才更新 recent_items；失败/超时不计为成功使用。插件与 Rust handler 的完成由宿主直接确认，不能让插件自行写使用统计。Registry 不接受插件任意注册 handler 或覆盖内置 ID。

收藏与最近使用保存 capabilityId；插件暂不可用时显示失效占位，不删除用户偏好。搜索使用 Registry 投影加本地排序，执行时重新查询 Rust 状态，防止搜索结果过期后仍执行禁用插件。

## 6. 生命周期、并发与异常

启动顺序：单实例锁 → 数据目录与日志 → 检查迁移/恢复标记 → DB Worker 初始化和迁移 → 基础设置与内置 Registry → 窗口/托盘/快捷键 → 后台插件扫描 → 按需采集与 AI。插件不得阻塞主窗口首次可用。

托盘关闭主窗口默认隐藏；退出菜单才终止进程。Launcher 为独立窗口，按需创建后可保留隐藏以优化呼出；是否预热以实测内存和呼出时延决定。快捷键注册失败显示具体原因并保留托盘/主窗口入口；替换快捷键先尝试新组合，成功后注销旧组合，失败保留旧设置。

并发模型：Tokio 承载网络与异步任务；数据库在单独线程处理短事务；sysinfo 的阻塞采样运行于专用任务；CPU 密集转换在 Worker 或有界 blocking pool。DB 队列初始容量 256 且累计载荷预算 16 MiB，任一满时返回可重试忙错误；同一消息 checkpoint 与采样状态合并，不能让 256 个大请求耗尽内存。服务锁内只更新元数据，不跨 await 持锁、不在 DB 回调中等待其他服务。关闭时先进入 quiescing 拒绝新业务请求，允许既有任务提交最终 checkpoint/清理，再取消插件与网络任务、最多等待 3 秒刷新关键数据，最后关闭 DB 队列；不能先关闭数据库再保存任务终态。

每个任务携带 cancellation token。插件的实例会话管理器拥有其请求、订阅、iframe、定时任务与注册租约；禁用先撤销会话和执行权限，再取消任务、移除 Registry、销毁上下文。即使前端没有成功移除 iframe，Rust 也必须拒绝旧会话的调用与迟到响应。详细状态机见插件文档。

错误隔离以请求、插件实例和前端 Error Boundary 为单位。iframe 的脚本错误不会直接成为 Rust panic；但同一 WebView2 中死循环或渲染器崩溃仍可能影响宿主 UI，不能承诺操作系统级隔离。必须验证渲染器重建及插件安全启动模式；反复出错插件默认禁用。

## 7. 数据、采集与 AI 流

数据根为 Tauri appLocalDataDir（Windows LocalAppData 下按 identifier 派生），所有模块共用同一解析结果，禁止按显示名手拼路径或依赖工作目录。包含 `data/unikit.sqlite3`、`plugins/`（用户安装源）、`plugin-cache/`（校验后不可变快照）、`logs/`、`backups/`。快照目录由宿主管理，内容变化生成新 hash，不允许插件写入。

采集默认 5 秒，初始允许 1–60 秒配置。sysinfo 差分指标首帧标记 warming，不输出假的 0；网络使用字节计数差 / 单调时钟差，计数器重置或网卡变化时重置基线。磁盘容量与主机信息采用更低频刷新。CPU/内存/网络环形内存缓冲初始 120 个点；P0 不写原始指标。P1 历史聚合按完整分钟写入，缺失值不参与平均，记录 sample_count 与 coverage。

暂停采集停止定时器并向 UI 发送 paused 状态。无可见订阅时降低采样或停止；P1 历史记录开启时按其策略继续。所有卡片显示时间和 unavailable/stale 状态，GPU 不可用时显示原因。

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

保留 Windows 的窗口控制、拖动、缩放、Snap、右键和键盘习惯；采用苹果材质语言不意味着移植手机底部 Tab 栏或 macOS 红绿灯。权限弹窗在宿主 UI，插件区域始终带来源标识，防止混淆。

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

玻璃初始 blur 24px、saturation 1.25、边缘 1px；卡片圆角 18px、Launcher 22px、交互控件 10px；间距用 4/8/12/16/24/32px。字体用 `Segoe UI Variable, Segoe UI, Microsoft YaHei UI, system-ui`，正文 14px、辅助文字 12px、标题 22px；数值与代码用等宽字体并启用 tabular numbers。以上均为本项目建议。

默认跟随系统浅/深色；应用内可提供减少透明度和动效选项。正文目标对比度 ≥4.5:1，大字与关键非文本控件 ≥3:1；玻璃上的文字必须按合成后的最差背景验证，不把纯色 Token 检查等同最终合格。控制命中区建议至少 32×32 CSS px，重要按钮 40px 高，触控模式 44px；焦点环清晰，图标有可访问名称，拖拽排序有键盘替代。支持 200% 文本放大与 Narrator。

### 8.3 渲染与降级

React `ThemeProvider` 管理语义 Token、`GlassSurface` 和 `ContentSurface`。玻璃采用 CSS backdrop-filter；它只模糊 WebView 内的背后内容，不能自动获得桌面壁纸。Windows 原生 Mica/Acrylic 仅作为可选窗口背景增强，通过平台适配器按 OS build、WebView2 和兼容库验证，不能当作所有 Windows 版本可用的能力。

Rust 平台适配器读取 Windows 高对比度、透明效果、动画与主题状态并通知 React；同时监听 CSS forced-colors、prefers-contrast、prefers-reduced-motion 等媒体查询。对减少透明度媒体查询只做能力检测，不能假设所有 WebView2 版本实现一致。

优先级：系统高对比度/关闭透明 > 用户减少效果 > 正常玻璃。降级到实色填充、清晰边框、无 blur；减少动态关闭位移/弹性/形变，只保留必要状态反馈。建议过渡 120–180ms，避免实时图表下的大面积 blur 与持续折射动画。低性能设备可选择静态模式。

主窗口初始 1280×800，最小目标 800×600 CSS px；常规宽度采用 216px 侧栏与弹性 Bento 内容，窄窗口收起导航并把双栏工具输入输出堆叠。Launcher 宽度约 640px，按屏幕工作区约束，不强制全屏。尺寸为初始建议，DPI/200% 缩放时允许重新排版。

参考：[Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)、[Layout](https://developer.apple.com/design/human-interface-guidelines/layout)、[Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)、[Color](https://developer.apple.com/design/human-interface-guidelines/color)。已参考技能本地 HIG 文本与跨平台指南；尚无视觉稿或渲染结果，不声明最终界面对比度或性能已达标。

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
