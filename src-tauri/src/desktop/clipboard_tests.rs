//! Run clipboard mutations only in a dedicated process on a private window station.
use super::*;
use crate::core::clipboard::{CHUNK_UNITS, CopyBuffer, CopyStep, ToolCopy};
use std::{process::Command, ptr, time::Instant};
use windows_sys::Win32::System::{
    DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard},
    Memory::{GlobalLock, GlobalSize, GlobalUnlock},
};

const CHILD: &str = "desktop::clipboard::tests::private_clipboard_child";
const MARKER: &str = "UNIKIT_PRIVATE_CLIPBOARD_TEST";

#[link(name = "user32")]
unsafe extern "system" {
    fn CreateWindowStationW(name: *const u16, flags: u32, access: u32, sa: *const u8) -> HWND;
    fn GetProcessWindowStation() -> HWND;
    fn SetProcessWindowStation(station: HWND) -> i32;
    fn GetUserObjectInformationW(
        object: HWND,
        index: i32,
        data: *mut u16,
        length: u32,
        needed: *mut u32,
    ) -> i32;
    fn CreateDesktopW(
        name: *const u16,
        device: *const u16,
        mode: *const u8,
        flags: u32,
        access: u32,
        sa: *const u8,
    ) -> HWND;
    fn SetThreadDesktop(desktop: HWND) -> i32;
    fn GetThreadDesktop(thread_id: u32) -> HWND;
    fn GetCurrentThreadId() -> u32;
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn station_name() -> Vec<u16> {
    let mut name = vec![0; 256];
    let mut used = 0;
    // SAFETY: a valid process handle and writable buffer with its byte length.
    unsafe {
        assert_ne!(
            GetUserObjectInformationW(
                GetProcessWindowStation(),
                2, // UOI_NAME
                name.as_mut_ptr(),
                (name.len() * 2) as u32,
                &mut used,
            ),
            0,
        );
    }
    name.truncate(used as usize / 2);
    name
}

#[test]
fn native_clipboard_round_trip_is_isolated_from_the_user() {
    let result = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", CHILD, "--ignored", "--nocapture"])
        .env(MARKER, "1")
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "private clipboard child failed:\n{}\n{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr),
    );
}

#[test]
#[ignore = "only the isolated parent test may launch this child"]
fn private_clipboard_child() {
    assert_eq!(std::env::var(MARKER).as_deref(), Ok("1"));
    let original = station_name();
    // SAFETY: the child has no UI yet. All strings are NUL-terminated. No clipboard
    // call is made until switching succeeds AND the station name is verified.
    // Windows reclaims the station/desktop handles when this child process exits.
    unsafe {
        // An unnamed station is private and can be created under standard user
        // privileges; a named station may be denied by enterprise policy.
        let station = CreateWindowStationW(ptr::null(), 0, 0x37f, ptr::null());
        assert!(!station.is_null(), "{}", std::io::Error::last_os_error());
        assert_ne!(SetProcessWindowStation(station), 0);
        let private = station_name();
        eprintln!(
            "private station: {:?}; desktop: {:?}",
            String::from_utf16_lossy(&private),
            GetThreadDesktop(GetCurrentThreadId())
        );
        assert_ne!(private, original);
        assert_ne!(private, wide("WinSta0"));
        let desktop = CreateDesktopW(
            wide("Private").as_ptr(),
            ptr::null(),
            ptr::null(),
            0,
            0x8f, // minimum create/read/write desktop rights
            ptr::null(),
        );
        assert!(!desktop.is_null(), "{}", std::io::Error::last_os_error());
        assert_ne!(SetThreadDesktop(desktop), 0);
        assert_eq!(GetThreadDesktop(GetCurrentThreadId()), desktop);
    };
    let private = station_name();
    assert_ne!(private, original);
    assert_ne!(private, wide("WinSta0"));

    // Exercise the real accumulator and real Win32 publication. Read back only after
    // verifying this child is on its unnamed private station, never the user station.
    let first = "字".repeat(CHUNK_UNITS - 1);
    let last = "🍵\r\n第二行\r\n \t";
    let text = format!("{first}{last}");
    let units = wide(&text);
    let mut buffer = CopyBuffer::default();
    let mut send = |offset, text| {
        buffer.accept(
            "tool-json",
            ToolCopy::Chunk {
                id: "native-test".into(),
                offset,
                total: (units.len() - 1) as u32,
                text,
            },
            Instant::now(),
        )
    };
    assert!(matches!(send(0, first), Ok(CopyStep::Started)));
    let Ok(CopyStep::Ready(ready)) = send((CHUNK_UNITS - 1) as u32, last.into()) else {
        panic!("transfer was not complete")
    };
    assert_eq!(ready, units);
    publish(ptr::null_mut(), prepare(&ready).unwrap()).unwrap();
    // SAFETY: clipboard operations are confined to the verified private station;
    // this test process is the sole writer and reader, and the handle stays locked
    // only for the duration of the exact byte comparison.
    unsafe {
        assert_ne!(OpenClipboard(ptr::null_mut()), 0);
        let data = GetClipboardData(CF_UNICODETEXT.into());
        assert!(!data.is_null());
        assert_eq!(GlobalSize(data), units.len() * size_of::<u16>());
        let pointer = GlobalLock(data);
        assert!(!pointer.is_null());
        let pasted = std::slice::from_raw_parts(pointer.cast::<u16>(), units.len());
        assert_eq!(pasted, units);
        GlobalUnlock(data);
        CloseClipboard();
    }
    let private = station_name();
    assert_ne!(private, original);
    assert_ne!(private, wide("WinSta0"));
}
