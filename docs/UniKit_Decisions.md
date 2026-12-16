# UniKit 架构决策与验证门槛

修订：1.2 · 日期：2026-12-16

本文记录选择的原因、替代项和更改条件。[TAD](UniKit_TAD_v1.0.md)、[插件规范](UniKit_Plugin_Protocol_SDK_v1.0.md)、[数据库设计](UniKit_Database_Design_v1.0.md) 是具体实现契约；本文不另建第二套参数定义。

## 1. 决策记录

| ID / 状态 | 决策与原因 | 代价 / 何时重新评估 |
| --- | --- | --- |
| A01 已选定 | 本地优先的 Tauri 2/Rust/React，沿用 PRD 技术路线 | Windows/WebView2 原生集成必须实测，不以浏览器调试结果代替 |
| A02 已选定 | rusqlite bundled + 单 DB Worker、短事务 | 不直接采用 SQLx 连接池；出现实测读瓶颈才评估只读连接 |
| A03 已选定 | Rust Registry 为权威，DB 只存偏好/安装态 | DTO/生成投影增加契约工作，避免重复维护功能清单 |
| A04 原型待验证 | opaque sandbox iframe + 宿主 MessagePort + Rust 会话授权 | 优点是卡片嵌入简单；与宿主共享 renderer，网络/原生 IPC 拦截能力存在风险；S1 不通过则重新设计隔离环境 |
| A05 已选定 | manifest 声明贡献，实例按需启动 | 静态 available 表示允许创建，不能表示 handler 已运行 |
| A06 已选定 | grant 绑定内容 hash，网络/剪贴板每次宿主确认 | 插件更新需重授权，使用步骤更多；只有未来有可信手势与用途设计后才放宽 |
| A07 集成待验证 | Windows Credential Manager，DB 只保存 ref | 跨存储无事务，需要补偿/对账与 S2，备份不含可用密钥 |
| A08 已选定 | AI 文本 Chat Completions/SSE，无工具调用与自主重试 | 接口范围明确；Responses/多模态要新设计，不能按兼容接口自动开启 |
| A09 已选定 | SQLite forward-only 迁移 + Backup API + staging 恢复 | 恢复需要维护模式与额外空间，旧程序不能直接写高版本库 |
| A10 已选定 | iOS Liquid Glass 的 Windows 视觉适配，功能层玻璃、内容层清晰 | CSS 只能近似；性能/对比/减少效果优先，原生材质仅增强 |
| A11 M0 锁定 | pnpm workspace / Vite / React Router / TanStack Query / Rust stable，DTO 生成工具与组件原语在 M0 验证选定 | 未查询当前上游版本，不在设计中编造精确依赖号；实现必须记录实际版本与 lockfile |
| A12 发布前固定 | identifier、安装器、WebView2 最低版本与数据根 | identifier 更换会改变路径；首个安装包前验证并固化，不能随显示名重命名数据目录 |
| A13 用户明确 | 交付独立 Windows 桌面应用与安装包；React 为内嵌界面，Rust 服务为进程内模块，通信走 IPC | 发布版无 Vite/Node/业务HTTP后端运行依赖；以独立程序和安装环境验证，不接受网页预览替代 |

“已选定”表示设计选择明确，尚不表示相应代码已完成。“待验证”是有明确测试出口的技术假设，不要求其他模块停止，但禁止越过该能力的发布门槛。

## 2. 本轮审查修正

