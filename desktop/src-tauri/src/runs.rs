//! The turns of the local conversations. One agent process per conversation, so that closing one that doesn't answer
//! never touches another. Every turn ends exactly once, and nothing follows its end.

use crate::{
    accounts::{Accounts, Home},
    acp::{Code, Conn, Fail, Launch, Ready},
    allowed::Until,
    branch,
    branches::{self, Closing, Copy, Desk, Left, Place as Chosen},
    browser::{self, SiteAsk},
    commands::Who,
    commands_of::{self, Given},
    dialect::{wants_openlen, Dialect},
    doorway::{self, Door, Doorway},
    family::{self, ChatRef, Family, Over},
    files::{self, Attached},
    history::{
        is_name, now, Change, Context, Delivered, Earlier, Edit, Ending, Entry, Folders, History,
        Mark, Origin, Parent, Peer, Review, Sent, Step, Task, Turn,
    },
    mentions,
    models::{self, Pick},
    openlen::{self, About, Draft, Link, Tracker},
    others::{self, ChatsAsk},
    outputs::{self, Output},
    questions::{self, Question, Said},
    review,
    snapshots::{Plan, Returned, Snapshots},
    uploads,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, channel, Receiver},
        Arc, Mutex, OnceLock, Weak,
    },
    time::{Duration, Instant},
};

mod bring;
mod present;
use bring::Listed;
pub use bring::Outside;
pub use present::{tool as present_tool, PRESENT};

