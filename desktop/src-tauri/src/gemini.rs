//! How Gemini is started here: Google's own Antigravity CLI, unchanged, with the person's Google account. It speaks
//! ACP by itself. Its credentials are never read; only its own command says whose account it is.

use crate::{
    acp::{hidden, say, Code, Conn, Fail, Launch, Ready},
    billing::{digest, Billing},
    dialect::Dialect,
    limits::{self, Limits},
    models::{Model, Offer},
};
use serde_json::{json, Value};
use std::{
    env,
    ffi::OsString,
    fs,
    io::ErrorKind,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(30);
/// Its short questions take two to four seconds. Without an answer nothing waits for them any longer.
const SAYS: Duration = Duration::from_secs(15);
/// Asking whose account it is takes two seconds: not before every message.
const FRESH: Duration = Duration::from_secs(5 * 60);
const EFFORTS: [&str; 6] = ["none", "low", "medium", "high", "xhigh", "max"];
/// A key in the environment would pay apart from the person's plan, without anybody having chosen it here.
const KEY: &str = "GEMINI_API_KEY";
/// What is in these can make the agent, or another program, run something later.
const DELICATE: [&str; 6] = [".git", ".agents", ".gemini", ".claude", ".codex", ".vscode"];

/// Antigravity's CLI, wherever its installers leave it. Looked up every time: it may arrive while the app is open.
pub fn program() -> Option<PathBuf> {
    let local = PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default());
    let packages = fs::read_dir(local.join("Microsoft/WinGet/Packages"));
    let packages = packages.into_iter().flatten().flatten().filter(|p| {
        let name = p.file_name();
        name.to_string_lossy().starts_with("Google.AntigravityCLI_")
    });
    let path = env::var_os("PATH").unwrap_or_default();
    [local.join("agy/bin")]
        .into_iter()
        .chain(packages.map(|p| p.path()))
        // As with Claude Code: never from a relative folder.
        .chain(env::split_paths(&path))
        .filter(|d| d.is_absolute())
        .map(|d| d.join("agy.exe"))
        .find(|p| p.is_file())
}

/// Whose account it is and, when it isn't a person's Google account, the name of the other way of paying.
fn read_account(said: &str) -> Result<(String, Option<String>), Code> {
    let told = said
        .lines()
        .find_map(|l| l.trim().strip_prefix("Signed in as "));
    let (who, how) = told
        .and_then(|t| t.trim_end_matches('.').rsplit_once(" ("))
        .ok_or("unknownAccount")?;
    let how = how.trim_end_matches(')');
    let account = digest(&["gemini", how, &who.to_lowercase()]);
    let way = (how != "Google OAuth").then(|| account.clone());
    Ok((account, way))
}

/// The models of a session: each one once, with how hard it can think.
fn read_offer(session: &Value) -> Offer {
    let text = |v: &Value| v.as_str().map(str::to_owned);
    let options = session["configOptions"].as_array();
    let option = |id: &str| options?.iter().find(|o| o["id"] == id);
    let now = |id: &str| text(&option(id)?["currentValue"]);
    let all = session["models"]["availableModels"].as_array();
    let has = |id: String| all.into_iter().flatten().any(|m| m["modelId"] == *id);
    let list = |id: &str| option(id).and_then(|o| o["options"].as_array());
    let auto = list("mode").is_some_and(|m| m.iter().any(|m| m["value"] == "auto"));
    let models = list("model").into_iter().flatten().filter_map(|row| {
        let id = text(&row["value"])?;
        let efforts = EFFORTS.iter().filter(|e| has(format!("{id}-{e}")));
        let efforts: Vec<_> = efforts.map(|e| (*e).to_owned()).collect();
        Some(Model {
            name: text(&row["name"]).unwrap_or_else(|| id.clone()),
            // Behind Google's own: the ones that lead others, and other houses'.
            more: efforts.is_empty() || !id.starts_with("gemini"),
            id,
            efforts,
            auto,
            credits: false,
        })
    });
    Offer {
        models: models.collect(),
        model: now("model"),
        effort: now("thought_level"),
    }
}