| 编号 | 原问题 / 影响 | 本次处理 | 验证方式 |
| --- | --- | --- | --- |
| F01 | 依赖 Downloads 绝对路径，新环境缺少 PRD | 归档不可变来源快照与 hash，仓库内相对链接 | 文档脚本检查链接/hash |
| F02 | SDK ready 与命令绑定混在一起，可能互等 | ready 只握手，随后 async register ack，再派发 command.execute | M3 生命周期测试 |
| F03 | 经典 IIFE 与顶层 await 示例冲突 | async main 打包前源码，输出 IIFE，禁止顶层 await | M3 实际打包与 WebView2 加载 |
| F04 | frame 内手势无法可靠证明，网络授权用途模糊 | origin grant + 宿主每次 payload 确认，禁止自动轮询 | M3 权限/拒绝/限频测试 |
| F05 | 双向命令/取消/dispose 的 wire 形状不完整 | 增加 host-control、controlId、gap、超时语义 | M3 Schema 和 SDK 测试 |
| F06 | 激活贡献与启动实例混淆 | 静态贡献插件租约，Tool/Widget/Command 按需实例 | M3 多视图与关闭测试 |
| F07 | 撤权前后顺序冲突、旧排队写可能提交 | rejecting fence，提交前校验，失败保持禁用；承认已发网络不可撤回 | M3 撤权竞争测试 |
| F08 | 删除 key 后 revision 重用导致 ABA | tombstone 持续递增，重建必须 CAS，配额含 tombstone | 文档 SQL 检查；M3 Repository 测试 |
| F09 | AI requestId 相同但正文/模型变化未规定 | 保存规范 fingerprint，不同返回 CONFLICT | M4 幂等测试 |
| F10 | AI 重试是否复用 user 未确定，易产生重复上下文 | 新 user+assistant 轮次；排除整个失败轮次 | M4 请求构造测试 |
| F11 | 4KiB 或1秒 checkpoint 可能高频落库 | 每条消息最多1秒一次，终态立即写；4KiB只合并内存 | M4 压测/故障测试 |
| F12 | 使用 Session 没有检查点，重启无法收尾 | P1 last_checkpoint_at、结束原因约束与时钟回拨拆段 | 文档 SQL 检查；P1 运行测试 |
| F13 | 缺少可执行推进顺序和 P0/v1.0 区分 | 新需求基线与 M0–M5 任务/门槛；完整v1包含8工具 | 人工需求追踪 |
| F14 | 凭据对账可能删除尚未引用的新密钥 | 保存/对账互斥，孤儿宽限和两次启动确认 | S2 崩溃测试 |
| F15 | 关库后保存终态、IPC 大消息与队列预算冲突 | quiescing 后清理再关库，分块流/分页与16MiB队列预算 | M0/M4 异常与内存测试 |
| F16 | staging 迁移后可能仍依赖WAL，单文件替换丢修改 | 净化后Backup API物化独立文件，同卷切换与持久恢复标记 | M5 各phase故障注入 |

## 3. 仍需验证的项目

| 编号 | 责任阶段 | 产物 / 通过出口 | 未通过处理 |
| --- | --- | --- | --- |
| S1 | M0 启动，M3 前完成 | WebView2 frame、IPC、外联、死循环/崩溃测试记录，见开发计划 | 插件不执行；修订隔离架构，完整 v1.0 不放行 |
| S2 | M0/M4 前 | Credential Manager 读写、补偿、对账证据 | AI 配置不能标记完成；不退回明文密钥 |
| S3 | M0/M5 | 实际 Token 文字对比、200%字号、DPI、blur成本与降级 | 调整 opacity/布局或用实色，保留信息可读性 |
| S4 | M0/M5 | DB 迁移/恢复每phase中断、磁盘满、未来版本拒绝 | 阻止升级/恢复放行，保留原数据 |
| S5 | M2 | SQL formatter/编辑器/图表依赖的体积、许可证和离线行为 | 选更小兼容库，不引入远程脚本 |

安全边界验证以当前锁定 Tauri/wry/WebView2 的官方接口与实机行为为准。本文没有联网核实底层接口，原生请求拦截、frame 识别、CSS 媒体查询和 Mica/Acrylic 可用性都是待测试项，不能据此推导已得到平台保证。

## 4. 文档与版本规则

原始 PRD 保持不变；用户后续确认和本地设计澄清写入需求基线。专项契约冲突需要先修订并在这里记录，不能让后续开发自行猜测。新增大依赖、扩大权限、改变数据模型或运行环境必须写明原因、影响、兼容和验证；普通实现细节可按既有边界处理。

当前设计 DDL/Bridge 尚未发布；工作区虽有 M0 工程文件，不能据此认定相关能力通过验收。v1.2 只明确桌面应用交付与验收方式，不增加 DB migration number 或 Bridge major。首次正式发布后，已发布迁移不可改，破坏兼容的 Bridge 改动升级 major。文档文件名暂保留 v1.0 以减少链接变更，正文修订和 Git 历史是准确信息。
