mod commands;
mod shell;

use crate::{core::registry::Registry, storage::Database};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32},
};
use tauri::{Manager, RunEvent};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

struct Host {
    db: Option<Database>,
    registry: Registry,
    shortcut: Mutex<ShortcutStatus>,
    shortcut_change: tokio::sync::Mutex<()>,
    active_id: AtomicU32,
    exiting: AtomicBool,
}

struct ShortcutStatus {
    requested: String,
    current: Option<Shortcut>,
    error: Option<String>,
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Err(error) = shell::show_main(app) {
                eprintln!("UniKit could not focus the main window: {error}");
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && app.try_state::<Host>().is_some_and(|host| {
                            !host.exiting.load(std::sync::atomic::Ordering::Acquire)
                                && host.active_id.load(std::sync::atomic::Ordering::Acquire)
                                    == shortcut.id()
                        })
                        && let Err(error) = shell::show_launcher(app)
                    {
                        eprintln!("UniKit could not show the launcher: {error}");
                    }
                })
                .build(),
        )
        .setup(shell::setup)
        .on_window_event(shell::window_event)
        .invoke_handler(tauri::generate_handler![
            commands::registry_snapshot,
            commands::settings_get,
            commands::settings_patch,
            commands::shell_status,
            commands::launcher_show,
            commands::launcher_hide,
            commands::page_activate,
            commands::shortcut_set,
        ])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            if matches!(event, RunEvent::ExitRequested { .. })
                && let Some(host) = app.try_state::<Host>()
            {
                host.exiting
                    .store(true, std::sync::atomic::Ordering::Release);
            }
        }),
        Err(error) => {
            eprintln!("UniKit desktop initialization failed: {error}");
            std::process::exit(1);
        }
    }
}
