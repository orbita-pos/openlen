//! OpenLen's own MCP server, given to the agent by this app: what its answers say about the project being edited, and
//! the person's sign-in to it. Only what a tool answered counts here, never what the agent says it did.

use crate::{
    accounts::Home,
    acp::{Code, Conn},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
};
use tauri::Url;

pub const SERVER: &str = "openlen";
const ADDRESS: &str = "https://mcp.openlen.com/mcp";

/// As ACP's session setup takes it. No key travels: Claude Code signs in by itself and keeps the result.
pub fn server() -> Value {
    let mut url = ADDRESS.to_owned();
    if cfg!(debug_assertions) {
        // For the tests' own stand-in; the installed app always talks to OpenLen.
        url = std::env::var("LEN_MCP_URL").unwrap_or(url);
    }
    json!({"type": "http", "name": SERVER, "url": url, "headers": []})
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub title: Option<String>,
    /// Where to open it on the web.
    pub editor: Option<String>,
}

/// How the draft of a project is, as far as its tools have said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Draft {
    #[serde(flatten)]
    pub project: Project,
    /// open, saving, saved, looking, seen, conflict, readOnly, unknown, approval or published.
    pub state: &'static str,
    /// The picture itself: its address stops working in minutes. It is never written down.
    pub capture: Option<String>,
    pub note: Option<String>,
    /// Where to approve, or what was published.
    pub link: Option<String>,
}

/// What a permission is about, for the window to say it in the reader's words.
#[derive(Debug, Clone, Serialize)]
pub struct About {
    pub tool: String,
    pub title: Option<String>,
    pub path: Option<String>,
    pub before: Option<String>,
    pub after: Option<String>,
    /// It would change a project that isn't the one on screen.
    pub other: bool,
}

struct Call {
    tool: String,
    input: Value,
    /// Waits for the person, or was refused: it hasn't run.
    held: bool,
    /// The draft as it was, for a call that changed nothing.
    before: Option<Draft>,
}

/// One conversation's.
#[derive(Default)]
pub struct Tracker {
    known: HashMap<String, Project>,
    draft: Option<Draft>,
    calls: HashMap<String, Call>,
}

fn tool_of(call: &Value) -> Option<&str> {
    let name = call["_meta"]["claudeCode"]["toolName"].as_str()?;
    name.strip_prefix("mcp__openlen__")
}
fn changes(tool: &str) -> bool {
    matches!(
        tool,
        "edit_file" | "write_file" | "delete_file" | "publish" | "unpublish"
    )
}
fn web(address: &Value) -> Option<String> {
    let url = Url::parse(address.as_str()?).ok()?;
    (url.scheme() == "https" && crate::links::is_web(&url)).then(|| url.into())
}
fn texts(update: &Value) -> impl Iterator<Item = &str> {
    let content = update["content"].as_array().into_iter().flatten();
    content.filter_map(|c| c["content"]["text"].as_str())
}
/// The code of an answer that is OpenLen's own refusal: then nothing was written.
fn refusal(update: &Value) -> Option<&str> {
    let all = texts(update).find_map(|t| {
        let at = t.find("Error (")?;
        t[at + 7..].split_once("):").map(|(code, _)| code)
    });
    all.filter(|code| !code.starts_with("internal"))
}
fn picture(update: &Value) -> Option<String> {
    let content = update["content"].as_array()?;
    let image = content
        .iter()
        .map(|c| &c["content"])
        .find(|c| c["type"] == "image")?;
    let kind = image["mimeType"].as_str()?;
    let data = image["data"].as_str()?;
    let plain = data
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
    (matches!(kind, "image/png" | "image/jpeg" | "image/webp") && plain)
        .then(|| format!("data:{kind};base64,{data}"))
}
/// What was measured, without the lines meant for the model.
fn measured(update: &Value) -> Option<String> {
    let words = texts(update).find(|t| t.starts_with("Draft "))?;
    let kept: Vec<_> = words
        .lines()
        .skip(1)
        .filter(|l| !l.starts_with("Screenshot"))
        .collect();
    Some(kept.join("\n").trim().to_owned()).filter(|n| !n.is_empty())
}

