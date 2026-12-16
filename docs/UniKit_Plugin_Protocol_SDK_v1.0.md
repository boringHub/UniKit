# UniKit 插件协议与 SDK 规范

修订：1.1 · 协议：manifestVersion=1 / Bridge=1.0 · 日期：2026-12-16
状态：设计基线，安全运行环境须通过原型验证后开放

项目名称已由 DayDeck 统一调整为 UniKit；原始 PRD 保留原文件名作为需求来源。

依据：[当前需求基线](UniKit_Product_Baseline.md)、[原始 PRD 快照](sources/DayDeck_PRD_v1.0.md)。配套：[TAD](UniKit_TAD_v1.0.md)、[数据库设计](UniKit_Database_Design_v1.0.md)、[开发计划](UniKit_Development_Plan.md)、[决策记录](UniKit_Decisions.md)。

## 1. 目标与边界

插件可贡献 Tool、Widget、Command。内置模块与插件共用能力元数据，但只有宿主可以注册实际处理器、分配运行实例、做最终授权。注册成功不代表能够执行。

v1 仅支持本地目录安装的静态 HTML/JS 插件；不支持 Node.js、原生 DLL、任意 Shell、任意文件读写、后台常驻自动化或在线安装。每个可见 Tool/Widget 有独立 iframe；Command 按需创建隐藏的运行实例，完成后销毁。隐藏实例仍受用户发起、运行时限和配额约束。

PRD manifest 是示意，本规范新增 manifestVersion、apiVersion 和配置 Schema，贡献项按本文定义解析。不对旧示例静默补默认值；开发者需迁移并通过校验。本文中的 TypeScript、JSON 和算法片段是实现契约，不表示 SDK 已存在。

## 2. 包布局、安装与内容身份

```text
plugins/hello-world/
  manifest.json
  index.html
  plugin.js
  assets/icon.svg
```

安装源只负责被发现。启用前宿主将允许的常规文件复制到 `plugin-cache/<pluginId>/<contentHash>/`，完成大小、路径和 hash 校验后原子发布快照。运行上下文只能读该快照，不能直接读取正在编辑的安装目录。

pluginId 为 `[a-z][a-z0-9]*(?:-[a-z0-9]+)*`，长度 3–64；localId 使用同一语法，长度 1–64。目录名不作为身份依据；遇到相同 pluginId 的多个目录，全部列为冲突并禁止启用，不按扫描顺序覆盖。内置 ID 使用 builtin 命名空间。

contentHash 为 SHA-256：输入先写固定 ASCII 头 `UNIKIT-PACKAGE-V1` 加一个 NUL 字节，再将所有常规文件的规范化相对路径（POSIX `/`，Unicode NFC）按 UTF-8 字节排序，逐项写入 u32 大端路径字节长度、路径 UTF-8、u64 大端文件长度、文件原始字节；输出小写 64 位 hex。包含 manifest 原始字节，不包含目录本身；包目录只包含发布资源，不允许混放 node_modules、.git、日志或运行数据，不按任意忽略规则改变 hash。NFC 后或 Windows 大小写折叠后同路径冲突则拒绝，hash 本身保留发布路径大小写。该 hash 用于变更检测与授权绑定，**不等于发布者签名或来源可信证明**。

v1 包预算：manifest ≤64 KiB，单文件 ≤5 MiB，总包 ≤20 MiB、文件数 ≤500。拒绝符号链接、junction/reparse point、硬链接、NTFS ADS、绝对路径、盘符、UNC、反斜杠、`.`/`..` 段、空字节及解码后等价的穿越路径。只对 URL 路径做一次规范解码并拒绝仍含编码分隔符的形式；磁盘路径比较处理 Windows 大小写与尾点尾空格歧义。复制过程中验证句柄和最终路径，防止扫描与使用间替换。运行时只读已发布快照，任何快照变化立即终止相关实例并要求重扫。

本地插件未经过签名，首次授权界面必须显示来源为本地目录、内容 hash 摘要、版本和所申请的能力，不能用 manifest.author 作为已验证身份。

## 3. Manifest v1

### 3.1 完整示例

