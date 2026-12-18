use super::{Host, clipboard, shell, tool_windows};
use crate::{
    core::{
        clipboard::{COPY_TIMEOUT, CopyStep, ToolCopy},
        commands::{CommandRequest, HostAction},
        ipc::*,
        launcher::{CardAction, LauncherChange, LauncherPreferences, LauncherSnapshot},
        registry::{Capability, CapabilityKind, RegistrySnapshot},
        tools::ToolAppearanceSnapshot,
    },
    storage::{AppearanceUpdate, SCHEMA_VERSION, StorageError},
};
use serde::{Deserialize, de::DeserializeOwned};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;
use tauri::{
    Emitter, Manager, State, WebviewWindow,
    ipc::{InvokeBody, Request as TauriRequest},
};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

const MAX_BODY: usize = 8 * 1024;
const MAX_COPY_BODY: usize = 1024 * 1024;
const MAIN: &[&str] = &["main"];
const LAUNCHER: &[&str] = &["launcher"];
const BOTH: &[&str] = &["main", "launcher"];
const WINDOWS: &[&str] = &["main", "launcher", "card"];
const TOOL: &str = "tool-*";

fn invalid() -> IpcError {
    IpcError::new(ErrorCode::InvalidArgument, "请求参数无效。", false)
}
fn native_error() -> IpcError {
    IpcError::new(ErrorCode::Internal, "无法完成窗口操作。", true)
}
fn storage_unavailable() -> IpcError {
    IpcError::new(
        ErrorCode::StorageError,
        "本地数据库无法打开，请检查数据目录与终端中的启动诊断。",
        false,
    )
}

fn storage_error(error: StorageError) -> IpcError {
    let info = match error {
        StorageError::Conflict => IpcError::new(ErrorCode::Conflict, "设置已更新，请重试。", true),
        StorageError::Busy => {
            IpcError::new(ErrorCode::Unavailable, "本地数据库正在忙，请重试。", true)
        }
        _ => IpcError::new(ErrorCode::StorageError, "无法读取或保存设置。", true),
    };
    eprintln!("UniKit storage trace {}: {error}", info.trace_id);
    info
}

fn request<T: DeserializeOwned>(
    window: &WebviewWindow,
    allowed: &[&str],
    raw: TauriRequest<'_>,
    host: &Host,
) -> Result<Request<T>, Reply<()>> {
    bounded_request(window, allowed, raw, host, MAX_BODY)
}

// Count the wire representation without allocating a second copy of the body.
struct Budget(usize);

