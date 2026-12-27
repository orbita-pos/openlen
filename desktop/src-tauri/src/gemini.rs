//! How Gemini is started here: Google's own Antigravity CLI, unchanged, with the person's Google account. It speaks
//! ACP by itself. Its credentials are never read; only its own command says whose account it is.

use crate::{
    acp::{hidden, say, say_all, Code, Conn, Fail, Launch, Ready},
    billing::{digest, Billing},
    dialect::Dialect,
    limits::{self, Limits},
    models::{Model, Offer},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    ffi::OsString,
    fs,
    io::ErrorKind,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};

const LIMIT: Duration = Duration::from_secs(30);
/// Its short questions take two to four seconds. Without an answer nothing waits for them any longer.
const SAYS: Duration = Duration::from_secs(15);
/// Asking whose account it is takes two seconds: not before every message.
const FRESH: Duration = Duration::from_secs(5 * 60);
const EFFORTS: [&str; 6] = ["none", "low", "medium", "high", "xhigh", "max"];
/// A key in the environment would pay apart from the person's plan, without anybody having chosen it here.
const KEY: &str = "GEMINI_API_KEY";
/// Where Antigravity keeps an account and everything of it.
const FOLDER: &str = "--gemini_dir";
/// What makes it keep the sign-in there too, and not in Windows' store, which is the usual account's.
const IN_FILE: &str = "AGY_CLI_FORCE_FILE_TOKEN_STORAGE";
/// Within that folder.
const OWN: &str = "antigravity-cli";
/// How the names of the files with the sign-in begin.
const TOKEN: &str = "antigravity-oauth-token";
const CHAT: [&str; 1] = ["acp"];
/// What is in these can make the agent, or another program, run something later.
const DELICATE: [&str; 9] = [
    ".git",
    ".agents",
    ".gemini",
    ".claude",
    ".codex",
    ".vscode",
    ".opencode",
    "opencode.json",
    "opencode.jsonc",
];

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
/// credits they bought are never spent from here. An added account takes from the usual one only what makes it ask or
/// forbids.
fn settings(theirs: &Value, added: bool) -> Value {
    let rules = |kind: &str| {
        let rules = theirs["permissions"][kind].as_array();
        rules.cloned().unwrap_or_default()
    };
    let mut ask = rules("ask");
    ask.push(json!("write_file(*)"));
    let mut own = json!({
        "agentMode": "",
        "useG1Credits": false,
        "permissions": {"allow": if added { vec![] } else { rules("allow") }, "deny": rules("deny"), "ask": ask},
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
pub(crate) fn lets(mode: &str, call: &Value, folders: &[PathBuf], own: &Path) -> bool {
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

/// When what decides an account last changed: the program and, in a folder of its own, its sign-in. Only that: what they
/// hold is Antigravity's.
type Stamp = Vec<Option<SystemTime>>;
type Whose = (String, Option<String>);
type Remembered = Arc<Mutex<Option<(Instant, Stamp, Whose)>>>;
/// The arguments and the environment.
type Begin = (Vec<OsString>, Vec<(OsString, OsString)>);

/// The person's Antigravity, as this app uses it. Every question is for the account in that folder; without one, the
/// usual.
pub struct Gemini {
    folder: PathBuf,
    /// Antigravity's own, the person's.
    usual: PathBuf,
    /// Under that one, which is where it takes it from: another one for this app's settings and chats.
    name: &'static str,
    /// Only for the tests: in the place of the one on this computer.
    fake: Option<(PathBuf, Vec<OsString>)>,
    known: Mutex<HashMap<Option<PathBuf>, Remembered>>,
}

impl Gemini {
    pub fn new(folder: PathBuf, name: &'static str) -> Gemini {
        let person = PathBuf::from(env::var_os("USERPROFILE").unwrap_or_default());
        Gemini {
            folder,
            usual: person.join(".gemini"),
            name,
            fake: None,
            known: Mutex::default(),
        }
    }

    pub fn of(
        folder: PathBuf,
        usual: PathBuf,
        name: &'static str,
        program: PathBuf,
        args: Vec<OsString>,
    ) -> Gemini {
        Gemini {
            usual,
            fake: Some((program, args)),
            ..Gemini::new(folder, name)
        }
    }

    fn cli(&self) -> Result<PathBuf, Code> {
        let fake = self.fake.as_ref().map(|(program, _)| program.clone());
        fake.or_else(program).ok_or("notInstalled")
    }

    /// Where it keeps that account's settings and chats.
    fn own(&self, home: Option<&Path>) -> PathBuf {
        home.map_or_else(|| self.usual.join(self.name), |h| h.join(OWN))
    }

    /// The only place that says how it is started. The folder and the order to keep the sign-in in it go together:
    /// without the order, it would answer for the usual account and say nothing.
    fn begin(&self, home: Option<&Path>, what: &[&str]) -> Begin {
        let mut args = self.fake.as_ref().map_or(vec![], |(_, args)| args.clone());
        let mut env = vec![(KEY.into(), OsString::new())];
        let chat = what == CHAT;
        let what = what.iter().map(OsString::from);
        match home {
            Some(home) => {
                env.push((IN_FILE.into(), "1".into()));
                let folder = [FOLDER.into(), home.into()];
                // Its other commands only take it in front.
                if chat {
                    args.extend(what.chain(folder));
                } else {
                    args.extend(folder.into_iter().chain(what));
                }
            }
            None => {
                args.extend(what);
                if chat {
                    args.extend(["--app-data-dir".into(), self.name.into()]);
                }
            }
        }
        (args, env)
    }

    fn command(&self, home: Option<&Path>, what: &[&str]) -> Result<Command, Code> {
        let (args, env) = self.begin(home, what);
        let mut command = hidden(self.cli()?);
        command.args(args).envs(env).current_dir(&self.folder);
        Ok(command)
    }

    /// The account may be another from now on.
    pub fn forget(&self) {
        self.known.lock().unwrap().remove(&None);
    }

    /// Asks whether somebody is signed in there.
    pub fn status_of(&self, home: Option<&Path>) -> Result<Command, Code> {
        self.command(home, &["login", "--status"])
    }

    fn status(&self, home: Option<&Path>) -> Result<String, Code> {
        let said = say(&mut self.status_of(home)?, SAYS);
        let said = said.map_err(|e| match e.kind() {
            ErrorKind::TimedOut => "startFailed" as Code,
            _ => "notInstalled",
        })?;
        let there = said.status.success();
        let said = || String::from_utf8_lossy(&said.stdout).into_owned();
        there.then(said).ok_or("signedOut")
    }

    /// Whether it still keeps each folder's sign-in apart: in an empty one there is nobody. The order that does it isn't
    /// documented, and an update could drop it.
    fn apart(&self, home: &Path) -> Result<(), Code> {
        let empty = home.join("empty");
        fs::create_dir_all(&empty).map_err(|_| "startFailed" as Code)?;
        let said = say_all(&mut self.status_of(Some(&empty))?, SAYS);
        let said = said.map_err(|_| "startFailed" as Code)?;
        // Only its own words say that there is nobody: it ends the same way when it couldn't look.
        let nobody = String::from_utf8_lossy(&said.stderr).contains("not signed in");
        match said.status.success() {
            true => Err("notApart"),
            false => nobody.then_some(()).ok_or("startFailed"),
        }
    }

    fn account(&self, home: Option<&Path>) -> Result<Whose, Code> {
        if home.is_some_and(|h| !is_in(h)) {
            return Err("signedOut");
        }
        let changed = |file: PathBuf| file.metadata().ok()?.modified().ok();
        let files = home.into_iter().flat_map(tokens);
        let stamp: Stamp = files.chain([self.cli()?]).map(changed).collect();
        let its = self
            .known
            .lock()
            .unwrap()
            .entry(home.map(Path::to_owned))
            .or_default()
            .clone();
        // Of its own: the others can be asked meanwhile.
        let mut known = its.lock().unwrap();
        let still = |k: &&(Instant, Stamp, Whose)| k.0.elapsed() < FRESH && k.1 == stamp;
        if let Some((_, _, whose)) = known.as_ref().filter(still) {
            return Ok(whose.clone());
        }
        *known = None;
        let (apart, said) = std::thread::scope(|s| {
            let apart = s.spawn(|| home.map_or(Ok(()), |h| self.apart(h)));
            let said = self.status(home);
            (apart.join().unwrap_or(Err("startFailed")), said)
        });
        apart?;
        let whose = read_account(&said?)?;
        *known = Some((Instant::now(), stamp, whose.clone()));
        Ok(whose)
    }

    /// Signing in to it, once it is sure that the usual one won't be written over.
    pub fn sign_in(&self, home: Option<&Path>) -> Result<Command, Code> {
        if let Some(home) = home {
            self.apart(home)?;
        }
        self.command(home, &["login"])
    }

    /// Whose the account of that folder is, once somebody has signed in there. Only a person's Google account serves.
    pub fn whose(&self, home: &Path) -> Result<String, Code> {
        if !is_in(home) {
            return Err("notApart");
        }
        let (account, way) = self.account(Some(home))?;
        way.is_none().then_some(account).ok_or("apiAccount")
    }

    /// Its own command isn't used: nothing says that it leaves the usual account alone. Its files go unread.
    pub fn sign_out(&self, home: &Path) -> Result<(), Code> {
        let Ok(files) = fs::read_dir(home.join(OWN)) else {
            // Nobody has been there.
            return Ok(());
        };
        let its = |f: &fs::DirEntry| f.file_name().to_string_lossy().starts_with(TOKEN);
        let mut its = files.flatten().filter(its);
        let gone = its.all(|f| fs::remove_file(f.path()).is_ok());
        (gone && !is_in(home)).then_some(()).ok_or("signOutFailed")
    }

    fn write_settings(&self, home: Option<&Path>) -> std::io::Result<()> {
        let read = |file: &Path| -> Value {
            let text = fs::read_to_string(file).unwrap_or_default();
            serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default()
        };
        let own = self.own(home);
        let file = own.join("settings.json");
        let wanted = read(&self.usual.join(OWN).join("settings.json"));
        let wanted = settings(&wanted, home.is_some());
        if read(&file) == wanted {
            return Ok(());
        }
        fs::create_dir_all(&own)?;
        // Whole or not at all: another conversation may be starting.
        let new = own.join(format!("settings.{}.new", std::process::id()));
        fs::write(&new, wanted.to_string())?;
        fs::rename(new, file)
    }

    /// How much of the plan is used. No message is sent.
    pub fn limits(&self, home: Option<&Path>) -> Result<Limits, Code> {
        if home.is_some() {
            self.account(home)?;
        }
        let said = say(&mut self.command(home, &["usage", "--json"])?, SAYS);
        let said = said.map_err(|_| "startFailed" as Code)?.stdout;
        let said = serde_json::from_slice(&said).unwrap_or_default();
        let limits = limits::of_gemini(&said);
        // Without figures it isn't known, which isn't the same as none spent.
        let some = !limits.limits.is_empty();
        some.then_some(limits).ok_or("startFailed")
    }

    /// Opens one only for this. No message is sent.
    pub fn offer(&self, home: Option<&Path>) -> Result<Offer, Code> {
        if home.is_some() {
            self.account(home)?;
        }
        let program = self.cli()?;
        self.write_settings(home)
            .map_err(|_| "startFailed" as Code)?;
        let (args, env) = self.begin(home, &CHAT);
        let launch = Launch {
            program: program.into(),
            args,
            cwd: self.folder.clone(),
            dialect: Dialect::Gemini,
            lets: None,
            clears: None,
            serves: None,
            calls: None,
            check: Box::new(|_, _| Err("startFailed")),
        };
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

/// Where the sign-in of that folder may be.
fn tokens(home: &Path) -> [PathBuf; 2] {
    let own = home.join(OWN);
    [own.join(TOKEN), own.join(format!("{TOKEN}-unified"))]
}
fn is_in(home: &Path) -> bool {
    tokens(home).iter().any(|t| t.exists())
}

pub fn launch(cwd: PathBuf, gemini: Arc<Gemini>, billing: Arc<Billing>) -> Launch {
    let (own, its) = (cwd.clone(), gemini.clone());
    Launch {
        // Where it really is, and what it is started with, `check` says each time.
        program: "agy.exe".into(),
        args: vec![],
        cwd,
        dialect: Dialect::Gemini,
        clears: None,
        serves: None,
        calls: None,
        lets: Some(Arc::new(move |mode, call, folders, home| {
            // Where it writes its own plans.
            lets(mode, call, folders, &its.own(home).join("brain"))
        })),
        check: Box::new(move |_, home| {
            let cli = gemini.cli()?;
            let (account, way) = gemini.account(home)?;
            billing.allow(home, way.clone())?;
            // Without its settings it wouldn't ask: then it doesn't start.
            if fs::create_dir_all(&own).is_err() || gemini.write_settings(home).is_err() {
                return Err("startFailed");
            }
            let (args, env) = gemini.begin(home, &CHAT);
            Ok(Ready {
                cant: None,
                program: Some(cli.into()),
                args,
                account,
                way,
                env,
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
        let bare = settings(&Value::Null, false);
        assert_eq!(bare["permissions"]["ask"], json!(["write_file(*)"]));
        assert_eq!(bare["useG1Credits"], false);
        let own = settings(
            &json!({
                "toolPermission": "always-proceed", "useG1Credits": true, "agentMode": "auto", "apiKey": "x",
                "permissions": {"deny": ["command(rm)"], "ask": ["mcp(a/b)"], "allow": ["command(git)"]},
            }),
            false,
        );
        assert_eq!(own["permissions"]["deny"], json!(["command(rm)"]));
        assert_eq!(
            own["permissions"]["ask"],
            json!(["mcp(a/b)", "write_file(*)"])
        );
        assert!(own.get("toolPermission").is_none() && own.get("apiKey").is_none());
        assert_eq!(own["useG1Credits"], false);
        assert_eq!(
            settings(&json!({"toolPermission": "strict"}), false)["toolPermission"],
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
            ("acceptEdits", vec![work.join(".opencode/plugins/a.js")]),
            ("acceptEdits", vec![work.join("opencode.json")]),
            ("acceptEdits", vec![work.join("opencode.jsonc")]),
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
