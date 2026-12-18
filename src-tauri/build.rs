fn main() {
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_some()
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
    {
        let manifest = tauri_build::AppManifest::new().commands(&[
            "registry_snapshot",
            "computer_overview",
            "performance_sample",
            "performance_control",
            "performance_analysis",
            "overview_cards_get",
            "overview_cards_save",
            "settings_get",
            "settings_patch",
            "shell_status",
            "launcher_hide",
            "launcher_get",
            "launcher_change",
            "launcher_preview_opacity",
            "card_action",
            "page_activate",
            "command_execute",
            "tool_window_info",
            "tool_copy_result",
            "tool_window_pin",
            "tool_appearance_get",
            "tool_appearance_save",
            "shortcut_set",
        ]);
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
            .expect("Tauri application configuration");
    }
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=capabilities");
}
