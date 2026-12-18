mod clipboard;
mod commands;
mod shell;
mod tool_windows;

use crate::{collectors::Sampler, core::registry::Registry, storage::Database};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32},
};
use tauri::{Manager, RunEvent};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

struct Host {
    db: Option<Database>,
    registry: Registry,
    performance: Sampler,
    shortcut: Mutex<ShortcutStatus>,
    shortcut_change: tokio::sync::Mutex<()>,
    card_change: tokio::sync::Mutex<()>,
    overview_change: tokio::sync::Mutex<()>,
    tool_change: tokio::sync::Mutex<()>,
    copy_change: tokio::sync::Mutex<()>,
    copy_buffer: Mutex<crate::core::clipboard::CopyBuffer>,
    initial_position: Option<crate::core::launcher::CardPosition>,
    move_sequence: AtomicU32,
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
            commands::computer_overview,
            commands::performance_sample,
            commands::performance_control,
            commands::performance_analysis,
            commands::overview_cards_get,
            commands::overview_cards_save,
            commands::settings_get,
            commands::settings_patch,
            commands::shell_status,
            commands::launcher_hide,
            commands::launcher_get,
            commands::launcher_change,
            commands::launcher_preview_opacity,
            commands::card_action,
            commands::page_activate,
            commands::command_execute,
            commands::tool_window_info,
            commands::tool_copy_result,
            commands::tool_window_pin,
            commands::tool_appearance_get,
            commands::tool_appearance_save,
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
                host.performance.stop();
            }
        }),
        Err(error) => {
            eprintln!("UniKit desktop initialization failed: {error}");
            std::process::exit(1);
        }
    }
}