```json
{
  "manifestVersion": 1,
  "id": "hello-world",
  "name": "Hello World",
  "version": "1.0.0",
  "description": "UniKit 示例插件",
  "author": "Plugin Author",
  "entry": "index.html",
  "minHostVersion": "1.0.0",
  "apiVersion": "^1.0.0",
  "permissions": [
    { "name": "storage", "reason": "保存问候偏好", "required": true },
    { "name": "notify", "reason": "用户操作后发送完成通知", "required": false }
  ],
  "contributes": {
    "tools": [
      { "id": "hello-tool", "title": "Hello Tool", "description": "显示问候", "keywords": ["hello"] }
    ],
    "widgets": [
      { "id": "hello-widget", "title": "Hello Widget", "defaultSize": "1x1", "sizes": ["1x1", "2x1"] }
    ],
    "commands": [
      {
        "id": "hello-command",
        "title": "Say Hello",
        "description": "返回一句问候",
        "keywords": ["hello"],
        "parametersSchema": {
          "type": "object",
          "properties": { "name": { "type": "string", "maxLength": 80 } },
          "required": [],
          "additionalProperties": false
        }
      }
    ]
  }
}
```

所有贡献项共用 entry，宿主初始化时告诉插件当前 view.kind 与 contributionId；插件按该上下文渲染或注册相应 Command handler。v1 不允许每项任意 entry 或远程 URL。

### 3.2 字段与校验

| 字段 | 要求 |
| --- | --- |
| manifestVersion | 必填整数，严格等于 1 |
| id / version | 必填合法 pluginId / 完整 SemVer；v1 不接收 prerelease 包 |
| name / description / author | name 1–80 字；description ≤500；author ≤120，后两项可选 |
| entry | 必填包内 `.html` 相对路径，文件必须存在 |
| minHostVersion | 必填 SemVer，宿主低于该版本即拒绝 |
| apiVersion | 必填 SemVer range；宿主与插件协商到双方支持的同一 major 的最高版本 |
| permissions | 必填数组，可为空，权限名唯一；每项 required 为必填布尔值 |
| contributes | 必填对象，tools/widgets/commands 至少一项非空；每类最多 50 项 |
| title / keywords | title 必填 1–80 字；keywords 可选，最多 16 项，每项 ≤40 字 |
| parametersSchema | Command 必填；受限 JSON Schema 2020-12，根必须为 object |
| defaultSize / sizes | Widget 必填；枚举 1x1、2x1、2x2，defaultSize 必须属于 sizes |

交付时应将这些规则固化为 `manifest.schema.json` 并在 Rust 与 CLI 共用。所有对象默认 `additionalProperties:false`，未知字段和权限不静默忽略；重复 JSON key、重复贡献 ID、不可解析版本、外部 `$ref`、远程 Schema 都拒绝。同一插件各类 localId 可重复，因为 kind 是全局 ID 的一部分。

参数 Schema v1 允许 type、properties、required、additionalProperties=false、items、enum、const、minimum/maximum、minLength/maxLength、minItems/maxItems；限制 Schema ≤32 KiB、深度 ≤8，禁止 `$ref`、复杂正则和组合递归。参数本身最大深度 16。此限制降低验证资源消耗，超出范围需未来协议版本。

验证顺序：文件/体积 → JSON 与重复 key → Schema → ID/版本 → 路径与快照 → 权限 scope → Registry 冲突 → 用户授权 → 启动。错误返回文件相对路径、JSON pointer、稳定错误码和修复提示。

## 4. Registry 契约

全局能力 ID：`builtin:<kind>:<localId>` 或 `plugin:<pluginId>:<kind>:<localId>`。插件模块本身使用 `plugin:<pluginId>:module:root`。例如 `plugin:hello-world:command:hello-command`。

```ts
type Kind = 'module' | 'tool' | 'widget' | 'command' | 'provider';
type Capability = {
  id: string; kind: Kind; name: string; description?: string;
  owner: { source: 'builtin' } | { source: 'plugin'; pluginId: string };
  version: string; enabled: boolean; available: boolean;
  unavailableReason?: string; keywords: string[];
  requiredPermissions: string[];
};
```

执行 handler、路径、sessionToken 和秘密信息不进入公共快照。Plugin Provider 和任意 Module 注册不对外开放；plugin module 元数据由宿主自动生成。Provider Registry v1 只由内置 AI adapter 登记。

