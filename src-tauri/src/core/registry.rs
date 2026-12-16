use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CapabilityKind {
    Page,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum Execution {
    Navigate,
}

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
}

const fn page(
    id: &'static str,
    route: &'static str,
    title: &'static str,
    description: &'static str,
) -> Capability {
    Capability {
        id,
        route,
        title,
        description,
        kind: CapabilityKind::Page,
        execution: Execution::Navigate,
        owner: "builtin",
        version: 1,
        available: true,
    }
}

pub const PAGES: &[Capability] = &[
    page(
        "builtin.dashboard.page",
        "/",
        "概览",
        "查看桌面底座与本地数据库状态",
    ),
    page(
        "builtin.toolbox.page",
        "/toolbox",
        "工具箱",
        "JSON、Base64 与其他离线工具",
    ),
    page(
        "builtin.plugins.page",
        "/plugins",
        "插件中心",
        "管理本地扩展与权限",
    ),
    page(
        "builtin.ai.page",
        "/ai",
        "AI 助手",
        "配置服务并查看历史会话",
    ),
    page(
        "builtin.settings.page",
        "/settings",
        "设置",
        "外观与全局快捷键",
    ),
];

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySnapshot {
    pub host_epoch: String,
    pub revision: u32,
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
            revision: 1,
            entries: PAGES.to_vec(),
        }
    }

    pub fn page(&self, id: &str) -> Option<Capability> {
        PAGES
            .iter()
            .find(|entry| entry.available && entry.id == id)
            .copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn pages_have_unique_ids_and_routes_and_resolve_from_snapshot() {
        let registry = Registry::default();
        let snapshot = registry.snapshot();
        let mut ids = BTreeSet::new();
        let mut routes = BTreeSet::new();
        for entry in snapshot.entries {
            assert!(ids.insert(entry.id));
            assert!(routes.insert(entry.route));
            assert_eq!(registry.page(entry.id).unwrap().route, entry.route);
        }
        assert!(registry.page("unknown").is_none());
    }
}
