use super::{Host, ShortcutStatus};
use crate::{
    core::{
        launcher::{CardPosition, LauncherPreferences},
        registry::Registry,
    },
    storage::{DEFAULT_SHORTCUT, Database},
};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use tauri::{
    App, AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

const CARD_WIDTH: f64 = 318.0;
const CARD_HEIGHT: f64 = 60.0;

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let root = app.path().app_local_data_dir()?;
    let (db, requested, preferences, initial_position, cards) =
        match Database::start(&root.join("data")) {
            Ok((db, startup)) => (
                Some(db),
                startup.shortcut,
                startup.preferences,
                startup.position,
                startup.cards,
            ),
            Err(error) => {
                eprintln!("UniKit database startup failed: {error}");
                (
                    None,
                    DEFAULT_SHORTCUT.into(),
                    LauncherPreferences::default(),
                    None,
                    Default::default(),
                )
            }
        };
    let mut status = ShortcutStatus {
        requested,
        current: None,
        error: None,
    };
    if let Some(shortcut) = parse_shortcut(&status.requested) {
        match app.global_shortcut().register(shortcut) {
            Ok(()) => status.current = Some(shortcut),
            Err(_) => {
                status.error =
                    Some("无法注册全局快捷键，可能已被其他应用占用。仍可从托盘打开启动器。".into())
            }
        }
    } else {
        status.error = Some("保存的快捷键不受支持，请在设置中重新选择。".into());
    }
    let active_id = status.current.map_or(0, |shortcut| shortcut.id());
    let handle = app.handle().clone();
    let performance = crate::collectors::Sampler::start(cards, move || {
        let _ = handle.emit_to("main", "performance:updated", ());
    })?;
    app.manage(Host {
        db,
        registry: Registry::default(),
        performance,
        shortcut: Mutex::new(status),
        shortcut_change: tokio::sync::Mutex::new(()),
        card_change: tokio::sync::Mutex::new(()),
        overview_change: tokio::sync::Mutex::new(()),
        tool_change: tokio::sync::Mutex::new(()),
        copy_change: tokio::sync::Mutex::new(()),
        copy_buffer: Mutex::default(),
        initial_position,
        move_sequence: AtomicU32::new(0),
        active_id: AtomicU32::new(active_id),
        exiting: AtomicBool::new(false),
    });

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or(tauri::Error::AssetNotFound("app icon".into()))?;
    let show = MenuItem::with_id(app, "show", "打开 UniKit", true, None::<&str>)?;
    let launcher = MenuItem::with_id(app, "launcher", "打开启动器", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 UniKit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &launcher, &quit])?;
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("UniKit")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let result = match event.id().as_ref() {
                "show" => show_main(app),
                "launcher" => show_launcher(app),
                "quit" => {
                    app.exit(0);
                    Ok(())
                }
                _ => Ok(()),
            };
            if let Err(error) = result {
                eprintln!("UniKit tray action failed: {error}");
            }
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) && let Err(error) = show_main(tray.app_handle())
            {
                eprintln!("UniKit tray could not show the main window: {error}");
            }
        })
        .build(app)?;
    window(app.handle(), "main")
        .title("UniKit")
        .transparent(true)
        .inner_size(1040.0, 720.0)
        .min_inner_size(640.0, 460.0)
        .center()
        .build()?;
    window(app.handle(), "launcher")
        .title("UniKit 启动器")
        .inner_size(620.0, 516.0)
        .min_inner_size(390.0, 340.0)
        .transparent(true)
        .center()
        .visible(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build()?;
    if let Err(error) = sync_card(app.handle(), preferences) {
        eprintln!("UniKit could not restore the launcher card: {error}");
    }
    Ok(())
}

