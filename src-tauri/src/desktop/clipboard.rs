use crate::core::ipc::{ErrorCode, IpcError};
use tauri::WebviewWindow;
use windows_sys::Win32::{
    Foundation::{GlobalFree, HGLOBAL, HWND},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock},
        Ole::CF_UNICODETEXT,
    },
    UI::WindowsAndMessaging::GetForegroundWindow,
};

pub(super) fn foreground(window: &WebviewWindow) -> Result<HWND, IpcError> {
    if let Ok(hwnd) = window.hwnd()
        && !hwnd.0.is_null()
        && hwnd.0 == unsafe { GetForegroundWindow() }
    {
        return Ok(hwnd.0);
    }
    Err(IpcError::new(
        ErrorCode::PermissionDenied,
        "请在当前工具窗口中重新复制。",
        true,
    ))
}

fn unavailable() -> IpcError {
    IpcError::new(ErrorCode::Unavailable, "无法写入剪贴板，请重试。", true)
}

struct TextMemory(HGLOBAL);
impl Drop for TextMemory {
    fn drop(&mut self) {
        // Only allocations not transferred to Windows are released here.
        unsafe {
            GlobalFree(self.0);
        }
    }
}

pub(super) fn write(window: &WebviewWindow, units: &[u16]) -> Result<(), IpcError> {
    let memory = prepare(units)?;
    publish(foreground(window)?, memory)
}

fn prepare(units: &[u16]) -> Result<TextMemory, IpcError> {
    // Prepare the full NUL-terminated CF_UNICODETEXT block before opening or
    // emptying the shared clipboard. No clipboard read or delayed rendering.
    if units.last() != Some(&0)
        || units.len() < 2
        || units.len() > crate::core::clipboard::MAX_UNITS + 1
        || units[..units.len() - 1].contains(&0)
        || char::decode_utf16(units[..units.len() - 1].iter().copied()).any(|c| c.is_err())
    {
        return Err(unavailable());
    }
    let size = std::mem::size_of_val(units);
    let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, size) };
    if handle.is_null() {
        return Err(unavailable());
    }
    let memory = TextMemory(handle);
    let target = unsafe { GlobalLock(handle) };
    if target.is_null() {
        return Err(unavailable());
    }
    // SAFETY: the locked block is `size` bytes, is separate from `units`, and
    // remains owned by `memory` until SetClipboardData succeeds.
    unsafe {
        std::ptr::copy_nonoverlapping(units.as_ptr(), target.cast::<u16>(), units.len());
        GlobalUnlock(handle);
    }
    Ok(memory)
}

fn publish(owner: HWND, memory: TextMemory) -> Result<(), IpcError> {
    if unsafe { OpenClipboard(owner) } == 0 {
        return Err(IpcError::new(
            ErrorCode::Unavailable,
            "剪贴板正忙，请重试。",
            true,
        ));
    }
    let published = unsafe {
        EmptyClipboard() != 0 && !SetClipboardData(CF_UNICODETEXT.into(), memory.0).is_null()
    };
    unsafe {
        CloseClipboard();
    }
    if !published {
        return Err(unavailable());
    }
    std::mem::forget(memory);
    Ok(())
}

#[test]
fn prepares_exact_native_text_without_opening_the_system_clipboard() {
    assert!(prepare(&[0]).is_err());
    assert!(prepare(&[65]).is_err());
    assert!(prepare(&[65, 0, 66, 0]).is_err());
    assert!(prepare(&[0xd800, 0]).is_err());
    assert!(prepare(&[0xdc00, 0]).is_err());
    let units: Vec<u16> = "茶🍵\r\n\n \t".encode_utf16().chain([0]).collect();
    let memory = prepare(&units).unwrap();
    // SAFETY: prepare allocated and initialized the full slice. No clipboard
    // ownership transfer occurs in this test, so the block remains ours.
    unsafe {
        let ptr = GlobalLock(memory.0);
        assert!(!ptr.is_null());
        let same = std::slice::from_raw_parts(ptr.cast::<u16>(), units.len()) == units;
        GlobalUnlock(memory.0);
        assert!(same);
    }
}

#[cfg(test)]
#[path = "clipboard_tests.rs"]
mod tests;
