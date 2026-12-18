use super::{
    commands::{CARD_VISIBILITY, CommandRequest, CommandSpec, HostAction, INTERVALS, THEMES},
    ipc::{ErrorCode, IpcError},
};
use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CapabilityKind {
    Page,
    Tool,
    Command,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum Execution {
    Navigate,
    HostCommand,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum NavigationGroupId {
    Tools,
    Extensions,
    App,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ToolCategory {
    Text,
    Data,
    Time,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
pub struct NavigationGroup {
    pub id: NavigationGroupId,
    pub title: &'static str,
}

const NAVIGATION_GROUPS: &[NavigationGroup] = &[
    NavigationGroup {
        id: NavigationGroupId::Tools,
        title: "工具",
    },
    NavigationGroup {
        id: NavigationGroupId::Extensions,
        title: "扩展",
    },
    NavigationGroup {
        id: NavigationGroupId::App,
        title: "设置",
    },
];

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Capability {
    pub id: &'static str,
    pub kind: CapabilityKind,
    pub owner: &'static str,
    pub version: u32,
    pub execution: Execution,
    pub available: bool,
    pub route: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub keywords: &'static str,
    pub navigation_group: Option<NavigationGroupId>,
    pub tool_category: Option<ToolCategory>,
    pub command: Option<CommandSpec>,
}

const fn page(
    id: &'static str,
    route: &'static str,
    title: &'static str,
    keywords: &'static str,
    description: &'static str,
    navigation_group: Option<NavigationGroupId>,
) -> Capability {
    Capability {
        id,
        route,
        title,
        keywords,
        description,
        navigation_group,
        tool_category: None,
        command: None,
        kind: CapabilityKind::Page,
        execution: Execution::Navigate,
        owner: "builtin",
        version: 1,
        available: true,
    }
}

const fn tool(
    id: &'static str,
    route: &'static str,
    title: &'static str,
    keywords: &'static str,
    description: &'static str,
    category: ToolCategory,
) -> Capability {
    Capability {
        kind: CapabilityKind::Tool,
        tool_category: Some(category),
        ..page(id, route, title, keywords, description, None)
    }
}

const fn command(
    id: &'static str,
    title: &'static str,
    keywords: &'static str,
    description: &'static str,
    spec: CommandSpec,
) -> Capability {
    Capability {
        kind: CapabilityKind::Command,
        execution: Execution::HostCommand,
        command: Some(spec),
        ..page(id, "", title, keywords, description, None)
    }
}

const REVISION: u32 = 11;
const CAPABILITIES: &[Capability] = &[
    page(
        "builtin.dashboard.page",
        "/",
        "概览",
        "gl gailan CPU GPU 内存 磁盘 监测",
        "查看这台电脑的系统信息与硬件资源",
        None,
    ),
    page(
        "builtin.toolbox.page",
        "/toolbox",
        "工具箱",
        "gjx gongjuxiang",
        "浏览本地离线工具",
        Some(NavigationGroupId::Tools),
    ),
    tool(
        "builtin.toolbox.text",
        "/toolbox/text",
        "文本整理",
        "wbzl wenbenzhengli qc quchong",
        "清理行首尾空白、删除空行或按原顺序去重",
        ToolCategory::Text,
    ),
    tool(
        "builtin.toolbox.count",
        "/toolbox/count",
        "字数统计",
        "zstj zishutongji word count",
        "统计汉字、英文单词、字符、行数和 UTF-8 字节数",
        ToolCategory::Text,
    ),
    tool(
        "builtin.toolbox.date",
        "/toolbox/date",
        "日期计算",
        "rqjs riqijisuan 日历",
        "计算两个日期相隔的天数，或推算几天前后的日期",
        ToolCategory::Time,
    ),
    tool(
        "builtin.toolbox.diff",
        "/toolbox/diff",
        "文本比较",
        "wbbj wenbenbijiao 差异",
        "对比两段文字，按行或按词查看增删差异",
        ToolCategory::Text,
    ),
    tool(
        "builtin.toolbox.json",
        "/toolbox/json",
        "JSON 工具",
        "jsongj jsongongju json 格式化 gsh",
        "格式化、压缩标准 JSON，定位语法错误",
        ToolCategory::Data,
    ),
    tool(
        "builtin.toolbox.base64",
        "/toolbox/base64",
        "Base64 编解码",
        "base64bjm bjm bianjiema 编码 解码",
        "在 UTF-8 文本与标准 Base64 之间转换",
        ToolCategory::Data,
    ),
    tool(
        "builtin.toolbox.csv",
        "/toolbox/csv",
        "CSV / JSON 转换",
        "csvjsonzh zhuanhuan",
        "在 CSV 表格和 JSON 对象数组之间转换并预览数据",
        ToolCategory::Data,
    ),
    tool(
        "builtin.toolbox.sql",
        "/toolbox/sql",
        "SQL 格式化",
        "sqlgsh geshihua",
        "整理 ANSI SQL、PostgreSQL 和 MySQL 语句的缩进与换行",
        ToolCategory::Data,
    ),
    tool(
        "builtin.toolbox.time",
        "/toolbox/time",
        "时间转换",
        "sjzh shijianzhuanhuan sjc timestamp",
        "转换 Unix 时间戳、ISO 8601 和本地时间",
        ToolCategory::Time,
    ),
    tool(
        "builtin.toolbox.hash",
        "/toolbox/hash",
        "Hash 计算",
        "hashjs jisuan hs hashi 校验",
        "计算文本的 SHA-256 或 MD5 哈希摘要，核对内容",
        ToolCategory::Data,
    ),
    tool(
        "builtin.toolbox.regex",
        "/toolbox/regex",
        "正则测试",
        "zzcs zhengzeceshi regexp",
        "测试 JavaScript 正则表达式，查看匹配位置与捕获组",
        ToolCategory::Text,
    ),
    page(
        "builtin.plugins.page",
        "/plugins",
        "插件中心",
        "cjzx chajianzhongxin",
        "管理本地扩展与权限",
        Some(NavigationGroupId::Extensions),
    ),
    page(
        "builtin.ai.page",
        "/ai",
        "AI 助手",
        "aizs zhushou",
        "对话、历史会话与 AI 服务配置",
        Some(NavigationGroupId::Extensions),
    ),
    page(
        "builtin.settings.page",
        "/settings",
        "通用设置",
        "tysz shezhi",
        "辅助功能、本地数据与第三方许可",
        Some(NavigationGroupId::App),
    ),
    page(
        "builtin.appearance.settings",
        "/settings/appearance",
        "个性化外观",
        "gxhwg waiguan 主题 预设 圆角 透明度 配色 字体 深色 样式 设置",
        "调整主题、窗口和卡片样式、界面密度与动效",
        Some(NavigationGroupId::App),
    ),
    page(
        "builtin.launcher.settings",
        "/settings/launcher",
        "启动器",
        "qdq qidongqi kjj 快捷键 设置 热键",
        "全局唤出、桌面常驻卡片、主题和搜索偏好",
        Some(NavigationGroupId::App),
    ),
    page(
        "builtin.toolwindow.settings",
        "/settings/tools",
        "工具弹窗",
        "gjtc gongjudanchuang 窗口 材质 主题 透明度",
        "单独设置工具窗口的明暗、强调色、材质与不透明度",
        Some(NavigationGroupId::App),
    ),
    command(
        "builtin.monitor.pause",
        "暂停系统监测",
        "ztxtjc ztjc 暂停监测 停止采样 pause",
        "暂停本次运行的前台和后台采样",
        CommandSpec::direct(HostAction::Pause),
    ),
    command(
        "builtin.monitor.resume",
        "恢复系统监测",
        "hfxtjc hfjc 继续监测 恢复监测 开始采样 resume",
        "继续采样已显示的实时卡片",
        CommandSpec::direct(HostAction::Resume),
    ),
    command(
        "builtin.monitor.interval",
        "设置采样间隔",
        "szcyjg cyjg 刷新频率 监测 interval",
        "调整概览采样频率，后台间隔至少为 5 秒",
        CommandSpec::select(INTERVALS),
    ),
    command(
        "builtin.appearance.preset",
        "切换主题",
        "qhzt zhuti 外观 配色 预设 theme",
        "选择预设，让所有窗口跟随全局外观",
        CommandSpec::select(THEMES),
    ),
    command(
        "builtin.card.visibility",
        "桌面卡片显隐",
        "zmkpxy zmkp 常驻卡片 显示 隐藏 card",
        "显示或隐藏桌面常驻卡片，保留原有位置和外观",
        CommandSpec::select(CARD_VISIBILITY),
    ),
];

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySnapshot {
    pub host_epoch: String,
    pub revision: u32,
    pub navigation_groups: Vec<NavigationGroup>,
    pub entries: Vec<Capability>,
}

pub struct Registry {
    host_epoch: String,
}

impl Default for Registry {
    fn default() -> Self {
        Self {
            host_epoch: uuid::Uuid::new_v4().to_string(),
        }
    }
}

impl Registry {
    pub fn snapshot(&self) -> RegistrySnapshot {
        RegistrySnapshot {
            host_epoch: self.host_epoch.clone(),
            revision: REVISION,
            navigation_groups: NAVIGATION_GROUPS.to_vec(),
            entries: CAPABILITIES.to_vec(),
        }
    }

    pub fn available(&self, id: &str) -> Option<Capability> {
        CAPABILITIES
            .iter()
            .find(|entry| entry.available && entry.id == id)
            .copied()
    }

    pub fn navigate(&self, id: &str) -> Option<Capability> {
        self.available(id)
            .filter(|entry| matches!(entry.execution, Execution::Navigate))
    }

    pub fn resolve_command(&self, request: &CommandRequest) -> Result<HostAction, IpcError> {
        if request.host_epoch != self.host_epoch || request.revision != REVISION {
            return Err(IpcError::new(
                ErrorCode::Conflict,
                "命令列表已变更，请重新选择。",
                true,
            ));
        }
        let spec = self
            .available(&request.capability_id)
            .filter(|entry| matches!(entry.execution, Execution::HostCommand))
            .and_then(|entry| entry.command)
            .ok_or_else(|| IpcError::new(ErrorCode::NotFound, "该命令已不可用。", false))?;
        spec.resolve(request.args.as_ref()).ok_or_else(|| {
            IpcError::new(
                ErrorCode::InvalidArgument,
                "请从命令提供的选项中选择。",
                false,
            )
        })
    }

    pub fn window_tool(&self, label: &str) -> Option<Capability> {
        let slug = label.strip_prefix("tool-")?;
        let entry = self.navigate(&format!("builtin.toolbox.{slug}"))?;
        (matches!(entry.kind, CapabilityKind::Tool) && entry.owner == "builtin").then_some(entry)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::commands::CommandArgs;
    use std::collections::BTreeSet;

    #[test]
    fn dispatch_only_accepts_current_host_commands_and_declared_arguments() {
        let registry = Registry::default();
        let snapshot = registry.snapshot();
        let mut request = CommandRequest {
            host_epoch: snapshot.host_epoch.clone(),
            revision: snapshot.revision,
            capability_id: "builtin.monitor.pause".into(),
            args: None,
        };
        assert_eq!(
            registry.resolve_command(&request).unwrap(),
            HostAction::Pause
        );
        assert!(matches!(
            Registry::default()
                .resolve_command(&request)
                .unwrap_err()
                .code,
            ErrorCode::Conflict
        ));
        request.revision -= 1;
        assert!(matches!(
            registry.resolve_command(&request).unwrap_err().code,
            ErrorCode::Conflict
        ));
        request.revision += 1;
        for id in ["missing", "builtin.toolbox.json", "builtin.dashboard.page"] {
            request.capability_id = id.into();
            assert!(matches!(
                registry.resolve_command(&request).unwrap_err().code,
                ErrorCode::NotFound
            ));
        }
        for entry in snapshot
            .entries
            .iter()
            .filter(|entry| entry.command.is_some())
        {
            let spec = entry.command.unwrap();
            request.capability_id = entry.id.into();
            request.args = None;
            assert_eq!(
                registry.resolve_command(&request).is_ok(),
                spec.choices.is_empty()
            );
            let mut values = BTreeSet::new();
            for choice in spec.choices {
                assert!(values.insert(choice.value));
                request.args = Some(CommandArgs {
                    value: choice.value.into(),
                });
                assert_eq!(registry.resolve_command(&request).unwrap(), choice.action);
                let wire = serde_json::to_value(choice).unwrap();
                assert_eq!(
                    wire,
                    serde_json::json!({"value":choice.value, "label":choice.label})
                );
            }
            request.args = Some(CommandArgs {
                value: "999".into(),
            });
            assert!(matches!(
                registry.resolve_command(&request).unwrap_err().code,
                ErrorCode::InvalidArgument
            ));
        }
        assert!(serde_json::from_str::<CommandArgs>(r#"{"value":"1","extra":1}"#).is_err());
        assert!(serde_json::from_str::<CommandArgs>(r#"{"value":1}"#).is_err());
    }

    #[test]
    fn only_enabled_builtin_tools_have_window_labels() {
        let registry = Registry::default();
        for entry in registry.snapshot().entries {
            if matches!(entry.kind, CapabilityKind::Tool) {
                let slug = entry.id.strip_prefix("builtin.toolbox.").unwrap();
                assert!(slug.bytes().all(|byte| byte.is_ascii_alphanumeric()));
                assert_eq!(
                    registry.window_tool(&format!("tool-{slug}")).unwrap().id,
                    entry.id
                );
            }
        }
        for label in [
            "main",
            "tool-",
            "tool-page",
            "tool-unknown",
            "tool-../settings",
            "tool-json/extra",
        ] {
            assert!(registry.window_tool(label).is_none());
        }
    }

    #[test]
    fn capabilities_have_unique_ids_and_routes_and_resolve_from_snapshot() {
        let registry = Registry::default();
        let snapshot = registry.snapshot();
        let mut ids = BTreeSet::new();
        let mut routes = BTreeSet::new();
        for entry in snapshot.entries {
            assert!(ids.insert(entry.id));
            if matches!(entry.kind, CapabilityKind::Command) {
                assert!(entry.route.is_empty() && entry.navigation_group.is_none());
                assert!(registry.navigate(entry.id).is_none());
                assert!(entry.command.is_some());
                continue;
            }
            assert!(entry.command.is_none());
            assert!(routes.insert(entry.route));
            if let Some(group_id) = entry.navigation_group {
                assert_eq!(
                    snapshot
                        .navigation_groups
                        .iter()
                        .filter(|group| group.id == group_id)
                        .count(),
                    1
                );
            }
            if matches!(entry.kind, CapabilityKind::Tool) {
                assert!(entry.route.starts_with("/toolbox/"));
                assert!(entry.tool_category.is_some() && entry.navigation_group.is_none());
            } else {
                assert!(entry.tool_category.is_none());
            }
            assert_eq!(registry.navigate(entry.id).unwrap().route, entry.route);
        }
        assert!(registry.navigate("unknown").is_none());
    }
}
