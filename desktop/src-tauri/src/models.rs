//! What Claude Code itself says can be chosen: its models, how hard each one can think and which need usage credits.
//! Nothing is listed here, so a new model shows as soon as the person's Claude Code offers it.

use crate::{
    acp::{Code, Tree},
    limits::{self, Limits},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};

/// What the person chose for a conversation. What is absent, their Claude Code decides.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pick {
    pub model: Option<String>,
    pub effort: Option<String>,
    /// How much it asks before acting. Absent, it asks.
    pub mode: Option<String>,
}

/// The ways of asking this window offers. The agent has another that lets everything through: not from here.
const MODES: [&str; 4] = ["default", "acceptEdits", "plan", "auto"];

/// The mode with that name, or the one that asks.
pub fn mode(name: Option<&str>) -> &'static str {
    MODES
        .into_iter()
        .find(|m| Some(*m) == name)
        .unwrap_or(MODES[0])
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub efforts: Vec<String>,
    /// Claude Code keeps it apart, behind the ones of now.
    pub more: bool,
    /// It can decide by itself what is safe to do without asking.
    pub auto: bool,
    /// This account can't use it without usage credits.
    pub credits: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Offer {
    pub models: Vec<Model>,
    /// What a conversation gets when nobody chooses.
    pub model: Option<String>,
    pub effort: Option<String>,
}

const LIMIT: Duration = Duration::from_secs(20);

type Call<'a> = dyn FnMut(Value) -> Result<Value, Code> + 'a;

/// A Claude Code opened only for what `ask` asks: no message is sent, and neither the person's hooks nor their servers
/// start.
fn only_for<T>(
    mut claude: Command,
    ask: impl FnOnce(&mut Call) -> Result<T, Code>,
) -> Result<T, Code> {
    claude
        .args(["-p", "--verbose", "--no-session-persistence"])
        .args(["--input-format", "stream-json"])
        .args(["--output-format", "stream-json"])
        .args(["--strict-mcp-config", "--settings"])
        .arg(r#"{"disableAllHooks":true}"#);
    let mut child = claude
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "notInstalled")?;
    let mut input = child.stdin.take().expect("piped");
    let output = child.stdout.take().expect("piped");
    // Gone when this returns, whatever it was doing.
    let _tree = Tree::hold(child, true).map_err(|_| "startFailed")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).split(b'\n').map_while(Result::ok) {
            let Ok(mut message) = serde_json::from_slice::<Value>(&line) else {
                continue;
            };
            if message["type"] == "control_response" && tx.send(message["response"].take()).is_err()
            {
                return;
            }
        }
    });
    let until = Instant::now() + LIMIT;
    let mut call = |request: Value| -> Result<Value, Code> {
        let id = request.to_string();
        let asked = json!({"type": "control_request", "request_id": id, "request": request});
        writeln!(input, "{asked}")
            .and_then(|()| input.flush())
            .map_err(|_| "startFailed")?;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            let answer = rx.recv_timeout(left).map_err(|_| "startFailed")?;
            if answer["request_id"] == id.as_str() {
                return Ok(answer);
            }
        }
    };
    ask(&mut call)
}

/// How much of the plan is used.
pub fn limits(claude: Command) -> Result<Limits, Code> {
    only_for(claude, |call| {
        call(json!({"subtype": "initialize"}))?;
        let said = call(json!({"subtype": "get_usage", "skip_behaviors": true}))?;
        Ok(limits::of_claude(&said["response"]))
    })
}

pub fn ask(claude: Command) -> Result<Offer, Code> {
    only_for(claude, offer)
}

fn offer(call: &mut Call) -> Result<Offer, Code> {
    let listed = call(json!({"subtype": "initialize"}))?["response"]["models"].take();
    // One that can't say it still has its list.
    let applied = call(json!({"subtype": "get_settings"}))?["response"]["applied"].take();
    let text = |v: &Value| v.as_str().map(str::to_owned);
    let mut models = vec![];
    let mut model = None;
    for row in listed.as_array().into_iter().flatten() {
        let (Some(id), Some(name)) = (text(&row["value"]), text(&row["displayName"])) else {
            continue;
        };
        // One of the others by another name: it would say the same model twice.
        if id == "default" {
            continue;
        }
        let whole = text(&row["resolvedModel"]).unwrap_or_else(|| id.clone());
        let current = applied["model"] == whole.as_str();
        if current && model.is_none() {
            model = Some(id.clone());
        }
        let more = row["overflow"] == true;
        // By its whole name Claude Code checks that the account can use it; by its family's, it doesn't.
        let credits = !more && !current && {
            let set = json!({"subtype": "set_model", "model": whole});
            call(set).is_ok_and(|a| a["error_code"] == "credits_required")
        };
        let efforts = row["supportedEffortLevels"].as_array();
        models.push(Model {
            id,
            name,
            efforts: efforts.into_iter().flatten().filter_map(text).collect(),
            more,
            auto: row["supportsAutoMode"] == true,
            credits,
        });
    }
    Ok(Offer {
        models,
        model,
        effort: text(&applied["effort"]),
    })
}
