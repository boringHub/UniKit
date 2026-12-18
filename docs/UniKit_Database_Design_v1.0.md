# UniKit 数据库设计文档

修订：1.1 · 日期：2026-12-16 · 状态：设计 DDL，尚未发布数据库迁移

项目名称已由 DayDeck 统一调整为 UniKit；原始 PRD 保留原文件名作为需求来源。

依据：[当前需求基线](UniKit_Product_Baseline.md)、[原始 PRD 快照](sources/DayDeck_PRD_v1.0.md)。配套：[技术架构](UniKit_TAD_v1.0.md)、[插件协议](UniKit_Plugin_Protocol_SDK_v1.0.md)、[开发计划](UniKit_Development_Plan.md)。

## 1. 设计目标与决策

使用 SQLite 保存本地配置、插件状态与命名空间、布局、Launcher 偏好、AI 对话及可选聚合数据。所有业务 SQL 只能通过 Rust Repository 进入 DB Worker，前端与插件不能连接数据库。

统一选择 **rusqlite + bundled SQLite**，最低要求 SQLite 3.37，启用 STRICT 表与 JSON 函数；发布构建锁定并验证实际 bundled 版本。采用一条专用线程持有连接，以有界队列串行处理操作；Tokio 通过异步响应通道等待，不直接执行同步 SQL。v1 不引入连接池、ORM 或第二个写入路径。未来若读负载需要连接，必须给每个连接应用相同 PRAGMA 与只读限制。

v1 P0 不保存高频原始系统采样，不默认保存工具输入、窗口标题或剪贴板正文。`system_metric_aggregates`、`app_usage_sessions` 属于 P1 的预留表，通过后续 migration 创建且默认采集关闭。数据库包含个人明文对话与配置，系统凭据与文件访问控制不能等同数据库全盘加密；v1 不宣称 SQLite 自身加密。

## 2. 文件、连接和数据约定

文件：Tauri appLocalDataDir 下的 `data/unikit.sqlite3`；该根目录通常按应用 identifier 派生，并不保证字面为 LocalAppData/UniKit，M0 必须共用同一解析结果。identifier 在首个安装包前固定并记录，之后改变需要数据迁移。运行数据不得置于程序安装目录或插件目录。首次初始化只允许一个进程持有 UniKit 实例锁，迁移/恢复前再获取维护锁。