/// The settings this app starts it with. Its own ways of asking let it write in the working folder without a word:
/// here it asks, and the window answers for whoever chose that. What the person forbids in theirs stays forbidden, and
/// credits they bought are never spent from here.
fn settings(theirs: &Value) -> Value {
    let rules = |kind: &str| {
        let rules = theirs["permissions"][kind].as_array();
        rules.cloned().unwrap_or_default()
    };
    let mut ask = rules("ask");
    ask.push(json!("write_file(*)"));
    let mut own = json!({
        "agentMode": "",
        "useG1Credits": false,
        "permissions": {"allow": rules("allow"), "deny": rules("deny"), "ask": ask},
    });
    if theirs["toolPermission"] == "strict" {
        own["toolPermission"] = json!("strict");
    }
    if theirs["enableTerminalSandbox"] == true {
        own["enableTerminalSandbox"] = json!(true);
    }
    own
}

/// With `.` and links undone, also for what doesn't exist yet. Nothing when it climbs.
fn real(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return None;
    }
    path.ancestors().find_map(|there| {
        let rest = path.strip_prefix(there).ok()?;
        Some(there.canonicalize().ok()?.join(rest))
    })
}

/// Whether the person has already said yes to what the agent asks: they chose that it changes files of their folders
/// without asking, or it only writes its own plans.
fn lets(mode: &str, call: &Value, folders: &[PathBuf], own: &Path) -> bool {
    let places = call["locations"].as_array();
    let places: Vec<_> = places.into_iter().flatten().collect();
    if call["kind"] != "edit" || places.is_empty() {
        return false;
    }
    let chosen = matches!(mode, "acceptEdits" | "auto");
    let inside = |path: &Path, folder: &Path| {
        let folder = folder.canonicalize().ok()?;
        path.strip_prefix(folder).ok().map(Path::to_path_buf)
    };
    let delicate = |rest: PathBuf| {
        rest.components().any(|c| {
            let name = c.as_os_str().to_string_lossy();
            DELICATE.iter().any(|d| name.eq_ignore_ascii_case(d))
        })
    };
    places.iter().all(|place| {
        let path = place["path"].as_str().and_then(|p| real(Path::new(p)));
        path.is_some_and(|path| {
            inside(&path, own).is_some()
                || chosen
                    && folders
                        .iter()
                        .any(|f| inside(&path, f).is_some_and(|rest| !delicate(rest)))
        })
    })
}

/// The person's Antigravity, as this app uses it.
pub struct Gemini {
    folder: PathBuf,
    /// Under Antigravity's own folder, which is where it takes it from: another one for this app's settings and chats.
    name: &'static str,
    known: Mutex<Option<(Instant, String, Option<String>)>>,
}

impl Gemini {
    pub fn new(folder: PathBuf, name: &'static str) -> Gemini {
        Gemini {
            folder,
            name,
            known: Mutex::default(),
        }
    }

    fn home() -> PathBuf {
        PathBuf::from(env::var_os("USERPROFILE").unwrap_or_default()).join(".gemini")
    }

    /// Where it writes its own plans.
    fn plans(&self) -> PathBuf {
        Gemini::home().join(self.name).join("brain")
    }

    fn command(&self, program: &Path) -> Command {
        let mut command = hidden(program);
        command.current_dir(&self.folder).env(KEY, "");
        command
    }

    /// The account may be another from now on.
    pub fn forget(&self) {
        *self.known.lock().unwrap() = None;
    }

    fn account(&self, cli: &Path) -> Result<(String, Option<String>), Code> {
        let mut known = self.known.lock().unwrap();
        if let Some((_, account, way)) = known.as_ref().filter(|k| k.0.elapsed() < FRESH) {
            return Ok((account.clone(), way.clone()));
        }
        *known = None;
        let mut asked = self.command(cli);
        let said = say(asked.args(["login", "--status"]), SAYS).map_err(|e| match e.kind() {
            ErrorKind::TimedOut => "startFailed" as Code,
            _ => "notInstalled",
        })?;
        if !said.status.success() {
            return Err("signedOut");
        }
        let (account, way) = read_account(&String::from_utf8_lossy(&said.stdout))?;
        *known = Some((Instant::now(), account.clone(), way.clone()));
        Ok((account, way))
    }

