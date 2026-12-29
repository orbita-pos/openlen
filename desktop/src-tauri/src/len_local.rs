//! Len working in a folder of this computer: the app's own agent (`len.mjs`), run by its own Node. It asks this process
//! for what it needs of OpenLen, and this process asks with the person's key: the agent never has it, nor names an address.

use crate::{
    acp::{Calls, Check, Code, Conn, Launch, Ready},
    billing::digest,
    claude::Parts,
    dialect::Dialect,
    len::{Len, Said},
    limits::{Credits, Limits},
    models::{Model, Offer},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

pub struct Local {
    len: Arc<Len>,
    /// Where the agent keeps its conversations.
    home: PathBuf,
    /// Whose the key is: which one, as a digest, and who. Asked once: with no line, what was said can still be read.
    whose: Mutex<Option<(String, String)>>,
    stops: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Local {
    pub fn new(len: Arc<Len>, home: PathBuf) -> Local {
        let kept = fs::read(home.join("whose.json"));
        let whose = kept.ok().and_then(|t| serde_json::from_slice(&t).ok());
        Local {
            len,
            home,
            whose: Mutex::new(whose),
            stops: Mutex::default(),
        }
    }

    fn asked(&self) -> Result<Value, Code> {
        let Said { status, body } = self.len.offer();
        match status {
            200 => Ok(body),
            401 => Err("signedOut"),
            404 => Err("lenOff"),
            426 => Err("updateApp"),
            0 => Err("offline"),
            _ => Err("startFailed"),
        }
    }

    /// Whose its conversations are: whoever is signed in to OpenLen here.
    pub fn who(&self) -> Result<String, Code> {
        let key = self.len.mark().ok_or("signedOut")?;
        let mut whose = self.whose.lock().unwrap();
        if let Some((_, who)) = whose.as_ref().filter(|(of, _)| *of == key) {
            return Ok(who.clone());
        }
        let said = self.asked()?;
        let who = digest(&["len", said["who"].as_str().ok_or("startFailed")?]);
        *whose = Some((key, who.clone()));
        if let Ok(text) = serde_json::to_vec(&*whose) {
            let _ = fs::create_dir_all(&self.home);
            let _ = fs::write(self.home.join("whose.json"), text);
        }
        Ok(who)
    }

    pub fn offer(&self) -> Result<Offer, Code> {
        let said = self.asked()?;
        let modes = said["modes"].as_array().into_iter().flatten();
        let models: Vec<Model> = modes
            .filter_map(|m| {
                Some(Model {
                    id: m["id"].as_str()?.to_owned(),
                    name: m["name"].as_str()?.to_owned(),
                    efforts: m["efforts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|e| Some(e.as_str()?.to_owned()))
                        .collect(),
                    more: false,
                    auto: false,
                    credits: false,
                })
            })
            .collect();
        Ok(Offer {
            model: models.first().map(|m| m.id.clone()),
            models,
            effort: said["effort"].as_str().map(str::to_owned),
        })
    }

    /// It has no plan of its own: the person's credits.
    pub fn limits(&self) -> Result<Limits, Code> {
        let said = self.asked()?;
        let credits = said["balance"].as_f64().map(|balance| Credits {
            balance,
            allotment: said["allotment"].as_f64().unwrap_or_default(),
        });
        Ok(Limits {
            credits,
            ..Limits::default()
        })
    }

    /// What it kept of a conversation, once this app has deleted it.
    pub fn forget(&self, session: &str) {
        if session.len() == 36 && session.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            let folder = self.home.join(session);
            // Its process may still be closing.
            std::thread::spawn(move || {
                for _ in 0..20 {
                    if !folder.exists() || fs::remove_dir_all(&folder).is_ok() {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(500));
                }
            });
        }
    }

    /// What the agent asks of OpenLen. Each in its own thread: the one that hears it has the rest to hear.
    fn serve(self: &Arc<Self>, conn: &Arc<Conn>, message: &Value) -> bool {
        let params = &message["params"];
        let of = params["id"].as_str().unwrap_or_default().to_owned();
        let body = params["body"].to_string().into_bytes();
        let Some(id) = message.get("id").cloned() else {
            if message["method"] == "_openlen/stop" {
                if let Some(stopped) = self.stops.lock().unwrap().get(&of) {
                    stopped.store(true, Ordering::Relaxed);
                }
                self.later(move |its| its.len.stop_step(&of));
                return true;
            }
            return false;
        };
        // Weak: this mustn't keep alive a process nobody uses.
        let weak = Arc::downgrade(conn);
        let answer = {
            let weak = weak.clone();
            move |Said { status, body }: Said| {
                if let Some(conn) = weak.upgrade() {
                    let result = json!({"status": status, "code": body["code"], "body": body});
                    conn.send(json!({"id": id, "result": result}));
                }
            }
        };
        match message["method"].as_str() {
            Some("_openlen/offer") => self.later(move |its| answer(its.len.offer())),
            Some("_openlen/web") => self.later(move |its| answer(its.len.web(body))),
            Some("_openlen/call") => {
                let stopped = Arc::new(AtomicBool::new(false));
                let mut stops = self.stops.lock().unwrap();
                stops.insert(of.clone(), stopped.clone());
                drop(stops);
                self.later(move |its| {
                    let said = its.len.step(body, &stopped, |line| match weak.upgrade() {
                        Some(conn) if !conn.is_closed() => conn.send(json!({
                            "method": "_openlen/line",
                            "params": {"id": of, "line": line},
                        })),
                        // Its agent is gone: nobody will hear the rest.
                        _ => stopped.store(true, Ordering::Relaxed),
                    });
                    if weak.upgrade().is_none_or(|c| c.is_closed()) {
                        its.len.stop_step(&of);
                    }
                    let mut stops = its.stops.lock().unwrap();
                    if stops.get(&of).is_some_and(|s| Arc::ptr_eq(s, &stopped)) {
                        stops.remove(&of);
                    }
                    drop(stops);
                    answer(said);
                });
            }
            _ => return false,
        }
        true
    }

    fn later(self: &Arc<Self>, run: impl FnOnce(&Local) + Send + 'static) {
        let its = self.clone();
        std::thread::spawn(move || run(&its));
    }
}

pub fn launch(parts: Parts, local: Arc<Local>) -> Launch {
    let own = parts.cwd.clone();
    let home = local.home.clone();
    let its = local.clone();
    let check: Check = Box::new(move |_, _| {
        let account = local.who()?;
        if fs::create_dir_all(&own).is_err() || fs::create_dir_all(&local.home).is_err() {
            return Err("startFailed");
        }
        Ok(Ready {
            cant: None,
            program: None,
            args: vec![],
            account,
            way: None,
            env: vec![],
        })
    });
    let calls: Calls = Arc::new(move |conn, message| its.serve(conn, message));
    Launch {
        program: parts.node.into(),
        args: vec![parts.adapter.into(), "--home".into(), home.into()],
        cwd: parts.cwd,
        dialect: Dialect::Len,
        check,
        lets: None,
        clears: None,
        serves: None,
        calls: Some(calls),
    }
}

/// In development, the one `scripts/bundle-agent.mjs` leaves.
pub fn parts_of_the_repo(claude: &Parts) -> Parts {
    Parts {
        node: claude.node.clone(),
        adapter: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("agent/len.mjs"),
        cwd: claude.cwd.clone(),
    }
}
