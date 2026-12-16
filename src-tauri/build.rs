fn main() {
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_some()
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
    {
        let manifest = tauri_build::AppManifest::new().commands(&[
            "registry_snapshot",
            "settings_get",
            "settings_patch",
            "shell_status",
            "launcher_show",
            "launcher_hide",
            "page_activate",
            "shortcut_set",
        ]);
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
            .expect("Tauri application configuration");
    }
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=capabilities");
}