每次打开连接设置并验证：

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;
PRAGMA wal_autocheckpoint = 1000;
```

数据库通常由单进程访问；busy 超时返回可重试错误，不能无限等待。WAL checkpoint 不是备份手段。关闭前可尝试 passive checkpoint，不以 checkpoint 成功作为数据提交条件。连接启用 defensive mode、禁止 load_extension、限制 SQL 长度/变量数量，并对表结构使用经过审核的静态 SQL。

schema_migrations.checksum 为发布迁移文件原始 UTF-8/LF 字节的 SHA-256，不在运行时换行改写后再计算另一种 hash。bootstrap 结构使用程序内嵌固定元数据验证；恢复时 sqlite_master 的期望结构来自相同迁移。

| 项目 | 统一规则 |
| --- | --- |
| 业务 ID | Rust 生成 UUID v4 字符串；插件和 capability 使用插件协议中的稳定 ID |
| 时间 | `INTEGER` UTC Unix 毫秒，字段名 `_at` / `_ms`，展示按本地时区转换 |
| 布尔值 | INTEGER，CHECK 为 0/1 |
| JSON | TEXT + json_valid；Rust 按明确 Schema 校验；可演进对象配 schema_version |
| 版本 | DB 迁移用单调整数；文档 v1.0 不等于 schema version=1 |
| 金额/用量 | v1 无金额；token 数、字节数用 INTEGER，指标值用 REAL |
| 更新冲突 | revision 初始 1，更新必须匹配 expectedRevision，成功加 1 |
| SQL | 参数化绑定；分页使用稳定排序和 cursor，不接受插件 SQL |
| 字符串 | UTF-8；长度/字节配额在 Rust 校验，关键值 DB 再约束 |

`created_at` 等时间由宿主产生，插件不能设置。持续时间按单调时钟测量，UTC 仅用于定位。revision 不能代替 migration version；contentHash 不能代替插件 SemVer。

## 3. 逻辑关系与归属

```mermaid
erDiagram
  plugin_registry ||--o{ plugin_permissions : owns
  plugin_registry ||--o{ plugin_storage : owns
  dashboard_layouts ||--o{ dashboard_items : contains
  ai_providers ||--o{ ai_models : configures
  ai_conversations ||--o{ ai_messages : contains
  ai_providers o|--o{ ai_conversations : defaults
  ai_models o|--o{ ai_conversations : defaults
  ai_providers o|--o{ ai_messages : used_by
  ai_models o|--o{ ai_messages : used_by
```

Registry 的 Tool/Widget/Command 描述来自内置定义或 manifest，不作为独立业务表复制。module_registry 只存模块持久化状态；运行时 Registry 在 Rust 内存重建。dashboard_items、favorites、recent_items 以 capability_id 进行逻辑关联，**不设能力外键**，这样插件暂时缺失时仍保留布局与收藏占位。

插件数据 plugin_storage 与 plugin_permissions 真实外键绑定 plugin_registry；物理删除插件会级联清除，因此“卸载并保留数据”必须先软标记，不能 DELETE。

AI 消息保留 provider/model 的名称快照，配置被删除后引用置空而历史仍可读。删除会话级联删除消息；Provider 删除与会话删除是不同用户操作。

## 4. P0 表结构与 DDL

以下代码块按顺序共同构成 P0 Schema；SQL 可在内存数据库执行验证，实际工程需拆到第 9 节对应迁移文件。JSON 业务细节和跨表语义由 Repository 保证，DDL 不试图用 CHECK 完成所有业务逻辑。

### 4.1 迁移账本和全局配置

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY CHECK(version > 0),
  name TEXT NOT NULL,
  checksum TEXT NOT NULL CHECK(length(checksum) = 64),
  applied_at INTEGER NOT NULL CHECK(applied_at >= 0),
  duration_ms INTEGER NOT NULL CHECK(duration_ms >= 0)
) STRICT;

CREATE TABLE settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;

CREATE TABLE module_registry (
  module_id TEXT PRIMARY KEY NOT NULL,
  desired_enabled INTEGER NOT NULL DEFAULT 1 CHECK(desired_enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
```

settings 仅接受 Rust 白名单 key：`appearance`（全局外观与减少效果偏好）、`launcher.shortcut`、`dashboard.cards`（内置卡片布局与采样间隔）、`collection.policy`、`retention.policy`、`window.main` 等。禁止放 API Key、插件任意配置和动态日志；不存在时从内置默认值解析，首次用户修改才写入。module_registry 仅保存内置模块状态，插件模块状态由 plugin_registry 负责，避免双重启停真相；Core Data 等关键模块不允许禁用。

`appearance` 保留布尔值 `reduceTransparency` 和 `reduceMotion`，新增 `style` 对象。旧值缺少该对象时只补默认风格，不重置减少效果开关和 revision。预设名不入库，恢复默认只替换 `style`。Rust 校验枚举和数值范围，拒绝非法值及过期修订，无需变更表结构。

`settings_patch.applyToAll` 为一次性指令，不入库。为 true 时 DB Worker 在同一即时事务内校验并更新 `appearance`，读取最新 `launcher.preferences` 与 `tools.appearance`，仅将关闭的 `followGlobal` 改为 true（包括非空的 `cardAppearance`）。卡片与启动器绑定时保持 null。保留其余偏好，未变化的独立记录不新增也不递增 revision；任一步失败整体回滚。

| style 字段 | 可用值 | 默认值 |
| --- | --- | --- |
| theme / accent | system、light、dark / blue、jade、violet、rose、amber、slate | system / blue |
| material / opacity | liquid、frosted、plain / 整数 10–100（%） | liquid / 95 |
| windowRadius / cardRadius | 整数 0–40 / 0–32（px） | 24 / 18 |
| buttons / shadow | small、rounded、capsule / none、soft、standard、deep | capsule / soft |
| density / textSize | compact、comfortable、spacious / small、normal、large、extraLarge | comfortable / normal |
| gentleMotion | 布尔值，false 表示标准动效，reduceMotion 优先 | true |

`dashboard.cards` 使用现有 `settings` 表与 revision CAS，不新增迁移。Schema 1 的 `value_json` 为 `{items, intervalSeconds}`。`items` 按展示顺序包含 `cpu`、`memory`、`storage`、`network`、`gpu`、`device` 各一次；每项为 `{id, size, visible}`，尺寸为 `small/medium/large`，允许全部隐藏。新用户默认全部可见，显卡与设备为中尺寸，其余为小尺寸；间隔可选 1、2、5、10、30 秒，默认 5 秒。

兼容旧版五个布尔字段的 `value_json`：读取时保留原显隐，新增的 `gpu` 隐藏，采用默认顺序、尺寸与间隔。只在用户保存时写入新结构；旧版应用不支持读取新结构。窗口宽度适配、临时暂停状态和趋势数据不写入此项。

### 4.2 插件、权限与命名空间

```sql
CREATE TABLE plugin_registry (
  plugin_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest_version INTEGER NOT NULL CHECK(manifest_version = 1),
  api_range TEXT NOT NULL,
  source_dir TEXT NOT NULL,
  content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
  manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
  desired_enabled INTEGER NOT NULL DEFAULT 0 CHECK(desired_enabled IN (0,1)),
  install_state TEXT NOT NULL DEFAULT 'installed'
    CHECK(install_state IN ('installed','missing','uninstalled','invalid','incompatible','conflict')),
  grant_revision INTEGER NOT NULL DEFAULT 1 CHECK(grant_revision > 0),
  last_error_code TEXT,
  last_error_at INTEGER,
  discovered_at INTEGER NOT NULL CHECK(discovered_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;

CREATE TABLE plugin_permissions (
  plugin_id TEXT NOT NULL REFERENCES plugin_registry(plugin_id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL CHECK(length(content_hash) = 64),
  permission TEXT NOT NULL CHECK(permission IN ('storage','notify','network','clipboard.write')),
  scope TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL CHECK(decision IN ('granted','denied')),
  decided_at INTEGER NOT NULL CHECK(decided_at >= 0),
  PRIMARY KEY(plugin_id,content_hash,permission,scope)
) STRICT;

CREATE TABLE plugin_storage (
  plugin_id TEXT NOT NULL REFERENCES plugin_registry(plugin_id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK(length(CAST(key AS BLOB)) BETWEEN 1 AND 128),
  value_json TEXT CHECK(value_json IS NULL OR json_valid(value_json)),
  value_bytes INTEGER NOT NULL CHECK(value_bytes BETWEEN 0 AND 65536),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  PRIMARY KEY(plugin_id,key),
  CHECK((deleted=0 AND value_json IS NOT NULL
      AND value_bytes=length(CAST(value_json AS BLOB)))
    OR (deleted=1 AND value_json IS NULL AND value_bytes=0))
) STRICT;
```

source_dir 是宿主解析后的本机安装源路径，不传给插件。快照目录从 pluginId/contentHash 派生，不允许插件自填。plugin_registry 中只有经过可识别 ID 的记录；无效 JSON、无法识别 ID 或同 ID 多源冲突的每个目录检查结果保存在内存扫描报告和限长日志中，不能以无效 manifest 覆盖已有有效记录。冲突时已有记录 install_state 变为 conflict、停止所有实例。

permission 对非 network 的 scope 固定为空字符串；network 为规范 HTTPS origin。Rust 验证 scope 语义及其是否存在于该 hash 的 manifest。授权变更与 grant_revision 增加在同一事务提交；撤权前先在 Permission Manager 关闭执行并使 session fence 失效，提交后完成销毁与 Registry 失效，失败保持禁用。请求执行前检查当前 DB/权限管理器状态，禁止仅凭前端缓存。

插件配额按同一事务内 `SUM(length(CAST(key AS BLOB)) + value_bytes)` 计算，限 5 MiB、1000 keys（含 tombstone）、单值 64 KiB。更新减旧值再加新值。删除按 expectedRevision 校验，写 deleted=1、value_json=NULL、value_bytes=0、revision+1 的 tombstone；get 返回 exists:false 与 revision，重建必须匹配此 revision。从未出现 key 才允许 expectedRevision=0。重复删除返回 deleted:false 与当前 revision，从未存在则 revision=0；删除/重建不复用 revision，避免 ABA。整命名空间清空只由用户触发，先撤销全部实例再物理删除。v1 不持久化 sessionToken、nonce、实例或短期响应缓存。

### 4.3 Dashboard 布局

```sql
CREATE TABLE dashboard_layouts (
  layout_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  grid_columns INTEGER NOT NULL DEFAULT 4 CHECK(grid_columns BETWEEN 1 AND 12),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
CREATE UNIQUE INDEX uq_dashboard_default ON dashboard_layouts(is_default) WHERE is_default=1;

CREATE TABLE dashboard_items (
  item_id TEXT PRIMARY KEY NOT NULL,
  layout_id TEXT NOT NULL REFERENCES dashboard_layouts(layout_id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  col INTEGER NOT NULL CHECK(col >= 0),
  row INTEGER NOT NULL CHECK(row >= 0),
  width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 12),
  height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 12),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  config_schema_version INTEGER NOT NULL DEFAULT 1 CHECK(config_schema_version > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  UNIQUE(layout_id,position)
) STRICT;
CREATE INDEX idx_dashboard_capability ON dashboard_items(capability_id);
```

item_id 是卡片实例 ID，同 capability 可出现多次。position 定义稳定顺序，col/row/width/height 为常规宽度的逻辑格坐标；窄窗口按 position 做临时重排，不覆盖常规布局。v1 逻辑 `1x1/2x1/2x2` 对应格宽高，跨列上限、占位重叠及 manifest sizes 由布局服务检查。

保存整份布局：BEGIN IMMEDIATE → 比较 layout revision → 校验所有卡片 → 删除该 layout 旧 items 并重新插入，保持原 item_id → revision+1 → COMMIT。这样批量交换 position 不触发 UNIQUE 中间冲突。变更默认布局也在同一事务先清旧 default 再设新 default；DB 保证最多一个，Repository 保证至少一个。P0 UI 只开放一个默认布局；模型允许后续多个工作区。插件缺失时保留卡片为 unavailable。

### 4.4 Launcher 使用记录与收藏

```sql
CREATE TABLE recent_items (
  capability_id TEXT PRIMARY KEY NOT NULL,
  last_used_at INTEGER NOT NULL CHECK(last_used_at >= 0),
  use_count INTEGER NOT NULL DEFAULT 1 CHECK(use_count > 0)
) STRICT;
CREATE INDEX idx_recent_time ON recent_items(last_used_at DESC,capability_id);

CREATE TABLE favorites (
  capability_id TEXT PRIMARY KEY NOT NULL,
  position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0)
) STRICT;
```

仅成功打开页面/执行命令后更新最近使用，不保存搜索词、命令参数、工具输入或 AI 文本。默认最多保留 200 项、90 天；收藏不自动清除，失效能力显示说明。收藏重排按与 Dashboard 类似的批量替换事务处理。

Schema 2 使用 `0002_dashboard_launcher.sql`，包含 4.3、4.4 的表和索引；现有概览仍用 `dashboard.cards`。升级前用 Backup API 在数据库目录生成独立的 `unikit.v1-<UUID>.bak`，验证结构、迁移账本和 quick_check。收藏移动传源和目标 ID，事务内读取最新顺序，保留 created_at；最近使用在写入及读取时清理超限项。删除单条或清空历史不影响收藏。

启动器另有两个 settings 白名单项：`launcher.preferences` 按 revision 保存默认区域、排序、显示数量（5/10/20/50）、卡片显隐与置顶、`followGlobal` 及本地明暗、强调色、材质和不透明度。独立外观的字段范围同 `tools.appearance`。`cardAppearance` 为 null 或旧值缺失时与启动器一致，否则使用独立的 `ToolAppearance` 对象。旧值缺少 `material` 时使用 liquid，保留原不透明度和 revision。滑条预览不写库。`launcher.position` 单独存卡片物理像素位置 left/top，移动停止后写入，不与偏好修订冲突。显示数量不改变 200 项存储上限。

工具弹窗复用 `settings`，不新增表或迁移，不保存输入、结果或窗口位置：

- `tools.appearance`：所有工具共用，独立于 `launcher.preferences`。`theme` 为 app / light / dark，app 仅继承全局明暗；`accent`、`material`、`opacity` 范围同全局。默认 app、blue、liquid、95。启动器及工具新偏好的 `followGlobal` 默认 true，已有记录缺少该字段时按 false 保留旧样式；切换跟随不删除本地配色。仅主窗口可按 revision 保存，冲突时拒绝覆盖；预览不写库。
- `tools.window.<capabilityId>`：Rust 从已注册的内置工具确定 ID，例如 `tools.window.builtin.toolbox.json`。`width` 为 400–16384、`height` 为 340–16384，均为整数逻辑像素；`pinned` 为布尔值。默认 840×600、不置顶。DB Worker 串行读取最新值，分别更新普通窗口尺寸或置顶状态并递增 revision，避免互相覆盖。

### 4.5 AI Provider、模型和对话

```sql
CREATE TABLE ai_providers (
  provider_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  adapter_kind TEXT NOT NULL CHECK(adapter_kind='openai-compatible'),
  base_url TEXT NOT NULL,
  credential_ref TEXT UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;

CREATE TABLE ai_models (
  model_id TEXT PRIMARY KEY NOT NULL,
  provider_id TEXT NOT NULL REFERENCES ai_providers(provider_id) ON DELETE CASCADE,
  model_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  UNIQUE(provider_id,model_name)
) STRICT;

CREATE TABLE ai_conversations (
  conversation_id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  provider_id TEXT REFERENCES ai_providers(provider_id) ON DELETE SET NULL,
  model_id TEXT REFERENCES ai_models(model_id) ON DELETE SET NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
CREATE INDEX idx_conversation_recent ON ai_conversations(updated_at DESC,conversation_id);
CREATE INDEX idx_conversation_provider ON ai_conversations(provider_id);
CREATE INDEX idx_conversation_model ON ai_conversations(model_id);

CREATE TABLE ai_messages (
  message_id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(conversation_id) ON DELETE CASCADE,
  sequence_no INTEGER NOT NULL CHECK(sequence_no >= 0),
  request_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  role TEXT NOT NULL CHECK(role IN ('system','user','assistant')),
  status TEXT NOT NULL CHECK(status IN
    ('pending','streaming','completed','failed','cancelled','interrupted')),
  content_text TEXT NOT NULL DEFAULT '',
  provider_id TEXT REFERENCES ai_providers(provider_id) ON DELETE SET NULL,
  model_id TEXT REFERENCES ai_models(model_id) ON DELETE SET NULL,
  provider_name_snapshot TEXT,
  model_name_snapshot TEXT,
  input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
  error_code TEXT,
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0),
  UNIQUE(conversation_id,sequence_no),
  UNIQUE(conversation_id,request_id,role),
  CHECK(role='assistant' OR status='completed')
) STRICT;
CREATE INDEX idx_message_provider ON ai_messages(provider_id);
CREATE INDEX idx_message_model ON ai_messages(model_id);
CREATE INDEX idx_message_unfinished ON ai_messages(status) WHERE status IN ('pending','streaming');
CREATE UNIQUE INDEX uq_conversation_active_request ON ai_messages(conversation_id)
  WHERE role='assistant' AND status IN ('pending','streaming');

CREATE TABLE prompt_templates (
  template_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  template_text TEXT NOT NULL,
  variables_json TEXT NOT NULL DEFAULT '[]'
    CHECK(json_valid(variables_json) AND json_type(variables_json)='array'),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0),
  updated_at INTEGER NOT NULL CHECK(updated_at >= 0)
) STRICT;
```

model_id 必须属于所选 provider_id，Repository 在事务内校验；单列 SET NULL 外键用于支持删除配置后保留历史，不冒充跨列完整性约束。发送请求时缺少有效 Provider/Model 则要求重新选择，不根据快照隐式连接旧服务。消息快照保存可读服务名与模型名，不保存完整 URL、API Key 或请求 headers。

每次发送用 clientRequestId 作为 request_id，同一请求的 user/assistant 行共享 request_id 与 request_fingerprint；fingerprint 为规范 JSON {conversationId,text,providerId,modelId,parameters,promptSnapshot} 的 SHA-256，采用 RFC 8785 规范化，字符串不额外 trim/改写。已存在 requestId 先比较 fingerprint：相同返回已有状态，不同返回 CONFLICT。一个短事务插入 user completed 与 assistant pending，分配 sequence_no 并更新会话。system 行另用自己的 request_id/fingerprint。开始网络后 assistant→streaming，checkpoint 覆盖累计文本，终态一次提交。每会话仅一个活跃 assistant，由部分唯一索引补强。

前端 Channel 的 seq 是流传输序号，不能与数据库 sequence_no 混用。每条活跃消息最多每 1 秒 checkpoint 一次；4 KiB 只触发内存合并，终态立即写。数据库正常且队列无积压时通常尾部损失约 1 秒，不能当作磁盘忙或异常退出下的硬保证。启动将 pending/streaming 标记 interrupted，不自动继续网络。AI 用户输入≤256 KiB，assistant 输出≤2 MiB，超限停止并保留已保存文本与错误码。长历史按页返回且每次 IPC≤1 MiB；token 用量未知为 NULL，不能填 0 伪装统计。

首版不引入消息分支。重试是用户明确发起的新轮次：复制被重试 user 正文到新 user 行，生成新 requestId 和 assistant 行；旧失败轮次保持可见。构造 Provider 上下文时，仅加入 assistant completed 的成对 user/assistant 轮次，再附加本次 user，system Prompt 单独处理；失败/取消/interrupted 轮次整对排除，防止重复 user 影响模型。暂不支持对已完成的旧回答原地 regenerate，用户可重新发送或新建会话。

### 4.6 凭据跨存储清理账本

```sql
CREATE TABLE credential_cleanup_jobs (
  credential_ref TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  next_attempt_at INTEGER NOT NULL CHECK(next_attempt_at >= 0),
  created_at INTEGER NOT NULL CHECK(created_at >= 0)
) STRICT;
```

SQLite 与 Credential Manager 无跨系统事务。保存新密钥时：生成新 ref → 写系统凭据 → DB 事务替换 credential_ref，旧 ref 入清理队列 → 提交 → 删除旧凭据。DB 失败补偿删除新 ref。凭据写入、引用交换与枚举对账共享服务互斥锁，禁止后台对账删除正在保存的新 ref。崩溃留下的孤儿项按 UniKit 前缀与 DB 对账，至少经过 24 小时宽限及两次启动确认未引用后才清理；恢复未完成时停止对账。只清理 UniKit 自有命名空间，不能触及其他应用凭据。

删除 Provider：同一 DB 事务将其 ref 入清理队列后删除 Provider；后台重试系统删除。失败时 UI 显示本地凭据清理待完成。队列不保存密钥，只保存引用。不得先删除凭据再提交数据库，导致失败后保留无法使用的配置。

## 5. P1 可选扩展表

下列 DDL 放到单独后续迁移，不是 P0 必需写入的数据。创建表与开启采集是独立动作，默认关闭。

```sql
CREATE TABLE system_metric_aggregates (
  metric_key TEXT NOT NULL,
  dimension_key TEXT NOT NULL DEFAULT '',
  bucket_start_at INTEGER NOT NULL CHECK(bucket_start_at >= 0),
  bucket_ms INTEGER NOT NULL CHECK(bucket_ms = 60000),
  min_value REAL NOT NULL,
  max_value REAL NOT NULL,
  avg_value REAL NOT NULL,
  sample_count INTEGER NOT NULL CHECK(sample_count > 0),
  coverage_ms INTEGER NOT NULL CHECK(coverage_ms BETWEEN 0 AND 60000),
  unit TEXT NOT NULL CHECK(unit IN ('percent','bytes','bytes_per_second')),
  PRIMARY KEY(metric_key,dimension_key,bucket_start_at),
  CHECK(min_value <= avg_value AND avg_value <= max_value),
  CHECK(bucket_start_at % 60000 = 0)
) STRICT;
CREATE INDEX idx_metric_retention ON system_metric_aggregates(bucket_start_at);

CREATE TABLE app_usage_sessions (
  session_id TEXT PRIMARY KEY NOT NULL,
  app_key TEXT NOT NULL,
  app_name TEXT NOT NULL,
  started_at INTEGER NOT NULL CHECK(started_at >= 0),
  last_checkpoint_at INTEGER NOT NULL CHECK(last_checkpoint_at >= started_at),
  ended_at INTEGER CHECK(ended_at IS NULL OR ended_at >= started_at),
  active_duration_ms INTEGER NOT NULL DEFAULT 0 CHECK(active_duration_ms >= 0),
  end_reason TEXT CHECK(end_reason IS NULL OR end_reason IN
    ('switch','idle','locked','sleep','shutdown','interrupted','clock_changed')),
  CHECK(ended_at IS NULL OR ended_at >= last_checkpoint_at),
  CHECK((ended_at IS NULL AND end_reason IS NULL)
    OR (ended_at IS NOT NULL AND end_reason IS NOT NULL))
) STRICT;
CREATE INDEX idx_usage_time ON app_usage_sessions(started_at,app_key);
CREATE INDEX idx_usage_app ON app_usage_sessions(app_key,started_at DESC);
```

metric_key 白名单如 cpu.usage、memory.used、network.upload_rate；dimension_key 为磁盘/网卡稳定标识，禁止塞入无界 JSON。平均使用覆盖时间加权，记录有效覆盖与 sample_count，完全没有有效值时不写该 bucket，UI 显示缺失。网络累计字节先在内存计算 rate 后聚合；不存每帧累计计数。聚合窗口是 UTC 分钟，展示可转换本地时区。

建议保留分钟指标 7 天、应用使用 Session 30 天。应用切换/空闲/锁屏/睡眠关闭当前 session；每 30 秒和切换/结束时更新 last_checkpoint_at 与 active_duration_ms。时钟回拨先以最近 checkpoint（不早于 started_at）结束旧段，再用新墙钟开始新段，duration 由单调时钟累积。重启清理未结束行时 ended_at=last_checkpoint_at、end_reason=interrupted，保留已 checkpoint 的 duration，不能把关机区间算活跃。默认不记录可执行路径全文或窗口标题；app_key 为程序标识 hash，只是标识而非匿名化保证。

## 6. Repository、事务与一致性

Repository 接口按领域分组：SettingsRepo、PluginRepo、LayoutRepo、LauncherRepo、AiRepo、MetricRepo、MigrationRunner。外部只能提交类型化请求，不开放 executeSql。

| 操作 | 事务范围与一致性 |
| --- | --- |
| 设置保存 | WHERE key 与 revision，成功 revision+1；无更新返回 CONFLICT |
| 布局保存 | 锁 layout revision、校验全部 items、整体替换、递增 revision |
| 插件授权 | 撤权先设置 rejecting fence；事务写 decision、grant_revision 与 desired state，提交后销毁 session |
| 插件启用 | 验 hash 与授权、保存 desired_enabled；运行态激活另由服务完成 |
| 插件存储 | session fence、CAS、含 tombstone 配额、value_bytes 在同一事务，提交前复查撤权 |
| AI 发送 | request fingerprint 判重、模型归属、user+assistant、会话更新时间一次提交 |
| 删除会话 | 取消对应任务后删除会话，外键级联；迟到 checkpoint 更新 0 行即停止 |
| 删除 Provider | 阻止新请求、取消使用该配置的任务、凭据入清理队列、删除配置 |
| 清理历史 | 分批最多 500 行，短事务，避免长期持锁 |

网络、用户确认、iframe 握手和系统 API 调用不得发生在数据库事务里。服务采用“校验 → 短事务 → 提交 → 运行态更新/事件”的顺序；事务提交与内存激活间进程崩溃时，下次启动按 DB desired state 重建，不能保留旧 session。

PluginSession 每次执行重新检查当前授权版本，撤权流程先在 Permission Manager 置为不可执行，再提交 DB 并销毁运行态；事务失败时保持安全禁用并向用户显示保存失败，重新查询后才可启用。避免提交后事件延迟造成短暂越权窗口。SQLite 写入完成才向 SDK 返回成功。

普通读取不使用长事务包围多个 UI 操作。长历史用 keyset 分页，如消息 `(conversation_id,sequence_no)`，最近会话 `(updated_at,conversation_id)`。AI 消息唯一索引已覆盖按会话顺序查询，无需重复创建同样索引。

## 7. JSON Schema 与布局迁移

| JSON 列 | Schema 归属 |
| --- | --- |
| settings.value_json | 对应 key 的宿主版本化 Schema |
| module_registry.config_json | 内置模块 Schema |
| plugin_registry.manifest_json | manifestVersion=1 的严格 Schema |
| plugin_storage.value_json | 开发者命名空间数据；宿主只验证 JSON/配额，插件自行版本化 |
| dashboard_items.config_json | 对应 Widget 的 config_schema_version |
| ai_providers / ai_models.config_json | 宿主允许字段：超时、温度等，不含自定义 secret/header |
| prompt_templates.variables_json | 数组，每项 name、required、default 等明确字段 |

DDL 的 json_valid 只能保证合法 JSON，不代表满足业务 Schema。所有写入入口必须调用 Rust validator，读取未知 schema_version 时返回不可编辑说明，不能默认当作最新版本。

布局版本迁移与 DB 结构迁移分开：旧版 JSON 布局可在一次 migration 中解析为 layout/items，保留 item_id；不认识的 Widget 留占位而非丢弃。迁移前逐条验证、备份原值；任何条目无法安全转换则整个事务回滚并输出 item 标识。禁止“解析失败就恢复默认布局”吞掉用户数据。配置迁移是纯数据转换，不执行插件脚本。

## 8. 索引、清理与隐私

主键/唯一索引覆盖插件按命名空间读写、权限按 hash 查询、模型按 Provider 查询、消息按会话分页。显式增加最近会话、最近能力、指标保留期和使用时间索引；在实际数据量下检查 EXPLAIN QUERY PLAN，避免为每个列盲目建索引。

默认保留：recent_items 90 天/最多200项，插件存储直到用户清除，收藏和布局持久保留，AI 对话用户控制，指标/使用统计按 P1 策略。日志为轮转文件，不写入 SQLite。插件卸载并保留数据时旧权限不可用于后续 hash；用户明确删除插件数据时级联清除 storage 与权限，但保留布局/收藏占位供手动清理。

删除会话先停止任务再删除行。普通删除无法保证 SSD、WAL、系统备份或用户旧备份中的字节被物理擦除。用户选择“清理本地残留”时，在维护模式清理相关行、checkpoint truncate、VACUUM 或重建数据库，并明确提示历史备份需单独删除；不能承诺法证级擦除。全量清空包含数据库、WAL/SHM、UniKit 自有凭据与用户选定的备份，必须有明确范围预览与确认。

## 9. 数据库迁移方案

### 9.1 版本分组

| 迁移 | 内容 | 阶段 |
| --- | --- | --- |
| bootstrap | 仅建立 schema_migrations，使用固定已审核结构 | 首次打开 |
| 0001_core.sql | settings、module_registry | M0 |
| 0002_dashboard_launcher.sql | layouts、items、recent、favorites | M1 |
| 0003_plugins.sql | plugin_registry、permissions、storage | M3 |
| 0004_ai.sql | providers、models、conversations、messages、prompts、credential_cleanup_jobs | M4 |
| 0005_metrics_usage.sql | 两个 P1 扩展表 | P1 启动前 |

应用只携带已实现阶段的连续迁移。发布 v1.0 P0 时最新 DB version 为 4；若另行发布 P1，再升到 5，不能因为文档列出了表就假设已部署。schema_migrations 是唯一权威，PRAGMA user_version 在同一事务镜像最新值供诊断。

### 9.2 升级算法

1. 获取实例与维护锁，停止服务写入；已有库先只读打开，禁止扩展，检查 SQLite 版本、user_version、迁移账本与预期结构，识别未来版本时不执行会写文件的 journal_mode 等 PRAGMA。空库走新建流程；确认可用后才打开业务写连接并应用第2节设置。
2. 读取已应用迁移，检查连续性、名称和 SHA-256 checksum；未来版本或历史 checksum 改变则拒绝写入并提供恢复/导出入口，不能强行重建表。
3. 有待执行迁移且非空数据库时，先使用 SQLite Backup API 生成一致性升级前备份并验证；磁盘空间不足就停止升级。新空库无需备份。
4. 每份迁移独立 BEGIN IMMEDIATE，执行静态 DDL/数据转换，运行 foreign_key_check，插入迁移记录并更新 user_version，COMMIT。失败回滚当前迁移并停止启动业务服务；已成功的前序迁移保留。
5. 全部成功后运行 quick_check、检查预期表与索引，再开放服务。记录脱敏迁移版本与耗时。

每份迁移只执行一次；“可重复验证”指对相同旧版本副本反复验证相同升级结果，不使用到处 CREATE IF NOT EXISTS 掩盖漂移。已发布迁移不可修改，修复用新迁移。DDL 中不包含 VACUUM、journal_mode 切换等不能纳入普通迁移事务的维护操作。

复杂表变更使用 create new → copy/transform → 校验行数与约束 → drop old → rename → rebuild indexes 的一次事务方案。涉及父表外键的重建必须在维护锁下按 SQLite 官方流程处理 foreign_keys（只能在事务外切换），保留并重建全部外键/索引，最终 foreign_key_check 通过后重新启用；不能套用简单重命名造成引用错位。

### 9.3 失败与降级

默认不交付 down SQL。旧版应用遇到更高 DB version 必须拒绝写入，允许用户回滚程序并恢复匹配的升级前备份。回滚会失去备份之后的新数据，执行前明确提示并备份当前库。迁移失败不能删除原库、清空用户数据或自动回默认设置。磁盘满、进程终止和 checksum 不一致分别提供可操作错误。

## 10. 导出、备份和恢复

### 10.1 区分逻辑导出和完整备份

逻辑导出采用带 exportVersion 的 JSON/JSONL，按用户选择导出配置、布局或对话，不包含凭据、授权、会话 token、安装路径或日志；导入走 Repository 验证与 ID 冲突策略，不执行外部 SQL。

完整备份包含 `database.sqlite3` 和 `backup-manifest.json`，可选包括用户明确选择的插件静态包快照。manifest 记录 backupFormatVersion、appVersion、dbVersion、createdAt、SQLite 版本、文件大小与 SHA-256。密钥不备份，插件授权恢复后全部清空，不能因备份记录而自动启用插件。未签名的 SHA-256 只能检测意外损坏，不能证明备份来源可信。

通过 rusqlite SQLite Backup API 在 DB Worker 维护任务中生成一致性快照，暂停普通写入，分批复制并可取消；完成后用独立只读连接检查 integrity_check、foreign_key_check 与迁移版本，再写 manifest，最后原子发布备份目录。严禁运行中直接复制 `.sqlite3` 而忽略 WAL。备份可能包含对话等个人明文，导出界面应列出包含范围。

### 10.2 恢复状态机

1. 用户选定备份，校验格式、路径、大小、hash、SQLite 文件头和 DB 版本；拒绝未来版本。解压包时拒绝穿越、链接、重复路径和超限文件。禁用扩展并以不可信数据方式检查表清单、迁移 checksum、业务 Schema；拒绝额外触发器/视图/虚表与未预期结构。
2. 在同一数据卷的隔离 staging 路径打开副本，执行 integrity_check、foreign_key_check 和允许的向前迁移；所有变更只作用于副本。
3. 在副本中清除 plugin_permissions、所有插件 desired_enabled=0、清空 credential_ref 和 credential_cleanup_jobs，将流式消息标记 interrupted；重映射本机路径或标记 missing。不要把备份中的凭据 ref 用于清理当前系统凭据。最后将已修改副本通过 Backup API 物化成独立 SQLite 文件，关闭副本所有连接并校验独立文件不依赖 staging WAL/SHM，再进入切换阶段，避免丢失净化/迁移结果。
4. 用户在宿主确认将替换当前数据；停止插件/AI/采集和 DB 队列，创建当前数据的安全备份，关闭所有 DB 连接。
5. 持久化 restore-state.json（phase=prepared，包含 staging/previous/target 的受限相对路径），重命名旧数据库及其 WAL/SHM 到 previous，移动经过校验的独立 staging 文件到目标。标记文件用临时写入、flush后原子替换，每次文件变动前后都记录可恢复阶段和预期hash；所有路径留在受控数据根内且同卷，不能把用户提供的路径直接拼入移动操作。
6. 重新打开目标，应用 PRAGMA 与 quick_check，通过后 phase=committed 并完成恢复；失败则关闭连接、恢复 previous，再报告错误。确认新库可用后才清理旧文件，旧备份按用户保留策略保留。

SQLite 与 WAL/SHM 的多文件切换不是单次原子操作，必须依赖关闭连接、维护锁和恢复标记。启动发现未完成恢复时，在任何业务连接打开前按 phase 与文件校验选择完成或回退；不根据“目标文件存在”直接视为成功。恢复后密钥需重新配置，插件需重扫及授权。旧凭据不立即批量删除，可在恢复确认后按 UniKit 自有前缀与引用对账清理。

## 11. 验证计划与验收

| 检查 | 预期结果 |
| --- | --- |
| P0 全部 DDL 空库执行 | 成功，所有表为 STRICT，foreign_key_check 无记录 |
| Schema 0→1→2→3→4 与各历史版本升级 | 数据、索引和 checksum 正确，重复启动不重复执行 |
| 迁移途中终止/磁盘满/非法旧数据 | 当前迁移回滚，原库可诊断，不丢布局/对话 |
| plugin_id 伪造与并发配额 | 只能当前命名空间，CAS 冲突可识别，配额不能并发穿透 |
| 插件软卸载/清除 | 保留数据与物理级联删除分别符合用户选择 |
| 布局交换位置/过期 revision | 无 UNIQUE 中间失败，过期保存返回 CONFLICT |
| AI 重复发送/取消/会话删除 | 不重复请求，不复活已删除消息，无悬挂引用 |
| Provider 删除/密钥替换中断 | 历史保留，凭据可对账，不泄漏正文或密钥 |
| WAL 活跃下备份再恢复 | 内容一致，integrity_check=ok，授权和凭据不复用 |
| 恢复各 phase 强制终止 | 下次启动完成切换或回退，原库仍有可用副本 |
| 未来版本/恶意结构/损坏备份 | 写入前拒绝，不替换当前数据 |
| P1 数据清理 | 按保留期分批清理，缺失采样不被伪造为 0 |

### 11.1 v1.0 初稿验证记录

2026-12-16，使用本机 Python sqlite3 / SQLite 3.45.1，在内存数据库中按文档顺序执行全部 8 个 SQL 代码块，成功创建 18 张表（P0 16 张、P1 2 张）。`integrity_check` 返回 `ok`，`foreign_key_check` 无违规。

6 项约束检查通过：重复默认布局拒绝、不存在布局的卡片拒绝、错误插件 value_bytes 拒绝、插件物理删除级联清理存储、同会话第二个活跃 assistant 拒绝、会话删除级联清理消息。另验证三份文档的 JSON 示例可解析、代码围栏成对、配套文档链接存在。

这些结果只证明当前 DDL 的建表与上述约束行为；未执行完整迁移 runner、并发配额逻辑、恢复故障注入、真实 Credential Manager 或 Win10/11 应用集成测试，后者需要应用实现后执行。

### 11.2 v1.1 修订验证记录

2026-12-16，使用仓库内 [validate_docs.py](../scripts/validate_docs.py) 复验，SQLite 3.45.1 下建成16张P0表与2张P1表，均为STRICT；JSON、外键、布局唯一性、tombstone字节与CAS重建、AI活跃请求和角色状态、Provider/会话级联、Session检查点与指标范围约束通过。SQLite事务内DDL回滚、内存Backup API复制和完整性检查通过。

脚本还检查本仓库Markdown相对链接、代码围栏、JSON示例和原始PRD hash。实际检查总数以运行输出为准，不把这些设计约束检查等同完整应用测试；尤其尚未验证WAL文件故障恢复、迁移runner、Windows权限和插件隔离。
