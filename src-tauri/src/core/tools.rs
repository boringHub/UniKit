use super::launcher::{LauncherAccent, LauncherMaterial, LauncherTheme};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolAppearance {
    #[serde(default)]
    pub follow_global: bool,
    pub theme: LauncherTheme,
    pub accent: LauncherAccent,
    pub material: LauncherMaterial,
    pub opacity: u8,
}

impl Default for ToolAppearance {
    fn default() -> Self {
        Self {
            follow_global: true,
            theme: LauncherTheme::App,
            accent: LauncherAccent::Blue,
            material: LauncherMaterial::Liquid,
            opacity: 95,
        }
    }
}

impl ToolAppearance {
    pub fn valid(&self) -> bool {
        (10..=100).contains(&self.opacity)
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolAppearanceSnapshot {
    pub value: ToolAppearance,
    pub revision: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolWindowState {
    pub width: u32,
    pub height: u32,
    pub pinned: bool,
}

impl Default for ToolWindowState {
    fn default() -> Self {
        Self {
            width: 840,
            height: 600,
            pinned: false,
        }
    }
}

impl ToolWindowState {
    pub const MIN_WIDTH: u32 = 400;
    pub const MIN_HEIGHT: u32 = 340;

    pub fn valid(&self) -> bool {
        (Self::MIN_WIDTH..=16384).contains(&self.width)
            && (Self::MIN_HEIGHT..=16384).contains(&self.height)
    }
}