const START: Duration = Duration::from_secs(60);
/// For the agent to take in what is added while it works.
const ADD: Duration = Duration::from_secs(20);
/// How long an agent has to say its commands once its session is open.
const TOLD: Duration = Duration::from_secs(8);
/// For the agent to write its history down once nobody needs it.
const CLOSE: Duration = Duration::from_millis(1500);
/// While it writes, how often what it has said is put on disk.
const SAVE: Duration = Duration::from_secs(1);
/// The longest change of a file that is kept whole.
const LONG: usize = 200_000;
const AUTH_REQUIRED: i64 = -32000;
/// The plan has nothing left until it is back: the adapter says it apart from other failures.
const QUOTA_EXCEEDED: i64 = -32003;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    pub thread_id: String,
    pub run_id: String,
    pub project_id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Context(Context),
    Delta {
        text: String,
    },
    Tool {
        id: String,
        label: String,
        state: &'static str,
        /// What it does, in ACP's words: `read`, `edit`, `execute`, `fetch`…
        #[serde(rename = "does")]
        kind: Option<String>,
        /// What it left written, once it is over.
        #[serde(skip_serializing_if = "Option::is_none")]
        output: Option<String>,
        /// It launched a subagent.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        helper: bool,
        /// A subagent's own: the step that launched it.
        #[serde(skip_serializing_if = "Option::is_none")]
        of: Option<String>,
    },
    Permission {
        id: String,
        title: String,
        /// What exactly it would do, as the agent sent it.
        detail: Option<String>,
        options: Vec<Choice>,
        /// When it is for one of OpenLen's tools.
        openlen: Option<About>,
        /// When it is for the browser to be at a site.
        site: Option<SiteAsk>,
        /// When it is to see the person's chats with another agent.
        #[serde(skip_serializing_if = "Option::is_none")]
        chats: Option<ChatsAsk>,
        /// When it isn't a permission: what the agent asks, to be answered with `ANSWER` or `SKIP`.
        #[serde(skip_serializing_if = "Option::is_none")]
        questions: Option<Vec<Question>>,
    },
    /// How the draft of the OpenLen project is now.
    Project {
        draft: Draft,
    },
    /// What a step that ended well changed in files. Said again, it takes the place of the one before.
    Change(Change),
    /// What other chats of its family said to it: the turn begins with that, and with `pick`.
    From {
        peers: Vec<Peer>,
        pick: Pick,
    },
    /// What the turn has cost so far, in hundredths of a credit, and what is left.
    Spent {
        spent: u64,
        balance: f64,
    },
    /// Its list of things to do, whole each time.
    Tasks {
        tasks: Vec<Task>,
    },
    /// Every file it has given the person in this turn.
    Delivered {
        files: Vec<Delivered>,
    },
    /// The agent changed how much it asks, as when a plan is accepted.
    Mode {
        mode: &'static str,
    },
    /// The model is busy and the agent will ask it again by itself, or has just gone on.
    Retry {
        waiting: bool,
        /// In milliseconds since 1970, when it says.
        at: Option<u64>,
    },
    /// The permission no longer waits for anybody.
    Settled {
        id: String,
        /// What the person said. Absent when nobody did.
        allowed: Option<bool>,
    },
    End {
        reason: &'static str,
        code: Option<Code>,
        /// The agent's own words, when it gave any.
        detail: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct Update {
    pub key: Key,
    pub seq: u64,
    pub event: Event,
}

/// What the person sends, and how they want it answered.
#[derive(Debug, Clone, Default)]
pub struct Message {
    pub text: String,
    pub pick: Pick,
    pub files: Vec<Attached>,
    /// What its text points at with an `@`, as `mentions::list` names it.
    pub mentions: Vec<String>,
    /// Only with what the person already pays: charged apart, nothing is sent.
    pub plan_only: bool,
    /// On which branch, or in a copy apart: only the first one says it.
    pub place: Chosen,
    /// What other chats of its family said to it, and as its agent reads it: before the text.
    pub peers: Vec<Peer>,
    pub before: Option<String>,
}

/// The chats it opens and the one that opened it, and how its agent asks for that.
struct Kin {
    of: Who,
    family: Arc<Family>,
    doorway: Doorway,
}
impl Kin {
    fn chat(&self, id: &str) -> ChatRef {
        let id = id.to_owned();
        ChatRef { of: self.of, id }
    }
}

/// What a question is answered with, instead of a permission's options.
pub const ANSWER: &str = "answer";
pub const SKIP: &str = "skip";

/// Who waits for the person's answer.
enum Waits {
    /// The agent, with that request.
    Agent(Value),
    /// The agent, with that request, for the answer to these.
    Answers(Value, Vec<Question>),
    /// A piece of this app's, as the browser. It hears nothing if the turn ends first.
    App(Box<dyn FnOnce(&str) + Send>),
}
struct Asked {
    waits: Waits,
    /// Each option, and whether it lets the agent go on.
    options: Vec<(String, bool)>,
    call: Option<String>,
}

/// A step as the window last heard of it: its name, how it goes, what it does and what it left written.
type Told = (String, &'static str, Option<String>, Option<String>);

/// A subagent at work.
#[derive(Default)]
struct Helper {
    /// Nobody waits for it: its launch is over at once, and it goes on.
    apart: bool,
    /// The last thing it said: what it tells when nobody waits for it.
    said: String,
    message: Option<String>,
    /// What Codex calls its conversation.
    thread: Option<String>,
}

#[derive(Default)]
struct State {
    seq: u64,
    over: bool,
    stopping: bool,
    /// The agent owns the turn from here on: only it, or its death, ends it.
    prompted: bool,
    /// The words are on the wire: a stop before this would arrive ahead of them and be ignored.
    sent: bool,
    /// The agent can be told more while it works.
    steers: bool,
    asked: HashMap<String, Asked>,
    asks: u64,
    tools: HashMap<String, Told>,
    outputs: HashMap<String, Output>,
    /// The subagents, by the step that launched each.
    helpers: HashMap<String, Helper>,
    /// The steps of theirs, apart from its own: whose each is, and as the window last heard of it.
    helped: HashMap<String, (String, Option<Told>)>,
    /// What each step was asked to do: a permission may name only the step.
    inputs: HashMap<String, Value>,
    /// What each step changes, and whether it has already done it.
    changing: HashMap<String, (Vec<Edit>, bool)>,
    /// The steps that use a tool of a server's, however they are told later.
    foreign: HashSet<String>,
    /// The steps that ask for something of the family's.
    ours: HashSet<String>,
    /// The last thing it said, without what came before its steps.
    closing: String,
    spoke: bool,
    gap: bool,
    message: Option<String>,
    /// The turn as it will be read after a restart.
    kept: Turn,
    dirty: bool,
}

/// Where a turn is written down: known once the account is.
struct Place {
    account: String,
    home: Home,
    folders: Folders,
    session: Mutex<Option<String>>,
}

struct Run {
    key: Key,
    window: String,
    sink: Box<dyn Fn(Update) + Send + Sync>,
    state: Mutex<State>,
    agent: OnceLock<(Arc<Conn>, String)>,
    dialect: Dialect,
    history: Arc<History>,
    place: OnceLock<Place>,
    /// Its conversation's. Taken after `state`, never before.
    openlen: Arc<Mutex<Tracker>>,
    /// If it is a review, it only reads.
    origin: Origin,
    kin: Arc<OnceLock<Kin>>,
    /// What it is answered with, as it is now.
    pick: Arc<Mutex<Pick>>,
    snapshots: Option<Arc<Snapshots>>,
}

/// While it is held, a turn is changing its folder: how that is left is looked at when it goes.
struct Watched(Arc<Snapshots>, String);
impl Drop for Watched {
    fn drop(&mut self) {
        self.0.finish(&self.1);
    }
}

impl Run {
    /// Under the state's lock, so the sequence is the order they leave in.
    fn emit(&self, state: &mut State, event: Event) {
        let last = match &event {
            Event::Delta { text } => {
                state.kept.answer.push_str(text);
                false
            }
            Event::Tool {
                id,
                label,
                state: step,
                output,
                helper,
                of,
                ..
            } => {
                let step = Step {
                    id: id.clone(),
                    label: label.clone(),
                    state: (*step).to_owned(),
                    output: output.clone(),
                    helper: *helper,
                    of: of.clone(),
                };
                match state.kept.tools.iter_mut().find(|t| t.id == *id) {
                    Some(old) => *old = step,
                    None => state.kept.tools.push(step),
                }
                false
            }
            Event::End {
                reason,
                code,
                detail,
            } => {
                state.kept.ended = Some(now());
                state.kept.end = Some(Ending {
                    reason: (*reason).to_owned(),
                    code: code.map(str::to_owned),
                    detail: detail.clone(),
                });
                true
            }
            Event::Change(change) => {
                let kept = &mut state.kept.changes;
                match kept.iter_mut().find(|c| c.id == change.id) {
                    Some(old) => old.clone_from(change),
                    None => kept.push(change.clone()),
                }
                false
            }
            Event::Tasks { tasks } => {
                state.kept.tasks.clone_from(tasks);
                false
            }
            Event::Delivered { files } => {
                state.kept.delivered.clone_from(files);
                false
            }
            Event::Context(context) => {
                state.kept.context = Some(*context);
                false
            }
            Event::Spent { spent, .. } => {
                state.kept.spent = *spent;
                false
            }
            Event::Permission { .. }
            | Event::Project { .. }
            | Event::From { .. }
            | Event::Mode { .. }
            | Event::Retry { .. }
            | Event::Settled { .. } => false,
        };
        // Before the page hears of it: one that asks again right after the end finds the whole turn.
        state.dirty = true;
        if last {
            self.save(state);
        }
        let seq = state.seq;
        state.seq += 1;
        (self.sink)(Update {
            key: self.key.clone(),
            seq,
            event,
        });
    }

    /// A disk that fails doesn't stop the conversation: it only won't be there tomorrow.
    fn save(&self, state: &mut State) {
        let Some(place) = self.place.get() else {
            return;
        };
        let session = place.session.lock().unwrap().clone();
        let written = self.history.save(
            &place.account,
            &place.home,
            &self.key.thread_id,
            session.as_deref(),
            self.openlen.lock().unwrap().project(),
            &place.folders,
            &self.origin,
            &state.kept,
        );
        if let Err(e) = written {
            eprintln!("history: {e}");
        }
        state.dirty = false;
    }

    /// From here on the turn is written down.
    fn keep(&self, account: &str, home: &Home, folders: &Folders, session: Option<String>) {
        let place = self.place.get_or_init(|| Place {
            account: account.to_owned(),
            home: home.clone(),
            folders: folders.clone(),
            session: Mutex::default(),
        });
        *place.session.lock().unwrap() = session;
        let mut state = self.state.lock().unwrap();
        if !state.over {
            self.save(&mut state);
        }
    }

    /// Files that go with its message besides the person's.
    fn gets(&self, files: &[Attached]) {
        let mut state = self.state.lock().unwrap();
        state.kept.files.extend(files.iter().map(sent));
        state.dirty = true;
    }

    fn forget_session(&self) {
        if let Some(place) = self.place.get() {
            *place.session.lock().unwrap() = None;
        }
    }

    fn end(&self, reason: &'static str, code: Option<Code>, detail: Option<String>) {
        let mut state = self.state.lock().unwrap();
        if state.over {
            return;
        }
        let asked = std::mem::take(&mut state.asked);
        self.show(&mut state, Tracker::finish);
        if reason == "ok" {
            self.helpers_done(&mut state);
        }
        state.over = true;
        let told = self.told(&state, reason, code);
        // Before the window hears of it: it asks at once for what changed.
        if let Some(snapshots) = &self.snapshots {
            snapshots.closing(&self.key.thread_id);
        }
        // The family asks how the chats are: nothing of this one can be held meanwhile. It is over, so nothing follows.
        drop(state);
        // ChatGPT may end its turn with a question open: answered later, it would begin one that nobody follows.
        if let Some((conn, _)) = self.agent.get() {
            for a in asked.values() {
                if let Waits::Answers(request, _) = &a.waits {
                    conn.send(questions::unseen(self.dialect, request));
                }
            }
        }
        let kin = self.kin.get().map(|k| (k, k.chat(&self.key.thread_id)));
        if let Some((kin, chat)) = &kin {
            // Before the window hears of it: it may send the next message at once.
            kin.family.over(chat, &told);
        }
        let mut state = self.state.lock().unwrap();
        self.emit(
            &mut state,
            Event::End {
                reason,
                code,
                detail,
            },
        );
        drop(state);
        if let Some((kin, chat)) = &kin {
            kin.family.settle(chat);
        }
    }

    /// What its family is told of the turn.
    fn told(&self, state: &State, reason: &'static str, code: Option<Code>) -> Over {
        let folders = self.place.get().map(|p| &p.folders);
        let own = folders.and_then(|f| f.cwd.as_deref());
        let mut files: Vec<String> = vec![];
        for edit in state.kept.changes.iter().flat_map(|c| &c.edits) {
            let path = Path::new(&edit.path);
            let path = own.and_then(|o| path.strip_prefix(o).ok()).unwrap_or(path);
            let path = path.to_string_lossy().replace('\\', "/");
            if !files.contains(&path) {
                files.push(path);
            }
        }
        Over {
            reason,
            code,
            said: state.closing.clone(),
            files,
            branch: folders
                .and_then(|f| f.copy.as_ref())
                .map(|c| c.branch.clone()),
            by_person: !(state.kept.text.is_empty() && state.kept.files.is_empty()),
            read: state.prompted,
        }
    }

    /// Tells the window how the project is, when what just happened changed it.
    fn show(&self, state: &mut State, change: impl FnOnce(&mut Tracker) -> Option<Draft>) {
        let draft = change(&mut self.openlen.lock().unwrap());
        if let Some(draft) = draft {
            self.emit(state, Event::Project { draft });
        }
    }

    fn is_over(&self) -> bool {
        self.state.lock().unwrap().over
    }

    fn ended_by_agent(&self, result: Result<Value, Fail>) {
        let stopping = self.state.lock().unwrap().stopping;
        match result {
            Ok(r) => match r["stopReason"].as_str() {
                Some("end_turn") => self.end("ok", None, None),
                Some("cancelled") => self.end("cancelled", None, None),
                Some("refusal") => self.end("failed", Some("refused"), None),
                Some("max_tokens" | "max_turn_requests") => self.end("limit", Some("limit"), None),
                _ => self.end("failed", Some("agent"), None),
            },
            Err(_) if stopping => self.end("cancelled", None, None),
            Err(fail) => {
                let (code, detail) = explain(fail, "agent");
                self.end("failed", Some(code), detail);
            }
        }
    }

    /// The files a step changes, once it has changed them. Whoever's step it is: a subagent's too.
    fn changed(&self, update: &Value) {
        let Some(id) = update["toolCallId"].as_str() else {
            return;
        };
        let mut state = self.state.lock().unwrap();
        if state.over {
            return;
        }
        if is_foreign(update) {
            state.foreign.insert(id.to_owned());
        }
        if is_ours(update) {
            state.ours.insert(id.to_owned());
        }
        let (edits, done) = state.changing.entry(id.to_owned()).or_default();
        let before = (edits.clone(), *done);
        // What it was going to change arrives first; what it did change replaces it, before or after its end.
        let now = edits_of(update);
        if !now.is_empty() {
            *edits = now;
        }
        match update["status"].as_str() {
            Some("completed") => *done = true,
            Some("failed") => *done = false,
            _ => {}
        }
        if !*done || edits.is_empty() || before == (edits.clone(), true) {
            return;
        }
        let change = Change {
            id: id.to_owned(),
            edits: edits.clone(),
        };
        self.emit(&mut state, Event::Change(change));
    }

    fn update(&self, update: &Value) {
        if matches!(
            update["sessionUpdate"].as_str(),
            Some("tool_call" | "tool_call_update")
        ) {
            self.changed(update);
        }
        // A subagent's words and steps are its own, not the answer's.
        if let Some(parent) = update["_meta"]["claudeCode"]["parentToolUseId"].as_str() {
            return self.help(update, parent);
        }
        let mut state = self.state.lock().unwrap();
        if state.over {
            return;
        }
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                let Some(text) = update["content"]["text"].as_str().filter(|t| !t.is_empty())
                else {
                    return;
                };
                let message = update["messageId"].as_str().map(str::to_owned);
                if message.is_some() && message != state.message {
                    state.gap = state.spoke;
                    state.message = message;
                }
                let gap = state.gap && state.spoke;
                if gap {
                    state.closing.clear();
                }
                state.closing += text;
                state.gap = false;
                state.spoke = true;
                let text = if gap {
                    format!("\n\n{text}")
                } else {
                    text.to_owned()
                };
                self.emit(&mut state, Event::Delta { text });
            }
            Some("cursor_update") => {
                // One before a message says nothing of how this one ends.
                let ends = |c: &&str| c.starts_with("after:");
                let cursor = update["cursorId"].as_str().filter(ends);
                let cursor = cursor.filter(|_| update["capabilities"]["fork"].is_object());
                if let Some((cursor, (_, session))) = cursor.zip(self.agent.get()) {
                    state.kept.mark = Some(Mark {
                        session: session.clone(),
                        cursor: cursor.to_owned(),
                    });
                    state.dirty = true;
                }
            }
            Some("tool_call" | "tool_call_update") => {
                self.show(&mut state, |t| t.seen(update));
                let Some(id) = update["toolCallId"].as_str() else {
                    return;
                };
                if update["rawInput"].is_object() {
                    let input = update["rawInput"].clone();
                    state.inputs.insert(id.to_owned(), input);
                }
                if self.helper_ended(&mut state, update) {
                    return;
                }
                let output = state.outputs.entry(id.to_owned()).or_default();
                output.hear(update);
                let output = output.told();
                let before = state.tools.get(id).cloned();
                let Some(mut now) = step_of(update, before.as_ref(), output) else {
                    return;
                };
                if let Some((name, _)) = hired(update) {
                    name.clone_into(&mut now.0);
                }
                let helper = launches(update, &mut state.helpers, id);
                if helper.is_some_and(|h| h.apart) && now.1 != "failed" {
                    // What it said is that it was launched.
                    (now.1, now.3) = ("running", None);
                }
                if before.as_ref() == Some(&now) {
                    return;
                }
                state.tools.insert(id.to_owned(), now.clone());
                state.gap = true;
                self.tell(&mut state, id, now, None);
            }
            Some("plan") => {
                let entries = update["entries"].as_array().into_iter().flatten();
                let tasks: Vec<_> = entries
                    .filter_map(|e| {
                        let status = e["status"].as_str()?;
                        ["pending", "in_progress", "completed"]
                            .contains(&status)
                            .then_some(Task {
                                content: e["content"].as_str()?.to_owned(),
                                status: status.to_owned(),
                            })
                    })
                    .collect();
                if state.kept.tasks != tasks {
                    self.emit(&mut state, Event::Tasks { tasks });
                }
            }
            Some("usage_update") => {
                let (used, size) = (update["used"].as_u64(), update["size"].as_u64());
                let (Some(used @ 1..), Some(size @ 1..)) = (used, size) else {
                    return;
                };
                let now = Context { used, size };
                if state.kept.context != Some(now) {
                    self.emit(&mut state, Event::Context(now));
                }
            }
            Some("session_info_update") => {
                let charged = &update["_meta"]["openlen/charged"];
                if let (Some(now), Some(balance)) = (
                    charged["centicredits"].as_u64(),
                    charged["balance"].as_f64(),
                ) {
                    let spent = state.kept.spent + now;
                    self.emit(&mut state, Event::Spent { spent, balance });
                    return;
                }
                let Some(retry) = update["_meta"].get("opencode/retry") else {
                    return;
                };
                let at = retry["nextRetryAt"].as_str().and_then(millis);
                let waiting = !retry.is_null();
                self.emit(&mut state, Event::Retry { waiting, at });
            }
            _ => {}
        }
    }

    fn tell(&self, state: &mut State, id: &str, told: Told, of: Option<String>) {
        let (label, step, kind, output) = told;
        let event = Event::Tool {
            id: id.to_owned(),
            label,
            state: step,
            kind,
            output,
            helper: state.helpers.contains_key(id),
            of,
        };
        self.emit(state, event);
    }

    /// What a subagent does and says, under the step that launched it. One that another one launched is that other's.
    fn help(&self, update: &Value, parent: &str) {
        let mut state = self.state.lock().unwrap();
        let state = &mut *state;
        if state.over {
            return;
        }
        let root = state.helped.get(parent).map(|(root, _)| root.clone());
        let root = root.unwrap_or_else(|| parent.to_owned());
        let Some(helper) = state.helpers.get_mut(&root) else {
            return;
        };
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") if root == parent => {
                let text = update["content"]["text"].as_str().unwrap_or_default();
                let message = update["messageId"].as_str().map(str::to_owned);
                if message != helper.message {
                    helper.said.clear();
                    helper.message = message;
                }
                helper.said += text;
            }
            Some("tool_call" | "tool_call_update") => {
                let Some(id) = update["toolCallId"].as_str() else {
                    return;
                };
                let output = state.outputs.entry(id.to_owned()).or_default();
                output.hear(update);
                let output = output.told();
                let entry = state.helped.entry(id.to_owned());
                let (_, before) = entry.or_insert_with(|| (root.clone(), None));
                let Some(mut now) = step_of(update, before.as_ref(), output) else {
                    return;
                };
                if now.1 != "failed" {
                    // It is for the subagent, and there may be hundreds.
                    now.3 = None;
                }
                if before.as_ref() == Some(&now) {
                    return;
                }
                *before = Some(now.clone());
                self.tell(state, id, now, Some(root));
            }
            _ => {}
        }
    }

    /// Codex tells that a subagent ended, or was stopped, as one more step: it is the end of that one's.
    fn helper_ended(&self, state: &mut State, update: &Value) -> bool {
        let step = match activity(update) {
            Some("completed") => "done",
            Some("interrupted") => "failed",
            _ => return false,
        };
        let its = update["rawInput"]["agentThreadId"].as_str();
        let launch = state
            .helpers
            .iter()
            .find(|(_, h)| h.thread.as_deref() == its && its.is_some());
        let Some(id) = launch.map(|(id, _)| id.clone()) else {
            return false;
        };
        let Some((label, before, kind, _)) = state.tools.get(&id).cloned() else {
            return false;
        };
        if before != step {
            let now = (label, step, kind, None);
            state.tools.insert(id.clone(), now.clone());
            self.tell(state, &id, now, None);
        }
        true
    }

    /// The agent doesn't end its turn before its subagents end: those nobody waited for are over too.
    fn helpers_done(&self, state: &mut State) {
        let apart = state.helpers.iter().filter(|(_, h)| h.apart);
        let apart: Vec<_> = apart.map(|(id, h)| (id.clone(), h.said.clone())).collect();
        for (id, said) in apart {
            let Some((label, "running", kind, _)) = state.tools.get(&id).cloned() else {
                continue;
            };
            let said = Some(outputs::report(&said)).filter(|s| !s.is_empty());
            let now = (label, "done", kind, said);
            state.tools.insert(id.clone(), now.clone());
            self.tell(state, &id, now, None);
        }
    }

    /// Says yes for the person to what they have already allowed. False when it is theirs to answer.
    fn lets(&self, conn: &Conn, request: &Value, params: &Value) -> bool {
        let state = self.state.lock().unwrap();
        let mut options = params["options"].as_array().into_iter().flatten();
        let yes = options.find(|o| o["kind"] == "allow_once");
        let Some(yes) = yes.and_then(|o| o["optionId"].as_str()) else {
            return false;
        };
        if state.over || state.stopping {
            return false;
        }
        conn.send(outcome(request, Some(yes)));
        true
    }

    /// It asks for something of this app's: a card, a word to a chat the person already opened, or the browser, which asks by
    /// itself for what it needs.
    fn is_ours(&self, params: &Value) -> bool {
        let call = &params["toolCall"];
        let step = call["toolCallId"].as_str().unwrap_or_default();
        is_ours(call) || self.state.lock().unwrap().ours.contains(step)
    }

    /// Says no for the person to what a review may not do, which is all but reading and running commands: those are
    /// asked for. False when it is for others to answer.
    fn refuses(&self, conn: &Conn, request: &Value, params: &Value) -> bool {
        if self.origin.review.is_none() {
            return false;
        }
        let state = self.state.lock().unwrap();
        let call = &params["toolCall"];
        let step = call["toolCallId"].as_str().unwrap_or_default();
        let told = state.tools.get(step).and_then(|t| t.2.as_deref());
        let kinds = [call["kind"].as_str(), told];
        let input = match &call["rawInput"] {
            Value::Null => state.inputs.get(step),
            input => Some(input),
        };
        // Codex says that it runs a command also to use a tool of a server's, or to change files.
        let runs = |k: &&str| {
            *k != "execute" || told == Some(*k) || input.is_some_and(|i| i["command"].is_string())
        };
        let reads = |k: &&str| ["read", "search", "fetch", "think", "execute"].contains(k);
        // Reading a file of keys would take it to another company.
        let keys = input.is_some_and(|i| {
            ["file_path", "filePath", "path", "AbsolutePath"]
                .iter()
                .any(|k| i[k].as_str().is_some_and(review::is_secret))
        }) || call["locations"].as_array().is_some_and(|l| {
            l.iter()
                .any(|p| p["path"].as_str().is_some_and(review::is_secret))
        });
        let good = kinds.iter().flatten().count() > 0
            && kinds.iter().flatten().all(|k| reads(k) && runs(k))
            && !is_foreign(call)
            && !state.foreign.contains(step)
            && !keys
            && edits_of(call).is_empty()
            && state.changing.get(step).is_none_or(|(e, _)| e.is_empty());
        if good {
            return false;
        }
        let mut options = params["options"].as_array().into_iter().flatten();
        let no = options.find(|o| o["kind"] == "reject_once");
        conn.send(outcome(request, no.and_then(|o| o["optionId"].as_str())));
        true
    }

    /// False when nobody can answer it any more.
    fn ask(&self, request: &Value, params: &Value) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.over || state.stopping {
            return false;
        }
        let offered = params["options"].as_array().into_iter().flatten();
        let allows: Vec<bool> = offered
            .clone()
            .map(|o| o["kind"].as_str().is_some_and(|k| k.starts_with("allow")))
            .collect();
        let options: Vec<Choice> = offered
            .filter_map(|o| {
                Some(Choice {
                    id: o["optionId"].as_str()?.to_owned(),
                    label: o["name"].as_str()?.to_owned(),
                })
            })
            .collect();
        if options.is_empty() {
            return false;
        }
        let call = &params["toolCall"];
        let step = call["toolCallId"].as_str().unwrap_or_default();
        let told = state.tools.get(step).map(|(label, ..)| label.clone());
        let title = call["title"].as_str().map(str::to_owned);
        let title = title.or(told).unwrap_or_default();
        let input = match &call["rawInput"] {
            Value::Null => state.inputs.get(step).cloned().unwrap_or_default(),
            input => input.clone(),
        };
        let same = input["command"].as_str().map(str::trim) == Some(title.trim());
        let edits = state.changing.get(step).map(|(edits, _)| written(edits));
        let detail = if input.is_object() && !same {
            Some(serde_json::to_string_pretty(&input).unwrap_or_default())
        } else {
            edits.filter(|e| !same && !e.is_empty())
        };
        let openlen = self.openlen.lock().unwrap().asked(call);
        state.asks += 1;
        let id = format!("p{}", state.asks);
        state.asked.insert(
            id.clone(),
            Asked {
                waits: Waits::Agent(request.clone()),
                options: options.iter().map(|o| o.id.clone()).zip(allows).collect(),
                call: call["toolCallId"].as_str().map(str::to_owned),
            },
        );
        self.emit(
            &mut state,
            Event::Permission {
                id,
                title,
                detail,
                options,
                openlen,
                site: None,
                chats: None,
                questions: None,
            },
        );
        true
    }

    /// Shows the person what the agent asks. False when nobody can answer it any more.
    fn question(&self, request: &Value, questions: Vec<Question>) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.over || state.stopping {
            return false;
        }
        state.asks += 1;
        let id = format!("p{}", state.asks);
        let asked = Asked {
            waits: Waits::Answers(request.clone(), questions.clone()),
            options: vec![(ANSWER.into(), true), (SKIP.into(), false)],
            call: None,
        };
        state.asked.insert(id.clone(), asked);
        self.emit(
            &mut state,
            Event::Permission {
                id,
                title: questions[0].question.clone(),
                detail: None,
                options: vec![],
                openlen: None,
                site: None,
                chats: None,
                questions: Some(questions),
            },
        );
        true
    }

    /// Asks the person whether the browser may be there. None when nobody can answer it any more.
    fn ask_site(&self, site: SiteAsk) -> Option<Receiver<Option<Until>>> {
        let (tells, hears) = channel();
        // Of their own network, it is for that time.
        let options: &[_] = if site.home {
            &[("yes", "Yes")]
        } else {
            &[
                ("chat", "In this chat"),
                ("app", "Until the app closes"),
                ("always", "Always"),
            ]
        };
        let hear = move |option: &str| {
            let _ = tells.send(match option {
                "yes" | "chat" => Some(Until::Chat),
                "app" => Some(Until::App),
                "always" => Some(Until::Always),
                _ => None,
            });
        };
        self.ask_for(site.host.clone(), options, Some(site), None, Box::new(hear))
            .then_some(hears)
    }
    /// The same, whether the agent may see their chats with another one.
    fn ask_chats(&self, chats: ChatsAsk) -> Option<Receiver<bool>> {
        let (tells, hears) = channel();
        let hear = move |option: &str| {
            let _ = tells.send(option == "yes");
        };
        let title = chats.of.name().into();
        self.ask_for(title, &[("yes", "Yes")], None, Some(chats), Box::new(hear))
            .then_some(hears)
    }
    /// Any of those, or a no. False when nobody can answer it any more.
    fn ask_for(
        &self,
        title: String,
        yes: &[(&str, &str)],
        site: Option<SiteAsk>,
        chats: Option<ChatsAsk>,
        hear: Box<dyn FnOnce(&str) + Send>,
    ) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.over || state.stopping {
            return false;
        }
        state.asks += 1;
        let id = format!("p{}", state.asks);
        let asked = Asked {
            waits: Waits::App(hear),
            options: yes
                .iter()
                .map(|(id, _)| ((*id).to_owned(), true))
                .chain([("no".into(), false)])
                .collect(),
            call: None,
        };
        state.asked.insert(id.clone(), asked);
        let option = |id: &str, label: &str| Choice {
            id: id.into(),
            label: label.into(),
        };
        self.emit(
            &mut state,
            Event::Permission {
                id,
                title,
                detail: None,
                options: yes
                    .iter()
                    .map(|(id, label)| option(id, label))
                    .chain([option("no", "No")])
                    .collect(),
                openlen: None,
                site,
                chats,
                questions: None,
            },
        );
        true
    }

    fn withdraw(&self, request: &Value) {
        let mut state = self.state.lock().unwrap();
        let found = state
            .asked
            .iter()
            .find(
                |(_, a)| matches!(&a.waits, Waits::Agent(r) | Waits::Answers(r, _) if r == request),
            )
            .map(|(id, _)| id.clone());
        if let Some(id) = found {
            state.asked.remove(&id);
            let allowed = None;
            self.emit(&mut state, Event::Settled { id, allowed });
        }
    }
}