内存 Registry 是运行时唯一权威。数据库 module_registry/plugin_registry 保存状态与持久化描述，不直接代表当前可执行状态。宿主启动时从内置描述和校验过的 manifest 重建。注册项以 plugin activation generation 为租约，提交全部贡献项后统一增加 revision；任一步失败整体撤销。插件激活是“通过校验和授权并发布静态贡献描述”，不需要启动全部 Tool/Widget/Command。只有打开页面或执行命令才创建实例；某个实例失败不等于其他实例安全，默认停止该插件全部实例并使其贡献 unavailable，由用户重试。激活租约属于插件，消息 session 属于实例，禁止销毁单个 Widget 时误删整个插件贡献。

SDK 不提供 `registry.register(any)`。静态贡献来自 manifest，`commands.register(localId, handler)` 仅将已声明 Command 绑定到当前运行实例，重复绑定或绑定未声明项均失败。Toolbox、Dashboard 和 Launcher 消费同一快照。插件的注册元数据不能声明自己属于 builtin。

## 5. 运行环境、资源来源与 Bridge 身份

### 5.1 iframe 限制

每个实例使用 `sandbox="allow-scripts"`，不开放 allow-same-origin、forms、popups、downloads、top-navigation、pointer-lock。不使用 `srcdoc` 加载未经处理的 HTML，不给插件继承宿主 origin。frame 使用宿主受控资源协议中的不可变快照 URL，文档经 sandbox 后获得不透明 origin。

自定义资源 handler 只暴露当前快照文件，按 MIME 白名单返回 HTML、JS、CSS、JSON、PNG/JPEG/WebP/SVG、字体等静态资源；SVG 必须作为图片使用，禁止顶层 SVG 文档导航。URL 包含宿主生成的实例资源 token，加载资源还须匹配活跃实例；没有目录枚举或其他插件资源访问。token 只能作为资源定位凭证，不能赋予 Bridge 权限。HTML 的相对资源解析、字体、CSS 与经典脚本加载须在 Win10/11 WebView2 原型验证；v1 SDK 输出经典 IIFE，避免依赖不透明来源下的 ESM/CORS 特性。

宿主响应头强制 CSP，且插件不能弱化：`default-src 'none'`，script/style/img/font 只允许该受控资源来源（图片可按需放开 data:，不开放远程图片），`connect-src 'none'`、`object-src 'none'`、`frame-src 'none'`、`worker-src 'none'`、`base-uri 'none'`、`form-action 'none'`。不允许 inline script、eval、blob 脚本、Service Worker。插件需要脚本与样式独立文件。

CSP 不足以限制所有导航、下载、WebRTC 或框架漏洞路径。原生 WebView2 适配层必须默认拒绝插件 frame 的外部请求、顶层/子 frame 导航、新窗口、下载、媒体/设备权限与 WebRTC 外联；宿主可信文档的资源加载独立处理。若底层接口不能可靠区分可信页面与插件 frame，默认阻断该类外部流量并通过 Rust 代理请求。Tauri capabilities 不给远程页面和插件来源授权；自定义 Command 另验窗口与 session，不依赖“未注入 Tauri JS”作为安全边界。

### 5.2 会话绑定

1. Rust 创建 PluginSession，绑定 pluginId、contentHash、instanceId、generation、ownerWindow、grantRevision、有效期与用途；签发高熵 sessionToken，仅交给宿主父页面。
2. 宿主父页面创建 iframe，保存 iframe.contentWindow → PluginSession 的不可变映射，并发起握手。
3. SDK 自动发 bootstrap.hello（与公共 ready() 不同），父页面同时检查 `event.source === iframe.contentWindow`、当前加载世代和消息结构。`event.origin` 因 sandbox 通常为 `null`，只能作为一致性信号，绝不据此判断身份。
4. 父页面向已知 contentWindow 传递一次性 MessageChannel port；不透明 origin 场景使用 `*` 仅用于该次定向握手。收到正确 nonce 的 ack 后关闭 window message 入口，后续只走该 port。
5. 父页面从映射取得 sessionToken，向 Rust `plugin_bridge_dispatch` 转发；插件载荷中的 pluginId/instanceId 若存在则拒绝。Rust 由 sessionToken 与原生调用窗口解析身份并再次检查权限。

nonce 用于防重放和误绑定，不是插件身份本身。frame load/reload、来源变化、宿主页面重载、端口断开都撤销旧 session，重建完整握手；禁止在旧会话继续使用新 frame。Bridge token 不进入 iframe、DOM attribute、日志或 URL。

