//! How Claude Code is started here: its own program, its own account. The page never chooses any of it.

use crate::{
    acp::{hidden, say, Code, Launch, Ready},
    billing::{changers, digest, set_by, way, Billing},
    dialect::Dialect,
};
use serde_json::Value;
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    time::Duration,
};

/// For its short questions; one takes about a second.
const SAYS: Duration = Duration::from_secs(15);
/// Where Claude Code keeps an account and everything of it.
const FOLDER: &str = "CLAUDE_CONFIG_DIR";
const PACKAGES: &str = "node_modules/@agentclientprotocol";

/// Where the parts are: in development, the ones of the repository; installed, the ones that came with the app.
pub struct Parts {
    pub node: PathBuf,
    pub adapter: PathBuf,
    /// The agent's folder: what it creates lands there, and it finds its conversations by it.
    pub cwd: PathBuf,
}

impl Parts {
    /// The repo as its folder, so that Claude finds the same MCP servers as there.
    pub fn of_the_repo(package: &str) -> Parts {
        let desktop = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let desktop = plain(desktop.canonicalize().unwrap_or(desktop));
        Parts {
            node: "node".into(),
            adapter: desktop.join(PACKAGES).join(package).join("dist/index.js"),
            cwd: desktop.parent().map_or(desktop.clone(), PathBuf::from),
        }
    }

    pub fn installed(resources: PathBuf, documents: PathBuf, adapter: &str) -> Parts {
        let agent = plain(resources).join("agent");
        Parts {
            node: agent.join("node.exe"),
            adapter: agent.join(adapter),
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

/// The person's Claude Code, in the account of that folder; without one, in the usual.
pub fn command(home: Option<&Path>) -> Result<Command, Code> {
    let mut command = hidden(program().ok_or("notInstalled")?);
    command.envs(home.map(|h| (FOLDER, h)));
    Ok(command)
}

/// What it says of the account. Signed out, it also ends with an error: what it says is what counts.
fn status(home: Option<&Path>, folder: &Path) -> Result<Value, Code> {
    let mut asked = command(home)?;
    asked.args(["auth", "status", "--json"]).current_dir(folder);
    let said = say(&mut asked, SAYS).map_err(|_| "unknownAccount" as Code)?;
    serde_json::from_slice(&said.stdout).map_err(|_| "unknownAccount")
}

/// Whose the account of that folder is, once somebody has signed in there.
pub fn whose(home: &Path) -> Result<String, Code> {
    let account = status(Some(home), home)?;
    let there = account["loggedIn"] == true;
    there.then(|| name_of(&account)).ok_or("signedOut")
}

/// With Claude Code's own command: it also tells Anthropic.
pub fn sign_out(home: &Path) -> Result<(), Code> {
    let mut asked = command(Some(home))?;
    let said = say(asked.args(["auth", "logout"]).current_dir(home), SAYS);
    let done = said.is_ok_and(|s| s.status.success());
    done.then_some(()).ok_or("signOutFailed")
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

/// Every settings file Claude Code may read in that folder: the person's, the folder's and their organization's.
fn settings(config: Option<&str>, folder: &Path) -> Vec<PathBuf> {
    let mut files = vec![];
    // Its own are in the folder or at the root of its repository; one too many only asks once more.
    for at in folder.ancestors() {
        files.push(at.join(".claude/settings.json"));
        files.push(at.join(".claude/settings.local.json"));
    }
    if let Some(config) = config.map(Path::new) {
        files.push(config.join("settings.json"));
        files.push(config.join("remote-settings.json"));
    }
    if let Some(programs) = env::var_os("ProgramFiles") {
        let managed = PathBuf::from(programs).join("ClaudeCode");
        files.push(managed.join("managed-settings.json"));
        let more = std::fs::read_dir(managed.join("managed-settings.d"));
        files.extend(more.into_iter().flatten().flatten().map(|f| f.path()));
    }
    files
}

/// Whose conversations they are, without keeping their address.
fn name_of(account: &Value) -> String {
    let of = |k: &str| account[k].as_str().unwrap_or_default();
    match of("email").to_lowercase() {
        // A key or a provider tells of nobody: they are those of this Claude Code with that way in.
        none if none.is_empty() => digest(&[
            of("authMethod"),
            of("apiProvider"),
            of("apiKeySource"),
            of("configDirectory"),
        ]),
        email => digest(&[of("orgId"), &email]),
    }
}

pub fn launch(parts: Parts, billing: Arc<Billing>) -> Launch {
    let (adapter, own) = (parts.adapter.clone(), parts.cwd.clone());
    Launch {
        program: parts.node.into(),
        args: vec![parts.adapter.into()],
        cwd: parts.cwd,
        dialect: Dialect::Claude,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        check: Box::new(move |folder, home| {
            let cli = program().ok_or("notInstalled")?;
            if !adapter.is_file() || std::fs::create_dir_all(&own).is_err() {
                return Err("startFailed");
            }
            let account = status(home, folder)?;
            let here = env::vars_os().filter(|(_, v)| !v.is_empty());
            let here = here.map(|(k, _)| k.to_string_lossy().into_owned());
            let files = settings(account["configDirectory"].as_str(), folder);
            let way = way(&account, &changers(here.chain(set_by(files))))?;
            billing.allow(home, way.clone())?;
            Ok(Ready {
                cant: None,
                program: None,
                args: vec![],
                account: name_of(&account),
                way,
                env: [("CLAUDE_CODE_EXECUTABLE".into(), cli.into())]
                    .into_iter()
                    .chain(home.map(|h| (FOLDER.into(), h.into())))
                    .collect(),
            })
        }),
    }
}

/// Node doesn't take Windows' `\\?\` paths.
pub(crate) fn plain(path: PathBuf) -> PathBuf {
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
        let me = name_of(&json!({"orgId": "o1", "email": "Me@example.com"}));
        // The one that conversations already kept have.
        assert_eq!(me, digest(&["o1", "me@example.com"]));
        assert_ne!(
            me,
            name_of(&json!({"orgId": "o2", "email": "me@example.com"}))
        );
        assert!(me.len() == 32 && !me.contains("me@"));
        let key = name_of(&json!({"authMethod": "api_key", "apiProvider": "firstParty"}));
        let cloud = name_of(&json!({"authMethod": "third_party", "apiProvider": "bedrock"}));
        assert!(key != cloud && key != me);
    }

    #[test]
    fn the_usual_account_changes_nothing_in_the_environment() {
        // Only where there is a Claude Code to be told.
        let Ok(usual) = command(None) else { return };
        assert_eq!(usual.get_envs().count(), 0);
        let other = command(Some(Path::new("C:/w"))).unwrap();
        let set: Vec<_> = other.get_envs().collect();
        assert_eq!(set, [("CLAUDE_CONFIG_DIR".as_ref(), Some("C:/w".as_ref()))]);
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