fn sent(file: &Attached) -> Sent {
    Sent {
        name: file.name.clone(),
        size: file.size,
    }
}

/// `/compact` is; `/src/a.ts is wrong` isn't.
fn is_command(text: &str) -> bool {
    let word = text.split_whitespace().next().unwrap_or_default();
    word.strip_prefix('/')
        .is_some_and(|w| !w.is_empty() && !w.contains(['/', '.']))
}

/// A step as it is after that update. None until it has a name.
fn step_of(update: &Value, before: Option<&Told>, output: Option<String>) -> Option<Told> {
    let title = update["title"].as_str().filter(|t| !t.is_empty());
    let label = title.or(before.map(|b| b.0.as_str()))?.to_owned();
    let step = match update["status"].as_str() {
        Some("completed") => "done",
        Some("failed") => "failed",
        Some(_) => "running",
        None => before.map_or("running", |b| b.1),
    };
    let kind = update["kind"].as_str().map(str::to_owned);
    let kind = kind.or_else(|| before.and_then(|b| b.2.clone()));
    Some((label, step, kind, output))
}

/// What that step tells of a subagent of Codex's. It never tells what one does or says.
fn activity(step: &Value) -> Option<&str> {
    step["rawInput"]["activityKind"].as_str()
}

/// The name and the conversation of the subagent that Codex launches with that step.
fn hired(step: &Value) -> Option<(&str, &str)> {
    if activity(step) != Some("started") {
        return None;
    }
    let input = &step["rawInput"];
    let name = input["agentPath"].as_str()?.rsplit('/').next()?;
    Some((name, input["agentThreadId"].as_str()?)).filter(|_| !name.is_empty())
}

/// Whether that step launches a subagent.
fn is_launch(step: &Value) -> bool {
    let tool = step["_meta"]["claudeCode"]["toolName"].as_str();
    matches!(tool, Some("Agent" | "Task")) || hired(step).is_some()
}

/// The subagent that step launches, if it does.
fn launches<'a>(
    update: &Value,
    helpers: &'a mut HashMap<String, Helper>,
    id: &str,
) -> Option<&'a Helper> {
    if is_launch(update) {
        helpers.entry(id.to_owned()).or_default();
    }
    let helper = helpers.get_mut(id)?;
    if let Some((_, thread)) = hired(update) {
        helper.apart = true;
        helper.thread = Some(thread.to_owned());
    }
    let told = &update["_meta"]["claudeCode"]["toolResponse"];
    helper.apart |= update["rawInput"]["run_in_background"] == true
        || told["isAsync"] == true
        || told["status"] == "async_launched";
    Some(helper)
}

/// Whether that step uses a tool of a server's.
fn is_foreign(step: &Value) -> bool {
    let tool = step["_meta"]["claudeCode"]["toolName"].as_str();
    let input = &step["rawInput"];
    tool.is_some_and(|t| t.starts_with("mcp__"))
        || input["server"].is_string()
        || input["serverName"].is_string()
        || input["ServerName"].is_string()
}

/// Whether it uses one of this app's tools.
fn is_ours(step: &Value) -> bool {
    let tool = step["_meta"]["claudeCode"]["toolName"].as_str();
    let tool = tool.and_then(|t| t.strip_prefix("mcp__")?.strip_prefix(doorway::SERVER));
    let tool = tool.and_then(|t| t.strip_prefix("__"));
    tool.is_some_and(|t| {
        [family::START, family::MESSAGE, uploads::NAME, PRESENT].contains(&t)
            || others::NAMES.contains(&t)
            || browser::NAMES.contains(&t)
    })
}

fn edits_of(update: &Value) -> Vec<Edit> {
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let places = list(&update["locations"]);
    let diffs = list(&update["content"]);
    // A file of keys that is named and isn't among those told: it is one of them, moved.
    let moved = places
        .iter()
        .filter_map(|p| p["path"].as_str())
        .any(|p| review::is_secret(p) && !diffs.iter().any(|d| d["path"].as_str() == Some(p)));
    let diffs = diffs.iter().filter(|c| c["type"] == "diff").enumerate();
    diffs
        .filter_map(|(i, diff)| {
            let path = diff["path"].as_str()?;
            let (old, new) = (diff["oldText"].as_str(), diff["newText"].as_str()?);
            let long = old.map_or(0, str::len) + new.len() > LONG;
            let place = places.get(i).filter(|p| p["path"] == path);
            Some(Edit {
                path: path.to_owned(),
                line: place.and_then(|p| p["line"].as_u64()),
                old: old.map(|t| if long { String::new() } else { t.to_owned() }),
                new: if long { String::new() } else { new.to_owned() },
                long,
                secret: moved,
            })
        })
        .collect()
}

/// Changes as the person reads them before saying yes.
fn written(edits: &[Edit]) -> String {
    let one = |e: &Edit| {
        let old = e.old.as_deref().unwrap_or_default();
        format!("{}\n{}", e.path, changed(old, &e.new))
    };
    edits.iter().map(one).collect::<Vec<_>>().join("\n")
}

