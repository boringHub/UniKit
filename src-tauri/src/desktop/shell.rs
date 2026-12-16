use super::{Host, ShortcutStatus};
use crate::{
    core::registry::Registry,
    storage::{DEFAULT_SHORTCUT, Database},
};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use tauri::{
    App, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub const SHORTCUTS: &[&str] = &["Ctrl+Space", "Ctrl+Shift+Space", "Alt+Shift+Space"];

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let root = app.path().app_local_data_dir()?;
    let (db, requested) = match Database::start(&root.join("data")) {
        Ok((db, shortcut)) => (Some(db), shortcut),
        Err(error) => {
            eprintln!("UniKit database startup failed: {error}");
            (None, DEFAULT_SHORTCUT.into())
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
    app.manage(Host {
        db,
        registry: Registry::default(),
        shortcut: Mutex::new(status),
        shortcut_change: tokio::sync::Mutex::new(()),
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
        .inner_size(1040.0, 720.0)
        .min_inner_size(640.0, 460.0)
        .center()
        .build()?;
    // Precreate the hidden Launcher on the native event loop. IPC never creates a WebView.
    window(app.handle(), "launcher")
        .title("UniKit 启动器")
        .inner_size(620.0, 440.0)
        .min_inner_size(390.0, 340.0)
        .center()
        .visible(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build()?;
    Ok(())
}

fn window<'a>(
    app: &'a AppHandle,
    label: &'a str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let path = if label == "launcher" {
        "index.html?window=launcher"
    } else {
        "index.html"
    };
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(path.into()))
        .on_navigation(|url| {
            let origin = (url.scheme(), url.host_str(), url.port());
            origin == ("http", Some("tauri.localhost"), None)
                || (tauri::is_dev() && origin == ("http", Some("127.0.0.1"), Some(1420)))
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
}

pub fn parse_shortcut(value: &str) -> Option<Shortcut> {
    SHORTCUTS
        .contains(&value)
        .then(|| value.parse().ok())
        .flatten()
}

pub fn window_handle(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    app.get_webview_window(label)
        .ok_or(tauri::Error::WindowNotFound)
}

fn show(window: WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}

pub fn show_main(app: &AppHandle) -> tauri::Result<()> {
    show(window_handle(app, "main")?)
}

pub fn show_launcher(app: &AppHandle) -> tauri::Result<()> {
    show(window_handle(app, "launcher")?)
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && let Some(host) = window.try_state::<Host>()
        && !host.exiting.load(Ordering::Acquire)
        && window.hide().is_ok()
    {
        api.prevent_close();
    }
}
