//! How the person's own Codex is started here, with their ChatGPT account: the one of the ChatGPT app, or Codex's CLI.
//! Its own server says whose account it is and which models there are; its credentials are never read.

use crate::{
    acp::{Code, Conn, Fail, Launch, Ready},
    billing::{digest, Billing},
    claude::Parts,
    dialect::Dialect,
    limits::{self, Limits},
    models::{Model, Offer},
    openlen,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};

const LIMIT: Duration = Duration::from_secs(30);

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
fn stamp(cli: &Path) -> Stamp {
    let own = env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".codex"));
    let home = env::var_os("CODEX_HOME").map(PathBuf::from).or(own);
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
        offer: Offer {
            models: list,
            effort: of(&config["model_reasoning_effort"])
                .or_else(|| of(&its?["defaultReasoningEffort"])),
            model,
        },
    })
}

/// A Codex opened only for what `ask` asks. No conversation begins.
fn only_for<T>(
    cli: &Path,
    folder: &Path,
    ask: impl FnOnce(&dyn Fn(&str, Value) -> Result<Value, Code>) -> Result<T, Code>,
) -> Result<T, Code> {
    let launch = Launch {
        program: cli.into(),
        args: vec!["app-server".into()],
        cwd: folder.into(),
        dialect: Dialect::Codex,
        lets: None,
        check: Box::new(|_, _| Err("startFailed")),
    };
    let codex = Conn::open(&launch, &[], |_, _| {}).map_err(|_| "notInstalled")?;
    let call = |method: &str, params: Value| {
        codex
            .call(method, params, LIMIT)
            .map_err(|fail| match fail {
                Fail::Rpc { .. } => "unknownAccount",
                _ => "startFailed",
            })
    };
    let me = json!({"name": "len_desktop", "title": "Len Desktop", "version": env!("CARGO_PKG_VERSION")});
    call("initialize", json!({"clientInfo": me}))?;
    codex.send(json!({"method": "initialized"}));
    let answer = ask(&call);
    codex.kill();
    answer
}

fn ask(cli: &Path, folder: &Path) -> Result<Known, Code> {
    only_for(cli, folder, |call| {
        read(
            &call("account/read", json!({"refreshToken": false}))?,
            &call("config/read", json!({"includeLayers": false}))?,
            &call("model/list", json!({"limit": 100}))?,
        )
    })
}

/// The person's Codex, asked again only when something of its account has changed.
pub struct Codex {
    folder: PathBuf,
    known: Mutex<Option<(Stamp, Known)>>,
}

impl Codex {
    pub fn new(folder: PathBuf) -> Codex {
        Codex {
            folder,
            known: Mutex::default(),
        }
    }

    /// How much of the plan is used.
    pub fn limits(&self) -> Result<Limits, Code> {
        let cli = program().ok_or("notInstalled")?;
        only_for(&cli, &self.folder, |call| {
            let said = call("account/rateLimits/read", Value::Null)?;
            Ok(limits::of_codex(&said))
        })
    }

    pub fn known(&self) -> Result<(PathBuf, Known), Code> {
        let cli = program().ok_or("notInstalled")?;
        let mut kept = self.known.lock().unwrap();
        let now = stamp(&cli);
        if let Some((_, known)) = kept.as_ref().filter(|(s, _)| *s == now && s.1.is_some()) {
            return Ok((cli, known.clone()));
        }
        *kept = None;
        let known = ask(&cli, &self.folder)?;
        *kept = Some((now, known.clone()));
        Ok((cli, known))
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
        // The folder changes nothing here: Codex doesn't let one choose who is asked nor who pays.
        check: Box::new(move |_, _| {
            if !adapter.is_file() || fs::create_dir_all(&own).is_err() {
                return Err("startFailed");
            }
            let (cli, known) = codex.known()?;
            billing.allow(None, known.way.clone())?;
            let env: Vec<(OsString, OsString)> = vec![
                ("CODEX_PATH".into(), cli.into()),
                // Until it is told another, it asks.
                ("INITIAL_AGENT_MODE".into(), "read-only".into()),
            ];
            Ok(Ready {
                program: None,
                account: known.account,
                way: known.way,
                env,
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