bootstrap 形状固定为 `{protocol:'unikit.bootstrap',type:'hello',sdkVersion,supportedApiRanges}` → 宿主定向回 `{protocol:'unikit.bootstrap',type:'init',nonce,selectedApiVersion,context}` 并转交一个 port → SDK 在该 port 回 `{protocol:'unikit.bootstrap',type:'ack',nonce}` → 宿主验证 nonce 后在 port 回 `{protocol:'unikit.bootstrap',type:'confirmed'}`。所有字段严格校验；协商失败回 error 并销毁实例。bootstrap 与业务载荷各自版本化，整个加载/握手/Command 绑定共享 5 秒预算；ready 在收到 confirmed 后 resolve，不能将任意 window.message 当成 ready。

PluginSession 不提供通用 invoke/SQL 或任意目标 HTTP 代理；HTTP 仅有第 7 节受限 network.request。宿主页面 XSS 仍属于高影响风险，因此宿主保持严格 CSP，不使用插件提供的 HTML 作为 React innerHTML。

## 6. Bridge wire protocol 1.0

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Request = {
  protocol: 'unikit.bridge'; version: '1.0'; type: 'request';
  id: string; method: string; params: Json;
};
type Response = {
  protocol: 'unikit.bridge'; version: '1.0'; type: 'response'; id: string;
} & ({ ok: true; result: Json } | {
  ok: false; error: { code: string; message: string; retryable: boolean; traceId: string }
});
type HostEvent = {
  protocol: 'unikit.bridge'; version: '1.0'; type: 'event';
  subscriptionId: string; seq: number; topic: string; data: Json;
};
type HostControl = {
  protocol: 'unikit.bridge'; version: '1.0'; type: 'host-control';
  controlId: string; method: 'command.execute' | 'command.cancel' | 'lifecycle.dispose';
  payload: Json;
};
```

所有消息严格按 type 区分，插件不得发送 host-control/event/response 冒充宿主。command.execute 的 payload 为 invocationId、localId、args、deadlineAt；command.cancel 为 invocationId；lifecycle.dispose 为 reason。插件通过 commands.complete 请求回应 command.execute，通过 lifecycle.disposeAck 回应 dispose，包含对应 controlId。撤销后仅接受一次匹配的 disposeAck，不重新开放普通方法。控制消息与普通请求 ID 空间分开，都是 session 内唯一 UUID。

载荷只允许可序列化 JSON，拒绝 NaN、Infinity、循环对象、函数和二进制 transfer。握手可传 MessagePort，业务消息不可再转交 port。请求 ID 在 session 内唯一；宿主最多缓存最近 256 个响应 60 秒，并受每实例2MiB/全宿主8MiB的 LRU 预算约束，超限先淘汰。重复相同请求在缓存内返回原响应，ID 相同而内容不同返回 CONFLICT；已淘汰的请求 ID 不允许重用，调用方超时后先读当前存储/任务状态确认。缓存是短期防重试机制，不承诺跨重启 exactly-once。SDK 不自动重发有副作用的方法。

每个 session 最多接受10000个不同请求 ID，保存紧凑已用ID集合，达到上限拒绝新请求并要求宿主重建实例；禁止用无限集合实现去重。单实例最多存活8小时，宿主在用户下一次打开/刷新时重建，未完成Command按其30秒期限更早终止。

消息 UTF-8 序列化后 ≤256 KiB、最大深度 16；每实例并发 ≤16，每插件总请求 30/s、burst 60；过载返回 RATE_LIMITED。普通调用超时 10 秒，clipboard 确认调用最多 30 秒；network 总时限 45 秒（确认最多 15 秒，传输最多 30 秒）。Command handler 总时限 30 秒，包含其 Bridge 调用和确认等待，所有子调用 deadline 不得超过命令剩余时间。宿主最多缓存 100 条待发事件，合并可覆盖主题，溢出时结束该订阅并发送 events.gap（含 subscriptionId、lastSeq），插件应重新 subscribe 并读取上下文快照。seq 在每个订阅内单调增加，重订阅用新 ID。

错误码使用 TAD 公共集合，另有 `UNSUPPORTED_VERSION`、`METHOD_NOT_FOUND`、`INSTANCE_REVOKED`、`QUOTA_EXCEEDED`、`SCHEMA_INVALID`、`PLUGIN_FAILED`。超时或取消不意味着已提交的写事务回滚；storage revision 与请求 ID 帮助调用方确认结果。

## 7. API 与权限矩阵

| SDK API / wire method | 参数与结果 | 权限 / 规则 |
| --- | --- | --- |
| ready / host.getContext | → hostVersion、apiVersion、view、theme、locale、grant names | 无；不返回宿主路径、凭据或 token |
| storage.get | key → value、revision 或 null | storage；隐式当前 pluginId |
| storage.set | key、value、expectedRevision → revision | storage；CAS 与配额，0 仅用于从未出现的 key，删除过的 key 需 tombstone revision |
| storage.delete | key、expectedRevision → deleted、revision | storage；不存在返回 deleted:false，tombstone 保留 revision |
| storage.list | prefix、cursor、limit → keys、cursor | storage；limit≤100，按 key UTF-8 二进制排序；cursor 绑定插件及 prefix，不含 tombstone |
| notifications.show | title≤80、body≤300 → accepted | notify；每插件 ≤3/min，按系统通知可用性返回 |
| network.request | url、GET/POST、headers、body → status、headers、body | network；匹配授权 origin、每次宿主确认，Rust 代理 |
| clipboard.writeText | text≤64KiB → result | clipboard.write；每次宿主确认，拒绝插件自报手势 |
| navigation.openSelf | kind、localId → opened | 无；仅当前插件已声明 Tool/Widget |
| events.subscribe/unsubscribe | topic → subscriptionId / disposed | 只允许 theme.changed、locale.changed、permissions.changed、view.visibility |
| commands.register/unregister | localId → bindingId / bindingId → disposed | 只允许 command 实例绑定当前贡献一次；不增加权限 |
| commands.complete | invocationId、result/error → ack | 只允许当前实例收到的 invocation |
| lifecycle.disposeAck | → ack | 仅清理阶段；不能延长撤销期限 |
| log.write | level、message≤2KiB → accepted | 无；每插件 10条/s，总量轮转，禁止敏感正文 |

storage 在各个插件实例间共享，命名空间按 pluginId 分离，单 key UTF-8 ≤128 bytes、value JSON ≤64 KiB、总计 ≤5 MiB、最多 1000 个 key（含 tombstone）。get 返回从未出现的 key 为 null，存在返回 {exists:true,value,revision}，删除记录返回 {exists:false,revision}。delete 成功后保留 revision+1 的 tombstone，防止删除后重建 revision 归 1 引起 ABA；重复删除返回 deleted:false 及当前 revision。配额计算 key（包含 tombstone）和活跃 value 的 UTF-8 字节，更新与 CAS 在同一事务执行。插件不能清理 tombstone 绕过 key 数限制；用户清空整个命名空间时先销毁全部实例再物理清除，所有旧 session 必须失效。

network 权限声明示例：

```json
{
  "name": "network",
  "reason": "查询用户主动请求的天气信息",
  "required": false,
  "scopes": ["https://api.example.com"]
}
```

v1 origin scope 规范为 `https://` 加 IDNA 小写域名，默认端口 443，不含尾 slash；不允许通配符、路径、userinfo、非 HTTPS、非默认端口或 IP 字面量。请求 URL 还可包含 path/query，但不得有 fragment/userinfo，按同一规范计算 origin。仅允许插件传 Accept、Content-Type 两种请求 header（大小写无关），拒绝 Host、Authorization、Cookie、Proxy-*、Connection 等其他 header，不继承宿主 cookie/凭据。body 为 UTF-8 string，GET 不允许 body；响应 body 返回 UTF-8 string，二进制响应拒绝。响应仅返回 content-type、content-length、etag、last-modified，浏览器不会收到 set-cookie。