impl Tracker {
    pub fn project(&self) -> Option<&Project> {
        self.draft.as_ref().map(|d| &d.project)
    }

    /// The project this conversation was about, before a restart.
    pub fn restore(&mut self, project: Project) {
        self.known.insert(project.id.clone(), project.clone());
        self.draft.get_or_insert(Draft {
            project,
            state: "open",
            capture: None,
            note: None,
            link: None,
        });
    }

    fn learn(&mut self, entry: &Value) -> Option<String> {
        let id = entry["id"].as_str().or(entry["project_id"].as_str())?;
        let project = Project {
            id: id.to_owned(),
            title: entry["title"].as_str().map(str::to_owned),
            editor: web(&entry["editor_url"]),
        };
        self.known.insert(id.to_owned(), project);
        Some(id.to_owned())
    }

    fn set(&mut self, id: &str, state: &'static str) -> Option<Draft> {
        let project = self.known.get(id).cloned().unwrap_or_else(|| Project {
            id: id.to_owned(),
            title: None,
            editor: None,
        });
        let draft = Draft {
            project,
            state,
            capture: None,
            note: None,
            link: None,
        };
        self.draft = Some(draft.clone());
        Some(draft)
    }

    /// A call that changed nothing leaves the draft as it was.
    fn back(&mut self, call: Call) -> Option<Draft> {
        let now = self.draft.as_ref().map(|d| d.state);
        if !matches!(now, Some("saving" | "looking")) {
            return None;
        }
        let id = self.project()?.id.clone();
        match call.before {
            Some(before) => {
                self.draft = Some(before.clone());
                Some(before)
            }
            None => self.set(&id, "open"),
        }
    }

    /// A step of the agent's. Says how the draft is when that changed.
    pub fn seen(&mut self, update: &Value) -> Option<Draft> {
        let tool = tool_of(update)?.to_owned();
        let id = update["toolCallId"].as_str()?.to_owned();
        let before = self.draft.clone();
        let call = self.calls.entry(id.clone()).or_insert(Call {
            tool,
            input: Value::Null,
            held: false,
            before,
        });
        if update["rawInput"].is_object() {
            call.input = update["rawInput"].clone();
        }
        let failed = match update["status"].as_str() {
            Some("completed") => false,
            Some("failed") => true,
            _ => return None,
        };
        let call = self.calls.remove(&id)?;
        if failed {
            self.failed(call, update)
        } else {
            self.done(call, update)
        }
    }

    fn failed(&mut self, call: Call, update: &Value) -> Option<Draft> {
        let kind = update["_meta"]["claudeCode"]["nonExecutionKind"].as_str();
        let cut = matches!(kind, Some("interrupted" | "cancelled"));
        if call.held || (kind.is_some() && !cut) {
            return None;
        }
        if !changes(&call.tool) {
            return self.back(call);
        }
        let project = call.input["project_id"].as_str()?.to_owned();
        match refusal(update).filter(|_| !cut) {
            Some("version_conflict") => self.set(&project, "conflict"),
            Some("read_only") => self.set(&project, "readOnly"),
            Some(_) => self.back(call),
            None => self.set(&project, "unknown"),
        }
    }

    fn done(&mut self, call: Call, update: &Value) -> Option<Draft> {
        let answer: Value = texts(update)
            .find_map(|t| serde_json::from_str(t).ok())
            .unwrap_or_default();
        let project = call.input["project_id"].as_str().map(str::to_owned);
        match call.tool.as_str() {
            "list_projects" => {
                for entry in answer["projects"].as_array().into_iter().flatten() {
                    self.learn(entry);
                }
                None
            }
            "create_project" => {
                let id = self.learn(&answer)?;
                self.set(&id, "open")
            }
            "get_project" => {
                let id = self.learn(&answer)?;
                match &mut self.draft {
                    None => self.set(&id, "open"),
                    Some(d) if d.project.id == id => {
                        let now = self.known[&id].clone();
                        let changed = d.project != now;
                        d.project = now;
                        changed.then(|| d.clone())
                    }
                    Some(_) => None,
                }
            }
            "edit_file" | "write_file" | "delete_file" => self.set(&project?, "saved"),
            "view_page" => {
                let mut draft = self.set(&project?, "seen")?;
                draft.capture = picture(update);
                draft.note = measured(update);
                self.draft = Some(draft.clone());
                Some(draft)
            }
            "publish" | "unpublish" => {
                let (state, link) = match answer["status"].as_str()? {
                    "approval_required" => ("approval", web(&answer["approval_url"])),
                    "published" => ("published", web(&answer["published_url"])),
                    "unpublished" => ("open", None),
                    _ => return self.back(call),
                };
                let mut draft = self.set(&project?, state)?;
                draft.link = link;
                self.draft = Some(draft.clone());
                Some(draft)
            }
            _ => match project {
                Some(id) if self.draft.is_none() => self.set(&id, "open"),
                _ => None,
            },
        }
    }

