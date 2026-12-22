//! A link in an answer opens in the person's browser. Only web pages: an agent's text must not start a program.

use std::path::Path;
use tauri::Url;

pub fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|h| !h.is_empty())
        && url.username().is_empty()
        && url.password().is_none()
}

pub fn open(url: &Url) {
    if is_web(url) {
        shell_open(url.as_str());
    }
}

/// A folder of the app's own choosing, in the file explorer.
pub fn open_folder(folder: &Path) {
    if folder.is_dir() {
        shell_open(&folder.to_string_lossy());
    }
}

#[cfg(windows)]
fn shell_open(target: &str) {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (verb, target) = (wide("open"), wide(target));
    // SAFETY: both texts end in zero and live through the call; the other pointers may be null.
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
}

#[cfg(not(windows))]
fn shell_open(_target: &str) {}