代理禁用环境代理和自动重定向；解析 DNS 后拒绝 loopback、私网、link-local、multicast、metadata 与其他非公共 IPv4/IPv6，连接须固定到已校验地址并维持原域名 TLS 校验，防止 DNS rebinding。每次请求重新检查解析结果；跳转返回受限错误，不自动追随。最多请求/响应正文各 128 KiB，响应同时约束压缩输入和解压输出，header 总量≤16 KiB，超限立即断开；同插件并发网络≤4。非 2xx HTTP 返回 status 与受限 body，传输失败返回 Bridge error。

上述正文上限不放宽 wire envelope 的256KiB限制；JSON 转义后超限同样拒绝，返回 QUOTA_EXCEEDED。v1 不返回分块二进制或悄悄截断正文。对方服务无需登录/密钥的公共接口是首版网络代理的目标，不能用 body/query 偷渡宿主凭据。

v1 不提供 clipboard.read、filesystem、shell、process、ai、system 原始采集、credentials、跨插件存储或任意事件总线 API。请求这些权限校验失败，不能通过用户勾选强行开放。未来文件选择必须引入一次性宿主句柄与单独协议，不能接受路径字符串即授权。

## 8. 权限授予、确认与撤销

权限由 manifest 声明、用户授予、运行时校验三部分组成。用户可按插件、权限与 scope 授予；必需权限未全部满足时插件处于 awaiting_permission，不激活。可选权限拒绝后仍能运行，调用相应 API 返回 PERMISSION_DENIED。