    /// The agent asks for the person's permission. Nothing when it isn't for one of OpenLen's tools.
    pub fn asked(&mut self, call: &Value) -> Option<About> {
        // Codex names only the step, which it has already told.
        let told = call["toolCallId"]
            .as_str()
            .and_then(|id| self.calls.get(id));
        let tool = tool_of(call).map(str::to_owned);
        let tool = tool.or_else(|| told.map(|c| c.tool.clone()))?;
        let input = match (&call["rawInput"], told) {
            (Value::Null, Some(c)) => c.input.clone(),
            (input, _) => input.clone(),
        };
        let word = |key: &str| input[key].as_str().map(str::to_owned);
        let project = word("project_id");
        let about = About {
            title: match &project {
                Some(id) => self
                    .known
                    .get(id)
                    .and_then(|p| p.title.clone())
                    .or(project.clone()),
                None => word("title"),
            },
            path: word("path"),
            before: word("old_string"),
            after: word("new_string").or(word("content")),
            other: changes(&tool)
                && project.is_some()
                && self
                    .project()
                    .is_some_and(|p| Some(&p.id) != project.as_ref()),
            tool: tool.clone(),
        };
        let before = self.draft.clone();
        self.calls.insert(
            call["toolCallId"].as_str()?.to_owned(),
            Call {
                tool,
                input,
                held: true,
                before,
            },
        );
        Some(about)
    }

    pub fn answered(&mut self, id: &str, allowed: bool) -> Option<Draft> {
        let call = self.calls.get_mut(id)?;
        call.held = !allowed;
        let state = match call.tool.as_str() {
            "edit_file" | "write_file" | "delete_file" => "saving",
            "view_page" => "looking",
            _ => return None,
        };
        let project = call.input["project_id"].as_str()?.to_owned();
        if allowed {
            self.set(&project, state)
        } else {
            None
        }
    }

    /// The turn is over. A change that ran and was never answered may or may not be there.
    pub fn finish(&mut self) -> Option<Draft> {
        let calls = std::mem::take(&mut self.calls);
        let mut cut = None;
        for call in calls.into_values().filter(|c| !c.held) {
            match call.input["project_id"].as_str() {
                Some(id) if changes(&call.tool) => cut = Some(id.to_owned()),
                _ if cut.is_none() && call.tool == "view_page" => return self.back(call),
                _ => {}
            }
        }
        cut.and_then(|id| self.set(&id, "unknown"))
    }
}

struct Asked {
    conn: Weak<Conn>,
    request: Value,
    name: String,
    url: Url,
}

