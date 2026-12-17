pub mod core;
pub mod storage;

#[cfg(all(windows, feature = "desktop"))]
mod collectors;

#[cfg(all(windows, feature = "desktop"))]
mod desktop;

#[cfg(all(windows, feature = "desktop"))]
pub use desktop::run;
