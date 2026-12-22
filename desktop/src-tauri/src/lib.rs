pub mod acp;
pub mod claude;
pub mod commands;
pub mod history;
pub mod links;
pub mod openlen;
pub mod runs;
pub mod sign_in;

use serde_json::Value;

/// Why this account can't be used, if it can't: only a personal Claude subscription, never an API key.
pub fn refusal(a: &Value, override_present: bool) -> Option<acp::Code> {
    if override_present {
        Some("override")
    } else if a["loggedIn"] != true {
        Some("signedOut")
    } else if a["authMethod"] == "claude.ai"
        && a["apiProvider"] == "firstParty"
        && matches!(
            a["subscriptionType"].as_str(),
            Some("pro" | "max" | "ultra")
        )
    {
        None
    } else {
        Some("noSubscription")
    }
}

pub fn eligible(a: &Value, override_present: bool) -> bool {
    refusal(a, override_present).is_none()
}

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

/// The app's own pages: the bundled one and, only in development, Vite's.
pub fn own_page(url: &tauri::Url, dev: Option<&tauri::Url>) -> bool {
    let bundled = (url.scheme() == "http" || url.scheme() == "https")
        && url.host_str() == Some("tauri.localhost")
        && url.port().is_none()
        || url.scheme() == "tauri" && url.host_str() == Some("localhost");
    bundled || (cfg!(debug_assertions) && dev.is_some_and(|d| d.origin() == url.origin()))
}
