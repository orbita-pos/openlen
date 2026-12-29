//! How OpenCode is started here: its own program, unchanged, in the version this app made ready, with the person's own
//! account of OpenCode. It speaks ACP by itself. It never sees the OpenCode the person may have, nor takes anything from it.
//! Its keys stay in its own folder: nothing of them passes through here.

use crate::{
    acp::{Code, Launch, Ready},
    billing::digest,
    dialect::Dialect,
    gemini::lets,
    models::{Model, Offer},
    opencode_server::Server,
    opencode_setup::Package,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Url;

/// Whether anybody can work with it here: not until it has been tried with a real account. What was said with it is still
/// read. The window says the same in `board.ts`.
pub const OFFERED: bool = false;
/// The provider of its plan, and the one that is charged to the person's balance. No other is let.
const PLAN: &str = "opencode-go";
const HOUSE: &str = "opencode";
const ACCOUNT: &str = "/api/integration/opencode";
/// How long the person has to finish in the browser: what its codes last.
const LIMIT: Duration = Duration::from_secs(10 * 60);
const PAUSE: Duration = Duration::from_millis(500);

/// What the projects say to agents, from the outside in: with their own configuration shut out, it is told by name. Links
/// aren't followed: a folder could point one at something of the person's.
fn instructions(folder: &Path) -> Vec<PathBuf> {
    let root = folder.ancestors().find(|f| f.join(".git").exists());
    let root = root.unwrap_or(folder);
    let own = |f: &Path| {
        let files = ["AGENTS.md", "CLAUDE.md"].map(|name| f.join(name));
        let plain = |file: &PathBuf| file.symlink_metadata().is_ok_and(|m| m.is_file());
        files.into_iter().find(plain)
    };
    let within = folder.ancestors().take_while(|f| f.starts_with(root));
    let mut all: Vec<_> = within.filter_map(own).collect();
    all.reverse();
    all
}

/// Its own ways let everything through: here it asks for all but looking inside the conversation's folder. Searching in
/// the files asks too: it names what is searched for and not where, so a `.env` couldn't be told apart. The skills are
/// the person's own, whose names it would send with each message, and a subagent could take a model nobody accepted. No model
/// is named: each conversation says its own, and what is summed up of it goes to that one.
pub fn config(folder: &Path) -> Value {
    let rule = |action: &str, resource: &str, effect: &str| json!({"action": action, "resource": resource, "effect": effect});
    json!({
        // The window names the conversations: no other model sees what is written.
        "agents": {"title": {"disabled": true}},
        "policies": [
            rule("provider.use", "*", "deny"),
            rule("provider.use", HOUSE, "allow"),
            rule("provider.use", PLAN, "allow"),
        ],
        "permissions": [
            rule("*", "*", "ask"),
            rule("read", "*", "allow"),
            rule("glob", "*", "allow"),
            rule("read", "*.env", "ask"),
            rule("read", "*.env.*", "ask"),
            rule("external_directory", "*", "ask"),
            rule("skill", "*", "deny"),
            rule("subagent", "*", "deny"),
            // Its way of using a server's tools from code it writes. Without it they come one by one, by their names.
            rule("execute", "*", "deny"),
            // It only writes its own list of things to do.
            rule("todowrite", "*", "allow"),
            // It asks the person: that isn't asked for first.
            rule("question", "*", "allow"),
        ],
        "instructions": instructions(folder),
        // They run later by themselves, even commands, with nobody there.
        "automations": false,
        "share": "disabled",
        "update": "disable",
        "snapshots": false,
    })
}

/// What its program said the last time: who is signed in, and what they can use.
#[derive(Clone, Default)]
struct Seen {
    /// The sign-in's own name: another one is another account, for all that is known here.
    account: Option<String>,
    models: Vec<Model>,
    /// Whether the window has it already: asked again, it wants to know how it is now.
    told: bool,
}

/// The ones of the plan first, and then those charged to the balance. The free ones aren't for an app to offer, and one
/// that doesn't say what it costs isn't shown.
fn read_models(said: &Value) -> Vec<Model> {
    let rows = said["data"].as_array().into_iter().flatten();
    let mut models: Vec<_> = rows
        .filter(|row| row["enabled"] == true)
        .filter_map(|row| {
            let (of, id) = (row["providerID"].as_str()?, row["id"].as_str()?);
            let paid = |cost: &Value| {
                let price = |of: &str| cost[of].as_f64().unwrap_or_default() > 0.0;
                price("input") || price("output")
            };
            let balance = match of {
                PLAN => false,
                HOUSE if row["cost"].as_array()?.iter().any(paid) => true,
                _ => return None,
            };
            Some(Model {
                id: format!("{of}/{id}"),
                name: row["name"].as_str().unwrap_or(id).to_owned(),
                efforts: vec![],
                more: balance,
                auto: false,
                credits: balance,
            })
        })
        .collect();
    models.sort_by(|a, b| (a.more, &a.name).cmp(&(b.more, &b.name)));
    models
}

/// The sign-ins it keeps, and whether one of them still serves.
fn read_accounts(said: &Value) -> (Vec<String>, Option<String>) {
    let all = said["data"]["connections"].as_array().into_iter().flatten();
    let kept: Vec<_> = all.filter(|c| c["type"] == "credential").collect();
    let id = |c: &&Value| c["id"].as_str().map(str::to_owned);
    let good = kept.iter().find(|c| c["status"].is_null()).and_then(id);
    (kept.iter().filter_map(id).collect(), good)
}

/// The page where the person says yes and the code it has to show them, only if it is the house's own.
fn read_link(attempt: &Value) -> Option<(Url, String)> {
    let url = Url::parse(attempt["url"].as_str()?).ok()?;
    let its = url.scheme() == "https"
        && url.host_str() == Some("opencode.ai")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path().starts_with("/console/");
    let code = url.query_pairs().find(|(k, _)| k == "user_code")?.1;
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    let good = its && (4..=16).contains(&code.len()) && code.chars().all(plain);
    let code = code.into_owned();
    good.then_some((url, code))
}

/// The person's yes to spending their balance: with those models, and in that account.
#[derive(Default, Serialize, Deserialize)]
struct Accepted {
    account: Option<String>,
    models: Vec<String>,
}

type Begin = (Vec<OsString>, Vec<(OsString, OsString)>);

/// OpenCode as this app keeps it, all in one folder of the app's.
pub struct OpenCode {
    home: PathBuf,
    package: Package,
    /// Only for the tests: in the place of the one made ready.
    fake: Option<(PathBuf, Vec<OsString>)>,
    /// Asked once: it is the same until somebody signs in or out here.
    seen: Mutex<Option<Seen>>,
    accepted: Mutex<Accepted>,
    /// Which sign-in it is: cancelled or replaced, it is another.
    turn: AtomicU64,
    /// Where the person finishes the one that is open.
    link: Mutex<Option<Url>>,
}

impl OpenCode {
    pub fn new(home: PathBuf) -> OpenCode {
        let accepted = fs::read(home.join("balance.json")).ok();
        let accepted = accepted.and_then(|a| serde_json::from_slice(&a).ok());
        OpenCode {
            home,
            package: Package::pinned(),
            fake: None,
            seen: Mutex::default(),
            accepted: Mutex::new(accepted.unwrap_or_default()),
            turn: AtomicU64::default(),
            link: Mutex::default(),
        }
    }

    pub fn of(home: PathBuf, program: PathBuf, args: Vec<OsString>) -> OpenCode {
        OpenCode {
            fake: Some((program, args)),
            ..OpenCode::new(home)
        }
    }

    /// The one made ready here, whole: never another that may be on this computer.
    pub fn program(&self) -> Result<PathBuf, Code> {
        if let Some((program, _)) = &self.fake {
            return Ok(program.clone());
        }
        if !OFFERED {
            return Err("notOffered");
        }
        self.package.program(&self.home).ok_or("notInstalled")
    }

    /// The only place that says how it is started. All of it goes together: without any of these it would run what a
    /// folder brings, send what is the person's own, or do things without asking.
    fn begin(&self, folder: &Path) -> Begin {
        let args = self.fake.as_ref().map_or(vec![], |(_, args)| args.clone());
        let own = |name: &str| self.home.join("own").join(name).into();
        let env = vec![
            ("XDG_DATA_HOME".into(), own("data")),
            ("XDG_CONFIG_HOME".into(), own("config")),
            ("XDG_CACHE_HOME".into(), own("cache")),
            ("XDG_STATE_HOME".into(), own("state")),
            ("OPENCODE_DISABLE_PROJECT_CONFIG".into(), "1".into()),
            ("OPENCODE_DISABLE_CLAUDE_CODE".into(), "1".into()),
            ("OPENCODE_DISABLE_FREE_MODELS".into(), "1".into()),
            (
                "OPENCODE_CONFIG_CONTENT".into(),
                config(folder).to_string().into(),
            ),
        ];
        (args, env)
    }

    fn server(&self) -> Result<Server, Code> {
        let program = self.program()?;
        fs::create_dir_all(&self.home).map_err(|_| "startFailed" as Code)?;
        let (args, env) = self.begin(&self.home);
        Server::open(&program, &args, env, &self.home)
    }

    fn look(&self, server: &Server) -> Result<Seen, Code> {
        let (_, account) = read_accounts(&server.call("GET", ACCOUNT, None)?);
        let models = match account {
            Some(_) => read_models(&server.call("GET", "/api/model", None)?),
            None => vec![],
        };
        Ok(Seen {
            account,
            models,
            told: false,
        })
    }

    /// What was seen, or a look now. Whoever comes meanwhile waits for the same one.
    fn seen(&self, again: bool) -> Result<Seen, Code> {
        let program = self.program();
        let mut seen = self.seen.lock().unwrap();
        // Without the program there is nobody to ask, whatever was seen before.
        program?;
        match &*seen {
            Some(seen) if !again => Ok(seen.clone()),
            _ => {
                *seen = None;
                let now = self.look(&self.server()?)?;
                *seen = Some(now.clone());
                Ok(now)
            }
        }
    }

    /// Whether there is somebody signed in.
    fn ready(&self) -> Result<(), Code> {
        self.seen(false)?.account.map(drop).ok_or("signedOut")
    }

    /// The model a message goes with. One that spends the person's balance waits for their yes.
    pub fn serves(&self, model: Option<&str>) -> Result<String, Code> {
        let seen = self.seen(false)?;
        let Some(account) = &seen.account else {
            return Err("signedOut");
        };
        let mut all = seen.models.iter();
        let model = match model {
            Some(id) => all.find(|m| m.id == id).ok_or("choiceRefused")?,
            None => all.find(|m| !m.more).ok_or("choiceRefused")?,
        };
        let accepted = self.accepted.lock().unwrap();
        let yes = accepted.account.as_ref() == Some(account) && accepted.models.contains(&model.id);
        let good = !model.more || yes;
        good.then(|| model.id.clone()).ok_or("usesBalance")
    }

    /// The person's yes to that one, from now on and in this account.
    pub fn accept(&self, model: &str) -> Result<(), Code> {
        let seen = self.seen(false)?;
        if seen.account.is_none() || !seen.models.iter().any(|m| m.id == model) {
            return Err("choiceRefused");
        }
        let mut accepted = self.accepted.lock().unwrap();
        if accepted.account != seen.account {
            *accepted = Accepted {
                account: seen.account,
                models: vec![],
            };
        }
        if !accepted.models.iter().any(|a| a == model) {
            accepted.models.push(model.to_owned());
        }
        // Not kept, it is asked again another day.
        let _ = fs::write(self.home.join("balance.json"), json!(*accepted).to_string());
        Ok(())
    }

    /// What the person's account can use now. No message is sent.
    pub fn offer(&self) -> Result<Offer, Code> {
        let told = self.seen.lock().unwrap().as_ref().is_some_and(|s| s.told);
        let seen = self.seen(told)?;
        if let Some(seen) = &mut *self.seen.lock().unwrap() {
            seen.told = true;
        }
        seen.account.ok_or("signedOut")?;
        let first = seen.models.iter().find(|m| !m.more);
        Ok(Offer {
            model: first.map(|m| m.id.clone()),
            models: seen.models,
            effort: None,
        })
    }

    /// A sign-in begins, and any other is over. What is cancelled from here on is this one.
    pub fn begins(&self) -> u64 {
        self.turn.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Signs the person in, in their browser. `hears` the code that the page there has to show them; `opens` that page.
    /// Comes back when they finish, or somebody cancels.
    pub fn connect(
        &self,
        turn: u64,
        hears: impl Fn(&str),
        opens: impl Fn(&Url),
    ) -> Result<(), Code> {
        let gone = || self.turn.load(Ordering::SeqCst) != turn;
        if gone() {
            return Err("cancelled");
        }
        let server = self.server()?;
        let (before, _) = read_accounts(&server.call("GET", ACCOUNT, None)?);
        if gone() {
            return Err("cancelled");
        }
        let path = format!("{ACCOUNT}/connect/oauth");
        let asked = server.call("POST", &path, Some(json!({"methodID": "device"})));
        let attempt = asked.map_err(|_| "signInFailed" as Code)?["data"].take();
        let id = attempt["attemptID"].as_str().ok_or("signInFailed")?;
        let its = format!("{path}/{id}");
        let (url, code) = read_link(&attempt).ok_or("signInFailed")?;
        {
            let mut link = self.link.lock().unwrap();
            if gone() {
                return Err("cancelled");
            }
            *link = Some(url.clone());
        }
        hears(&code);
        opens(&url);
        let until = Instant::now() + LIMIT;
        let end = loop {
            if gone() {
                break Err("cancelled");
            }
            let said = server.call("GET", &its, None);
            match said.as_ref().map(|s| s["data"]["status"].as_str()) {
                Ok(Some("pending")) if Instant::now() < until => std::thread::sleep(PAUSE),
                Ok(Some("complete")) => break Ok(()),
                _ => break Err("signInFailed"),
            }
        };
        if !gone() {
            *self.link.lock().unwrap() = None;
        }
        if end.is_err() {
            let _ = server.call("DELETE", &its, None);
            return end;
        }
        // One account at a time: the one before goes.
        for old in &before {
            let _ = server.call("DELETE", &format!("/api/credential/{old}"), None);
        }
        drop(server);
        self.seen(true)?.account.map(drop).ok_or("signInFailed")
    }

    pub fn cancel(&self) {
        let mut link = self.link.lock().unwrap();
        self.turn.fetch_add(1, Ordering::SeqCst);
        *link = None;
    }

    /// The page of the sign-in that is open, for whoever closed it.
    pub fn reopen(&self, opens: impl Fn(&Url)) -> Result<(), Code> {
        let link = self.link.lock().unwrap().clone();
        opens(&link.ok_or("stale")?);
        Ok(())
    }

    /// Signs the person out here. Their yes to spending goes with it.
    pub fn disconnect(&self) -> Result<(), Code> {
        self.cancel();
        let server = self.server()?;
        let mut seen = self.seen.lock().unwrap();
        *seen = None;
        for id in read_accounts(&server.call("GET", ACCOUNT, None)?).0 {
            server.call("DELETE", &format!("/api/credential/{id}"), None)?;
        }
        *self.accepted.lock().unwrap() = Accepted::default();
        let _ = fs::remove_file(self.home.join("balance.json"));
        *seen = Some(Seen::default());
        Ok(())
    }
}

/// A key there, or its own settings, would change what it may do and who pays.
pub fn clears(name: &str) -> bool {
    name.starts_with("OPENCODE_")
}

/// Whose its conversations are: this computer's, whoever is signed in.
pub fn whose() -> String {
    digest(&["opencode", "here"])
}

fn launch_of(program: OsString, cwd: PathBuf) -> Launch {
    Launch {
        program,
        args: vec![],
        cwd,
        dialect: Dialect::OpenCode,
        check: Box::new(|_, _| Err("startFailed")),
        lets: None,
        clears: Some(clears),
        serves: None,
        calls: None,
    }
}

pub fn launch(cwd: PathBuf, opencode: Arc<OpenCode>) -> Launch {
    let (own, its) = (cwd.clone(), opencode.clone());
    Launch {
        serves: Some(Arc::new(move |model| its.serves(model))),
        // It has no plans of its own to write: only the conversation's folders.
        lets: Some(Arc::new(|mode, call, folders, _| {
            lets(mode, call, folders, Path::new(""))
        })),
        check: Box::new(move |folder, _| {
            // Without any of them nothing is sent, but what was said is still read.
            let program = opencode.program();
            let cant = opencode.ready().err();
            if fs::create_dir_all(&own).is_err() {
                return Err("startFailed");
            }
            let (mut args, env) = opencode.begin(folder);
            args.push("acp".into());
            Ok(Ready {
                cant,
                program: program.ok().map(Into::into),
                args,
                account: whose(),
                way: None,
                env,
            })
        }),
        ..launch_of("opencode.exe".into(), cwd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_is_known_to_be_paid_is_shown() {
        let row = |of: &str, id: &str, cost: Value| json!({"providerID": of, "id": id, "name": id, "enabled": true, "cost": cost});
        let price = |input: f64, output: f64| json!([{"input": input, "output": output}]);
        let mut off = row(HOUSE, "off", price(1.0, 2.0));
        off["enabled"] = json!(false);
        let said = json!({"data": [
            row(HOUSE, "paid", price(1.0, 2.0)),
            row(HOUSE, "only-out", price(0.0, 2.0)),
            row(HOUSE, "big-pickle", price(0.0, 0.0)),
            row(HOUSE, "says-nothing", json!([])),
            row(HOUSE, "says-less", Value::Null),
            row("anthropic", "claude", price(1.0, 2.0)),
            off,
            row(PLAN, "glm", price(0.0, 0.0)),
        ]});
        let seen: Vec<_> = read_models(&said)
            .into_iter()
            .map(|m| (m.id, m.credits))
            .collect();
        let of = |id: &str, balance| (id.to_owned(), balance);
        assert_eq!(
            seen,
            [
                of("opencode-go/glm", false),
                of("opencode/only-out", true),
                of("opencode/paid", true)
            ]
        );
        assert_eq!(read_models(&json!({})), []);
    }

    #[test]
    fn only_the_houses_own_page_is_opened() {
        let read = |url: &str| read_link(&json!({"url": url})).map(|(_, code)| code);
        let good = "https://opencode.ai/console/device?user_code=ABCD-1234&client_id=opencode-cli";
        assert_eq!(read(good).as_deref(), Some("ABCD-1234"));
        for bad in [
            "http://opencode.ai/console/device?user_code=ABCD-1234",
            "https://opencode.ai.example.com/console/device?user_code=ABCD-1234",
            "https://opencode.ai@example.com/console/device?user_code=ABCD-1234",
            "https://me@opencode.ai/console/device?user_code=ABCD-1234",
            "https://opencode.ai:8443/console/device?user_code=ABCD-1234",
            "https://opencode.ai/other?user_code=ABCD-1234",
            "https://opencode.ai/console/device?user_code=%3Cb%3EABCD",
            "https://opencode.ai/console/device",
            "file:///c:/windows/system32/calc.exe",
        ] {
            assert_eq!(read(bad), None, "{bad}");
        }
    }

    #[test]
    fn one_to_sign_in_again_doesnt_serve() {
        let one =
            |id: &str, status: Value| json!({"type": "credential", "id": id, "status": status});
        let lapsed = one("a", json!({"status": "needs_auth", "message": "x"}));
        let read = |all: Value| read_accounts(&json!({"data": {"connections": all}}));
        assert_eq!(read(json!([lapsed])), (vec!["a".into()], None));
        assert_eq!(
            read(json!([lapsed, one("b", Value::Null)])).1.as_deref(),
            Some("b")
        );
        // A key of the person's own isn't an account of this app's.
        assert_eq!(read(json!([{"type": "env", "name": "K"}])), (vec![], None));
    }

    #[test]
    #[cfg(windows)]
    fn a_link_isnt_what_the_project_says() {
        let dir = std::env::temp_dir().join(format!("len-links-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("mine.txt"), "x").unwrap();
        // Windows only lets some make them.
        let link = std::os::windows::fs::symlink_file(dir.join("mine.txt"), dir.join("AGENTS.md"));
        println!("linked: {}", link.is_ok());
        assert_eq!(instructions(&dir), Vec::<PathBuf>::new());
        fs::remove_dir_all(&dir).unwrap();
    }
}