授予记录绑定 `(pluginId, contentHash, permission, normalizedScope)`。同版本代码变化也会生成新 hash 并需要重新审阅；v1 不自动继承旧 hash 授权。拒绝也保留记录以避免自动重复弹窗，只有用户在 Plugin Hub 主动调整才再次询问。插件调用权限失败只收到错误，不能反复触发授权弹窗。

每次 Bridge 调用，Rust 按以下顺序判断：会话活跃 → generation/contentHash 一致 → 插件启用 → 方法允许 → 结构/大小/速率 → manifest 声明 → 当前 grantRevision 与实际授权 → URL/key 等具体 scope → 执行。

`clipboard.write` 每次由宿主显示确认，包含来源与文本长度/预览。network 的 origin grant 只代表允许申请该域名，每次实际请求还需宿主确认：列出插件、方法、目标 URL 与 body 字节数，可展开预览；用户确认绑定精确 payload hash，一次有效。iframe 内部点击不能被宿主当作可信 user gesture，v1 不提供跳过确认的 gestureId。每插件同时最多一个确认，15 秒未确认视为取消（clipboard 最多30秒）；用户拒绝后当前实例禁止继续弹出，必须从 Plugin Hub 或宿主“执行/刷新”动作重开。Tool/Widget 自动加载不得直接弹网络确认；首次确认由宿主外层“允许本次刷新”动作开门，Command 的显式调用可开门。授权窗口不在后台静默出现。通知受频率限制与系统设置约束。

撤销顺序：Permission Manager 先同步标记 rejecting 并撤销会话、取消未开始的操作 → DB 事务记录 decision、grantRevision+1 与禁用状态 → 移除 Registry 租约并销毁实例。串行化权限变更与敏感操作开始，数据库写入在提交前再检查 session fence；撤销前已发出的网络请求只能尽力取消，不能承诺撤回已发送字节，已提交的 SQLite 写入也不作伪回滚。DB 失败保持运行态禁用并显示保存错误，不从缓存重新开启。可选权限变更可由用户重新启用创建受限实例。卸载先选择是否保留插件数据；保留则软标记 uninstalled 并删除全部旧授权，物理清除才 DELETE plugin_registry 与级联数据。

## 9. Command 调用和实例生命周期

Command 路径：用户在 Launcher 选择 → Rust Dispatcher 重新查当前 Registry → 参数 Schema 校验 → 权限确认 → main 运行管理器创建 command 实例 → 加载 entry → SDK 握手取得 context → 插件绑定该 command 并取得 ack → 宿主发 command.execute → SDK 调 handler 并以 commands.complete 回应 → Dispatcher 记录成功使用记录 → dispose。

handler 可以调用已授权 Bridge API，但不能递归执行其他宿主命令。结果仅允许文本、JSON 或打开本插件贡献项的结构化动作，不渲染任意 HTML。打开动作仍由宿主检查当前 Registry。加载 5 秒、执行 30 秒超时；取消后销毁实例并拒收迟到 complete。

状态机：

```text
discovered → validating → disabled / awaiting_permission / incompatible / invalid
disabled + 用户启用 + 权限满足 → loading → active
loading / active → stopping → disabled
loading / active → failed → disabled（保留错误）
任意内容变化 → stopping → validating → disabled / awaiting_permission
用户卸载 → stopping → uninstalled
```

