use super::{Host, shell};
use crate::{
    core::{ipc::*, registry::RegistrySnapshot},
    storage::{SCHEMA_VERSION, StorageError},
};
use serde::de::DeserializeOwned;
use std::sync::atomic::Ordering;
use tauri::{
    Emitter, Manager, State, WebviewWindow,
    ipc::{InvokeBody, Request as TauriRequest},
};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

const MAX_BODY: usize = 8 * 1024;
const MAIN: &[&str] = &["main"];
const LAUNCHER: &[&str] = &["launcher"];
const BOTH: &[&str] = &["main", "launcher"];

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
    if !allowed.contains(&window.label()) {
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
    let bytes = serde_json::to_vec(value).map_err(|_| error(invalid()))?;
    if id.is_empty() || bytes.len() > MAX_BODY {
        return Err(error(invalid()));
    }
    let request: Request<T> = serde_json::from_slice(&bytes).map_err(|_| error(invalid()))?;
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

#[tauri::command]
pub fn registry_snapshot(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<RegistrySnapshot> {
    let request: Request<Empty> = validated!(window, BOTH, body, host);
    Reply::from_result(request.request_id, Ok(host.registry.snapshot()))
}

#[tauri::command]
pub async fn settings_get(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Result<Reply<AppearanceSnapshot>, ()> {
    let request: Request<Empty> = match request(&window, BOTH, body, &host) {
        Ok(request) => request,
        Err(Reply::Failure(failure)) => return Ok(Reply::Failure(failure)),
        Err(Reply::Success(_)) => unreachable!(),
    };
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
        Some(db) => db
            .save_appearance(request.payload.value, request.payload.expected_revision)
            .await
            .map_err(storage_error),
        None => Err(storage_unavailable()),
    };
    if let Ok(snapshot) = &result {
        let _ = window.emit_to("launcher", "appearance:changed", snapshot);
    }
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
pub fn launcher_show(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<Empty> = validated!(window, MAIN, body, host);
    Reply::from_result(
        request.request_id,
        shell::show_launcher(window.app_handle()).map_err(|_| native_error()),
    )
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
pub fn page_activate(
    window: WebviewWindow,
    body: TauriRequest<'_>,
    host: State<'_, Host>,
) -> Reply<()> {
    let request: Request<PageTarget> = validated!(window, LAUNCHER, body, host);
    let result = (|| {
        let page = host
            .registry
            .page(&request.payload.capability_id)
            .ok_or_else(|| IpcError::new(ErrorCode::NotFound, "此页面不可用。", false))?;
        window.hide().map_err(|_| native_error())?;
        if shell::show_main(window.app_handle())
            .and_then(|()| {
                window.emit_to(
                    "main",
                    "page:activate",
                    PageActivation { route: page.route },
                )
            })
            .is_err()
        {
            let _ = shell::show_launcher(window.app_handle());
            return Err(native_error());
        }
        Ok(())
    })();
    Reply::from_result(request.request_id, result)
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
    let name = shell::SHORTCUTS
        .iter()
        .copied()
        .find(|item| *item == value)
        .ok_or_else(invalid)?;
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
