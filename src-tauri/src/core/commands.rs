use super::{
    ipc::{AppStyle, AppearancePatch, AppearanceSnapshot, ButtonShape, ColorMode, ShadowLevel},
    launcher::{LauncherAccent, LauncherMaterial},
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandRequest {
    pub host_epoch: String,
    pub revision: u32,
    pub capability_id: String,
    pub args: Option<CommandArgs>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandArgs {
    pub value: String,
}

impl AppearanceSnapshot {
    pub fn apply_preset(mut self, preset: AppStyle) -> AppearancePatch {
        let current = self.value.style;
        self.value.style = AppStyle {
            density: current.density,
            text_size: current.text_size,
            gentle_motion: current.gentle_motion,
            ..preset
        };
        AppearancePatch {
            value: self.value,
            expected_revision: self.revision,
            apply_to_all: true,
        }
    }
}

// Only the host maps a registry choice to an effect. No action, style or setting
// submitted by a window is ever deserialized into this enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostAction {
    Pause,
    Resume,
    Interval(u8),
    Theme(AppStyle),
    Card(bool),
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
pub struct CommandChoice {
    pub value: &'static str,
    pub label: &'static str,
    #[serde(skip)]
    pub action: HostAction,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
pub struct CommandSpec {
    pub choices: &'static [CommandChoice],
    #[serde(skip)]
    direct: Option<HostAction>,
}

impl CommandSpec {
    pub const fn direct(action: HostAction) -> Self {
        Self {
            choices: &[],
            direct: Some(action),
        }
    }

    pub const fn select(choices: &'static [CommandChoice]) -> Self {
        Self {
            choices,
            direct: None,
        }
    }

    pub fn resolve(&self, args: Option<&CommandArgs>) -> Option<HostAction> {
        match args {
            None => self.direct,
            Some(args) => self
                .choices
                .iter()
                .find(|item| item.value == args.value)
                .map(|item| item.action),
        }
    }
}

const fn choice(value: &'static str, label: &'static str, action: HostAction) -> CommandChoice {
    CommandChoice {
        value,
        label,
        action,
    }
}

pub const INTERVALS: &[CommandChoice] = &[
    choice("1", "1 秒", HostAction::Interval(1)),
    choice("2", "2 秒", HostAction::Interval(2)),
    choice("5", "5 秒", HostAction::Interval(5)),
    choice("10", "10 秒", HostAction::Interval(10)),
    choice("30", "30 秒", HostAction::Interval(30)),
];

pub const CARD_VISIBILITY: &[CommandChoice] = &[
    choice("show", "显示桌面卡片", HostAction::Card(true)),
    choice("hide", "隐藏桌面卡片", HostAction::Card(false)),
];

// The settings tiles also consume these presets through the generated TS module.
pub const THEMES: &[CommandChoice] = &[
    choice("glacier", "冰川蓝", HostAction::Theme(AppStyle::DEFAULT)),
    choice(
        "lavender",
        "薰衣草",
        HostAction::Theme(AppStyle {
            accent: LauncherAccent::Violet,
            material: LauncherMaterial::Frosted,
            window_radius: 28,
            card_radius: 20,
            shadow: ShadowLevel::Standard,
            ..AppStyle::DEFAULT
        }),
    ),
    choice(
        "mint",
        "薄荷绿",
        HostAction::Theme(AppStyle {
            accent: LauncherAccent::Jade,
            opacity: 90,
            buttons: ButtonShape::Rounded,
            window_radius: 22,
            card_radius: 16,
            ..AppStyle::DEFAULT
        }),
    ),
    choice(
        "cherry",
        "樱花粉",
        HostAction::Theme(AppStyle {
            accent: LauncherAccent::Rose,
            window_radius: 32,
            card_radius: 24,
            opacity: 93,
            ..AppStyle::DEFAULT
        }),
    ),
    choice(
        "midnight",
        "深空黑",
        HostAction::Theme(AppStyle {
            accent: LauncherAccent::Slate,
            theme: ColorMode::Dark,
            opacity: 98,
            shadow: ShadowLevel::Deep,
            buttons: ButtonShape::Rounded,
            ..AppStyle::DEFAULT
        }),
    ),
    choice(
        "white",
        "极简白",
        HostAction::Theme(AppStyle {
            accent: LauncherAccent::Slate,
            theme: ColorMode::Light,
            material: LauncherMaterial::Plain,
            opacity: 100,
            window_radius: 14,
            card_radius: 10,
            buttons: ButtonShape::Small,
            shadow: ShadowLevel::None,
            ..AppStyle::DEFAULT
        }),
    ),
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::ipc::{Appearance, Density, TextSize, valid_interval};

    #[test]
    fn presets_keep_accessibility_and_layout_preferences_and_use_cas() {
        let current = AppearanceSnapshot {
            value: Appearance {
                style: AppStyle {
                    density: Density::Compact,
                    text_size: TextSize::ExtraLarge,
                    gentle_motion: false,
                    ..AppStyle::DEFAULT
                },
                reduce_motion: true,
                reduce_transparency: true,
            },
            revision: 7,
        };
        for choice in THEMES {
            let HostAction::Theme(style) = choice.action else {
                panic!()
            };
            let patch = current.clone().apply_preset(style);
            assert!(patch.value.style.valid() && patch.apply_to_all);
            assert_eq!(patch.expected_revision, 7);
            assert!(patch.value.reduce_motion && patch.value.reduce_transparency);
            assert_eq!(patch.value.style.density, Density::Compact);
            assert_eq!(patch.value.style.text_size, TextSize::ExtraLarge);
            assert!(!patch.value.style.gentle_motion);
            assert_eq!(patch.value.style.accent, style.accent);
        }
    }

    #[test]
    fn command_intervals_match_the_sampler_contract() {
        for seconds in 0..=u8::MAX {
            let args = CommandArgs {
                value: seconds.to_string(),
            };
            assert_eq!(
                CommandSpec::select(INTERVALS).resolve(Some(&args)),
                valid_interval(seconds).then_some(HostAction::Interval(seconds))
            );
        }
    }
}