数据库保存 desired_enabled、install_state 与 inspection error；运行时 loading/active 只在内存。启动时不能把上次 active 直接视为本次已运行。连续 3 次加载失败标记自动禁用，用户可查看错误后手动重试。前端端口失联、WebView 销毁同样走停止流程。

停止整个插件时先撤销全部会话并移除该插件 Registry 租约；只关闭单个 view 时仅撤销该实例与订阅，不移除插件静态贡献。随后发 advisory dispose（最多 500ms），最后关闭端口、移除 iframe、撤销资源 token、取消任务。dispose handler 只用于清理，不构成安全保障。

热加载采用“禁用旧实例 → 校验新快照 → 审阅新 hash → 创建新实例”，不对运行中的脚本原地替换。notify 事件以 500ms 防抖，写入未稳定时重试最多 3 次；失败保持禁用并显示错误。v1 不提供一键代码回退，因为 plugin_storage 跨内容版本共享且数据可能已变化；开发者应使用版本化 key 和自身数据兼容校验。上一快照只供诊断，回装旧版本走完整检查与授权，明确提示数据兼容性；如要数据回退应恢复用户备份，不能只换脚本。

## 10. SDK 公共表面与 Hello World

包名建议 `@unikit/plugin-sdk`，浏览器产物、不含 Node 依赖；语义版本与 Bridge 版本分开。SDK 负责握手、Promise 关联、超时/取消、事件订阅与错误类型，不在插件端实现最终授权。

```ts
interface PluginContext {
  hostVersion: string; apiVersion: string;
  view: { kind: 'tool' | 'widget' | 'command'; contributionId: string };
  theme: 'light' | 'dark'; locale: string;
  reducedMotion: boolean; reducedTransparency: boolean;
  permissions: string[];
}
type Stored<T> = { exists: true; value: T; revision: number }
  | { exists: false; revision: number };
interface CommandContext { signal: AbortSignal; invocationId: string }
type CommandResult =
  | { type: 'text'; text: string }
  | { type: 'json'; value: Json }
  | { type: 'open'; kind: 'tool' | 'widget'; localId: string };
interface BridgeError extends Error {
  code: string; retryable: boolean; traceId: string;
}
interface UniKitSDK {
  ready(): Promise<PluginContext>;
  storage: {
    get<T extends Json>(key: string): Promise<Stored<T> | null>;
    set<T extends Json>(key: string, value: T, expectedRevision: number): Promise<number>;
    delete(key: string, expectedRevision: number): Promise<{deleted:boolean;revision:number}>;
    list(prefix?: string, cursor?: string, limit?: number): Promise<{keys:string[];cursor?:string}>;
  };
  commands: {
    register(localId: string, handler: (args: Json, ctx: CommandContext) => Promise<CommandResult>): Promise<() => void>;
  };
  network: {
    request(input: { url: string; method: 'GET' | 'POST';
      headers?: Record<string,string>; body?: string }): Promise<{
        status: number; headers: Record<string,string>; body: string
      }>;
  };
  notifications: { show(input: {title:string;body:string}): Promise<{accepted:boolean}> };
  clipboard: { writeText(text:string): Promise<{written:boolean}> };
  navigation: { openSelf(kind:'tool'|'widget',localId:string): Promise<{opened:boolean}> };
  events: { on(topic: string, listener: (value: Json) => void): () => void };
  errors: { on(listener: (error: BridgeError) => void): () => void };
  log: { write(level:'debug'|'info'|'warn'|'error',message:string): Promise<void> };
  onDispose(handler: () => void): () => void;
}
```

ready() 仅等待握手与 context，不等待 handler；可重复调用并返回同一上下文快照。Command 实例在 ready 后调用异步 register，宿主收到绑定后回 ack，插件获得解除函数，随后才允许 command.execute；SDK 先保存 handler 再发绑定请求，避免 ack 竞争。非 Command 实例不得注册 handler。events.on 返回本地解除函数，订阅与解除错误送到 errors.on 通道；Promise 方法 reject BridgeError，errors.on 不重复派发已交调用方处理的Promise错误。SDK 泛型 get 只提供静态类型，读取旧数据仍要运行时校验。wire method 与同名 SDK 方法一一对应，参数/结果遵从本表；host.getContext、commands.complete、lifecycle.disposeAck 为 SDK 内部调用，不开放原始 invoke。

