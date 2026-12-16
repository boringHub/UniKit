#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    unikit::run();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("The UniKit desktop host requires Windows with WebView2.");
    std::process::exit(1);
}