    fn write_settings(&self) -> std::io::Result<()> {
        let read = |file: &Path| -> Value {
            let text = fs::read_to_string(file).unwrap_or_default();
            serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default()
        };
        let own = Gemini::home().join(self.name);
        let file = own.join("settings.json");
        let wanted = settings(&read(&Gemini::home().join("antigravity-cli/settings.json")));
        if read(&file) == wanted {
            return Ok(());
        }
        fs::create_dir_all(&own)?;
        // Whole or not at all: another conversation may be starting.
        let new = own.join(format!("settings.{}.new", std::process::id()));
        fs::write(&new, wanted.to_string())?;
        fs::rename(new, file)
    }

    fn args(&self) -> Vec<OsString> {
        ["acp", "--app-data-dir", self.name].map(Into::into).into()
    }

    /// How much of the plan is used. No message is sent.
    pub fn limits(&self) -> Result<Limits, Code> {
        let cli = program().ok_or("notInstalled")?;
        let mut asked = self.command(&cli);
        let said = say(asked.args(["usage", "--json"]), SAYS);
        let said = said.map_err(|_| "startFailed" as Code)?.stdout;
        let said = serde_json::from_slice(&said).unwrap_or_default();
        Ok(limits::of_gemini(&said))
    }

    /// Opens one only for this. No message is sent.
    pub fn offer(&self) -> Result<Offer, Code> {
        let cli = program().ok_or("notInstalled")?;
        self.write_settings().map_err(|_| "startFailed" as Code)?;
        let launch = Launch {
            program: cli.into(),
            args: self.args(),
            cwd: self.folder.clone(),
            dialect: Dialect::Gemini,
            lets: None,
            check: Box::new(|_, _| Err("startFailed")),
        };
        let env = [(KEY.into(), OsString::new())];
        let agent = Conn::open(&launch, &env, |_, _| {}).map_err(|_| "notInstalled")?;
        let call = |method, params| {
            agent
                .call(method, params, LIMIT)
                .map_err(|fail| match fail {
                    Fail::Rpc { code: -32000, .. } => "signedOut" as Code,
                    _ => "startFailed",
                })
        };
        let me = json!({"name": "len-desktop", "version": env!("CARGO_PKG_VERSION")});
        call(
            "initialize",
            json!({"protocolVersion": 1, "clientCapabilities": {}, "clientInfo": me}),
        )?;
        let place = json!({"cwd": self.folder.to_string_lossy(), "mcpServers": []});
        let session = call("session/new", place)?;
        let offer = read_offer(&session);
        let _ = call("session/close", json!({"sessionId": session["sessionId"]}));
        agent.kill();
        Ok(offer)
    }
}

