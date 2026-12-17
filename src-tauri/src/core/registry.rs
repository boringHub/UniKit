use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CapabilityKind {
    Page,
    Tool,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum Execution {
    Navigate,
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
            revision: 10,
            navigation_groups: NAVIGATION_GROUPS.to_vec(),
            entries: CAPABILITIES.to_vec(),
        }
    }

    pub fn navigate(&self, id: &str) -> Option<Capability> {
        CAPABILITIES
            .iter()
            .find(|entry| {
                entry.available && entry.id == id && matches!(entry.execution, Execution::Navigate)
            })
            .copied()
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
    use std::collections::BTreeSet;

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
