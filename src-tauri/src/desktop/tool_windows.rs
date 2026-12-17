use super::{Host, shell};
use crate::core::{registry::Capability, tools::ToolWindowState};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WindowEvent};

pub(super) async fn open(app: &AppHandle, tool: Capability) -> tauri::Result<()> {
    let host = app.state::<Host>();
    let _guard = host.tool_change.lock().await;
    let slug = tool
        .id
        .strip_prefix("builtin.toolbox.")
        .ok_or(tauri::Error::WindowNotFound)?;
    let label = format!("tool-{slug}");
    if host.registry.window_tool(&label).is_none() {
        return Err(tauri::Error::WindowNotFound);
    }
    if let Some(existing) = app.get_webview_window(&label) {
        return shell::show(existing);
    }
    let saved = match &host.db {
        Some(db) => db.tool_window(tool.id).await.unwrap_or_default(),
        None => ToolWindowState::default(),
    };
    let count = app
        .webview_windows()
        .keys()
        .filter(|name| name.starts_with("tool-"))
        .count();
    let popup = shell::window(app, &label)
        .title(format!("{} · UniKit", tool.title))
        .transparent(true)
        .visible(false)
        .resizable(true)
        .min_inner_size(
            ToolWindowState::MIN_WIDTH.into(),
            ToolWindowState::MIN_HEIGHT.into(),
        )
        .inner_size(saved.width.into(), saved.height.into())
        .always_on_top(saved.pinned)
        .build()?;
    let result = place(&popup, count).and_then(|()| shell::show(popup.clone()));
    if result.is_err() {
        let _ = popup.destroy();
    } else {
        remember_size(&popup, tool.id);
    }
    result
}

fn place(popup: &WebviewWindow, count: usize) -> tauri::Result<()> {
    let Some(monitor) = popup.current_monitor()?.or(popup.primary_monitor()?) else {
        return popup.center();
    };
    let area = monitor.work_area();
    let size = popup.outer_size()?;
    let width = size.width.min(area.size.width);
    let height = size.height.min(area.size.height);
    if width != size.width || height != size.height {
        popup.set_size(tauri::PhysicalSize::new(width, height))?;
    }
    let offset = ((count % 6) as f64 * 28.0 * monitor.scale_factor()).round() as u32;
    let center = |space: u32| (space / 2 + offset).min(space) as i32;
    popup.set_position(PhysicalPosition::new(
        area.position.x + center(area.size.width - width),
        area.position.y + center(area.size.height - height),
    ))
}

type PendingSize = Arc<Mutex<Option<LogicalSize<u32>>>>;

fn flush_size(app: &AppHandle, id: &'static str, pending: &PendingSize) {
    if let Ok(mut current) = pending.lock()
        && let Some(size) = current.take()
        && let Some(host) = app.try_state::<Host>()
        && let Some(db) = &host.db
    {
        db.resize_tool(id, size.width, size.height);
    }
}

fn remember_size(popup: &WebviewWindow, id: &'static str) {
    let app = popup.app_handle().clone();
    let label = popup.label().to_owned();
    let pending = PendingSize::default();
    popup.on_window_event(move |event| match event {
        WindowEvent::Resized(size) if size.width > 0 && size.height > 0 => {
            let Some(window) = app.get_webview_window(&label) else {
                return;
            };
            if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(true) {
                return;
            }
            let Ok(scale) = window.scale_factor() else {
                return;
            };
            let Ok(mut current) = pending.lock() else {
                return;
            };
            if current.replace(size.to_logical(scale)).is_some() {
                return;
            }
            let app = app.clone();
            let pending = pending.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                flush_size(&app, id, &pending);
            });
        }
        WindowEvent::CloseRequested { .. } => flush_size(&app, id, &pending),
        _ => {}
    });
}