示例入口逻辑（打包进 plugin.js，由 index.html 使用外部 script 加载）：

```ts
import { unikit } from '@unikit/plugin-sdk';
async function main() {
  const context = await unikit.ready();
  if (context.view.kind === 'command') {
    await unikit.commands.register('hello-command', async (args, ctx) => {
      if (ctx.signal.aborted) throw new Error('Cancelled');
      const name = typeof args === 'object' && args !== null && !Array.isArray(args)
        && typeof args.name === 'string' ? args.name : 'UniKit';
      return { type: 'text', text: `Hello, ${name}` };
    });
  } else {
    const heading = document.createElement('h1');
    heading.textContent = 'Hello UniKit';
    document.body.append(heading);
  }
}
void main().catch((error: unknown) => {
  document.body.textContent = error instanceof Error ? error.message : 'Plugin failed';
});
```

构建器必须将上述模块源码与 SDK 一起 bundle 为经典 IIFE，无 import/export 或 top-level await；index.html 用普通外部 script 加载。示例是打包前源码，不可直接粘贴到受 CSP 限制的运行目录执行。

开发工具建议提供 `unikit-plugin validate <dir>`、`pack <dir>`、`dev <dir>`；dev 只在明确开启开发模式下监听本地目录，不扩大网络权限、不允许远程 dev server 接入原生 IPC。v1 发布产物无需宿主运行 npm install。

## 11. 版本与兼容策略

manifestVersion 控制包结构；apiVersion 控制 Bridge 范围；plugin version 控制开发者发布版本。宿主选择双方支持的最高 minor，patch 不改变协议形状；未知 major 拒绝加载。SDK 在握手时验证实际版本，不依赖 minHostVersion 代替 API 协商。

同 major 的字段新增只发生在新 minor，宿主按协商版本返回对应 Schema；不能向严格 v1.0 客户端发其不认识的字段。新增必需权限、扩大 scope、包内容变更都要求重新授权。接口弃用至少保留两个宿主 minor 版本，并在校验器中给出警告；移除只在下一个 Bridge major，提供迁移说明。

## 12. 插件 UI 与液态玻璃约束

宿主采用 iOS Liquid Glass 风格，插件可通过 context 获取浅/深色、locale、减少透明/动态等语义状态，并订阅变化。宿主只提供主题 Token 数据，不向插件注入任意可执行 HTML。插件 iframe 不会继承父页面 CSS，SDK 可提供可选基础样式。

Widget 的正文是内容层，应使用稳定实色/弱材质，避免每张卡片高强度 blur。插件自己的工具栏可克制使用玻璃，但无法透视 iframe 外部内容。文字、数字和错误信息优先可读；不要模拟宿主授权对话框。宿主在 frame 外绘制来源、停用与错误入口，确保插件无法覆盖。

## 13. 协议验收清单

| 类别 | 必须验证的案例 |
| --- | --- |
| manifest | 重复 ID、未知字段、版本不兼容、外部 Schema、超限、非法路径 |
| 资源 | junction、ADS、大小写歧义、扫描中替换、目录越界、读取其他快照 |
| 身份 | 伪造 pluginId、origin=null 冲突、兄弟 iframe 消息、重放握手、frame 导航与旧 port |
| 原生隔离 | 插件直接 invoke 自定义 Command、Tauri 内部 IPC、远程导航、图片/字体外传、下载、WebRTC |
| 权限 | 未声明、未授予、scope 越界、hash 变化、撤销时在途请求、插件伪造手势 |
| 网络 | DNS rebinding、IPv6 私网、重定向、代理环境、超大解压响应、凭据串入 |
| 生命周期 | 多 Widget 同插件共享存储 CAS、热加载、超时、死循环、宿主重载、禁用后资源/请求失效 |
| 配额 | 并发写破坏总配额、消息洪泛、事件队列溢出、日志洪泛 |
| SDK | 示例工具/卡片/命令、取消、错误类型、协商、dispose、浅深色与减少效果 |

通过标准：越权请求不触发系统副作用；插件禁用后所有旧租约失效；失败不会损坏数据库；原生拦截覆盖必须有 Win10/11 WebView2 测试记录。浏览器引擎仍是共享故障域，原型结果不足时不启用外部执行，不能以“iframe sandbox 已开启”替代安全验证。
