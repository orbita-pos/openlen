pub mod accounts;
pub mod acp;
pub mod allowed;
pub mod billing;
pub mod boxes;
pub mod branch;
pub mod branches;
pub mod browser;
pub mod claude;
pub mod codex;
pub mod commands;
pub mod commands_of;
pub mod dialect;
pub mod doorway;
pub mod family;
pub mod files;
pub mod gemini;
pub mod handover;
pub mod here;
pub mod history;
pub mod homes;
pub mod install;
pub mod len;
pub mod len_local;
pub mod limits;
pub mod links;
pub mod mentions;
pub mod models;
pub mod notices;
pub mod opencode;
pub mod opencode_server;
pub mod opencode_setup;
pub mod openlen;
pub mod others;
pub mod outputs;
pub mod packing;
pub mod questions;
pub mod resumes;
pub mod review;
pub mod runs;
pub mod sign_in;
pub mod sites;
pub mod snapshots;
pub mod team;
pub mod terminal;
pub mod updates;
pub mod uploads;
#[cfg(windows)]
pub mod webview;

use serde_json::Value;

pub fn option(p: &Value) -> Option<&str> {
    let name = &p["toolCall"]["_meta"]["claudeCode"]["toolName"];
    let kind = if name == "mcp__openlen__list_projects" {
        "allow_once"
    } else {
        "reject_once"
    };
    p["options"]
        .as_array()?
        .iter()
        .find(|o| o["kind"] == kind)?["optionId"]
        .as_str()
}

/// A link the shared chat writes for the web («/new?project=…»): here it is a page of OpenLen's, not of this app.
pub fn of_openlen(url: &tauri::Url, dev: Option<&tauri::Url>) -> Option<String> {
    let path = url.path();
    (own_page(url, dev) && path != "/" && path != "/index.html").then(|| {
        url.query()
            .map_or(path.to_owned(), |q| format!("{path}?{q}"))
    })
}

/// The app's own pages: the bundled one and, only in development, Vite's.
pub fn own_page(url: &tauri::Url, dev: Option<&tauri::Url>) -> bool {
    let bundled = (url.scheme() == "http" || url.scheme() == "https")
        && url.host_str() == Some("tauri.localhost")
        && url.port().is_none()
        || url.scheme() == "tauri" && url.host_str() == Some("localhost");
    bundled || (cfg!(debug_assertions) && dev.is_some_and(|d| d.origin() == url.origin()))
}

/// The window, to the front.
pub fn bring(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
