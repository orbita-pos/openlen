//! The commands an agent gives in a folder, as it tells them: the app has no list of its own.

use crate::notices::plain;
use serde::Serialize;
use serde_json::Value;

/// A command, as the box offers it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Given {
    pub name: String,
    pub description: String,
    /// What is written to use it, when it isn't `/name`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub insert: Option<String>,
}

/// Which account it answers with is changed in the app, which would go on believing it is the one it knew.
const ACCOUNT: [&str; 2] = ["login", "logout"];
/// The app has its own for these, and wouldn't hear of the change.
const OURS: [&str; 3] = ["model", "clear", "rename"];

/// Whether what the person wrote is for changing the account.
pub fn is_account(text: &str) -> bool {
    let word = text.split_whitespace().next().unwrap_or_default();
    word.strip_prefix('/')
        .is_some_and(|w| ACCOUNT.contains(&&*w.to_lowercase()))
}

/// Those that an agent's `available_commands_update` brings.
pub fn read(update: &Value) -> Option<Vec<Given>> {
    if update["sessionUpdate"] != "available_commands_update" {
        return None;
    }
    let listed = update["availableCommands"].as_array()?;
    let offered = listed.iter().filter_map(|one| {
        let whole = one["name"].as_str()?;
        // ChatGPT's skills are called with a `$`.
        let name = whole.strip_prefix(['$', '/']).unwrap_or(whole);
        let odd = |c: char| c.is_whitespace() || c.is_control() || c == '/';
        if name.is_empty() || name.contains(odd) {
            return None;
        }
        let low = name.to_lowercase();
        let skill = whole.starts_with('$');
        if ACCOUNT.contains(&&*low) || !skill && OURS.contains(&&*low) {
            return None;
        }
        Some(Given {
            name: name.to_owned(),
            description: plain(one["description"].as_str().unwrap_or_default()),
            insert: skill.then(|| whole.to_owned()),
        })
    });
    Some(offered.collect())
}
