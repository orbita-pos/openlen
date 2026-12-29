//! How OpenCode is started here: its own program, unchanged, in the version this app made ready, with its free models and
//! nobody signed in. It speaks ACP by itself. It never sees the person's own OpenCode, nor takes anything from it.

use crate::{
    acp::{Code, Conn, Launch, Ready},
    billing::digest,
    dialect::Dialect,
    gemini::lets,
    models::{Model, Offer},
    opencode_setup::Package,
};
use serde_json::{json, Value};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

/// Whether anybody can work with it here. Its makers don't let an app offer their free models, and it has no others yet:
/// what was said with it is still read. The window says the same in `board.ts`.
pub const OFFERED: bool = false;
const LIMIT: Duration = Duration::from_secs(30);
/// Whose free models they are: the only provider that is let.
const HOUSE: &str = "opencode/";
/// The ones that say they neither keep what is written nor learn from it (opencode.ai/docs/zen, 2026-12-23). The first
/// is the one a conversation gets when nobody chooses. Any other may.
const QUIET: [&str; 2] = [
    "opencode/deepseek-v4.1-flash-free",
    "opencode/hy4-flash-free",
];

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
/// the person's own, whose names it would send with each message, and a subagent could take a model nobody accepted.
pub fn config(folder: &Path) -> Value {
    let rule = |action: &str, resource: &str, effect: &str| json!({"action": action, "resource": resource, "effect": effect});
    json!({
        "model": QUIET[0],
        "agents": {
            // The window names the conversations: no other model sees what is written.
            "title": {"disabled": true},
            "compaction": {"model": QUIET[0]},
            "summary": {"model": QUIET[0]},
        },
        "policies": [rule("provider.use", "*", "deny"), rule("provider.use", "opencode", "allow")],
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

/// The models of a session: first the ones that keep nothing.
fn read_offer(session: &Value) -> Offer {
    let options = session["configOptions"].as_array();
    let model = options.and_then(|o| o.iter().find(|o| o["id"] == "model"));
    let rows = model.and_then(|m| m["options"].as_array());
    let mut models: Vec<_> = rows
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = row["value"].as_str().filter(|id| id.starts_with(HOUSE))?;
            let name = row["name"].as_str().unwrap_or(id);
            Some(Model {
                id: id.to_owned(),
                // It puts whose it is before each: here they are all the same's.
                name: name.rsplit(" / ").next().unwrap_or(name).to_owned(),
                efforts: vec![],
                more: !QUIET.contains(&id),
                auto: false,
                credits: false,
            })
        })
        .collect();
    let place = |m: &Model| QUIET.iter().position(|q| *q == m.id);
    models.sort_by_key(|m| place(m).unwrap_or(QUIET.len()));
    let has = models.iter().any(|m| m.id == QUIET[0]);
    Offer {
        models,
        model: has.then(|| QUIET[0].to_owned()),
        effort: None,
    }
}

type Begin = (Vec<OsString>, Vec<(OsString, OsString)>);

/// OpenCode as this app keeps it, all in one folder of the app's.
pub struct OpenCode {
    home: PathBuf,
    package: Package,
    /// Only for the tests: in the place of the one made ready.
    fake: Option<(PathBuf, Vec<OsString>)>,
    accepted: Mutex<Vec<String>>,
}

impl OpenCode {
    pub fn new(home: PathBuf) -> OpenCode {
        let accepted = fs::read(home.join("accepted.json")).ok();
        let accepted = accepted.and_then(|a| serde_json::from_slice(&a).ok());
        OpenCode {
            home,
            package: Package::pinned(),
            fake: None,
            accepted: Mutex::new(accepted.unwrap_or_default()),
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
        let mut args = self.fake.as_ref().map_or(vec![], |(_, args)| args.clone());
        args.push("acp".into());
        let own = |name: &str| self.home.join("own").join(name).into();
        let env = vec![
            ("XDG_DATA_HOME".into(), own("data")),
            ("XDG_CONFIG_HOME".into(), own("config")),
            ("XDG_CACHE_HOME".into(), own("cache")),
            ("XDG_STATE_HOME".into(), own("state")),
            ("OPENCODE_DISABLE_PROJECT_CONFIG".into(), "1".into()),
            ("OPENCODE_DISABLE_CLAUDE_CODE".into(), "1".into()),
            (
                "OPENCODE_CONFIG_CONTENT".into(),
                config(folder).to_string().into(),
            ),
        ];
        (args, env)
    }

    /// The model a message goes with. One that may learn from what is written waits for the person's yes.
    pub fn serves(&self, model: Option<&str>) -> Result<String, Code> {
        let model = model.unwrap_or(QUIET[0]);
        if !model.starts_with(HOUSE) {
            return Err("choiceRefused");
        }
        let accepted = || self.accepted.lock().unwrap().iter().any(|a| a == model);
        let good = QUIET.contains(&model) || accepted();
        good.then(|| model.to_owned()).ok_or("mayTrain")
    }

    /// The person's yes to that one, from now on.
    pub fn accept(&self, model: &str) -> Result<(), Code> {
        if !model.starts_with(HOUSE) {
            return Err("choiceRefused");
        }
        let mut accepted = self.accepted.lock().unwrap();
        if !accepted.iter().any(|a| a == model) {
            accepted.push(model.to_owned());
        }
        // Not kept, it is asked again another day.
        let _ = fs::create_dir_all(&self.home);
        let _ = fs::write(
            self.home.join("accepted.json"),
            json!(*accepted).to_string(),
        );
        Ok(())
    }

    /// Opens one only for this. No message is sent.
    pub fn offer(&self) -> Result<Offer, Code> {
        let program = self.program()?;
        fs::create_dir_all(&self.home).map_err(|_| "startFailed" as Code)?;
        let (args, env) = self.begin(&self.home);
        let launch = Launch {
            args,
            check: Box::new(|_, _| Err("startFailed")),
            ..launch_of(program.into(), self.home.clone())
        };
        let agent = Conn::open(&launch, &env, |_, _| {}).map_err(|_| "notInstalled" as Code)?;
        let call = |method, params| {
            let said = agent.call(method, params, LIMIT);
            said.map_err(|_| "startFailed" as Code)
        };
        let me = json!({"name": "len-desktop", "version": env!("CARGO_PKG_VERSION")});
        call(
            "initialize",
            json!({"protocolVersion": 1, "clientCapabilities": {}, "clientInfo": me}),
        )?;
        let place = json!({"cwd": self.home.to_string_lossy(), "mcpServers": []});
        let session = call("session/new", place)?;
        let _ = call("session/delete", json!({"sessionId": session["sessionId"]}));
        agent.kill();
        Ok(read_offer(&session))
    }
}

/// Whose its conversations are: this computer's.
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
        // A key there, or its own settings, would change what it may do and who pays.
        clears: Some(|name| name.starts_with("OPENCODE_")),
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
            // Without it nothing is sent, but what was said is still read.
            let program = opencode.program();
            if fs::create_dir_all(&own).is_err() {
                return Err("startFailed");
            }
            let (args, env) = opencode.begin(folder);
            Ok(Ready {
                cant: program.as_ref().err().copied(),
                program: program.ok().map(Into::into),
                args,
                // Nobody signs in: they are this computer's.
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

    fn session(models: &[&str]) -> Value {
        let row = |m: &&str| json!({"value": m, "name": format!("OpenCode / {m}")});
        let options: Vec<_> = models.iter().map(row).collect();
        json!({"configOptions": [{"id": "model", "currentValue": models[0], "options": options}]})
    }

    #[test]
    fn without_the_first_nobody_takes_its_place() {
        let offer = read_offer(&session(&["opencode/big-pickle", "anthropic/claude"]));
        assert_eq!(offer.models.len(), 1);
        assert_eq!(offer.model, None);
        // Nor the other quiet one: the person sees it and chooses.
        assert_eq!(read_offer(&session(&QUIET[1..])).model, None);
        assert_eq!(read_offer(&json!({})).models.len(), 0);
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