/// What goes and what comes, with a few of the lines around that stay.
fn changed(old: &str, new: &str) -> String {
    const AROUND: usize = 3;
    const COMPARED: usize = 1_000_000;
    let (a, b): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let top = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let ends = a[top..].iter().rev().zip(b[top..].iter().rev());
    let end = ends.take_while(|(x, y)| x == y).count();
    let (x, y) = (&a[top..a.len() - end], &b[top..b.len() - end]);
    let mut all: Vec<(char, &str)> = a[..top].iter().map(|l| (' ', *l)).collect();
    // The longest both have from each place on. Two that are too long go whole: one out, the other in.
    let compared = x.len() * y.len() <= COMPARED;
    let wide = y.len() + 1;
    let mut same = vec![0u32; if compared { (x.len() + 1) * wide } else { 0 }];
    if compared {
        for i in (0..x.len()).rev() {
            for j in (0..y.len()).rev() {
                same[i * wide + j] = if x[i] == y[j] {
                    same[(i + 1) * wide + j + 1] + 1
                } else {
                    same[(i + 1) * wide + j].max(same[i * wide + j + 1])
                };
            }
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < x.len() || j < y.len() {
        if compared && i < x.len() && j < y.len() && x[i] == y[j] {
            all.push((' ', x[i]));
            (i, j) = (i + 1, j + 1);
        } else if i < x.len()
            && (j == y.len() || !compared || same[(i + 1) * wide + j] >= same[i * wide + j + 1])
        {
            all.push(('-', x[i]));
            i += 1;
        } else {
            all.push(('+', y[j]));
            j += 1;
        }
    }
    all.extend(a[a.len() - end..].iter().map(|l| (' ', *l)));
    // Only the ends of the lines change, which can't be seen: all of it is said to.
    if all.iter().all(|(sign, _)| *sign == ' ') && old != new {
        let whole = a.iter().map(|l| ('-', *l));
        all = whole.chain(b.iter().map(|l| ('+', *l))).collect();
    }
    let mut near = vec![false; all.len()];
    for at in (0..all.len()).filter(|n| all[*n].0 != ' ') {
        near[at.saturating_sub(AROUND)..(at + AROUND + 1).min(all.len())].fill(true);
    }
    let mut said = String::new();
    for (n, (sign, line)) in all.iter().enumerate() {
        if near[n] {
            said += &format!("{sign} {line}\n");
        } else if n == 0 || near[n - 1] {
            said += "…\n";
        }
    }
    said
}

/// Of `2026-10-02T12:00:05.000Z`, the only way it is told.
pub(crate) fn millis(iso: &str) -> Option<u64> {
    let (date, time) = iso.strip_suffix('Z')?.split_once('T')?;
    let numbers = |text: &str, by| -> Option<Vec<u64>> {
        let parts = text.split(by);
        parts.map(|p| p.parse().ok()).collect()
    };
    let (time, more) = time.split_once('.').unwrap_or((time, "0"));
    let (date, time) = (numbers(date, '-')?, numbers(time, ':')?);
    let ([year, month @ 1..=12, day @ 1..=31], [hours, minutes, seconds]) = (&*date, &*time) else {
        return None;
    };
    // Counted from March, so that February's last day is the year's.
    let year = if *month > 2 {
        *year
    } else {
        year.checked_sub(1)?
    };
    let days = 365 * year + year / 4 - year / 100 + year / 400;
    let days = days + (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days = days.checked_sub(719_468)?;
    let more: u64 = format!("{more:0<3}").get(..3)?.parse().ok()?;
    Some((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 + more)
}

fn outcome(request: &Value, option: Option<&str>) -> Value {
    let outcome = match option {
        Some(id) => json!({"outcome": "selected", "optionId": id}),
        None => json!({"outcome": "cancelled"}),
    };
    json!({"id": request, "result": {"outcome": outcome}})
}

fn explain(fail: Fail, otherwise: Code) -> (Code, Option<String>) {
    match fail {
        Fail::Exited => ("exited", None),
        Fail::Timeout => ("startFailed", None),
        Fail::Rpc {
            code: AUTH_REQUIRED,
            ..
        } => ("signedOut", None),
        Fail::Rpc {
            code: QUOTA_EXCEEDED,
            message,
        } => (
            "spent",
            Some(message).filter(|m| !m.is_empty() && m != "no_credits"),
        ),
        // Len's own (`desktop/agent/session.ts`).
        Fail::Rpc { code: -32010, .. } => ("updateApp", None),
        Fail::Rpc { code: -32011, .. } => ("lenBusy", None),
        Fail::Rpc { code: -32012, .. } => ("modelPlan", None),
        Fail::Rpc { code: -32013, .. } => ("lenOff", None),
        Fail::Rpc { code: -32014, .. } => ("offline", None),
        Fail::Rpc { code: -32015, .. } => ("tooLong", None),
        // The adapters' words for the agent's own death: they live on, without the session.
        Fail::Rpc { message, .. }
            if message.contains("process exited") || message.contains("process has exited") =>
        {
            ("exited", None)
        }
        Fail::Rpc { message, .. } => (otherwise, Some(message).filter(|m| !m.is_empty())),
    }
}

#[derive(Default)]
struct Thread {
    /// Held for a whole turn: the next one waits until the agent has let go of this one.
    live: Mutex<Option<Live>>,
    current: Mutex<Option<Arc<Run>>>,
    openlen: Arc<Mutex<Tracker>>,
    /// In which account its last turn went.
    home: Mutex<Home>,
    /// What it was last answered with.
    pick: Arc<Mutex<Pick>>,
}
struct Live {
    conn: Arc<Conn>,
    /// It takes in what is said while it works.
    steers: bool,
    dialect: Dialect,
    turn: Slot,
    session: String,
    account: String,
    way: Option<String>,
    folders: Folders,
    /// What it was last told to answer with.
    choice: Pick,
    /// How much it asks, as the agent last said.
    mode: Mode,
    /// To its family: it closes with it.
    _door: Option<Door>,
}
type Mode = Arc<Mutex<String>>;

impl Thread {
    fn is_working(&self) -> bool {
        let current = self.current.lock().unwrap();
        current.as_ref().is_some_and(|r| !r.is_over())
    }

    /// Its process goes once the turn it may be in has ended; the next message opens another.
    fn close(self: Arc<Self>) {
        std::thread::spawn(move || {
            let live = self.live.lock().unwrap().take();
            if let Some(live) = live {
                live.conn.close(CLOSE);
            }
        });
    }
}

/// Whose turn it is in one connection. Empty between turns: what arrives then belongs to nobody.
type Slot = Arc<Mutex<Option<Arc<Run>>>>;

type GivenIn = HashMap<(Home, PathBuf), Vec<Given>>;

/// What an agent is opened for.
#[derive(Clone, Copy, PartialEq, Eq)]
enum For {
    Chat,
    Review,
    /// To say what it has. No message will be sent to it.
    Asking,
}

/// How its session begins.
enum Begin {
    New,
    Resume(String),
    /// A copy of another, as far as there.
    Fork(Mark),
}

struct Shared {
    launch: Launch,
    grace: Duration,
    history: Arc<History>,
    accounts: Arc<Accounts>,
    /// Whose each account is, as last asked. Not there: it couldn't work.
    works: Mutex<HashMap<Home, String>>,
    threads: Mutex<HashMap<String, Arc<Thread>>>,
    /// The folders chosen for conversations that haven't been written to since.
    chosen: Mutex<HashMap<String, Folders>>,
    /// The account that a conversation which hasn't begun was given. It stays when that account goes: another one
    /// never takes its place.
    given: Mutex<HashMap<String, Home>>,
    /// Where those that haven't begun will come from.
    origins: Mutex<HashMap<String, Origin>>,
    /// What was passed on to a conversation, until its agent gets a message: it goes with the next one.
    passed: Mutex<HashMap<String, Vec<Attached>>>,
    /// What one that begins with a copy is given if it can't be made.
    spare: Mutex<HashMap<String, Vec<Attached>>>,
    /// The commands each account's agent last said it has in each folder.
    given_in: Arc<Mutex<GivenIn>>,
    conns: Mutex<Vec<Weak<Conn>>>,
    link: Link,
    closing: Arc<AtomicBool>,
    /// The same one for every agent.
    desk: Arc<Desk>,
    /// The same for every agent too: how the folders were before and after each turn.
    snapshots: OnceLock<Arc<Snapshots>>,
    kin: Arc<OnceLock<Kin>>,
    outside: Listed,
}

/// What there is of a conversation that hasn't begun, to be kept until it does.
#[derive(Clone, Serialize, Deserialize)]
pub struct Unbegun {
    folders: Option<Folders>,
    /// Absent: the account that is chosen when it begins. In brackets: the usual one is a null, and it isn't the same.
    pub home: Option<(Home,)>,
    /// A review only reads because of this.
    origin: Option<Origin>,
    spare: Option<Vec<Attached>>,
}

/// Where a conversation works, as the window shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Where {
    pub folder: PathBuf,
    /// It is the app's own: nobody has chosen another.
    pub own: bool,
    /// The git branch that folder is on, if it has one.
    pub branch: Option<String>,
    pub more: Vec<PathBuf>,
    /// It no longer moves: only more folders can be added.
    pub begun: bool,
    /// The folder is a copy that the app made of this one.
    pub copy: Option<PathBuf>,
    /// Its first message can go to another branch, or to a copy.
    pub choosable: bool,
    /// Another conversation is at work right there.
    pub shared: bool,
}

#[derive(Clone)]
pub struct Runs(Arc<Shared>);

impl Runs {
    /// `grace` is how long an agent has to stop when asked, before its process is closed.
    pub fn new(launch: Launch, grace: Duration, history: History) -> Runs {
        Runs::with_accounts(launch, grace, history, Arc::new(Accounts::none()))
    }

    pub fn with_accounts(
        launch: Launch,
        grace: Duration,
        history: History,
        accounts: Arc<Accounts>,
    ) -> Runs {
        Runs::beside(Arc::default(), launch, grace, history, accounts)
    }

    /// `desk`: where the other agents' conversations are at work.
    pub fn beside(
        desk: Arc<Desk>,
        launch: Launch,
        grace: Duration,
        history: History,
        accounts: Arc<Accounts>,
    ) -> Runs {
        Runs(Arc::new(Shared {
            desk,
            launch,
            grace,
            history: Arc::new(history),
            accounts,
            works: Mutex::default(),
            threads: Mutex::default(),
            chosen: Mutex::default(),
            given: Mutex::default(),
            origins: Mutex::default(),
            passed: Mutex::default(),
            spare: Mutex::default(),
            given_in: Arc::default(),
            conns: Mutex::default(),
            link: Link::default(),
            closing: Arc::default(),
            snapshots: OnceLock::new(),
            kin: Arc::default(),
            outside: Listed::default(),
        }))
    }

    /// From here on it is kept what each turn changes, whoever does it.
    pub fn photograph(&self, snapshots: Arc<Snapshots>) {
        let _ = self.0.snapshots.set(snapshots);
    }

    pub fn snapshots(&self) -> Option<&Arc<Snapshots>> {
        self.0.snapshots.get()
    }

    /// From here on its conversations can open others.
    pub fn join(&self, of: Who, family: Arc<Family>, doorway: Doorway) {
        let _ = self.0.kin.set(Kin {
            of,
            family,
            doorway,
        });
    }

    /// What the person says or, with `sent`, what its family does: the window only says which.
    pub fn say(
        &self,
        window: &str,
        key: Key,
        mut message: Message,
        sent: Option<&str>,
        sink: impl Fn(Update) + Send + Sync + 'static,
    ) -> Result<(), Code> {
        let Some(kin) = self.0.kin.get() else {
            return self.start(window, key, message, sink);
        };
        let chat = kin.chat(&key.thread_id);
        let family = &kin.family;
        if sent.is_some() {
            message = Message {
                pick: message.pick,
                ..Message::default()
            };
        } else {
            family.person_wrote(&chat);
        }
        // With something before it, the agent wouldn't obey it: it would read it.
        let taken = family.take(&chat, sent, is_command(&message.text))?;
        message.before.clone_from(&taken.before);
        message.peers.clone_from(&taken.peers);
        if let Some(pick) = &taken.pick {
            message.pick.clone_from(pick);
            message.place.copy = taken.copy;
        }
        let started = self.start(window, key, message, sink);
        started.inspect_err(|_| family.back(&chat, taken))
    }

    /// What its family needs to know of a conversation, whether or not it has begun.
    pub fn about(&self, id: &str) -> Option<family::About> {
        let known = self.0.history.known(id);
        let begun = known.is_some();
        let thread = self.0.threads.lock().unwrap().get(id).cloned();
        let origin = self.0.origin_of(id);
        if !begun && thread.is_none() && origin == Origin::default() {
            return None;
        }
        let run = thread.as_ref().and_then(|t| {
            let current = t.current.lock().unwrap();
            current.as_ref().map(|r| r.key.run_id.clone())
        });
        let folder = self.0.folders(id).cwd;
        let title = origin.parent.as_ref().map(|p| p.child.clone());
        let parent = origin.parent.as_ref().and_then(ChatRef::of);
        Some(family::About {
            title: known
                .as_ref()
                .map(|k| k.title.clone())
                .or(title)
                .unwrap_or_default(),
            begun,
            parent,
            review: origin.review.is_some(),
            spoken: known.is_some_and(|k| k.spoken),
            run,
            pick: thread
                .map(|t| t.pick.lock().unwrap().clone())
                .unwrap_or_default(),
            git: folder.is_some_and(|f| branches::can_choose(&f)),
        })
    }

    /// `child`, which hasn't begun, will do what another one gave it, where that one works.
    pub fn begin_child(
        &self,
        child: &str,
        from: &Runs,
        id: &str,
        parent: Parent,
    ) -> Result<(), Code> {
        if !is_name(child) || self.0.history.has(child) || !from.0.history.has(id) {
            return Err("stale");
        }
        // The copy the other one works in is its own: this one works there too, but doesn't take it with it.
        let folders = Folders {
            copy: None,
            ..from.0.folders(id)
        };
        self.0.chosen.lock().unwrap().insert(child.into(), folders);
        let mut origins = self.0.origins.lock().unwrap();
        origins.entry(child.into()).or_default().parent = Some(parent);
        Ok(())
    }

    pub fn start(
        &self,
        window: &str,
        key: Key,
        mut message: Message,
        sink: impl Fn(Update) + Send + Sync + 'static,
    ) -> Result<(), Code> {
        if self.0.closing.load(Ordering::SeqCst) {
            return Err("closing");
        }
        if !is_name(&key.thread_id) {
            return Err("stale");
        }
        if commands_of::is_account(&message.text) {
            return Err("accountCommand");
        }
        if commands_of::is_unseen(self.0.launch.dialect, &message.text) {
            return Err("unseenCommand");
        }
        let thread = self
            .0
            .threads
            .lock()
            .unwrap()
            .entry(key.thread_id.clone())
            .or_default()
            .clone();
        let origin = self.0.origin_of(&key.thread_id);
        self.0.pass(&key.thread_id, &origin, &mut message.files);
        let run = Arc::new(Run {
            window: window.to_owned(),
            sink: Box::new(sink),
            state: Mutex::new(State {
                kept: Turn {
                    id: key.run_id.clone(),
                    text: message.text.clone(),
                    from: message.peers.clone(),
                    files: message.files.iter().map(sent).collect(),
                    started: now(),
                    ..Turn::default()
                },
                ..State::default()
            }),
            agent: OnceLock::new(),
            dialect: self.0.launch.dialect,
            history: self.0.history.clone(),
            place: OnceLock::new(),
            openlen: thread.openlen.clone(),
            origin,
            kin: self.0.kin.clone(),
            pick: thread.pick.clone(),
            snapshots: self.0.snapshots.get().cloned(),
            key,
        });
        {
            let mut current = thread.current.lock().unwrap();
            if current.as_ref().is_some_and(|r| !r.is_over()) {
                return Err("busy");
            }
            *current = Some(run.clone());
        }
        // Now, not once its turn comes: the person may choose another meanwhile.
        let home = self.home_of(&run.key.thread_id);
        thread.home.lock().unwrap().clone_from(&home);
        thread.pick.lock().unwrap().clone_from(&message.pick);
        if !message.peers.is_empty() {
            let mut state = run.state.lock().unwrap();
            let (peers, pick) = (message.peers.clone(), message.pick.clone());
            run.emit(&mut state, Event::From { peers, pick });
        }
        self.0.link.heard(&message.text);
        let shared = self.0.clone();
        std::thread::spawn(move || shared.turn(&thread, &run, &home, message));
        Ok(())
    }

    fn find(&self, window: &str, key: &Key) -> Option<Arc<Run>> {
        let thread = self
            .0
            .threads
            .lock()
            .unwrap()
            .get(&key.thread_id)
            .cloned()?;
        let run = thread.current.lock().unwrap().clone()?;
        (run.window == window && run.key == *key).then_some(run)
    }

    pub fn history(&self) -> &History {
        &self.0.history
    }

    /// Where that conversation works.
    pub fn folders(&self, id: &str) -> Where {
        let folders = self.0.folders(id);
        let begun = self.0.history.has(id);
        let cwd = folders.cwd.as_deref();
        // One that goes on from another, or reviews it, works where that one does.
        let free = !begun && folders.copy.is_none() && self.0.origin_of(id) == Origin::default();
        Where {
            branch: cwd.and_then(branch::of),
            choosable: free && cwd.is_some_and(branches::can_choose),
            shared: cwd.is_some_and(|f| self.0.desk.is_taken(f, id)),
            copy: folders.copy.map(|c| c.of),
            own: folders.cwd.is_none(),
            folder: folders.cwd.unwrap_or_else(|| self.0.launch.cwd.clone()),
            more: folders.more,
            begun,
        }
    }

    /// What a message of that conversation can point at.
    pub fn mentionable(&self, id: &str) -> Vec<String> {
        let at = self.0.folders(id);
        mentions::list(at.cwd.as_deref(), &at.more)
    }

    /// The commands its agent gives there. Not known yet, one is opened only to be asked: no message is sent.
    pub fn commands(&self, id: &str) -> Result<Vec<Given>, Code> {
        let shared = &self.0;
        let home = self.home_of(id);
        let folder = shared.folders(id).cwd;
        let folder = folder.unwrap_or_else(|| shared.launch.cwd.clone());
        let place = (home.clone(), folder.clone());
        let known = || shared.given_in.lock().unwrap().get(&place).cloned();
        if let Some(known) = known() {
            return Ok(known);
        }
        if !folder.is_dir() {
            return Err("folderGone");
        }
        let ready = shared.check(&folder, &home)?;
        let folders = Folders {
            cwd: Some(folder),
            ..Folders::default()
        };
        let live = shared
            .open(&ready, &home, &folders, Begin::New, For::Asking, None)
            .map_err(|(code, _)| code)?;
        // They come by themselves, a little after the session.
        let until = Instant::now() + TOLD;
        while known().is_none() && !live.conn.is_closed() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(30));
        }
        if live.dialect == Dialect::OpenCode {
            // It would keep one more, empty.
            let gone = json!({"sessionId": live.session});
            let _ = live.conn.call("session/delete", gone, CLOSE);
        }
        live.conn.close(CLOSE);
        known().ok_or("noCommands")
    }

    /// The branches its first message can go to.
    pub fn branches(&self, id: &str) -> Vec<branches::Named> {
        let folder = self.0.folders(id).cwd;
        let begun = self.0.history.has(id);
        folder
            .filter(|_| !begun)
            .map_or(vec![], |f| branches::list(&f))
    }

    /// What deleting the copy that conversation works in would come to, if it has one.
    pub fn copy_of(&self, id: &str, used: impl Fn(&Path) -> bool) -> Option<Left> {
        let copy = self.0.folders(id).copy?;
        branches::left(&copy, used(&copy.folder))
    }

    /// The copy that folder is in, if one of these conversations began in it.
    pub fn copy_with(&self, folder: &Path) -> Option<Copy> {
        let chosen = self.0.chosen.lock().unwrap();
        let of = |f: &Folders| f.copy.clone().filter(|c| folder.starts_with(&c.folder));
        let copy = chosen.values().find_map(of);
        copy.or_else(|| self.0.history.copy_with(folder))
    }

    /// How that copy stands before the branch it came from, for that conversation.
    pub fn closing(&self, id: &str, copy: &Copy) -> Closing {
        branches::closing(copy, id, &self.0.desk, self.is_working(id))
    }

    /// Brings its commits to that branch, if all is as it was `seen`.
    pub fn bring_copy(
        &self,
        id: &str,
        copy: &Copy,
        seen: &str,
    ) -> Result<(), (Code, Option<String>)> {
        branches::join(copy, id, &self.0.desk, self.is_working(id), seen)
    }

    /// Another conversation of this agent works in that folder, or will.
    pub fn uses(&self, folder: &Path, but: &str) -> bool {
        let chosen = self.0.chosen.lock().unwrap();
        let mut chosen = chosen.iter();
        chosen.any(|(id, f)| id != but && f.uses(folder)) || self.0.history.uses(folder, but)
    }

    /// Where each conversation works, and when it was last active. Of those that haven't begun, the ones that already have
    /// a copy.
    pub fn places(&self) -> Vec<(String, Folders, u64)> {
        let mut all = self.0.history.places();
        let chosen = self.0.chosen.lock().unwrap().clone();
        for (id, folders) in chosen {
            if folders.copy.is_some() && !all.iter().any(|(known, ..)| *known == id) {
                all.push((id, folders, 0));
            }
        }
        all
    }

    /// Closes the agents that have that folder open, if none is at work.
    pub fn let_go(&self, folder: &Path) -> Result<(), Code> {
        let threads = self.0.threads.lock().unwrap().clone();
        for (id, thread) in threads {
            if !self.0.folders(&id).uses(folder) {
                continue;
            }
            // One that is beginning holds it, and may be waiting for this to end.
            let live = thread.live.try_lock().map_err(|_| "busy" as Code)?.take();
            if let Some(live) = live {
                live.conn.close(CLOSE);
            }
        }
        Ok(())
    }

    /// The same one for every agent.
    pub fn desk(&self) -> &Desk {
        &self.0.desk
    }

    /// Deletes the copy that conversation works in: its agent is closed first. Its branch stays.
    pub fn remove_copy(&self, id: &str, used: impl Fn(&Path) -> bool) -> Result<(), Code> {
        let Some(copy) = self.0.folders(id).copy else {
            return Ok(());
        };
        if self.is_working(id) {
            return Err("busy");
        }
        let thread = self.0.threads.lock().unwrap().get(id).cloned();
        let live = thread.and_then(|t| t.live.lock().unwrap().take());
        if let Some(live) = live {
            live.conn.close(CLOSE);
        }
        branches::remove(&copy, used(&copy.folder))
    }

    /// The first one of a new conversation is where it works; any other, one more that it can use.
    pub fn add_folder(&self, id: &str, folder: PathBuf) {
        let begun = self.0.history.has(id);
        let mut folders = self.0.folders(id);
        if folders.cwd.is_none() && !begun {
            folders.cwd = Some(folder);
        } else if folders.cwd.as_ref() != Some(&folder) && !folders.more.contains(&folder) {
            folders.more.push(folder);
        }
        let mut chosen = self.0.chosen.lock().unwrap();
        chosen.insert(id.to_owned(), folders);
    }

    /// Works in another one, while it hasn't begun.
    pub fn move_to(&self, id: &str, folder: PathBuf) {
        if self.0.history.has(id) {
            return;
        }
        let mut folders = self.0.folders(id);
        folders.more.retain(|f| *f != folder);
        folders.cwd = Some(folder);
        folders.copy = None;
        let mut chosen = self.0.chosen.lock().unwrap();
        chosen.insert(id.to_owned(), folders);
    }

    /// The person gives a conversation that hasn't begun to another agent: this one, with the folders they had chosen.
    /// The other keeps its own copy: they may change their mind before it gets here.
    pub fn take_folders(&self, id: &str, from: &Runs) {
        if self.0.history.has(id) || from.0.history.has(id) {
            return;
        }
        let theirs = from.0.chosen.lock().unwrap().get(id).cloned();
        let mut chosen = self.0.chosen.lock().unwrap();
        match theirs {
            Some(folders) => chosen.insert(id.to_owned(), folders),
            None => chosen.remove(id),
        };
    }

    pub fn remove_folder(&self, id: &str, folder: &Path) {
        let begun = self.0.history.has(id);
        let mut folders = self.0.folders(id);
        folders.more.retain(|f| f != folder);
        if !begun && folders.cwd.as_deref() == Some(folder) {
            folders.cwd = (!folders.more.is_empty()).then(|| folders.more.remove(0));
            folders.copy = None;
        }
        let mut chosen = self.0.chosen.lock().unwrap();
        chosen.insert(id.to_owned(), folders);
    }

    /// The person's sign-in to OpenLen.
    pub fn link(&self) -> &Link {
        &self.0.link
    }

    pub fn accounts(&self) -> &Accounts {
        &self.0.accounts
    }

    /// The account that conversation goes on in or, if it hasn't begun, would begin in.
    pub fn home_of(&self, id: &str) -> Home {
        let kept = self.0.history.home(id);
        let given = || self.0.given.lock().unwrap().get(id).cloned();
        kept.or_else(given)
            .unwrap_or_else(|| self.0.accounts.chosen())
    }

    /// `new`, which hasn't begun, will go on from `source`, one of `from`'s, which the window calls `of`: in its folders
    /// and, if that one is a review, as one. That one stays as it is.
    pub fn go_on(&self, new: &str, from: &Runs, of: &str, source: &str) -> Result<(), Code> {
        let earlier = from.0.history.leave_off(of, source).ok_or("stale")?;
        self.go_on_from(new, from, source, Some(earlier))
    }

    /// The same as far as `earlier` says; without it, nothing was said yet.
    pub fn go_on_from(
        &self,
        new: &str,
        from: &Runs,
        source: &str,
        earlier: Option<Earlier>,
    ) -> Result<(), Code> {
        if !is_name(new) || self.0.history.has(new) {
            return Err("stale");
        }
        if from.is_working(source) {
            return Err("busy");
        }
        let origin = Origin {
            review: from.review_of(source),
            earlier,
            parent: None,
        };
        let folders = from.0.folders(source);
        self.0.chosen.lock().unwrap().insert(new.into(), folders);
        self.0.origins.lock().unwrap().insert(new.into(), origin);
        Ok(())
    }

    /// The files of that conversation's folder while nobody is at work there, nor begins to be.
    fn at_rest<T>(
        &self,
        folder: Option<PathBuf>,
        does: impl FnOnce(&Snapshots, &Path) -> Result<T, Code>,
    ) -> Result<T, Code> {
        let (snapshots, folder) = self.snapshots().zip(folder).ok_or("noPhoto")?;
        // One that was deleted isn't begun again with a few files.
        if !folder.is_dir() {
            return Err("folderGone");
        }
        // One that has just ended is still being written down.
        let until = Instant::now() + Duration::from_millis(1500);
        let _turn = loop {
            let turn = self.0.desk.wait(&folder);
            if !self.0.desk.is_taken(&folder, "") {
                break turn;
            }
            drop(turn);
            if Instant::now() > until {
                return Err("busy");
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        if branch::is_mid(&folder) {
            return Err("merging");
        }
        does(snapshots, &folder)
    }

    /// Its turns from that one on.
    fn since(&self, id: &str, turn: &str) -> Result<Vec<(String, Turn)>, Code> {
        let mut turns = self.told(id).ok_or("stale")?.0;
        let at = turns.iter().position(|t| t.id == turn).ok_or("stale")?;
        let turns = turns.drain(at..).map(|t| (id.to_owned(), t));
        Ok(turns.collect())
    }

    /// What giving back the files as they were before that message would do.
    pub fn plan_return(&self, id: &str, turn: &str) -> Plan {
        let plan = self.since(id, turn).and_then(|turns| {
            let folder = self.0.folders(id).cwd;
            self.at_rest(folder, |all, folder| Ok(all.plan(&turns, folder)))
        });
        plan.unwrap_or_else(|code| Plan {
            cant: Some(code),
            ..Plan::default()
        })
    }

    /// Does it with those. `new`: the conversation that goes on from there, and can undo it.
    pub fn return_files(
        &self,
        id: &str,
        turn: &str,
        new: &str,
        files: &[String],
    ) -> Result<Returned, Code> {
        let turns = self.since(id, turn)?;
        self.at_rest(self.0.folders(id).cwd, |all, folder| {
            all.put_back(new, &turns, folder, files)
        })
    }

    pub fn undo_return(&self, id: &str) -> Result<Returned, Code> {
        let folder = self.snapshots().and_then(|s| s.returned_in(id));
        let folder = folder.ok_or("noUndo")?;
        self.at_rest(Some(folder), |all, _| all.undo(id))
    }

    /// `new` will begin with a copy of what its agent keeps of another; if it can't be made, with these.
    pub fn spare(&self, new: &str, files: Vec<Attached>) {
        self.0.spare.lock().unwrap().insert(new.into(), files);
    }

    /// None: it has begun, and all of it is written down.
    pub fn unbegun(&self, id: &str) -> Result<Option<Unbegun>, Code> {
        if !is_name(id) {
            return Err("stale");
        }
        let shared = &self.0;
        Ok((!shared.history.has(id)).then(|| Unbegun {
            folders: shared.chosen.lock().unwrap().get(id).cloned(),
            home: shared.given.lock().unwrap().get(id).cloned().map(|h| (h,)),
            origin: shared.origins.lock().unwrap().get(id).cloned(),
            spare: shared.spare.lock().unwrap().get(id).cloned(),
        }))
    }

    /// The app opened again.
    pub fn put_back(&self, id: &str, was: Unbegun) {
        fn put<T>(all: &Mutex<HashMap<String, T>>, id: &str, its: Option<T>) {
            if let Some(its) = its {
                all.lock().unwrap().insert(id.to_owned(), its);
            }
        }
        let shared = &self.0;
        put(&shared.chosen, id, was.folders);
        put(&shared.given, id, was.home.map(|(h,)| h));
        put(&shared.origins, id, was.origin);
        put(&shared.spare, id, was.spare);
    }

    /// `id`, if it hasn't begun, goes in that account whichever is chosen.
    pub fn begin_in(&self, id: &str, home: Home) {
        self.0.given.lock().unwrap().insert(id.into(), home);
    }

    /// `id`, which hasn't begun, will review what `review.id` changed, where that one works. It only reads.
    pub fn begin_review(&self, id: &str, from: &Runs, review: Review) -> Result<(), Code> {
        let gone = !from.0.history.has(&review.id);
        if !is_name(id) || self.0.history.has(id) || gone {
            return Err("stale");
        }
        if from.is_working(&review.id) {
            return Err("busy");
        }
        let folders = from.0.folders(&review.id);
        self.0.chosen.lock().unwrap().insert(id.into(), folders);
        let mut origins = self.0.origins.lock().unwrap();
        origins.entry(id.into()).or_default().review = Some(review);
        Ok(())
    }

    /// What that conversation reviews, or will.
    pub fn review_of(&self, id: &str) -> Option<Review> {
        self.0.origin_of(id).review
    }

    /// The one that conversation goes on from, or will.
    pub fn earlier_of(&self, id: &str) -> Option<Earlier> {
        self.0.origin_of(id).earlier
    }

    /// What was said there, while it can be read by who is signed in, and the one it goes on from.
    pub fn told(&self, id: &str) -> Option<(Vec<Turn>, Option<Earlier>)> {
        let turns = self.0.history.read(&self.whose(id).ok()?, id)?;
        Some((turns, self.earlier_of(id)))
    }

    /// As if it had never been given one.
    pub fn leave(&self, new: &str) {
        self.0.origins.lock().unwrap().remove(new);
        self.0.passed.lock().unwrap().remove(new);
        self.0.spare.lock().unwrap().remove(new);
        self.0.given.lock().unwrap().remove(new);
        self.0.chosen.lock().unwrap().remove(new);
    }

    /// Who the agent would answer as right now.
    pub fn account(&self, home: &Home) -> Result<String, Code> {
        let ready = self.0.check(&self.0.launch.cwd, home);
        ready.map(|ready| ready.account)
    }

    /// The same, as it was last asked.
    pub fn last_account(&self, home: &Home) -> Result<String, Code> {
        let last = self.0.works.lock().unwrap().get(home).cloned();
        last.map_or_else(|| self.account(home), Ok)
    }

    /// Whose that conversation has to be: enough to open what was just listed, without asking again.
    pub fn whose(&self, id: &str) -> Result<String, Code> {
        let home = self.home_of(id);
        let known = self.0.accounts.who(&home);
        known.map_or_else(|| self.last_account(&home), Ok)
    }

    /// The conversations of every account, the latest first.
    pub fn list(&self) -> Vec<Entry> {
        let accounts = self.0.accounts.list().into_iter();
        let whose = accounts.filter_map(|a| Some((a.id.clone(), self.0.accounts.who(&a.id)?)));
        self.0.history.list(&whose.collect::<Vec<_>>())
    }

    /// Stops what works in that account, and comes back once its processes are gone.
    pub fn stop_home(&self, home: &Home) {
        let threads: Vec<_> = self.0.threads.lock().unwrap().values().cloned().collect();
        let its = threads.iter().filter(|t| *t.home.lock().unwrap() == *home);
        let its: Vec<_> = its.collect();
        for thread in &its {
            let run = thread.current.lock().unwrap().clone();
            if let Some(run) = run {
                self.0.stop(&run);
            }
        }
        for thread in its {
            let live = thread.live.lock().unwrap().take();
            if let Some(live) = live {
                live.conn.close(CLOSE);
            }
        }
        self.0.works.lock().unwrap().remove(home);
    }

    /// Forgets its conversations; which they were.
    pub fn forget_home(&self, home: &Home) -> Vec<String> {
        let all = self.0.history.list_in(home).into_iter().map(|e| e.id);
        let ids: Vec<_> = all.collect();
        for id in &ids {
            // On screen, it still is what it was.
            let origin = self.0.origin_of(id);
            self.0.origins.lock().unwrap().insert(id.clone(), origin);
            self.0.history.forget(id);
            self.0.chosen.lock().unwrap().remove(id);
            // It may still be on screen: what is written there later must not go with another account.
            let mut given = self.0.given.lock().unwrap();
            given.insert(id.clone(), home.clone());
            drop(given);
            self.0.threads.lock().unwrap().remove(id);
        }
        self.0.link.forget(home);
        ids
    }

    /// Its agents begin again with the next message, once they are done: they only see at the start who is signed in.
    pub fn renew(&self) {
        let threads: Vec<_> = self.0.threads.lock().unwrap().values().cloned().collect();
        threads.into_iter().for_each(Thread::close);
    }

    pub fn is_working(&self, thread: &str) -> bool {
        let thread = self.0.threads.lock().unwrap().get(thread).cloned();
        thread.is_some_and(|t| t.is_working())
    }

    pub fn any_working(&self) -> bool {
        let threads: Vec<_> = self.0.threads.lock().unwrap().values().cloned().collect();
        threads.iter().any(|t| t.is_working())
    }

    /// Closes that conversation's agent once it is done. The conversation stays, and a message to it opens another.
    pub fn close(&self, id: &str) {
        let thread = self.0.threads.lock().unwrap().get(id).cloned();
        if let Some(thread) = thread {
            thread.close();
        }
    }

    /// Forgets a conversation, and closes its agent.
    pub fn delete(&self, account: &str, id: &str) -> Result<(), Code> {
        let mut threads = self.0.threads.lock().unwrap();
        if threads.get(id).is_some_and(|t| t.is_working()) {
            return Err("busy");
        }
        self.0.history.delete(account, id)?;
        self.0.chosen.lock().unwrap().remove(id);
        self.0.given.lock().unwrap().remove(id);
        self.0.origins.lock().unwrap().remove(id);
        self.0.passed.lock().unwrap().remove(id);
        self.0.spare.lock().unwrap().remove(id);
        if let Some(thread) = threads.remove(id) {
            thread.close();
        }
        Ok(())
    }

    pub fn cancel(&self, window: &str, key: &Key) {
        if let Some(run) = self.find(window, key) {
            self.0.stop(&run);
        }
    }

    /// The page that was listening is gone: its turns stop and their agents close. The conversations stay, on disk.
    pub fn leave_window(&self, window: &str) {
        let threads: Vec<_> = self.0.threads.lock().unwrap().values().cloned().collect();
        for thread in threads {
            let run = thread.current.lock().unwrap().clone();
            if let Some(run) = run.filter(|r| r.window == window) {
                self.0.stop(&run);
                thread.close();
            }
        }
    }

    /// Tells the agent something more while it works. False when it can't take it in now: it is for another message.
    pub fn add(
        &self,
        window: &str,
        key: &Key,
        text: &str,
        files: &[Attached],
        mentions: &[String],
    ) -> Result<bool, Code> {
        let run = self.find(window, key).ok_or("stale")?;
        // Put in the middle of a turn, the agent wouldn't obey it: it would read it.
        if is_command(text) {
            return Ok(false);
        }
        let until = Instant::now() + START;
        let steers = loop {
            {
                let state = run.state.lock().unwrap();
                if state.over || state.stopping || Instant::now() > until {
                    return Ok(false);
                }
                if state.sent {
                    break state.steers;
                }
            }
            std::thread::sleep(Duration::from_millis(30));
        };
        let (Some((conn, session)), true) = (run.agent.get(), steers) else {
            return Ok(false);
        };
        let mut prompt = vec![json!({"type": "text", "text": text})];
        for file in files {
            let block = files::block(file, self.0.launch.dialect);
            prompt.push(block.map_err(|_| "fileGone" as Code)?);
        }
        let at = self.0.folders(&key.thread_id);
        prompt.extend(mentions::blocks(mentions, at.cwd.as_deref(), &at.more));
        // Without this, one that has just finished would begin another turn that nobody here follows.
        let idle = json!({"steering": {"idleBehavior": "promptRequired"}});
        let asked = json!({"sessionId": session, "prompt": prompt, "_meta": idle});
        match conn.call("_session/steering", asked, ADD) {
            Ok(said) if said["outcome"] == "injected" => {}
            // It may have it or not: the person decides.
            Err(Fail::Timeout) => return Err("notAdded"),
            _ => return Ok(false),
        }
        self.0.link.heard(text);
        let mut state = run.state.lock().unwrap();
        state.kept.added.push(text.to_owned());
        state.kept.files.extend(files.iter().map(sent));
        run.save(&mut state);
        Ok(true)
    }

    pub fn decide(&self, window: &str, key: &Key, id: &str, option: &str) -> Result<(), Code> {
        self.answer(window, key, id, option, &[])
    }

    /// The same, with what the person said when it is a question.
    pub fn answer(
        &self,
        window: &str,
        key: &Key,
        id: &str,
        option: &str,
        said: &[Said],
    ) -> Result<(), Code> {
        let run = self.find(window, key).ok_or("stale")?;
        let (asked, filled) = {
            let mut state = run.state.lock().unwrap();
            let offered = state
                .asked
                .get(id)
                .is_some_and(|a| a.options.iter().any(|(o, _)| o == option));
            if !offered {
                return Err("stale");
            }
            // Looked at before it goes: one that doesn't fit leaves the question there.
            let filled = match &state.asked[id].waits {
                Waits::Answers(_, questions) if option == ANSWER => {
                    Some(questions::fill(self.0.launch.dialect, questions, said).ok_or("stale")?)
                }
                Waits::Answers(..) => Some(questions::skipped()),
                _ => None,
            };
            let asked = state.asked.remove(id).expect("just seen");
            let allowed = asked.options.iter().any(|(o, yes)| o == option && *yes);
            let settled = Event::Settled {
                id: id.to_owned(),
                allowed: Some(allowed),
            };
            run.emit(&mut state, settled);
            if let Some(call) = &asked.call {
                run.show(&mut state, |t| t.answered(call, allowed));
            }
            (asked, filled)
        };
        match asked.waits {
            Waits::Agent(request) => {
                let (conn, _) = run.agent.get().ok_or("stale")?;
                conn.send(outcome(&request, Some(option)));
            }
            Waits::Answers(request, _) => {
                let (conn, _) = run.agent.get().ok_or("stale")?;
                conn.send(json!({"id": request, "result": filled}));
            }
            Waits::App(tells) => {
                tells(option);
            }
        }
        Ok(())
    }

    /// The turn that conversation is in, if it is in one, and whether it only looks.
    pub fn now(&self, id: &str) -> Option<browser::Now> {
        let thread = self.0.threads.lock().unwrap().get(id).cloned()?;
        let run = thread.current.lock().unwrap().clone()?;
        let state = run.state.lock().unwrap();
        if state.over || state.stopping {
            return None;
        }
        drop(state);
        let mode = run.pick.lock().unwrap().mode.clone();
        Some(browser::Now {
            run: run.key.run_id.clone(),
            plan: mode.as_deref() == Some("plan"),
        })
    }
    pub fn ask_site(&self, id: &str, site: SiteAsk) -> Option<Receiver<Option<Until>>> {
        let thread = self.0.threads.lock().unwrap().get(id).cloned()?;
        let run = thread.current.lock().unwrap().clone()?;
        run.ask_site(site)
    }
    pub fn ask_chats(&self, id: &str, chats: ChatsAsk) -> Option<Receiver<bool>> {
        let thread = self.0.threads.lock().unwrap().get(id).cloned()?;
        let run = thread.current.lock().unwrap().clone()?;
        run.ask_chats(chats)
    }

    /// Ends every agent process and starts no more.
    pub fn shutdown(&self) {
        self.0.closing.store(true, Ordering::SeqCst);
        let conns = std::mem::take(&mut *self.0.conns.lock().unwrap());
        let closing: Vec<_> = conns
            .iter()
            .filter_map(Weak::upgrade)
            .map(|c| std::thread::spawn(move || c.close(CLOSE)))
            .collect();
        for c in closing {
            let _ = c.join();
        }
    }
}

impl Shared {
    /// Adds what an earlier message had, if that one never got to the agent.
    fn pass(&self, id: &str, origin: &Origin, files: &mut Vec<Attached>) {
        if *origin == Origin::default() {
            return;
        }
        let mut passed = self.passed.lock().unwrap();
        let before = passed.remove(id);
        if before.is_none() && self.history.has(id) {
            return;
        }
        for file in before.into_iter().flatten() {
            if file.path.exists() && !files.iter().any(|f| f.path == file.path) {
                files.push(file);
            }
        }
        let ours = |f: &&Attached| ["conversation.md", "changes.md"].contains(&f.name.as_str());
        passed.insert(id.into(), files.iter().filter(ours).cloned().collect());
    }

    fn origin_of(&self, id: &str) -> Origin {
        let kept = self.history.origin(id);
        let given = || self.origins.lock().unwrap().get(id).cloned();
        kept.or_else(given).unwrap_or_default()
    }

    fn folders(&self, id: &str) -> Folders {
        let kept = self.history.folders(id);
        let chosen = self.chosen.lock().unwrap().get(id).cloned();
        match (chosen, kept) {
            (Some(chosen), Some(kept)) => Folders {
                cwd: kept.cwd,
                more: chosen.more,
                copy: kept.copy,
            },
            (chosen, kept) => chosen.or(kept).unwrap_or_default(),
        }
    }

    fn check(&self, folder: &Path, home: &Home) -> Result<Ready, Code> {
        let own = self.accounts.folder(home)?;
        let mut ready = (self.launch.check)(folder, own.as_deref());
        // Somebody else in an added one: its owner isn't there. Taken for them, the usual one could be answering.
        let was = home.as_ref().and_then(|_| self.accounts.who(home));
        let other = |r: &Ready| was.as_ref().is_some_and(|was| *was != r.account);
        if self.launch.dialect == Dialect::Gemini && ready.as_ref().is_ok_and(other) {
            ready = Err("signedOut");
        }
        let mut works = self.works.lock().unwrap();
        match &ready {
            Ok(ready) => {
                works.insert(home.clone(), ready.account.clone());
                self.accounts.seen(home, &ready.account);
            }
            Err(_) => drop(works.remove(home)),
        }
        ready.and_then(|ready| ready.cant.map_or(Ok(ready), Err))
    }

    fn turn(&self, thread: &Thread, run: &Arc<Run>, home: &Home, mut message: Message) {
        let mut live = thread.live.lock().unwrap();
        if run.is_over() {
            return;
        }
        let id = &run.key.thread_id;
        if run.origin.review.is_some() {
            message.pick.mode = Some("plan".into());
        }
        // Before each message: Claude Code takes a new account or new settings with the chat open.
        let mut folders = self.folders(id);
        let own = &self.launch.cwd;
        if folders.cwd.as_ref().is_some_and(|f| !f.is_dir()) {
            let code = match folders.copy {
                Some(_) => "copyGone",
                None => "folderGone",
            };
            return run.end("failed", Some(code), None);
        }
        let check = |folder: &Path| {
            let ready = self.check(folder, home)?;
            let apart = message.plan_only && ready.way.is_some();
            (!apart).then_some(ready).ok_or("paidApart")
        };
        let mut ready = match check(folders.cwd.as_ref().unwrap_or(own)) {
            Ok(ready) => ready,
            Err(code) => return run.end("failed", Some(code), None),
        };
        if let Some(serves) = &self.launch.serves {
            match serves(message.pick.model.as_deref()) {
                Ok(model) => message.pick.model = Some(model),
                Err(code) => return run.end("failed", Some(code), None),
            }
        }
        // Nobody goes to another branch while this one begins, and it doesn't while another is at work.
        let turn = self.desk.wait(folders.cwd.as_ref().unwrap_or(own));
        if run.is_over() {
            return;
        }
        let place = &message.place;
        // Sent again after it began, or after its copy was made: it is already where it was asked to be.
        let first = *place != Chosen::default() && folders.copy.is_none() && !self.history.has(id);
        if first {
            // Without a folder there is no branch, and one that goes on from another works where that one does.
            let cwd = folders.cwd.clone();
            let origin = &run.origin;
            let cwd = cwd.filter(|_| origin.review.is_none() && origin.earlier.is_none());
            let Some(cwd) = cwd else {
                return run.end("failed", Some("notChosen"), None);
            };
            match branches::go(&self.desk, id, &cwd, place, &turn) {
                Err((code, detail)) => return run.end("failed", Some(code), detail),
                Ok(None) => {}
                Ok(Some((copy, work))) => {
                    folders.cwd = Some(work);
                    folders.copy = Some(copy);
                }
            }
            // That branch may bring other settings, and with them another account.
            let again = check(folders.cwd.as_ref().unwrap_or(own));
            if let (Some(copy), true) = (&folders.copy, run.is_over() || again.is_err()) {
                branches::undo(copy);
            }
            ready = match again {
                Ok(ready) => ready,
                Err(code) => return run.end("failed", Some(code), None),
            };
            if run.is_over() {
                return;
            }
            let mut chosen = self.chosen.lock().unwrap();
            chosen.insert(id.clone(), folders.clone());
        }
        let places = folders.cwd.iter().chain(&folders.more);
        let places: Vec<&Path> = places.map(PathBuf::as_path).collect();
        let _seat = self.desk.sit(id, &places, &turn);
        drop(turn);
        let same =
            |l: &Live| l.account == ready.account && l.way == ready.way && l.folders == folders;
        if live.as_ref().is_none_or(|l| l.conn.is_closed() || !same(l)) {
            if let Some(old) = live.take() {
                old.conn.close(CLOSE);
            }
            let resume = match self.history.session(&ready.account, id) {
                Ok(session) => session,
                Err(code) => return run.end("failed", Some(code), None),
            };
            if let Some(project) = self.history.project(&ready.account, id) {
                run.openlen.lock().unwrap().restore(project);
            }
            let back = run.origin.earlier.as_ref().and_then(|e| e.fork.clone());
            let back = back.filter(|_| resume.is_none() && self.history.is_unanswered(id));
            run.keep(&ready.account, home, &folders, resume.clone());
            let why = match run.origin.review {
                Some(_) => For::Review,
                None => For::Chat,
            };
            let begin = match (resume, back) {
                (Some(session), _) => Begin::Resume(session),
                (None, Some(at)) => Begin::Fork(at),
                (None, None) => Begin::New,
            };
            let mut opened = self.open(&ready, home, &folders, begin, why, Some(id));
            if opened
                .as_ref()
                .is_err_and(|(code, _)| *code == "forkFailed")
            {
                // It reads what was said instead.
                let spare = self.spare.lock().unwrap().get(id).cloned();
                if let Some(spare) = spare.filter(|_| !run.is_over()) {
                    run.gets(&spare);
                    message.files.extend(spare);
                    opened = self.open(&ready, home, &folders, Begin::New, why, Some(id));
                }
            }
            match opened {
                Ok(new) => *live = Some(new),
                Err((code, detail)) => {
                    if code == "resumeFailed" {
                        // Said out loud, and the next message starts a new session.
                        run.forget_session();
                    }
                    return run.end("failed", Some(code), detail);
                }
            }
        }
        let agent = live.as_mut().expect("opened");
        run.keep(&agent.account, home, &folders, Some(agent.session.clone()));
        let words = message.before.iter().chain([&message.text]);
        let words = words.filter(|w| !w.is_empty() || message.before.is_none());
        let mut prompt: Vec<_> = words.map(|w| json!({"type": "text", "text": w})).collect();
        let (cwd, more) = (folders.cwd.as_deref(), &folders.more);
        prompt.extend(mentions::blocks(&message.mentions, cwd, more));
        for file in &message.files {
            match files::block(file, self.launch.dialect) {
                Ok(block) => prompt.push(block),
                Err(_) => return run.end("failed", Some("fileGone"), None),
            }
        }
        if let Err((code, detail)) = agent.choose(message.pick) {
            return run.end("failed", Some(code), detail);
        }
        // Just before it is asked: what the person did until now is theirs. A review changes nothing.
        let watches = run.snapshots.as_ref().zip(folders.cwd.as_deref());
        let watches = watches.filter(|_| run.origin.review.is_none());
        let _watched = watches
            .filter(|(snapshots, cwd)| snapshots.begin(id, &run.key.run_id, cwd))
            .map(|(snapshots, _)| Watched(snapshots.clone(), id.clone()));
        {
            let mut state = run.state.lock().unwrap();
            if state.over {
                return;
            }
            let _ = run.agent.set((agent.conn.clone(), agent.session.clone()));
            state.prompted = true;
            state.steers = agent.steers;
        }
        self.passed.lock().unwrap().remove(id);
        self.spare.lock().unwrap().remove(id);
        *agent.turn.lock().unwrap() = Some(run.clone());
        let (tx, rx) = mpsc::channel();
        let (slot, mine) = (agent.turn.clone(), run.clone());
        let closing = self.closing.clone();
        agent.conn.request(
            "session/prompt",
            json!({"sessionId": agent.session, "prompt": prompt}),
            Box::new(move |result| {
                // On the reader's thread, before it reads what came after.
                slot.lock().unwrap().take();
                let failed = result.is_err();
                if matches!(result, Err(Fail::Exited)) && closing.load(Ordering::SeqCst) {
                    // It was the app that closed it.
                    mine.end("failed", Some("interrupted"), None);
                }
                mine.ended_by_agent(result);
                let _ = tx.send(failed);
            }),
        );
        let stopping = {
            let mut state = run.state.lock().unwrap();
            state.sent = true;
            state.stopping && !state.over
        };
        if stopping {
            agent.stop();
        }
        let failed = loop {
            match rx.recv_timeout(SAVE) {
                Ok(failed) => break failed,
                Err(mpsc::RecvTimeoutError::Disconnected) => break true,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            let mut state = run.state.lock().unwrap();
            if state.dirty && !state.over {
                run.save(&mut state);
            }
        };
        if failed {
            // Its adapter may have outlived Claude and lost the session: the next message opens another and goes on.
            if let Some(broken) = live.take() {
                broken.conn.close(CLOSE);
                self.link.check();
            }
        }
    }

    fn open(
        &self,
        ready: &Ready,
        home: &Home,
        folders: &Folders,
        from: Begin,
        why: For,
        id: Option<&str>,
    ) -> Result<Live, (Code, Option<String>)> {
        let launch = &self.launch;
        let turn: Slot = Arc::default();
        let session: Arc<OnceLock<String>> = Arc::default();
        let (slot, ours, link) = (turn.clone(), session.clone(), self.link.clone());
        let mode: Mode = Arc::default();
        let home = home.clone();
        let (asks, dialect) = (mode.clone(), launch.dialect);
        let program = ready.program.as_ref().unwrap_or(&launch.program);
        let own = folders.cwd.as_ref().unwrap_or(&launch.cwd);
        let (given_in, here) = (self.given_in.clone(), (home.clone(), own.clone()));
        let places: Vec<_> = [own].into_iter().chain(&folders.more).cloned().collect();
        let (lets, calls) = (launch.lets.clone(), launch.calls.clone());
        let whose = self.accounts.folder(&home).map_err(|code| (code, None))?;
        let with = (&*ready.args, &*ready.env);
        let conn = Conn::start(program, launch, with, move |conn, mut message| {
            let run = slot.lock().unwrap().clone();
            if let Some(update) = message.pointer_mut("/params/update") {
                dialect.plain(update);
            }
            if let Some(call) = message.pointer_mut("/params/toolCall") {
                dialect.plain(call);
            }
            if let Some(options) = message.pointer_mut("/params/options") {
                dialect.offers(options);
            }
            let params = &message["params"];
            let mine = ours.get().map(String::as_str) == params["sessionId"].as_str();
            if let Some(given) = commands_of::read(dialect, &params["update"]) {
                // They come before the session is known here, or between turns. A helper's own aren't the person's.
                if mine || ours.get().is_none() {
                    given_in.lock().unwrap().insert(here.clone(), given);
                }
                return;
            }
            if calls.as_ref().is_some_and(|calls| calls(conn, &message)) {
                return;
            }
            match (message["method"].as_str(), message.get("id")) {
                // It may come before the session is known here.
                (Some("session/update"), None) if wants_openlen(&params["update"]) => {
                    link.want(&home);
                }
                (Some("session/update"), None) if mine => {
                    let update = &params["update"];
                    let now = dialect.mode_of(update, &asks.lock().unwrap());
                    let now = now.filter(|now| {
                        let mut asks = asks.lock().unwrap();
                        let new = *asks != *now;
                        asks.clone_from(now);
                        new
                    });
                    if let Some(run) = run {
                        run.update(update);
                        let mut state = run.state.lock().unwrap();
                        if now.is_some() && !state.over {
                            let mode = models::mode(now.as_deref());
                            run.pick.lock().unwrap().mode = Some(mode.into());
                            run.emit(&mut state, Event::Mode { mode });
                        }
                    }
                }
                (Some("elicitation/create"), Some(id)) => {
                    let form = params["mode"] == "form";
                    let asks = questions::read(dialect, params);
                    let shown = match (asks, run) {
                        (Some(asks), Some(run)) => run.question(id, asks),
                        _ => !form && link.ask(conn, id, params),
                    };
                    if !shown {
                        // A form nobody saw wasn't refused by anybody.
                        conn.send(if form {
                            questions::unseen(dialect, id)
                        } else {
                            json!({"id": id, "result": questions::skipped()})
                        });
                    }
                }
                (Some("elicitation/complete"), None) => link.over(conn, params),
                (Some("$/cancel_request"), None) => {
                    link.over(conn, params);
                    if let Some(run) = run {
                        run.withdraw(&params["requestId"]);
                    }
                }
                (Some("session/request_permission"), Some(id)) => {
                    // Of a new file, only what it asks with says what would be in it.
                    if let (Dialect::OpenCode, Some(run)) = (dialect, &run) {
                        run.changed(&params["toolCall"]);
                    }
                    if run.as_ref().is_some_and(|r| r.refuses(conn, id, params)) {
                        return;
                    }
                    let ours = run.as_ref().is_some_and(|r| r.is_ours(params));
                    let allowed = ours
                        || lets.as_ref().is_some_and(|lets| {
                            let asks = asks.lock().unwrap();
                            lets(&asks, &params["toolCall"], &places, whose.as_deref())
                        });
                    let shown = run.is_some_and(|run| {
                        allowed && run.lets(conn, id, params) || run.ask(id, params)
                    });
                    if !shown {
                        conn.send(outcome(id, None));
                    }
                }
                (_, Some(id)) => conn.send(
                    json!({"id": id, "error": {"code": -32601, "message": "Method not found"}}),
                ),
                _ => {}
            }
        })
        .map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => ("notInstalled", None),
            _ => ("startFailed", Some(e.to_string())),
        })?;
        {
            let mut conns = self.conns.lock().unwrap();
            conns.retain(|c| c.strong_count() > 0);
            conns.push(Arc::downgrade(&conn));
        }
        if self.closing.load(Ordering::SeqCst) {
            return Err(("closing", None));
        }
        let call = |method, params, code| {
            conn.call(method, params, START)
                .map_err(|fail| explain(fail, code))
        };
        // Only who says it can show questions is asked them. Of Len's team nobody would see them.
        let mut elicitation = json!({"url": {}});
        if dialect != Dialect::Len && why == For::Chat {
            elicitation["form"] = json!({});
        }
        let hello = call(
            "initialize",
            json!({
                "protocolVersion": 1,
                // With `cursors`, it says where each message ends in what it keeps.
                "clientCapabilities": {"elicitation": elicitation, "session": {"cursors": {}}},
                "clientInfo": {"name": "len-desktop", "version": env!("CARGO_PKG_VERSION")},
            }),
            "startFailed",
        )?;
        if hello["protocolVersion"] != 1 {
            return Err(("startFailed", None));
        }
        let reaches = &hello["agentCapabilities"]["mcpCapabilities"];
        // A task of Len's team isn't one of the person's chats: nobody would see its cards.
        let door = self.kin.get().zip(id).and_then(|(kin, id)| {
            let chat = kin.chat(id);
            let its = why == For::Chat && reaches["http"] == true && kin.family.is_working(&chat);
            its.then(|| kin.doorway.door(&chat).ok()).flatten()
        });
        let servers: Vec<_> = (dialect.has_openlen() && why == For::Chat)
            .then(openlen::server)
            .into_iter()
            .chain(door.as_ref().map(Door::server))
            .collect();
        // Given here, OpenLen is there in any folder and nobody's own configuration is touched.
        let mut place = json!({
            "cwd": folders.cwd.as_ref().unwrap_or(&launch.cwd).to_string_lossy(),
            "mcpServers": servers,
        });
        let only = match why {
            For::Chat => None,
            For::Review => dialect.reads_only(),
            For::Asking => dialect.only_asks(),
        };
        if let Some(only) = only {
            place["_meta"] = only;
        }
        // One that is gone would keep the conversation from opening.
        let more: Vec<_> = folders.more.iter().filter(|f| f.is_dir()).collect();
        if !more.is_empty() {
            place["additionalDirectories"] = json!(more);
        }
        let made = |said: Value, code| {
            let id = said["sessionId"].as_str().map(str::to_owned);
            id.ok_or((code, None))
        };
        let id = match from {
            Begin::Resume(id) => {
                place["sessionId"] = json!(id);
                call("session/resume", place, "resumeFailed")?;
                id
            }
            Begin::Fork(_)
                if !hello["agentCapabilities"]["sessionCapabilities"]["fork"].is_object() =>
            {
                conn.close(CLOSE);
                return Err(("forkFailed", None));
            }
            Begin::Fork(at) => {
                place["sessionId"] = json!(at.session);
                place["cursorId"] = json!(at.cursor);
                let said = call("session/fork", place, "forkFailed");
                made(said.inspect_err(|_| conn.close(CLOSE))?, "forkFailed")?
            }
            Begin::New => made(call("session/new", place, "startFailed")?, "startFailed")?,
        };
        // Whatever mode the person's settings start in, here the agent asks for what their own rules don't already allow,
        // unless they choose otherwise in this window.
        let asking = models::mode(None);
        if why != For::Asking {
            for (method, params) in dialect.set_mode(&id, asking) {
                call(method, params, "startFailed")?;
            }
        }
        asking.clone_into(&mut mode.lock().unwrap());
        let _ = session.set(id.clone());
        Ok(Live {
            conn,
            steers: hello["_meta"]["steering"]["supported"] == true,
            dialect,
            turn,
            session: id,
            account: ready.account.clone(),
            way: ready.way.clone(),
            folders: folders.clone(),
            choice: Pick::default(),
            mode,
            _door: door,
        })
    }

    fn stop(&self, run: &Arc<Run>) {
        let (asked, sent) = {
            let mut state = run.state.lock().unwrap();
            if state.over || state.stopping {
                return;
            }
            state.stopping = true;
            if !state.prompted {
                drop(state);
                return run.end("cancelled", None, None);
            }
            (std::mem::take(&mut state.asked), state.sent)
        };
        let Some((conn, session)) = run.agent.get().cloned() else {
            return;
        };
        // Armed before writing anything: an agent that has stopped reading would block the write.
        let (late, waiting, grace) = (conn.clone(), run.clone(), self.grace);
        std::thread::spawn(move || {
            std::thread::sleep(grace);
            if !waiting.is_over() {
                late.kill();
            }
        });
        // The stop goes first: an agent that hears only "cancelled" to its question may end the turn as if it were done.
        if sent {
            conn.send(json!({"method": "session/cancel", "params": {"sessionId": session}}));
        }
        for a in asked.values() {
            match &a.waits {
                Waits::Agent(request) => conn.send(outcome(request, None)),
                Waits::Answers(request, _) => conn.send(questions::unseen(run.dialect, request)),
                Waits::App(_) => {}
            }
        }
    }
}

impl Live {
    /// Only this session's: the person's own settings stay as they are.
    fn choose(&mut self, choice: Pick) -> Result<(), (Code, Option<String>)> {
        let set = |method, params| {
            let set = self.conn.call(method, params, START);
            set.map_err(|fail| match explain(fail, "choiceRefused") {
                // The agent's own words here are about its protocol.
                ("choiceRefused", _) => ("choiceRefused", None),
                other => other,
            })
        };
        let session = &self.session;
        if choice != self.choice {
            for (id, value) in [
                ("model", &choice.model),
                (self.dialect.effort(), &choice.effort),
            ] {
                let Some(value) = value else { continue };
                let asked = json!({"sessionId": session, "configId": id, "value": value});
                set("session/set_config_option", asked)?;
            }
        }
        // Against what the agent says, not what was last asked: it changes it by itself too.
        let mode = models::mode(choice.mode.as_deref());
        if *self.mode.lock().unwrap() != mode {
            for (method, params) in self.dialect.set_mode(session, mode) {
                set(method, params)?;
            }
            mode.clone_into(&mut self.mode.lock().unwrap());
        }
        self.choice = choice;
        Ok(())
    }

    fn stop(&self) {
        self.conn
            .send(json!({"method": "session/cancel", "params": {"sessionId": self.session}}));
    }
}

#[cfg(test)]
mod tests {
    use super::changed;

    #[test]
    fn a_change_says_only_the_lines_that_change() {
        assert_eq!(changed("a\nb\nc", "a\nB\nc"), "  a\n- b\n+ B\n  c\n");
        assert_eq!(changed("", "a\nb\n"), "+ a\n+ b\n");
        assert_eq!(changed("a\nb", ""), "- a\n- b\n");
        // Two apart, and what is far from both isn't told.
        let old = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12";
        let new = old.replace("2\n3", "2\nx").replace("11", "y");
        assert_eq!(
            changed(old, &new[..]),
            "  1\n  2\n- 3\n+ x\n  4\n  5\n  6\n…\n  8\n  9\n  10\n- 11\n+ y\n  12\n"
        );
        assert_eq!(changed("a\r\nb\r\n", "a\nb\n"), "- a\n- b\n+ a\n+ b\n");
        assert_eq!(changed("a\na\nb", "a\nb"), "  a\n- a\n  b\n");
    }

    #[test]
    fn two_very_long_ones_go_whole() {
        let many = |c: &str| (0..1_100).map(|n| format!("{c}{n}\n")).collect::<String>();
        let said = changed(
            &format!("same\n{}", many("a")),
            &format!("same\n{}", many("b")),
        );
        assert!(said.starts_with("  same\n- a0\n"));
        assert_eq!(said.lines().count(), 2_201);
    }
}
