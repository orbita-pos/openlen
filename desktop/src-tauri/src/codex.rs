//! How the person's own Codex is started here, with their ChatGPT account: the one of the ChatGPT app, or Codex's CLI.
//! Its own server says whose account it is and which models there are; its credentials are never read.

use crate::{
    acp::{hidden, say, Code, Conn, Fail, Launch, Ready},
    billing::{digest, Billing},
    claude::Parts,
    dialect::Dialect,
    limits::{self, Limits},
    models::{Model, Offer},
    openlen,
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env,
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};

const LIMIT: Duration = Duration::from_secs(30);
/// Where Codex keeps an account and everything of it.
const FOLDER: &str = "CODEX_HOME";
/// Windows' isolation, the best first. Without one, Codex's commands write wherever the person can. Neither asks for an
/// administrator nor makes users of the computer, as `elevated` does.
const ISOLATED: [&str; 2] = ["mxc", "unelevated"];
/// An account's sign-ins stay in its folder: Windows' own store is everybody's.
const OWN: &str = "cli_auth_credentials_store = \"file\"\nmcp_oauth_credentials_store = \"file\"\n";

/// Every `codex.exe` in a folder or a few levels under it.
fn under(dir: &Path, depth: u32, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if entry.file_name().eq_ignore_ascii_case("codex.exe") {
            found.push(path);
        } else if depth > 0 && path.is_dir() {
            under(&path, depth - 1, found);
        }
    }
}

/// The latest Codex on this computer. Looked up every time: the ChatGPT app leaves each version in a folder of its own.
pub fn program() -> Option<PathBuf> {
    let mut found = vec![];
    for (var, rest, depth) in [
        ("LOCALAPPDATA", "OpenAI/Codex/bin", 1),
        ("LOCALAPPDATA", "Programs/OpenAI/Codex", 1),
        ("LOCALAPPDATA", "Microsoft/WinGet/Links", 0),
        ("APPDATA", "npm/node_modules/@openai/codex", 7),
    ] {
        if let Some(base) = env::var_os(var) {
            under(&PathBuf::from(base).join(rest), depth, &mut found);
        }
    }
    let path = env::var_os("PATH").unwrap_or_default();
    // As with Claude Code: never from a relative folder.
    for dir in env::split_paths(&path).filter(|d| d.is_absolute()) {
        found.push(dir.join("codex.exe"));
    }
    let dated = found
        .into_iter()
        .filter_map(|p| Some((p.metadata().ok()?.modified().ok()?, p)));
    dated.max().map(|(_, p)| p)
}

/// Its arguments to sign in to OpenLen. Given like this, nothing is written in the person's configuration.
pub fn openlen_sign_in() -> Vec<String> {
    let server = openlen::server();
    let url = server["url"].as_str().expect("ours");
    ["-c", &format!("mcp_servers.openlen.url=\"{url}\"")]
        .into_iter()
        .chain(["mcp", "login", "openlen"])
        .map(str::to_owned)
        .collect()
}

