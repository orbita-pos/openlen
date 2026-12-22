//! How Claude Code is started here: its own program, its own account. The page never chooses any of it.

use crate::{
    acp::{hidden, Code, Launch, Ready},
    refusal,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{env, path::PathBuf};

const ADAPTER: &str = "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js";

/// Any of these would send the turns somewhere other than the person's subscription.
fn overridden() -> bool {
    env::vars_os().any(|(k, _)| {
        let k = k.to_string_lossy().to_uppercase();
        k.starts_with("ANTHROPIC_")
            || k.starts_with("CLAUDE_CODE_USE_")
            || k == "CLAUDE_CODE_OAUTH_TOKEN"
    })
}

/// Where the parts are: in development, the ones of the repository; installed, the ones that came with the app.
pub struct Parts {
    pub node: PathBuf,
    pub adapter: PathBuf,
    /// Claude's folder: what it creates lands there, and it finds its conversations by it.
    pub cwd: PathBuf,
}

impl Parts {
    /// The repo as its folder, so that Claude finds the same MCP servers as there.
    pub fn of_the_repo() -> Parts {
        let desktop = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let desktop = plain(desktop.canonicalize().unwrap_or(desktop));
        Parts {
            node: "node".into(),
            adapter: desktop.join(ADAPTER),
            cwd: desktop.parent().map_or(desktop.clone(), PathBuf::from),
        }
    }

    pub fn installed(resources: PathBuf, documents: PathBuf) -> Parts {
        let agent = plain(resources).join("agent");
        Parts {
            node: agent.join("node.exe"),
            adapter: agent.join("agent.mjs"),
            cwd: plain(documents).join("Len Desktop"),
        }
    }
}

/// Claude Code's own program, wherever its installers leave it. Looked up every time: it may arrive while the app is open.
pub fn program() -> Option<PathBuf> {
    let under = |var, rest| env::var_os(var).map(|d| PathBuf::from(d).join(rest));
    find([
        under("USERPROFILE", ".local/bin/claude.exe"),
        under("LOCALAPPDATA", "Microsoft/WinGet/Links/claude.exe"),
        under(
            "APPDATA",
            "npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
        ),
    ])
}

fn find<const N: usize>(usual: [Option<PathBuf>; N]) -> Option<PathBuf> {
    let path = env::var_os("PATH").unwrap_or_default();
    // Never from a relative folder of the PATH: that would be whatever this one holds.
    let on_path = env::split_paths(&path)
        .filter(|d| d.is_absolute())
        .map(|d| d.join("claude.exe"));
    usual
        .into_iter()
        .flatten()
        .chain(on_path)
        .find(|p| p.is_file())
}

/// Whose conversations they are, without keeping their address.
fn name_of(account: &Value) -> Result<String, Code> {
    let of = |k: &str| account[k].as_str().filter(|v| !v.is_empty());
    let (org, email) = (of("orgId"), of("email"));
    if email.is_none() {
        return Err("unknownAccount");
    }
    let digest = Sha256::digest(format!(
        "{}\n{}",
        org.unwrap_or_default(),
        email.unwrap_or_default().to_lowercase()
    ));
    Ok(digest[..16].iter().map(|b| format!("{b:02x}")).collect())
}

pub fn launch(parts: Parts) -> Launch {
    let (adapter, folder) = (parts.adapter.clone(), parts.cwd.clone());
    Launch {
        program: parts.node.into(),
        args: vec![parts.adapter.into()],
        cwd: parts.cwd,
        check: Box::new(move || {
            let cli = program().ok_or("notInstalled")?;
            if !adapter.is_file() || std::fs::create_dir_all(&folder).is_err() {
                return Err("startFailed");
            }
            let status = hidden(&cli)
                .args(["auth", "status", "--json"])
                .current_dir(&folder)
                .output()
                .map_err(|_| "notInstalled" as Code)?;
            // Signed out, it also exits with an error: what it says is what counts.
            let account: Value =
                serde_json::from_slice(&status.stdout).map_err(|_| "unknownAccount" as Code)?;
            if let Some(code) = refusal(&account, overridden()) {
                return Err(code);
            }
            Ok(Ready {
                account: name_of(&account)?,
                env: vec![("CLAUDE_CODE_EXECUTABLE".into(), cli.into())],
            })
        }),
    }
}

/// Node doesn't take Windows' `\\?\` paths.
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(short) => short.into(),
        None => path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn one_name_per_account_that_says_nothing_of_it() {
        let me = name_of(&json!({"orgId": "o1", "email": "Me@example.com"})).unwrap();
        assert_eq!(
            me,
            name_of(&json!({"orgId": "o1", "email": "me@example.com"})).unwrap()
        );
        assert_ne!(
            me,
            name_of(&json!({"orgId": "o2", "email": "me@example.com"})).unwrap()
        );
        assert!(me.len() == 32 && !me.contains("me@"));
        assert!(name_of(&json!({"orgId": "o1"})).is_err());
    }

    #[test]
    fn the_first_place_that_has_it() {
        let dir = env::temp_dir().join(format!("len-find-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let there = dir.join("claude.exe");
        std::fs::write(&there, "").unwrap();
        let found = find([None, Some(dir.join("no.exe")), Some(there.clone())]);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, Some(there));
    }
}
