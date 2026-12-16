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

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Appearance {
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
pub struct PageActivation {
    pub route: &'static str,
}

pub fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}
