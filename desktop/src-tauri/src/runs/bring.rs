//! The chats that the person has with that agent out of this app, as in the terminal, and bringing one here: a copy that
//! the agent makes and tells. The app never opens their files, and the one they had stays as it was.

use super::{activity, edits_of, explain, hired, is_launch, millis, outcome, Runs, CLOSE};
use crate::{
    accounts::Home,
    acp::{Code, Conn},
    history::{is_name, now, Change, Ending, Folders, Mark, Step, Turn},
    outputs::Output,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

/// A long one takes a while to be told whole.
const TELLS: Duration = Duration::from_secs(120);
const DAYS: u64 = 30 * 24 * 60 * 60 * 1000;
/// The latest come first: this many times they are asked for more.
const PAGES: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Outside {
    pub session: String,
    pub folder: PathBuf,
    pub title: String,
    pub updated: u64,
    /// Its folder isn't there: it couldn't work.
    pub gone: bool,
    /// There is already a copy of it here.
    pub brought: bool,
}

/// What was last listed: only one of those can be brought.
#[derive(Default)]
pub(super) struct Listed(Mutex<HashMap<String, (Home, Outside)>>);

/// The conversation as the agent tells it again.
#[derive(Default)]
struct Told {
    id: String,
    session: String,
    at: u64,
    turns: Vec<Turn>,
    /// The message it is in, and whether it is the person's.
    message: Option<(bool, String)>,
    /// A step came after what was last said.
    gap: bool,
    changing: HashMap<String, (Vec<crate::history::Edit>, bool)>,
    outputs: HashMap<String, Output>,
}

impl Told {
    fn begin(&mut self) -> &mut Turn {
        let turn = Turn {
            id: format!("{}-{}", self.id, self.turns.len()),
            started: self.at,
            ended: Some(self.at),
            end: Some(Ending {
                reason: "ok".into(),
                code: None,
                detail: None,
            }),
            ..Turn::default()
        };
        self.gap = false;
        self.turns.push(turn);
        self.turns.last_mut().expect("just there")
    }

    fn now(&mut self) -> &mut Turn {
        if self.turns.is_empty() {
            return self.begin();
        }
        self.turns.last_mut().expect("not empty")
    }

    fn hear(&mut self, update: &Value) {
        let kind = update["sessionUpdate"].as_str().unwrap_or_default();
        if matches!(kind, "tool_call" | "tool_call_update") {
            self.changed(update);
        }
        if update["_meta"]["claudeCode"]["parentToolUseId"].is_string() {
            return;
        }
        match kind {
            "user_message_chunk" => self.asked(update),
            "agent_message_chunk" => self.said(update),
            "tool_call" | "tool_call_update" => self.step(update),
            "cursor_update" => self.mark(update),
            _ => {}
        }
    }

    fn asked(&mut self, update: &Value) {
        let its = update["messageId"].as_str().unwrap_or_default().to_owned();
        let same = Some((true, its.clone())) == self.message;
        if !same {
            self.begin();
            self.message = Some((true, its));
        }
        let turn = self.now();
        let content = &update["content"];
        let text = content["text"].as_str().unwrap_or_default();
        if !text.is_empty() {
            if !turn.text.is_empty() {
                turn.text.push('\n');
            }
            turn.text.push_str(text);
        }
    }

    fn said(&mut self, update: &Value) {
        let Some(text) = update["content"]["text"].as_str().filter(|t| !t.is_empty()) else {
            return;
        };
        let its = Some((
            false,
            update["messageId"].as_str().unwrap_or_default().to_owned(),
        ));
        let apart = std::mem::take(&mut self.gap) || self.message != its;
        self.message = its;
        let answer = &mut self.now().answer;
        if apart && !answer.is_empty() {
            answer.push_str("\n\n");
        }
        answer.push_str(text);
    }

    fn step(&mut self, update: &Value) {
        let Some(id) = update["toolCallId"].as_str() else {
            return;
        };
        if activity(update) == Some("completed") {
            // The end of a subagent: its card is the step that launched it.
            return;
        }
        let title = update["title"].as_str().filter(|t| !t.is_empty());
        let label = hired(update).map(|(name, _)| name).or(title);
        let state = match update["status"].as_str() {
            Some("completed") => Some("done"),
            Some("failed") => Some("failed"),
            _ => None,
        };
        self.gap = true;
        let output = self.outputs.entry(id.to_owned()).or_default();
        output.hear(update);
        let output = output.told();
        let helper = is_launch(update);
        let tools = &mut self.now().tools;
        match (tools.iter_mut().find(|t| t.id == id), label) {
            (Some(step), label) => {
                if let Some(label) = label {
                    label.clone_into(&mut step.label);
                }
                if let Some(state) = state {
                    state.clone_into(&mut step.state);
                }
                step.output = output;
                step.helper |= helper;
            }
            (None, Some(label)) => tools.push(Step {
                id: id.to_owned(),
                label: label.to_owned(),
                // One that never said how it ended was cut short.
                state: state.unwrap_or("failed").to_owned(),
                output,
                helper,
                of: None,
            }),
            (None, None) => {}
        }
    }

    fn changed(&mut self, update: &Value) {
        let Some(id) = update["toolCallId"].as_str() else {
            return;
        };
        let (edits, done) = self.changing.entry(id.to_owned()).or_default();
        let now = edits_of(update);
        if !now.is_empty() {
            *edits = now;
        }
        match update["status"].as_str() {
            Some("completed") => *done = true,
            Some("failed") => *done = false,
            _ => {}
        }
        if !*done || edits.is_empty() {
            return;
        }
        let change = Change {
            id: id.to_owned(),
            edits: edits.clone(),
        };
        let changes = &mut self.now().changes;
        match changes.iter_mut().find(|c| c.id == change.id) {
            Some(old) => *old = change,
            None => changes.push(change),
        }
    }

    /// Where a message ends: its own mark or, without one, the one before the next.
    fn mark(&mut self, update: &Value) {
        let cursor = update["cursorId"].as_str();
        let cursor = cursor.filter(|_| update["capabilities"]["fork"].is_object());
        let Some(cursor) = cursor else { return };
        let mark = Some(Mark {
            session: self.session.clone(),
            cursor: cursor.to_owned(),
        });
        let last = self.turns.len();
        if cursor.starts_with("after:") {
            self.now().mark = mark;
        } else if let Some(before) = last.checked_sub(2) {
            let before = &mut self.turns[before].mark;
            if before.is_none() {
                *before = mark;
            }
        }
    }
}

impl Runs {
    /// Those of the last days that aren't of this app, the latest first. No message is sent.
    pub fn outside(&self) -> Result<Vec<Outside>, Code> {
        let shared = &self.0;
        let home = shared.accounts.chosen();
        let (conn, can) = self.quiet(&home, |_| {})?;
        if !can {
            conn.close(CLOSE);
            return Err("bringFailed");
        }
        let all = pages(&conn);
        conn.close(CLOSE);
        let (own, brought) = shared.history.sessions();
        let mut seen = HashSet::new();
        let mut found: Vec<_> = all?
            .into_iter()
            // In the app's own folder it is one of its own that was deleted here.
            .filter(|o| !own.contains(&o.session) && !o.folder.starts_with(&shared.launch.cwd))
            .filter(|o| seen.insert(o.session.clone()))
            .map(|o| Outside {
                gone: !o.folder.is_dir(),
                brought: brought.contains(&o.session),
                ..o
            })
            .collect();
        found.sort_by_key(|o| std::cmp::Reverse(o.updated));
        let named = found
            .iter()
            .map(|o| (o.session.clone(), (home.clone(), o.clone())));
        *shared.outside.0.lock().unwrap() = named.collect();
        Ok(found)
    }

    /// `id` is a copy of that one, with all that was said, in its folder. No message is sent.
    pub fn bring_chat(&self, session: &str, id: &str) -> Result<(), Code> {
        let shared = &self.0;
        let listed = shared.outside.0.lock().unwrap().get(session).cloned();
        let (home, its) = listed.ok_or("stale")?;
        if !is_name(id) || shared.history.has(id) {
            return Err("stale");
        }
        if !its.folder.is_dir() {
            return Err("folderGone");
        }
        let account = self.account(&home)?;
        let told: Arc<Mutex<Told>> = Arc::new(Mutex::new(Told {
            id: id.to_owned(),
            at: its.updated,
            ..Told::default()
        }));
        let hears = told.clone();
        let (conn, can) = self.quiet(&home, move |params| {
            let mut told = hears.lock().unwrap();
            if params["sessionId"].as_str() == Some(&told.session) {
                told.hear(&params["update"]);
            }
        })?;
        let copy = if can {
            self.copy_told(&conn, session, &its, &told)
        } else {
            Err("bringFailed")
        };
        let kept = copy.and_then(|copy| {
            let turns = std::mem::take(&mut told.lock().unwrap().turns);
            let folders = Folders {
                cwd: Some(its.folder.clone()),
                ..Folders::default()
            };
            let of = (session, &*copy);
            let kept = match turns.is_empty() {
                true => Err("bringFailed"),
                false => shared
                    .history
                    .bring(
                        (&account, &home),
                        id,
                        of,
                        &its.title,
                        folders,
                        its.updated,
                        turns,
                    )
                    .map_err(|_| "notSaved" as Code),
            };
            if kept.is_err() {
                // Nobody would know of it.
                let _ = conn.call("session/delete", json!({"sessionId": copy}), CLOSE);
            }
            kept
        });
        conn.close(CLOSE);
        kept?;
        if let Some((_, its)) = shared.outside.0.lock().unwrap().get_mut(session) {
            its.brought = true;
        }
        Ok(())
    }

    /// The name of the copy, once it has been told whole.
    fn copy_told(
        &self,
        conn: &Conn,
        session: &str,
        its: &Outside,
        told: &Mutex<Told>,
    ) -> Result<String, Code> {
        let place = |session: &str| {
            let mut place = json!({"sessionId": session, "cwd": its.folder, "mcpServers": []});
            if let Some(only) = self.0.launch.dialect.only_asks() {
                place["_meta"] = only;
            }
            place
        };
        let call = |method, session: &str| {
            let said = conn.call(method, place(session), TELLS);
            said.map_err(|fail| match explain(fail, "bringFailed").0 {
                "signedOut" => "signedOut",
                _ => "bringFailed",
            })
        };
        let said = call("session/fork", session)?;
        let copy = said["sessionId"].as_str().filter(|c| *c != session);
        let copy = copy.ok_or("bringFailed" as Code)?.to_owned();
        told.lock().unwrap().session.clone_from(&copy);
        if let Err(code) = call("session/load", &copy) {
            let _ = conn.call("session/delete", json!({"sessionId": copy}), CLOSE);
            return Err(code);
        }
        Ok(copy)
    }

    /// The agent, opened only to list and to tell, and whether it can. What it asks for is told no.
    fn quiet(
        &self,
        home: &Home,
        hears: impl Fn(&Value) + Send + 'static,
    ) -> Result<(Arc<Conn>, bool), Code> {
        let shared = &self.0;
        let launch = &shared.launch;
        let ready = shared.check(&launch.cwd, home)?;
        let program = ready.program.as_ref().unwrap_or(&launch.program);
        let dialect = launch.dialect;
        let conn = Conn::start(
            program,
            launch,
            (&ready.args, &ready.env),
            move |conn, mut message| {
                if let Some(update) = message.pointer_mut("/params/update") {
                    dialect.plain(update);
                }
                match (message["method"].as_str(), message.get("id")) {
                    (Some("session/update"), None) => hears(&message["params"]),
                    (Some("session/request_permission"), Some(id)) => {
                        conn.send(outcome(id, None));
                    }
                    (_, Some(id)) => conn.send(json!({
                        "id": id, "error": {"code": -32601, "message": "Method not found"},
                    })),
                    _ => {}
                }
            },
        )
        .map_err(|_| "startFailed" as Code)?;
        // Closing the app closes it.
        shared.conns.lock().unwrap().push(Arc::downgrade(&conn));
        let hello = json!({
            "protocolVersion": 1,
            "clientCapabilities": {"session": {"cursors": {}}},
            "clientInfo": {"name": "len-desktop", "version": env!("CARGO_PKG_VERSION")},
        });
        let hello = conn.call("initialize", hello, super::START).map_err(|_| {
            conn.close(CLOSE);
            "startFailed" as Code
        })?;
        let can = &hello["agentCapabilities"];
        let has = |what: &str| can["sessionCapabilities"][what].is_object();
        Ok((
            conn,
            can["loadSession"] == true && has("list") && has("fork"),
        ))
    }
}

fn pages(conn: &Conn) -> Result<Vec<Outside>, Code> {
    let since = now().saturating_sub(DAYS);
    let (mut found, mut cursor) = (vec![], Value::Null);
    for _ in 0..PAGES {
        let mut asks = json!({});
        if cursor.is_string() {
            asks["cursor"] = cursor;
        }
        let mut page =
            conn.call("session/list", asks, super::START)
                .map_err(|fail| match explain(fail, "bringFailed").0 {
                    "signedOut" => "signedOut",
                    _ => "bringFailed" as Code,
                })?;
        let mut old = false;
        for one in page["sessions"].as_array().into_iter().flatten() {
            let read = || {
                Some(Outside {
                    session: one["sessionId"].as_str()?.to_owned(),
                    folder: PathBuf::from(one["cwd"].as_str()?),
                    title: one["title"].as_str().unwrap_or_default().trim().to_owned(),
                    updated: one["updatedAt"].as_str().and_then(millis)?,
                    gone: false,
                    brought: false,
                })
            };
            match read() {
                Some(one) if one.updated < since => old = true,
                Some(one) if one.folder.is_absolute() => found.push(one),
                _ => {}
            }
        }
        cursor = page["nextCursor"].take();
        if old || !cursor.is_string() {
            break;
        }
    }
    Ok(found)
}
