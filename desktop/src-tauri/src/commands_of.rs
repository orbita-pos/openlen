//! The commands an agent gives in a folder, as it tells them: the app has no list of its own.

use crate::dialect::Dialect;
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
/// OpenCode says that the turn is over and only then begins with these. It never says when it is done.
const UNSEEN: [&str; 4] = ["init", "review", "goal", "compact"];

/// The command that a text begins with.
fn command(text: &str) -> Option<String> {
    let word = text.split_whitespace().next()?;
    word.strip_prefix('/').map(str::to_lowercase)
}

/// Whether what the person wrote is for changing the account.
pub fn is_account(text: &str) -> bool {
    command(text).is_some_and(|w| ACCOUNT.contains(&&*w))
}

/// Whether it would go on once its turn is over, where nobody sees it, stops it or answers what it asks.
pub fn is_unseen(dialect: Dialect, text: &str) -> bool {
    command(text).is_some_and(|w| unseen(dialect, &w))
}

fn unseen(dialect: Dialect, name: &str) -> bool {
    dialect == Dialect::OpenCode && UNSEEN.contains(&name)
}

/// Those that an agent's `available_commands_update` brings.
pub fn read(dialect: Dialect, update: &Value) -> Option<Vec<Given>> {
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
        if ACCOUNT.contains(&&*low) || unseen(dialect, &low) || !skill && OURS.contains(&&*low) {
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