pub fn launch(cwd: PathBuf, gemini: Arc<Gemini>, billing: Arc<Billing>) -> Launch {
    let (own, plans) = (cwd.clone(), gemini.plans());
    Launch {
        // Where it really is, `check` says each time.
        program: "agy.exe".into(),
        args: gemini.args(),
        cwd,
        dialect: Dialect::Gemini,
        lets: Some(Arc::new(move |mode, call, folders| {
            lets(mode, call, folders, &plans)
        })),
        check: Box::new(move |_, _| {
            let cli = program().ok_or("notInstalled")?;
            let (account, way) = gemini.account(&cli)?;
            billing.allow(None, way.clone())?;
            // Without its settings it wouldn't ask: then it doesn't start.
            if fs::create_dir_all(&own).is_err() || gemini.write_settings().is_err() {
                return Err("startFailed");
            }
            Ok(Ready {
                cant: None,
                program: Some(cli.into()),
                account,
                way,
                env: vec![(KEY.into(), OsString::new())],
            })
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whose_it_is_and_who_pays() {
        let (me, way) = read_account("Signed in as Me@example.com (Google OAuth).\r\n").unwrap();
        assert_eq!(way, None);
        assert!(me.len() == 32 && !me.contains("me@"));
        let again = read_account("Signed in as me@example.com (Google OAuth).").unwrap();
        assert_eq!(again.0, me);
        let other = read_account("Signed in as me@example.com (Gemini API key).").unwrap();
        assert!(other.1.is_some() && other.0 != me);
        assert_eq!(read_account("Something else"), Err("unknownAccount"));
    }

    #[test]
    fn each_model_once_with_what_it_can_think() {
        let row = |v: &str| json!({"value": v, "name": v.to_uppercase()});
        let one = |v: &str| json!({"modelId": v});
        let offer = read_offer(&json!({
            "models": {"availableModels": [one("gemini-9-high"), one("gemini-9-low"), one("gemini-lead"), one("claude-x-low")]},
            "configOptions": [
                {"id": "model", "currentValue": "gemini-9", "options": [row("gemini-9"), row("gemini-lead"), row("claude-x")]},
                {"id": "thought_level", "currentValue": "high"},
                {"id": "mode", "options": [row("default"), row("auto")]},
            ],
        }));
        let seen: Vec<_> = offer
            .models
            .iter()
            .map(|m| (&*m.id, m.efforts.join(" "), m.more, m.auto))
            .collect();
        assert_eq!(
            seen,
            [
                ("gemini-9", "low high".into(), false, true),
                ("gemini-lead", String::new(), true, true),
                ("claude-x", "low".into(), true, true)
            ]
        );
        assert_eq!(offer.model.as_deref(), Some("gemini-9"));
        assert_eq!(offer.effort.as_deref(), Some("high"));
    }

    #[test]
    fn it_always_asks_before_writing_and_keeps_what_the_person_forbids() {
        let bare = settings(&Value::Null);
        assert_eq!(bare["permissions"]["ask"], json!(["write_file(*)"]));
        assert_eq!(bare["useG1Credits"], false);
        let own = settings(&json!({
            "toolPermission": "always-proceed", "useG1Credits": true, "agentMode": "auto", "apiKey": "x",
            "permissions": {"deny": ["command(rm)"], "ask": ["mcp(a/b)"], "allow": ["command(git)"]},
        }));
        assert_eq!(own["permissions"]["deny"], json!(["command(rm)"]));
        assert_eq!(
            own["permissions"]["ask"],
            json!(["mcp(a/b)", "write_file(*)"])
        );
        assert!(own.get("toolPermission").is_none() && own.get("apiKey").is_none());
        assert_eq!(own["useG1Credits"], false);
        assert_eq!(
            settings(&json!({"toolPermission": "strict"}))["toolPermission"],
            "strict"
        );
    }

    #[test]
    fn only_files_of_the_persons_folders_go_without_asking() {
        let base = env::temp_dir().join(format!("len-lets-{}", std::process::id()));
        let (work, own) = (base.join("work"), base.join("own"));
        fs::create_dir_all(work.join("src")).unwrap();
        fs::create_dir_all(&own).unwrap();
        let folders = [work.clone()];
        let edit = |paths: &[PathBuf]| {
            let places: Vec<_> = paths.iter().map(|p| json!({"path": p})).collect();
            json!({"kind": "edit", "locations": places})
        };
        let may = |mode: &str, paths: &[PathBuf]| lets(mode, &edit(paths), &folders, &own);
        assert!(may("acceptEdits", &[work.join("src/new/a.txt")]));
        assert!(may("auto", &[work.join("a.txt")]));
        assert!(may("default", &[own.join("plan.md")]));
        for (mode, paths) in [
            ("default", vec![work.join("a.txt")]),
            ("plan", vec![work.join("a.txt")]),
            ("acceptEdits", vec![base.join("a.txt")]),
            ("acceptEdits", vec![base.join("work2/a.txt")]),
            ("acceptEdits", vec![work.join("../a.txt")]),
            ("acceptEdits", vec![work.join(".git/hooks/pre-commit")]),
            ("acceptEdits", vec![work.join(".Agents/hooks.json")]),
            ("acceptEdits", vec![work.join("a.txt"), base.join("a.txt")]),
            ("acceptEdits", vec!["a.txt".into()]),
            ("acceptEdits", vec![]),
        ] {
            assert!(!may(mode, &paths), "{mode} {paths:?}");
        }
        let command = json!({"kind": "execute", "locations": [{"path": work.join("a.txt")}]});
        assert!(!lets("acceptEdits", &command, &folders, &own));
        fs::remove_dir_all(&base).unwrap();
    }
}