#[derive(Default)]
struct Waiting {
    asked: Vec<Asked>,
    /// The person said «not now»: it waits in silence until they speak of OpenLen.
    hushed: bool,
    /// They are in their browser.
    going: bool,
    /// Codex says nobody is signed in there, with no address to go to: its own command knows it. In which accounts, the
    /// latest to ask last.
    wanted: Vec<Home>,
    tell: Option<Box<dyn Fn(&'static str) + Send>>,
}

impl Waiting {
    fn say(&mut self) {
        self.asked
            .retain(|a| a.conn.upgrade().is_some_and(|c| !c.is_closed()));
        let nothing = self.asked.is_empty() && self.wanted.is_empty();
        if nothing {
            self.going = false;
        }
        let state = match (nothing || self.hushed, self.going) {
            (true, _) => "none",
            (_, true) => "waiting",
            _ => "signIn",
        };
        if let Some(tell) = &self.tell {
            tell(state);
        }
    }
}

/// The person's sign-in to OpenLen: Claude Code asks for it with an address of OpenLen's, and only a click opens it.
#[derive(Clone, Default)]
pub struct Link(Arc<Mutex<Waiting>>);

impl Link {
    /// False when it isn't Claude Code asking to sign in to OpenLen.
    pub fn ask(&self, conn: &Arc<Conn>, request: &Value, params: &Value) -> bool {
        let ours = params["mode"] == "url"
            && params["message"].as_str() == Some("Authenticate with MCP server openlen");
        let name = params["elicitationId"].as_str().unwrap_or("");
        let url = params["url"].as_str().and_then(|u| Url::parse(u).ok());
        let Some(url) = url.filter(|u| {
            ours && name.starts_with("mcp-oauth-")
                && u.scheme() == "https"
                && crate::links::is_web(u)
        }) else {
            return false;
        };
        let mut waiting = self.0.lock().unwrap();
        waiting.asked.push(Asked {
            conn: Arc::downgrade(conn),
            request: request.clone(),
            name: name.to_owned(),
            url,
        });
        waiting.say();
        true
    }

    /// It no longer waits for that one: signed in, or given up.
    pub fn over(&self, conn: &Arc<Conn>, params: &Value) {
        let mut waiting = self.0.lock().unwrap();
        let before = waiting.asked.len();
        let (request, name) = (&params["requestId"], params["elicitationId"].as_str());
        // Each process numbers its own requests.
        let theirs = Arc::downgrade(conn);
        waiting.asked.retain(|a| {
            !a.conn.ptr_eq(&theirs) || (a.request != *request && Some(a.name.as_str()) != name)
        });
        // Whoever else still waits needs a click of its own.
        waiting.going = waiting.going && waiting.asked.len() == before;
        waiting.say();
    }

    pub fn watch(&self, tell: impl Fn(&'static str) + Send + 'static) {
        let mut waiting = self.0.lock().unwrap();
        waiting.tell = Some(Box::new(tell));
        waiting.say();
    }

    /// The page to sign in at. The latest one asked for: each conversation has its own.
    pub fn accept(&self) -> Result<Url, Code> {
        let mut waiting = self.0.lock().unwrap();
        waiting.going = !waiting.asked.is_empty();
        waiting.say();
        let asked = waiting.asked.last().ok_or("stale")?;
        if let Some(conn) = asked.conn.upgrade() {
            conn.send(json!({"id": asked.request, "result": {"action": "accept"}}));
        }
        Ok(asked.url.clone())
    }

    /// Somebody has to sign in with Codex's own command.
    pub fn want(&self, home: &Home) {
        let mut waiting = self.0.lock().unwrap();
        waiting.wanted.retain(|h| h != home);
        waiting.wanted.push(home.clone());
        waiting.say();
    }

    /// In which account.
    pub fn wanted(&self) -> Option<Home> {
        self.0.lock().unwrap().wanted.last().cloned()
    }

    /// That account is gone.
    pub fn forget(&self, home: &Home) {
        let mut waiting = self.0.lock().unwrap();
        waiting.wanted.retain(|h| h != home);
        waiting.say();
    }

    /// That command has the browser open.
    pub fn begin(&self) {
        let mut waiting = self.0.lock().unwrap();
        waiting.going = true;
        waiting.say();
    }

    /// `done`: the account it was done in. Whoever else still waits needs a click of its own.
    pub fn end(&self, done: Option<&Home>) {
        let mut waiting = self.0.lock().unwrap();
        waiting.wanted.retain(|h| Some(h) != done);
        waiting.going = false;
        waiting.say();
    }

    pub fn hush(&self) {
        let mut waiting = self.0.lock().unwrap();
        waiting.hushed = true;
        waiting.say();
    }

    pub fn heard(&self, words: &str) {
        let mut waiting = self.0.lock().unwrap();
        if waiting.hushed && words.to_lowercase().contains(SERVER) {
            waiting.hushed = false;
            waiting.say();
        }
    }

    /// One of its conversations closed.
    pub fn check(&self) {
        self.0.lock().unwrap().say();
    }
}
