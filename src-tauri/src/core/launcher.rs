use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum LauncherTheme {
    App,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum LauncherAccent {
    Blue,
    Jade,
    Violet,
    Rose,
    Amber,
    Slate,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum LauncherMaterial {
    #[default]
    Liquid,
    Frosted,
    Plain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum LauncherSection {
    All,
    Favorites,
    Recent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum LauncherSort {
    Smart,
    Frequent,
    Recent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LauncherPreferences {
    #[serde(default)]
    pub follow_global: bool,
    pub card_appearance: Option<super::tools::ToolAppearance>,
    pub theme: LauncherTheme,
    pub accent: LauncherAccent,
    #[serde(default)]
    pub material: LauncherMaterial,
    pub section: LauncherSection,
    pub sort: LauncherSort,
    pub recent_limit: u8,
    pub card_visible: bool,
    pub always_on_top: bool,
    pub opacity: u8,
}

impl Default for LauncherPreferences {
    fn default() -> Self {
        Self {
            follow_global: true,
            card_appearance: None,
            theme: LauncherTheme::App,
            accent: LauncherAccent::Blue,
            material: LauncherMaterial::default(),
            section: LauncherSection::All,
            sort: LauncherSort::Smart,
            recent_limit: 10,
            card_visible: false,
            always_on_top: true,
            opacity: 95,
        }
    }
}

impl LauncherPreferences {
    pub const OPACITY_RANGE: std::ops::RangeInclusive<u8> = 10..=100;

    pub fn valid(&self) -> bool {
        Self::OPACITY_RANGE.contains(&self.opacity)
            && self.card_appearance.is_none_or(|style| style.valid())
            && matches!(self.recent_limit, 5 | 10 | 20 | 50)
    }
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct RecentItem {
    pub id: String,
    pub count: u32,
    #[ts(type = "number")]
    pub last_used_at: i64,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct LauncherSnapshot {
    pub preferences: LauncherPreferences,
    pub revision: u32,
    pub favorites: Vec<String>,
    pub recent: Vec<RecentItem>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum LauncherChange {
    Favorite {
        id: String,
        saved: bool,
    },
    Move {
        id: String,
        target: String,
    },
    Record {
        id: String,
    },
    Forget {
        id: String,
    },
    Clear,
    Configure {
        value: LauncherPreferences,
        revision: u32,
    },
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct CardPosition {
    pub left: i32,
    pub top: i32,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CardAction {
    Open,
    Command { id: String },
    Expand,
    Collapse,
    Move { horizontal: i16, vertical: i16 },
}
