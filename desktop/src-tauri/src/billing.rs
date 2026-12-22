//! Who pays for the turns. Every way Claude Code has of signing in serves; one that may be charged apart from the
//! person's Claude plan waits until they say yes to it, once.

use crate::acp::Code;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

/// The setting that gets a key from a command of the person's.
const HELPER: &str = "APIKEYHELPER";

/// What Claude Code's settings files put in its environment. It applies them itself, even with a chat open, and its
/// status doesn't tell. A file that can't be read counts for nothing, as with Claude Code.
pub fn set_by(files: impl IntoIterator<Item = PathBuf>) -> Vec<String> {
    let mut names = vec![];
    for file in files {
        let text = fs::read_to_string(file).unwrap_or_default();
        let read = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'));
        let settings = read.unwrap_or_default();
        let env = settings["env"].as_object().into_iter().flatten();
        names.extend(
            env.filter(|(_, v)| !v.is_null() && *v != "")
                .map(|(k, _)| k.clone()),
        );
        if settings["apiKeyHelper"].is_string() {
            names.push(HELPER.into());
        }
    }
    names
}

/// The variables that change who is charged. Claude Code doesn't tell all of them in its status. Names, never values.
pub fn changers(names: impl Iterator<Item = String>) -> Vec<String> {
    let mut found: Vec<_> = names
        .map(|n| n.to_uppercase())
        .filter(|n| {
            // A choice of model changes nothing of this.
            n.starts_with("ANTHROPIC_") && !n.contains("MODEL")
                || n.starts_with("CLAUDE_CODE_USE_")
                || n == "CLAUDE_CODE_OAUTH_TOKEN"
                || n == HELPER
        })
        .collect();
    found.sort();
    found.dedup();
    found
}

/// What it says of an account: `None` when the person's own Claude plan pays, or a name for the other way.
pub fn way(status: &Value, changers: &[String]) -> Result<Option<String>, Code> {
    let of = |k: &str| status[k].as_str().unwrap_or_default();
    // With this one alone it works and still says it is signed out.
    if status["loggedIn"] != true && !changers.iter().any(|n| n == "ANTHROPIC_AUTH_TOKEN") {
        return Err("signedOut");
    }
    let plan = of("authMethod") == "claude.ai"
        && of("apiProvider") == "firstParty"
        && matches!(of("subscriptionType"), "pro" | "max" | "ultra" | "team")
        && of("apiKeySource").is_empty()
        && changers.is_empty();
    Ok((!plan).then(|| {
        digest(&[
            of("orgId"),
            &of("email").to_lowercase(),
            of("authMethod"),
            of("apiProvider"),
            of("subscriptionType"),
            of("apiKeySource"),
            &changers.join(","),
        ])
    }))
}

pub fn digest(parts: &[&str]) -> String {
    let digest = Sha256::digest(parts.join("\n"));
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

/// What the person has said yes to.
pub struct Billing {
    file: PathBuf,
    accepted: Mutex<Vec<String>>,
    /// The one they are being asked about: a yes is for what they were shown, not for what there is by then.
    asked: Mutex<Option<String>>,
    apart: AtomicBool,
}

impl Billing {
    pub fn new(file: PathBuf) -> Billing {
        let kept = fs::read(&file).ok();
        let accepted = kept.and_then(|b| serde_json::from_slice(&b).ok());
        Billing {
            file,
            accepted: Mutex::new(accepted.unwrap_or_default()),
            asked: Mutex::default(),
            apart: AtomicBool::new(false),
        }
    }

    pub fn allow(&self, way: Option<String>) -> Result<(), Code> {
        let new = way
            .as_ref()
            .is_some_and(|w| !self.accepted.lock().unwrap().contains(w));
        self.apart.store(way.is_some() && !new, Ordering::SeqCst);
        *self.asked.lock().unwrap() = way.filter(|_| new);
        if new {
            Err("paidApart")
        } else {
            Ok(())
        }
    }

    pub fn accept(&self) -> Result<(), Code> {
        let way = self.asked.lock().unwrap().take().ok_or("stale")?;
        let mut accepted = self.accepted.lock().unwrap();
        accepted.push(way);
        // Not kept, it is asked again the next time the app opens.
        if let Some(folder) = self.file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let _ = fs::write(&self.file, serde_json::to_vec(&*accepted).expect("names"));
        Ok(())
    }

    /// Whether what is in use now may be charged apart.
    pub fn is_apart(&self) -> bool {
        self.apart.load(Ordering::SeqCst)
    }
}