impl std::io::Write for Budget {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(bytes.len())
            .ok_or(std::io::ErrorKind::InvalidData)?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn counts_escaped_json_bytes_and_limits_the_copy_exception() {
    use crate::core::clipboard::CHUNK_UNITS;
    let exact = "x".repeat(MAX_BODY - 2);
    assert!(serde_json::to_writer(Budget(MAX_BODY), &exact).is_ok());
    assert!(serde_json::to_writer(Budget(MAX_BODY), &format!("{exact}x")).is_err());
    let escaped = serde_json::json!({
        "apiVersion": 1, "requestId": "test",
        "payload": { "action": "chunk", "id": "a", "offset": 0,
            "total": CHUNK_UNITS, "text": "\u{1}".repeat(CHUNK_UNITS) }
    });
    assert!(serde_json::to_writer(Budget(MAX_BODY), &escaped).is_err());
    assert!(serde_json::to_writer(Budget(MAX_COPY_BODY), &escaped).is_ok());
    assert!(
        serde_json::to_writer(Budget(MAX_COPY_BODY), &"\u{1}".repeat(2 * CHUNK_UNITS)).is_err()
    );
}

fn bounded_request<T: DeserializeOwned>(
    window: &WebviewWindow,
    allowed: &[&str],
    raw: TauriRequest<'_>,
    host: &Host,
    max_body: usize,
) -> Result<Request<T>, Reply<()>> {
    let InvokeBody::Json(value) = raw.body() else {
        return Err(Reply::from_result(String::new(), Err(invalid())));
    };
    let id = value
        .get("requestId")
        .and_then(|id| id.as_str())
        .filter(|id| valid_request_id(id))
        .unwrap_or_default()
        .to_owned();
    let error = |error| Reply::from_result(id.clone(), Err(error));
    if !(allowed.contains(&window.label())
        || (allowed.contains(&TOOL) && host.registry.window_tool(window.label()).is_some()))
    {
        return Err(error(IpcError::new(
            ErrorCode::PermissionDenied,
            "当前窗口不可执行此操作。",
            false,
        )));
    }
    if host.exiting.load(Ordering::Acquire) {
        return Err(error(IpcError::new(
            ErrorCode::Unavailable,
            "UniKit 正在退出。",
            false,
        )));
    }
    if id.is_empty() || serde_json::to_writer(Budget(max_body), value).is_err() {
        return Err(error(invalid()));
    }
    let request: Request<T> = Request::deserialize(value).map_err(|_| error(invalid()))?;
    if request.api_version != 1 {
        return Err(error(invalid()));
    }
    Ok(request)
}

macro_rules! validated {
    ($window:ident, $allowed:expr, $body:ident, $host:ident) => {
        match request(&$window, $allowed, $body, &$host) {
            Ok(request) => request,
            Err(Reply::Failure(failure)) => return Reply::Failure(failure),
            Err(Reply::Success(_)) => unreachable!(),
        }
    };
}

macro_rules! validated_async {
    ($window:ident, $allowed:expr, $body:ident, $host:ident) => {
        match request(&$window, $allowed, $body, &$host) {
            Ok(request) => request,
            Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
            Err(Reply::Success(_)) => unreachable!(),
        }
    };
}

#[tauri::command]
pub fn registry_snapshot(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<RegistrySnapshot> {
    let request: Request<Empty> = validated!(window, WINDOWS, body, host);
    Reply::from_result(request.request_id, Ok(host.registry.snapshot()))
}

#[tauri::command]
pub async fn computer_overview(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<ComputerOverview>, ()> {
    let request: Request<Empty> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let result = tauri::async_runtime::spawn_blocking(crate::collectors::computer_overview)
        .await
        .map_err(|_| IpcError::new(ErrorCode::Unavailable, "无法读取电脑信息，请重试。", true));
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub fn performance_sample(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<PerformanceSnapshot> {
    let request: Request<Empty> = validated!(window, MAIN, body, host);
    let result = host
        .performance
        .snapshot()
        .ok_or_else(|| IpcError::new(ErrorCode::Unavailable, "无法读取实时性能。", true));
    Reply::from_result(request.request_id, result)
}

#[tauri::command]
pub fn performance_control(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<PerformanceAction> = validated!(window, MAIN, body, host);
    host.performance.control(request.payload);
    Reply::from_result(request.request_id, Ok(()))
}

#[tauri::command]
pub async fn performance_analysis(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<Option<PerformanceSample>>, ()> {
    let request: Request<Empty> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let monitor = Arc::clone(&host.performance.monitor);
    let result = tauri::async_runtime::spawn_blocking(move || {
        monitor.lock().ok().map(|monitor| monitor.analysis())
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(|| IpcError::new(ErrorCode::Unavailable, "无法读取监测分析。", true));
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn overview_cards_get(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<OverviewCardSettings>, ()> {
    let request: Request<Empty> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let result = match &host.db {
        Some(db) => db.overview_cards().await.map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn overview_cards_save(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<OverviewCardSettings>, ()> {
    let request: Request<OverviewCardPatch> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    if !request.payload.value.valid() {
        return Ok(Reply::from_result(request.request_id, Err(invalid())));
    }
    let result = save_cards(
        &host,
        request.payload.value,
        request.payload.expected_revision,
    )
    .await;
    Ok(Reply::from_result(request.request_id, result))
}

async fn save_cards(
    host: &Host,
    value: OverviewCards,
    revision: u32,
) -> Result<OverviewCardSettings, IpcError> {
    let db = host.db.as_ref().ok_or_else(storage_unavailable)?;
    // Keep the sampler update ordered with writes from both settings and launcher.
    let _guard = host.overview_change.lock().await;
    let saved = db
        .save_overview_cards(value, revision)
        .await
        .map_err(storage_error)?;
    host.performance.set_cards(saved.value);
    Ok(saved)
}

#[tauri::command]
pub async fn settings_get(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<AppearanceSnapshot>, ()> {
    let request: Request<Empty> =
        validated_async!(window, &["main", "launcher", "card", TOOL], body, host);
    let result = match &host.db {
        Some(db) => db.appearance().await.map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn settings_patch(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<AppearanceSnapshot>, ()> {
    let request: Request<AppearancePatch> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let result = match &host.db {
        _ if !request.payload.value.style.valid() => Err(invalid()),
        Some(db) => db
            .save_appearance(request.payload)
            .await
            .map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    let result = result.map(|update| {
        if update.tools.is_some() {
            notify_launcher(&window);
        }
        publish_appearance(&window, update)
    });
    Ok(Reply::from_result(request.request_id, result))
}

fn publish_appearance(window: &WebviewWindow, update: AppearanceUpdate) -> AppearanceSnapshot {
    let snapshot = update.appearance;
    for label in WINDOWS {
        let _ = window.emit_to(*label, "appearance:changed", &snapshot);
    }
    notify_tools(window, "appearance:changed", &snapshot);
    if let Some(tools) = update.tools {
        notify_tools(window, "tools:appearance", tools);
    }
    snapshot
}

fn notify_launcher(window: &WebviewWindow) {
    for label in WINDOWS {
        let _ = window.emit_to(*label, "launcher:changed", ());
    }
}

fn notify_tools(window: &WebviewWindow, event: &str, value: impl serde::Serialize + Clone) {
    for label in window
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("tool-"))
    {
        let _ = window.emit_to(label.as_str(), event, &value);
    }
}

#[tauri::command]
pub async fn tool_appearance_get(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<ToolAppearanceSnapshot>, ()> {
    let request: Request<Empty> = validated_async!(window, &["main", TOOL], body, host);
    let result = match &host.db {
        Some(db) => db.tool_appearance().await.map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn tool_appearance_save(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<ToolAppearanceSnapshot>, ()> {
    let request: Request<ToolAppearanceSnapshot> = validated_async!(window, MAIN, body, host);
    let result = match &host.db {
        _ if !request.payload.value.valid() => Err(invalid()),
        Some(db) => db
            .save_tool_appearance(request.payload)
            .await
            .map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    if let Ok(snapshot) = &result {
        notify_tools(&window, "tools:appearance", snapshot);
    }
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn tool_copy_result(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<()>, ()> {
    let request: Request<ToolCopy> =
        match bounded_request(&window, &[TOOL], body, &host, MAX_COPY_BODY) {
            Ok(request) => request,
            Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
            Err(Reply::Success(_)) => unreachable!(),
        };
    let result = async {
        // Do not queue another write behind an in-flight native publication.
        // Window events can still discard pending content without waiting on Win32.
        let _guard = host.copy_change.try_lock().map_err(|_| {
            IpcError::new(ErrorCode::Conflict, "正在复制其他结果，请稍后重试。", true)
        })?;
        if !matches!(request.payload, ToolCopy::Cancel { .. }) {
            clipboard::foreground(&window)?;
        }
        let step = host
            .copy_buffer
            .lock()
            .map_err(|_| native_error())?
            .accept(window.label(), request.payload, Instant::now())?;
        match step {
            CopyStep::Started => {
                let app = window.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(COPY_TIMEOUT).await;
                    if let Some(host) = app.try_state::<Host>()
                        && let Ok(mut buffer) = host.copy_buffer.lock()
                    {
                        buffer.expire(Instant::now());
                    }
                });
            }
            CopyStep::Ready(units) => {
                tauri::async_runtime::spawn_blocking(move || clipboard::write(&window, &units))
                    .await
                    .map_err(|_| native_error())??;
            }
            CopyStep::Pending | CopyStep::Cancelled => {}
        }
        Ok(())
    }
    .await;
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub fn tool_window_info(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<(Capability, bool)> {
    let request: Request<Empty> = validated!(window, &[TOOL], body, host);
    let result = host
        .registry
        .window_tool(window.label())
        .ok_or_else(invalid)
        .and_then(|tool| {
            window
                .is_always_on_top()
                .map(|pinned| (tool, pinned))
                .map_err(|_| native_error())
        });
    Reply::from_result(request.request_id, result)
}

#[tauri::command]
pub async fn tool_window_pin(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<()>, ()> {
    let request: Request<bool> = validated_async!(window, &[TOOL], body, host);
    let result = async {
        let tool = host
            .registry
            .window_tool(window.label())
            .ok_or_else(invalid)?;
        let _guard = host.tool_change.lock().await;
        let previous = window.is_always_on_top().map_err(|_| native_error())?;
        window
            .set_always_on_top(request.payload)
            .map_err(|_| native_error())?;
        if let Some(db) = &host.db
            && let Err(error) = db.pin_tool(tool.id, request.payload).await
        {
            let _ = window.set_always_on_top(previous);
            return Err(storage_error(error));
        }
        Ok(())
    }
    .await;
    Ok(Reply::from_result(request.request_id, result))
}

fn status(host: &Host) -> Result<ShellStatus, IpcError> {
    let status = host.shortcut.lock().map_err(|_| native_error())?;
    Ok(ShellStatus {
        schema_version: if host.db.is_some() { SCHEMA_VERSION } else { 0 },
        requested_shortcut: status.requested.clone(),
        active_shortcut: status.current.map(|_| status.requested.clone()),
        shortcut_error: status.error.clone(),
    })
}

#[tauri::command]
pub fn shell_status(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<ShellStatus> {
    let request: Request<Empty> = validated!(window, MAIN, body, host);
    Reply::from_result(request.request_id, status(&host))
}

#[tauri::command]
pub async fn launcher_get(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<LauncherSnapshot>, ()> {
    let request: Request<Empty> = match request(&window, WINDOWS, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let result = match &host.db {
        Some(db) => db.launcher().await.map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub fn launcher_preview_opacity(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<Option<u8>> = validated!(window, MAIN, body, host);
    if request
        .payload
        .is_some_and(|opacity| !LauncherPreferences::OPACITY_RANGE.contains(&opacity))
    {
        return Reply::from_result(request.request_id, Err(invalid()));
    }
    for label in ["launcher", "card"] {
        let _ = window.emit_to(label, "launcher:preview-opacity", request.payload);
    }
    Reply::from_result(request.request_id, Ok(()))
}

#[tauri::command]
pub async fn launcher_change(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<()>, ()> {
    let request: Request<LauncherChange> = match request(&window, BOTH, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    let result = change_launcher(&window, &host, request.payload).await;
    if result.is_ok() {
        for label in WINDOWS {
            if *label != window.label() {
                let _ = window.emit_to(*label, "launcher:changed", ());
            }
        }
    }
    Ok(Reply::from_result(request.request_id, result))
}

async fn change_launcher(
    window: &WebviewWindow,
    host: &Host,
    change: LauncherChange,
) -> Result<(), IpcError> {
    use LauncherChange::*;
    let db = host.db.as_ref().ok_or_else(storage_unavailable)?;
    if matches!(change, Record { .. } | Configure { .. }) && window.label() != "main" {
        return Err(IpcError::new(
            ErrorCode::PermissionDenied,
            "仅主窗口可执行此操作。",
            false,
        ));
    }
    match &change {
        Record { id } if host.registry.navigate(id).is_none() => {
            return Err(invalid());
        }
        Favorite { id, saved: true } if host.registry.available(id).is_none() => {
            return Err(invalid());
        }
        Configure { value, revision } => {
            return configure_card(window, host, *value, *revision).await;
        }
        _ => {}
    }
    db.change_launcher(change).await.map_err(storage_error)
}

async fn configure_card(
    window: &WebviewWindow,
    host: &Host,
    value: LauncherPreferences,
    revision: u32,
) -> Result<(), IpcError> {
    if !value.valid() {
        return Err(invalid());
    }
    let db = host.db.as_ref().ok_or_else(storage_unavailable)?;
    let _guard = host.card_change.lock().await;
    let old = db.launcher().await.map_err(storage_error)?;
    if old.revision != revision {
        return Err(storage_error(StorageError::Conflict));
    }
    let app = window.app_handle();
    if shell::sync_card(app, value).is_err() {
        let _ = shell::sync_card(app, old.preferences);
        return Err(native_error());
    }
    if let Err(error) = db
        .change_launcher(LauncherChange::Configure { value, revision })
        .await
    {
        let _ = shell::sync_card(app, old.preferences);
        return Err(storage_error(error));
    }
    Ok(())
}

#[tauri::command]
pub fn card_action(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<CardAction> = validated!(window, &["card", "launcher"], body, host);
    if window.label() != "card" && !matches!(request.payload, CardAction::Move { .. }) {
        return Reply::from_result(
            request.request_id,
            Err(IpcError::new(
                ErrorCode::PermissionDenied,
                "启动器仅允许移动自身。",
                false,
            )),
        );
    }
    let result = match request.payload {
        CardAction::Open => shell::show_launcher(window.app_handle()),
        CardAction::Command { id } => {
            if host
                .registry
                .available(&id)
                .and_then(|entry| entry.command)
                .is_none()
            {
                return Reply::from_result(request.request_id, Err(invalid()));
            }
            shell::show_launcher(window.app_handle())
                .and_then(|()| window.emit_to("launcher", "launcher:command", id))
        }
        CardAction::Expand => shell::resize_card(&window, true),
        CardAction::Collapse => shell::resize_card(&window, false),
        CardAction::Move {
            horizontal,
            vertical,
        } => shell::move_card(&window, horizontal, vertical),
    };
    Reply::from_result(request.request_id, result.map_err(|_| native_error()))
}

#[tauri::command]
pub fn launcher_hide(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<Empty> = validated!(window, LAUNCHER, body, host);
    Reply::from_result(
        request.request_id,
        window.hide().map_err(|_| native_error()),
    )
}

#[tauri::command]
pub async fn command_execute(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<()>, ()> {
    let request: Request<CommandRequest> = validated_async!(window, LAUNCHER, body, host);
    let result = async {
        let action = host.registry.resolve_command(&request.payload)?;
        dispatch_command(&window, &host, action).await?;
        record_usage(&window, &host, request.payload.capability_id).await;
        Ok(())
    }
    .await;
    Ok(Reply::from_result(request.request_id, result))
}

async fn dispatch_command(
    window: &WebviewWindow,
    host: &Host,
    action: HostAction,
) -> Result<(), IpcError> {
    let database = || host.db.as_ref().ok_or_else(storage_unavailable);
    match action {
        HostAction::Pause | HostAction::Resume => {
            host.performance.control(if action == HostAction::Pause {
                PerformanceAction::Pause
            } else {
                PerformanceAction::Resume
            });
            let _ = window.emit_to("main", "performance:updated", ());
        }
        HostAction::Interval(seconds) => {
            let mut settings = database()?.overview_cards().await.map_err(storage_error)?;
            settings.value.interval_seconds = seconds;
            save_cards(host, settings.value, settings.revision).await?;
            let _ = window.emit_to("main", "overview:changed", ());
        }
        HostAction::Theme(preset) => {
            let db = database()?;
            let current = db.appearance().await.map_err(storage_error)?;
            let update = db
                .save_appearance(current.apply_preset(preset))
                .await
                .map_err(storage_error)?;
            publish_appearance(window, update);
        }
        HostAction::Card(visible) => {
            let mut state = database()?.launcher().await.map_err(storage_error)?;
            state.preferences.card_visible = visible;
            configure_card(window, host, state.preferences, state.revision).await?;
        }
    }
    Ok(())
}

// A failed history write must not cause the UI to retry an already applied action.
async fn record_usage(window: &WebviewWindow, host: &Host, id: String) {
    if let Some(db) = &host.db {
        if let Err(error) = db.change_launcher(LauncherChange::Record { id }).await {
            eprintln!("UniKit could not record usage: {error}");
        }
        // Publish committed preference changes even if recording usage failed.
        notify_launcher(window);
    }
}

#[tauri::command]
pub async fn page_activate(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<()>, ()> {
    let request: Request<PageTarget> = validated_async!(window, WINDOWS, body, host);
    let result = async {
        let target = host
            .registry
            .navigate(&request.payload.capability_id)
            .ok_or_else(|| IpcError::new(ErrorCode::NotFound, "此页面或工具不可用。", false))?;
        if window.label() == "launcher" {
            window.hide().map_err(|_| native_error())?;
        }
        let opened = match target.kind {
            CapabilityKind::Command => return Err(invalid()),
            CapabilityKind::Tool => tool_windows::open(window.app_handle(), target).await,
            CapabilityKind::Page => shell::show_main(window.app_handle()).and_then(|()| {
                window.emit_to(
                    "main",
                    "page:activate",
                    PageActivation {
                        route: target.route,
                    },
                )
            }),
        };
        if let Err(error) = opened {
            eprintln!("UniKit could not show window: {error}");
            if window.label() == "launcher" {
                let _ = shell::show_launcher(window.app_handle());
            }
            return Err(native_error());
        }
        if matches!(target.kind, CapabilityKind::Tool) {
            record_usage(&window, &host, target.id.to_owned()).await;
        }
        Ok(())
    }
    .await;
    Ok(Reply::from_result(request.request_id, result))
}

#[tauri::command]
pub async fn shortcut_set(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<ShellStatus>, ()> {
    let request: Request<ShortcutPatch> = match request(&window, MAIN, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
    Ok(Reply::from_result(
        request.request_id,
        change_shortcut(&window, &host, &request.payload.shortcut).await,
    ))
}

async fn change_shortcut(
    window: &WebviewWindow,
    host: &Host,
    value: &str,
) -> Result<ShellStatus, IpcError> {
    let _change = host.shortcut_change.lock().await;
    let db = host.db.as_ref().ok_or_else(storage_unavailable)?;
    let name = value;
    let shortcut = shell::parse_shortcut(name).ok_or_else(invalid)?;
    let previous = host.shortcut.lock().map_err(|_| native_error())?.current;
    if previous == Some(shortcut) {
        return status(host);
    }
    let global = window.global_shortcut();
    let occupied = || {
        IpcError::new(
            ErrorCode::Conflict,
            "无法注册此快捷键，可能已被占用。原快捷键仍保留。",
            true,
        )
    };
    if !global.is_registered(shortcut) {
        global.register(shortcut).map_err(|_| occupied())?;
    }
    if let Err(error) = db.save_shortcut(name).await {
        let _ = global.unregister(shortcut);
        return Err(storage_error(error));
    }
    {
        let mut status = host.shortcut.lock().map_err(|_| native_error())?;
        status.current = Some(shortcut);
        status.requested = name.into();
        status.error = None;
        host.active_id.store(shortcut.id(), Ordering::Release);
    }
    if let Some(previous) = previous
        && let Err(error) = global.unregister(previous)
    {
        eprintln!("UniKit failed to release previous shortcut: {error}");
        host.shortcut.lock().map_err(|_| native_error())?.error =
            Some("旧快捷键将在退出 UniKit 后释放。".into());
    }
    status(host)
}