/// When each file that decides the account last changed. Only that: what they hold is Codex's.
type Stamp = (PathBuf, Option<SystemTime>, Option<SystemTime>);
fn stamp(cli: &Path, home: Option<&Path>) -> Stamp {
    let own = || env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".codex"));
    let usual = || env::var_os(FOLDER).map(PathBuf::from).or_else(own);
    let home = home.map(Path::to_owned).or_else(usual);
    let changed = |name| {
        let file = home.as_ref()?.join(name);
        file.metadata().ok()?.modified().ok()
    };
    (cli.into(), changed("auth.json"), changed("config.toml"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Known {
    pub account: String,
    pub way: Option<String>,
    pub offer: Offer,
    /// Whether its commands are held to what the person allowed.
    pub isolated: bool,
}

/// What Codex's own server answered: whose it is and what it offers.
pub fn read(account: &Value, config: &Value, models: &Value) -> Result<Known, Code> {
    let who = &account["account"];
    let of = |v: &Value| v.as_str().map(str::to_owned);
    let config = &config["config"];
    let provider = of(&config["model_provider"]).unwrap_or_else(|| "openai".into());
    if who.is_null() && account["requiresOpenaiAuth"] != false {
        return Err("signedOut");
    }
    let kind = of(&who["type"]).unwrap_or_default();
    let email = of(&who["email"]).unwrap_or_default().to_lowercase();
    let account = digest(&["codex", &kind, &provider, &email]);
    let plan = kind == "chatgpt" && provider == "openai";

    let rows = models["data"].as_array().into_iter().flatten();
    let rows: Vec<_> = rows.filter(|m| m["hidden"] != true).collect();
    let mut families = HashSet::new();
    let list = rows.iter().filter_map(|m| {
        let id = of(&m["model"])?;
        let efforts = m["supportedReasoningEfforts"].as_array();
        let efforts = efforts.into_iter().flatten();
        // The newest go first: whatever comes later of the same family is behind.
        let more = !families.insert(id.rsplit('-').next()?.to_owned());
        Some(Model {
            name: of(&m["displayName"]).unwrap_or_else(|| id.clone()),
            id,
            efforts: efforts.filter_map(|e| of(&e["reasoningEffort"])).collect(),
            more,
            auto: true,
            credits: false,
        })
    });
    let list: Vec<_> = list.collect();
    let usual = rows.iter().find(|m| m["isDefault"] == true);
    let model = of(&config["model"]).or_else(|| of(&usual?["model"]));
    let its = rows.iter().find(|m| of(&m["model"]) == model);
    Ok(Known {
        way: (!plan).then(|| account.clone()),
        account,
        isolated: false,
        offer: Offer {
            models: list,
            effort: of(&config["model_reasoning_effort"])
                .or_else(|| of(&its?["defaultReasoningEffort"])),
            model,
        },
    })
}

/// Asks one thing of a Codex that is open.
type Call<'a> = &'a dyn Fn(&str, Value) -> Result<Value, Code>;

fn isolated(call: Call) -> Result<bool, Code> {
    // Only Windows' has to be set up.
    if !cfg!(windows) {
        return Ok(true);
    }
    let said = call("windowsSandbox/readiness", Value::Null)?;
    // One that has to be renewed is Codex's to renew: it is there.
    Ok(matches!(
        said["status"].as_str(),
        Some("ready" | "updateRequired")
    ))
}

/// The same configuration with that isolation, and whatever else Codex keeps there as it was.
fn isolated_with(config: &str, kind: &str) -> String {
    let ours = format!("sandbox = \"{kind}\"");
    let mut lines: Vec<&str> = config.lines().collect();
    let Some(at) = lines.iter().position(|l| l.trim() == "[windows]") else {
        return format!("{}\n\n[windows]\n{ours}\n", config.trim_end());
    };
    let theirs = |l: &&str| l.split('=').next().is_some_and(|k| k.trim() == "sandbox");
    let rest = lines[at + 1..].iter();
    let end = rest
        .take_while(|l| !l.trim_start().starts_with('['))
        .count();
    match lines[at + 1..=at + end].iter().position(theirs) {
        Some(n) => lines[at + 1 + n] = &ours,
        None => lines.insert(at + 1, &ours),
    }
    lines.join("\n") + "\n"
}

type Remembered = Arc<Mutex<Option<(Stamp, Known)>>>;

/// The person's Codex, asked again only when something of its account has changed. Every question is for the account in
/// that folder; without one, the usual.
pub struct Codex {
    folder: PathBuf,
    /// Only for the tests: in the place of the one on this computer.
    fake: Option<(PathBuf, Vec<OsString>)>,
    known: Mutex<HashMap<Option<PathBuf>, Remembered>>,
    preparing: Mutex<()>,
}

impl Codex {
    pub fn new(folder: PathBuf) -> Codex {
        Codex {
            folder,
            fake: None,
            known: Mutex::default(),
            preparing: Mutex::default(),
        }
    }

    pub fn of(folder: PathBuf, program: PathBuf, args: Vec<OsString>) -> Codex {
        Codex {
            fake: Some((program, args)),
            ..Codex::new(folder)
        }
    }

    fn cli(&self) -> Result<(PathBuf, Vec<OsString>), Code> {
        let own = || program().map(|p| (p, vec![]));
        self.fake.clone().or_else(own).ok_or("notInstalled")
    }

    pub fn command(&self, home: Option<&Path>) -> Result<Command, Code> {
        let (program, args) = self.cli()?;
        let mut command = hidden(program);
        command.args(args).envs(home.map(|h| (FOLDER, h)));
        // Not in the account's own: it couldn't be thrown away while this is open.
        command.current_dir(&self.folder);
        Ok(command)
    }

    /// Opened only for what `ask` asks. No conversation begins.
    fn only_for<T>(
        &self,
        home: Option<&Path>,
        ask: impl FnOnce(Call) -> Result<T, Code>,
    ) -> Result<T, Code> {
        let (program, mut args) = self.cli()?;
        args.push("app-server".into());
        let launch = Launch {
            program: program.into(),
            args,
            cwd: self.folder.clone(),
            dialect: Dialect::Codex,
            lets: None,
            clears: None,
            serves: None,
            calls: None,
            check: Box::new(|_, _| Err("startFailed")),
        };
        let env: Vec<_> = home
            .map(|h| (FOLDER.into(), h.into()))
            .into_iter()
            .collect();
        let codex = Conn::open(&launch, &env, |_, _| {}).map_err(|_| "notInstalled")?;
        let call = |method: &str, params: Value| {
            codex
                .call(method, params, LIMIT)
                .map_err(|fail| match fail {
                    Fail::Rpc { .. } => "unknownAccount",
                    _ => "startFailed",
                })
        };
        let me = json!({"name": "len_desktop", "title": "Len Desktop", "version": env!("CARGO_PKG_VERSION")});
        let begun = call("initialize", json!({"clientInfo": me}));
        let answer = begun.and_then(|_| {
            codex.send(json!({"method": "initialized"}));
            ask(&call)
        });
        codex.kill();
        answer
    }

    /// How much of the plan is used.
    pub fn limits(&self, home: Option<&Path>) -> Result<Limits, Code> {
        self.only_for(home, |call| {
            let said = call("account/rateLimits/read", Value::Null)?;
            Ok(limits::of_codex(&said))
        })
    }

    pub fn known(&self, home: Option<&Path>) -> Result<(PathBuf, Known), Code> {
        let (cli, _) = self.cli()?;
        let its = self
            .known
            .lock()
            .unwrap()
            .entry(home.map(Path::to_owned))
            .or_default()
            .clone();
        // Of its own: the others can be asked meanwhile.
        let mut kept = its.lock().unwrap();
        let now = stamp(&cli, home);
        if let Some((_, known)) = kept.as_ref().filter(|(s, _)| *s == now && s.1.is_some()) {
            return Ok((cli, known.clone()));
        }
        *kept = None;
        let known = self.only_for(home, |call| {
            let known = read(
                &call("account/read", json!({"refreshToken": false}))?,
                &call("config/read", json!({"includeLayers": false}))?,
                &call("model/list", json!({"limit": 100}))?,
            )?;
            // One that is too old to say so isn't trusted.
            let isolated = isolated(call).unwrap_or(false);
            Ok(Known { isolated, ..known })
        })?;
        if known.isolated {
            *kept = Some((now, known.clone()));
        }
        Ok((cli, known))
    }

    /// Who is there now. An account of ours that has lost its isolation, as when another Codex takes the place of the one
    /// it was made with, gets it again; the usual one is the person's to set up.
    fn now(&self, home: Option<&Path>) -> Result<(PathBuf, Known), Code> {
        let got = self.known(home);
        let lost = match &got {
            Ok((_, known)) => !known.isolated,
            Err(code) => !matches!(*code, "signedOut" | "notInstalled"),
        };
        match home.filter(|_| lost) {
            Some(own) if self.prepare(own).is_ok() => self.known(home),
            _ => got,
        }
    }

    /// Makes an account's folder ready before anybody signs in: what it is given stays in it, and its commands are held.
    pub fn prepare(&self, home: &Path) -> Result<(), Code> {
        let _one = self.preparing.lock().unwrap();
        let file = home.join("config.toml");
        let kept = match fs::read_to_string(&file) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => OWN.to_owned(),
            kept => kept.map_err(|_| "notSaved")?,
        };
        for kind in ISOLATED {
            fs::write(&file, isolated_with(&kept, kind)).map_err(|_| "notSaved")?;
            match self.only_for(Some(home), isolated) {
                Ok(true) => return Ok(()),
                Err("notInstalled") => return Err("notInstalled"),
                _ => {}
            }
        }
        Err("noSandbox")
    }

    /// To sign in with their plan. In a folder of ours, only once it is ready.
    pub fn sign_in(&self, home: Option<&Path>) -> Result<Command, Code> {
        home.map_or(Ok(()), |own| self.prepare(own))?;
        let mut login = self.command(home)?;
        login.arg("login");
        Ok(login)
    }

    /// Whose the account of that folder is, once somebody has signed in there. Only their plan can be added.
    pub fn whose(&self, home: &Path) -> Result<String, Code> {
        let (_, known) = self.now(Some(home))?;
        if !known.isolated {
            return Err("noSandbox");
        }
        let plan = known.way.is_none();
        plan.then_some(known.account).ok_or("apiAccount")
    }

    /// With Codex's own command.
    pub fn sign_out(&self, home: &Path) -> Result<(), Code> {
        let out = || -> Result<bool, Code> {
            let said = say(self.command(Some(home))?.arg("logout"), LIMIT);
            Ok(said.is_ok_and(|s| s.status.success()))
        };
        // It reads its configuration first, and the Codex of now may not understand the one it was made with.
        let done = out()? || (self.prepare(home).is_ok() && out()?);
        self.forget(home);
        done.then_some(()).ok_or("signOutFailed")
    }

    fn forget(&self, home: &Path) {
        self.known.lock().unwrap().remove(&Some(home.to_owned()));
    }
}

pub fn launch(parts: Parts, codex: Arc<Codex>, billing: Arc<Billing>) -> Launch {
    let (adapter, own) = (parts.adapter.clone(), parts.cwd.clone());
    Launch {
        program: parts.node.into(),
        args: vec![parts.adapter.into()],
        cwd: parts.cwd,
        dialect: Dialect::Codex,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        // The folder changes nothing here: Codex doesn't let one choose who is asked nor who pays.
        check: Box::new(move |_, home| {
            if !adapter.is_file() || fs::create_dir_all(&own).is_err() {
                return Err("startFailed");
            }
            let (cli, known) = codex.now(home)?;
            billing.allow(home, known.way.clone())?;
            let mut env: Vec<(OsString, OsString)> = vec![
                ("CODEX_PATH".into(), cli.into()),
                // Until it is told another, it asks.
                ("INITIAL_AGENT_MODE".into(), "read-only".into()),
            ];
            env.extend(home.map(|h| (FOLDER.into(), h.into())));
            Ok(Ready {
                program: None,
                args: vec![],
                account: known.account,
                way: known.way,
                env,
                cant: (!known.isolated).then_some("noSandbox"),
            })
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn models() -> Value {
        let one = |id: &str, usual: bool| {
            json!({"model": id, "displayName": id.to_uppercase(), "hidden": id == "secret", "isDefault": usual,
                "defaultReasoningEffort": "medium", "supportedReasoningEfforts": [{"reasoningEffort": "low"}, {"reasoningEffort": "medium"}]})
        };
        json!({"data": [one("gpt-6.3-astra", true), one("gpt-6.2-astra", false), one("secret", false), one("gpt-6.2-sol", false)]})
    }

    #[test]
    fn whose_it_is_and_who_pays() {
        let plan = json!({"account": {"type": "chatgpt", "email": "Me@example.com", "planType": "plus"}, "requiresOpenaiAuth": true});
        let known = read(&plan, &Value::Null, &models()).unwrap();
        assert_eq!(known.way, None);
        assert!(known.account.len() == 32 && !known.account.contains("me@"));
        let key = json!({"account": {"type": "apiKey"}, "requiresOpenaiAuth": true});
        assert!(read(&key, &Value::Null, &models()).unwrap().way.is_some());
        let another = json!({"config": {"model_provider": "azure"}});
        assert!(read(&plan, &another, &models()).unwrap().way.is_some());
        let none = json!({"account": null, "requiresOpenaiAuth": true});
        assert_eq!(read(&none, &Value::Null, &models()), Err("signedOut"));
    }

    #[test]
    fn its_models_with_the_older_ones_behind() {
        let plan = json!({"account": {"type": "chatgpt"}});
        let offer = read(&plan, &Value::Null, &models()).unwrap().offer;
        let seen: Vec<_> = offer.models.iter().map(|m| (&*m.id, m.more)).collect();
        assert_eq!(
            seen,
            [
                ("gpt-6.3-astra", false),
                ("gpt-6.2-astra", true),
                ("gpt-6.2-sol", false)
            ]
        );
        assert_eq!(offer.model.as_deref(), Some("gpt-6.3-astra"));
        assert_eq!(offer.effort.as_deref(), Some("medium"));
        let theirs = json!({"config": {"model": "gpt-6.2-sol", "model_reasoning_effort": "low"}});
        let offer = read(&plan, &theirs, &models()).unwrap().offer;
        assert_eq!(offer.model.as_deref(), Some("gpt-6.2-sol"));
        assert_eq!(offer.effort.as_deref(), Some("low"));
    }

    #[test]
    fn signing_in_to_openlen_names_only_openlen() {
        assert_eq!(
            openlen_sign_in(),
            [
                "-c",
                "mcp_servers.openlen.url=\"https://mcp.openlen.com/mcp\"",
                "mcp",
                "login",
                "openlen"
            ]
        );
    }
}