pub(super) fn window<'a>(
    app: &'a AppHandle,
    label: &'a str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let path = match label {
        "launcher" => "index.html?window=launcher",
        "card" => "index.html?window=card",
        label if label.starts_with("tool-") => "index.html?window=tool",
        _ => "index.html",
    };
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(path.into()))
        .decorations(false)
        .shadow(false)
        .on_navigation(|url| {
            let origin = (url.scheme(), url.host_str(), url.port());
            origin == ("http", Some("tauri.localhost"), None)
                || (tauri::is_dev() && origin == ("http", Some("127.0.0.1"), Some(1420)))
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
}

pub fn parse_shortcut(value: &str) -> Option<Shortcut> {
    let (modifiers, key) = value.rsplit_once('+')?;
    if !matches!(
        modifiers,
        "Ctrl" | "Alt" | "Ctrl+Shift" | "Alt+Shift" | "Ctrl+Alt" | "Ctrl+Alt+Shift"
    ) {
        return None;
    }
    let valid_key = matches!(key.as_bytes(), [b'A'..=b'Z' | b'0'..=b'9'] | [b'F', b'1'..=b'9'] | [b'F', b'1', b'0'..=b'2'])
        || key == "Space";
    if !valid_key || value == "Alt+F4" {
        return None;
    }
    value.parse().ok()
}

pub fn sync_card(app: &AppHandle, preferences: LauncherPreferences) -> tauri::Result<()> {
    let current = app.get_webview_window("card");
    if !preferences.card_visible {
        if let Some(card) = current {
            card.hide()?;
        }
        return Ok(());
    }
    let card = match current {
        Some(card) => card,
        None => {
            let card = window(app, "card")
                .title("UniKit 常驻卡片")
                .inner_size(CARD_WIDTH, CARD_HEIGHT)
                .transparent(true)
                .visible(false)
                .focused(false)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .build()?;
            if let Some(position) = app.state::<Host>().initial_position {
                card.set_position(PhysicalPosition::new(position.left, position.top))?;
            } else if let Some(monitor) = card.primary_monitor()? {
                let area = monitor.work_area();
                let inset = (24.0 * monitor.scale_factor()).round() as i32;
                card.set_position(PhysicalPosition::new(
                    area.position.x
                        + area.size.width.saturating_sub(card.outer_size()?.width) as i32
                        - inset,
                    area.position.y + inset,
                ))?;
            }
            card
        }
    };
    fit_card(&card)?;
    card.set_always_on_top(preferences.always_on_top)?;
    if !card.is_visible()? {
        card.show()?;
    }
    Ok(())
}

fn fit_card(card: &WebviewWindow) -> tauri::Result<()> {
    position_card(card, card.outer_position()?)
}

pub fn move_card(card: &WebviewWindow, horizontal: i16, vertical: i16) -> tauri::Result<()> {
    let mut position = card.outer_position()?;
    position.x = position.x.saturating_add(horizontal.into());
    position.y = position.y.saturating_add(vertical.into());
    position_card(card, position)
}

fn position_card(card: &WebviewWindow, pos: PhysicalPosition<i32>) -> tauri::Result<()> {
    let size = card.outer_size()?;
    let center_x = f64::from(pos.x) + f64::from(size.width) / 2.0;
    let center_y = f64::from(pos.y) + f64::from(size.height) / 2.0;
    let Some(monitor) = card
        .monitor_from_point(center_x, center_y)?
        .or(card.primary_monitor()?)
    else {
        return Ok(());
    };
    let area = monitor.work_area();
    let left = area.position.x;
    let top = area.position.y;
    let adjusted = PhysicalPosition::new(
        pos.x.clamp(
            left,
            left + area.size.width.saturating_sub(size.width) as i32,
        ),
        pos.y.clamp(
            top,
            top + area.size.height.saturating_sub(size.height) as i32,
        ),
    );
    if card.outer_position()? != adjusted {
        card.set_position(adjusted)?;
    }
    Ok(())
}

pub fn resize_card(card: &WebviewWindow, expanded: bool) -> tauri::Result<()> {
    card.set_size(LogicalSize::new(
        CARD_WIDTH,
        if expanded { 316.0 } else { CARD_HEIGHT },
    ))?;
    fit_card(card)
}

pub fn window_handle(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    app.get_webview_window(label)
        .ok_or(tauri::Error::WindowNotFound)
}

pub(super) fn show(window: WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    if window.is_minimized()? {
        window.unminimize()?;
    }
    window.set_focus()
}

pub fn show_main(app: &AppHandle) -> tauri::Result<()> {
    show(window_handle(app, "main")?)?;
    app.state::<Host>().performance.set_window_visible(true);
    Ok(())
}

pub fn show_launcher(app: &AppHandle) -> tauri::Result<()> {
    show(window_handle(app, "launcher")?)
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    if matches!(event, WindowEvent::Destroyed | WindowEvent::Focused(false))
        && window.label().starts_with("tool-")
        && let Some(host) = window.try_state::<Host>()
        && let Ok(mut buffer) = host.copy_buffer.lock()
    {
        buffer.discard(window.label());
    }
    if window.label() == "main"
        && matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(true))
        && let Some(host) = window.try_state::<Host>()
    {
        host.performance.set_window_visible(
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true),
        );
    }
    if let WindowEvent::Moved(position) = event
        && window.label() == "card"
        && window.is_visible().unwrap_or(false)
        && let Some(host) = window.try_state::<Host>()
    {
        let sequence = host.move_sequence.fetch_add(1, Ordering::AcqRel) + 1;
        let app = window.app_handle().clone();
        let position = CardPosition {
            left: position.x,
            top: position.y,
        };
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            let host = app.state::<Host>();
            if sequence == host.move_sequence.load(Ordering::Acquire)
                && let Some(db) = &host.db
                && let Err(error) = db.save_position(position).await
            {
                eprintln!("UniKit could not remember card position: {error}");
            }
        });
    }
    if let WindowEvent::CloseRequested { api, .. } = event
        && matches!(window.label(), "main" | "launcher" | "card")
        && let Some(host) = window.try_state::<Host>()
        && !host.exiting.load(Ordering::Acquire)
        && window.hide().is_ok()
    {
        if window.label() == "main" {
            host.performance.set_window_visible(false);
        }
        api.prevent_close();
    }
}

#[cfg(test)]
mod tests {
    use super::parse_shortcut;

    #[test]
    fn only_accepts_supported_shortcuts_with_modifiers() {
        for valid in [
            "Ctrl+Space",
            "Alt+Shift+Space",
            "Ctrl+Alt+K",
            "Ctrl+1",
            "Alt+F12",
        ] {
            assert!(parse_shortcut(valid).is_some());
        }
        for invalid in [
            "K",
            "Shift+K",
            "Alt+F4",
            "Ctrl+Ctrl+U",
            "Ctrl+Alt",
            "Ctrl+F13",
            "Ctrl+K+J",
        ] {
            assert!(parse_shortcut(invalid).is_none());
        }
    }
}
