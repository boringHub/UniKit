use super::launcher::{LauncherAccent, LauncherMaterial};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request<T> {
    pub api_version: u8,
    pub request_id: String,
    pub payload: T,
}

#[derive(Debug, Serialize, TS)]
#[serde(untagged)]
pub enum Reply<T> {
    Success(Success<T>),
    Failure(Failure),
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Success<T> {
    #[ts(type = "true")]
    ok: bool,
    request_id: String,
    data: T,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    #[ts(type = "false")]
    ok: bool,
    request_id: String,
    error: IpcError,
}

impl<T> Reply<T> {
    pub fn from_result(request_id: String, result: Result<T, IpcError>) -> Self {
        match result {
            Ok(data) => Self::Success(Success {
                ok: true,
                request_id,
                data,
            }),
            Err(error) => Self::Failure(Failure {
                ok: false,
                request_id,
                error,
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidArgument,
    PermissionDenied,
    NotFound,
    Conflict,
    Timeout,
    Unavailable,
    StorageError,
    Internal,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
    pub trace_id: String,
}

impl IpcError {
    pub fn new(code: ErrorCode, message: &str, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
            trace_id: uuid::Uuid::new_v4().to_string(),
        }
    }
}

#[derive(Debug, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Empty {}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ColorMode {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ButtonShape {
    Small,
    Rounded,
    Capsule,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ShadowLevel {
    None,
    Soft,
    Standard,
    Deep,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Density {
    Compact,
    Comfortable,
    Spacious,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextSize {
    Small,
    Normal,
    Large,
    ExtraLarge,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppStyle {
    pub theme: ColorMode,
    pub accent: LauncherAccent,
    pub material: LauncherMaterial,
    pub opacity: u8,
    pub window_radius: u8,
    pub card_radius: u8,
    pub buttons: ButtonShape,
    pub shadow: ShadowLevel,
    pub density: Density,
    pub text_size: TextSize,
    pub gentle_motion: bool,
}

impl Default for AppStyle {
    fn default() -> Self {
        Self {
            theme: ColorMode::System,
            accent: LauncherAccent::Blue,
            material: LauncherMaterial::Liquid,
            opacity: 95,
            window_radius: 24,
            card_radius: 18,
            buttons: ButtonShape::Capsule,
            shadow: ShadowLevel::Soft,
            density: Density::Comfortable,
            text_size: TextSize::Normal,
            gentle_motion: true,
        }
    }
}

impl AppStyle {
    pub fn valid(&self) -> bool {
        (10..=100).contains(&self.opacity) && self.window_radius <= 40 && self.card_radius <= 32
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Appearance {
    #[serde(default)]
    pub style: AppStyle,
    pub reduce_transparency: bool,
    pub reduce_motion: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSnapshot {
    pub value: Appearance,
    #[ts(type = "number")]
    pub revision: u32,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppearancePatch {
    pub value: Appearance,
    pub expected_revision: u32,
    #[serde(default)]
    pub apply_to_all: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CardId {
    Cpu,
    Memory,
    Storage,
    Network,
    Gpu,
    Device,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CardSize {
    Small,
    Medium,
    Large,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CardLayout {
    pub id: CardId,
    pub size: CardSize,
    pub visible: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverviewCards {
    #[ts(type = "CardLayout[]")]
    pub items: [CardLayout; 6],
    pub interval_seconds: u8,
}

impl OverviewCards {
    pub fn valid(&self) -> bool {
        valid_interval(self.interval_seconds)
            && self
                .items
                .iter()
                .enumerate()
                .all(|(index, item)| self.items[..index].iter().all(|other| other.id != item.id))
    }
}

impl Default for OverviewCards {
    fn default() -> Self {
        Self {
            items: [
                CardId::Cpu,
                CardId::Memory,
                CardId::Storage,
                CardId::Network,
                CardId::Gpu,
                CardId::Device,
            ]
            .map(|id| CardLayout {
                id,
                visible: true,
                size: if matches!(id, CardId::Device | CardId::Gpu) {
                    CardSize::Medium
                } else {
                    CardSize::Small
                },
            }),
            interval_seconds: 1,
        }
    }
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct OverviewCardSettings {
    pub value: OverviewCards,
    pub defaults: OverviewCards,
    pub revision: u32,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverviewCardPatch {
    pub value: OverviewCards,
    pub expected_revision: u32,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PageTarget {
    pub capability_id: String,
}

#[derive(Debug, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ShortcutPatch {
    pub shortcut: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ShellStatus {
    pub schema_version: u32,
    pub requested_shortcut: String,
    pub active_shortcut: Option<String>,
    pub shortcut_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct Capacity {
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub available_bytes: u64,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ProcessorInfo {
    pub model: Option<String>,
    pub logical_processors: u32,
    pub physical_cores: Option<u32>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub mount_point: String,
    pub kind: Option<String>,
    pub capacity: Capacity,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ComputerOverview {
    pub device_name: Option<String>,
    pub os_version: Option<String>,
    pub processor: Option<ProcessorInfo>,
    pub drives: Vec<DriveInfo>,
    #[ts(type = "number")]
    pub uptime_seconds: u64,
    #[ts(type = "number")]
    pub sampled_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum MetricState {
    Ready,
    Warming,
    Unavailable,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct DiskRate {
    pub read_bytes_per_second: f64,
    pub write_bytes_per_second: f64,
    pub busy_percent: Option<f64>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TrafficRate {
    pub receive_bytes_per_second: f64,
    pub send_bytes_per_second: f64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AdapterReading {
    pub id: String,
    pub name: String,
    pub rate: Option<TrafficRate>,
    pub included: bool,
    pub link_mbps: Option<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct GpuReading {
    pub name: String,
    pub load: Option<f64>,
    pub dedicated_mib: u32,
    pub used_mib: Option<u32>,
    pub shared_mib: Option<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDetails {
    pub cached_mib: u32,
    pub committed_mib: u32,
    pub commit_limit_mib: u32,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum PerformanceAction {
    Foreground,
    Background,
    Pause,
    Resume,
    Refresh,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceSnapshot {
    pub paused: bool,
    pub sample: Option<PerformanceSample>,
}

pub fn valid_interval(seconds: u8) -> bool {
    matches!(seconds, 1 | 2 | 5 | 10 | 30)
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PerformancePoint {
    pub age_ms: u32,
    pub cpu_percent: Option<f64>,
    pub gpu_percent: Option<f64>,
    pub memory_percent: Option<f64>,
    pub disk: Option<DiskRate>,
    pub traffic: Option<TrafficRate>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceSample {
    #[ts(type = "number")]
    pub sampled_at: i64,
    pub cpu_state: MetricState,
    pub frequency_mhz: Option<u32>,
    pub gpu_state: MetricState,
    pub gpus: Vec<GpuReading>,
    pub memory_details: Option<MemoryDetails>,
    pub logical_processor_usage: Vec<Option<f64>>,
    pub memory: Option<Capacity>,
    pub disk_state: MetricState,
    pub adapters: Option<Vec<AdapterReading>>,
    pub history: Vec<PerformancePoint>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PageActivation {
    pub route: &'static str,
}

pub fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}
