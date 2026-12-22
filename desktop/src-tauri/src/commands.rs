//! What the page can ask for. It names a conversation, its words and what the person chose in the system's own
//! windows; never a program or an argument. Only what the person types in their own terminal goes to a shell.

use crate::{
    acp::{hidden, Code},
    billing::Billing,
    claude,
    codex::{self, Codex},
    files::{Files, Shown},
    gemini::{self, Gemini},
    history::Turn,
    len::{writes_to_len, Ask, Len, Piece},
    limits::Limits,
    links,
    models::{self, Offer, Pick},
    openlen::Project,
    runs::{Key, Message, Runs, Update, Where},
    sign_in::SignIn,
    team::{Order, Team, TeamState, TIME},
    terminal::Terminals,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Manager, State, WebviewWindow,
};

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // Half are what Tauri hands over, not what the page sends.
pub fn start_run(
    window: WebviewWindow,
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    key: Key,
    text: String,
    choice: Option<Pick>,
    files: Option<Vec<String>>,
    updates: Channel<Update>,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    let message = Message {
        text,
        pick: choice.unwrap_or_default(),
        files: held.find(&files.unwrap_or_default())?,
        plan_only: false,
    };
    runs.start(window.label(), key, message, move |update| {
        // A page that is gone: `leave_window` stops its turns.
        let _ = updates.send(update);
    })
}

#[tauri::command(async)]
pub fn cancel_run(window: WebviewWindow, agents: State<'_, Agents>, agent: Option<Who>, key: Key) {
    let runs = &agents.of(agent).runs;
    runs.cancel(window.label(), &key);
}

#[tauri::command(async)]
pub fn decide_permission(
    window: WebviewWindow,
    agents: State<'_, Agents>,
    agent: Option<Who>,
    key: Key,
    id: String,
    option: String,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    runs.decide(window.label(), &key, &id, &option)
}

/// The models of the person's agent, once their account is one that serves.
#[tauri::command(async)]
pub fn read_models(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    folder: State<'_, Folder>,
) -> Result<Offer, Code> {
    agents.of(agent).runs.last_account()?;
    match agent {
        Some(Who::Codex) => return Ok(agents.asks_codex.known()?.1.offer),
        Some(Who::Gemini) => return agents.asks_gemini.offer(),
        _ => {}
    }
    let mut claude = hidden(claude::program().ok_or("notInstalled")?);
    claude.current_dir(&folder.0);
    models::ask(claude)
}

/// How much of the person's plan is used, asked only when they look.
#[tauri::command(async)]
pub fn read_limits(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    folder: State<'_, Folder>,
) -> Result<Limits, Code> {
    agents.of(agent).runs.last_account()?;
    match agent {
        Some(Who::Codex) => return agents.asks_codex.limits(),
        Some(Who::Gemini) => return agents.asks_gemini.limits(),
        _ => {}
    }
    let mut claude = hidden(claude::program().ok_or("notInstalled")?);
    claude.current_dir(&folder.0);
    models::limits(claude)
}

#[derive(Serialize)]
pub struct Listed {
    id: String,
    title: String,
    active: u64,
    working: bool,
}

/// The conversations of the account in use, or why there is none to use.
#[tauri::command(async)]
pub fn list_threads(
    agents: State<'_, Agents>,
    team: State<'_, Arc<Team>>,
    agent: Option<Who>,
) -> Result<Vec<Listed>, Code> {
    let runs = &agents.of(agent).runs;
    let account = runs.account()?;
    let all = runs.history().list(&account).into_iter();
    Ok(all
        // One that Len's task is still in shows when it is over: read before, it would look cut short.
        .filter(|t| !team.is_running(&t.id))
        .map(|t| Listed {
            working: runs.is_working(&t.id),
            id: t.id,
            title: t.title,
            active: t.active,
        })
        .collect())
}

#[tauri::command(async)]
pub fn read_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Vec<Turn>, Code> {
    let runs = &agents.of(agent).runs;
    let account = runs.last_account()?;
    runs.history().read(&account, &id).ok_or("stale")
}

/// The OpenLen project that conversation was about.
#[tauri::command(async)]
pub fn read_project(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Option<Project>, Code> {
    let runs = &agents.of(agent).runs;
    let account = runs.last_account()?;
    Ok(runs.history().project(&account, &id))
}

#[tauri::command(async)]
pub fn rename_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    title: String,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    runs.history().rename(&runs.last_account()?, &id, &title)
}

#[tauri::command(async)]
pub fn delete_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    terminals: State<'_, Terminals>,
    id: String,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    runs.delete(&runs.last_account()?, &id)?;
    held.forget(&id);
    terminals.close_of(&id);
    Ok(())
}

/// The agent's own sign-in, in the person's browser: with their plan or, only Claude Code, `api`, with Anthropic's
/// Console. Comes back when it is done, with whether the account serves.
#[tauri::command(async)]
pub fn sign_in(agents: State<'_, Agents>, agent: Option<Who>, api: bool) -> Result<(), Code> {
    let mine = agents.of(agent);
    let theirs = match agent {
        Some(Who::Codex) => Some(codex::program()),
        Some(Who::Gemini) => Some(gemini::program()),
        _ => None,
    };
    if let Some(program) = theirs {
        let program = program.ok_or("notInstalled")?;
        mine.sign_in.run(program.as_os_str(), &["login"])?;
        agents.asks_gemini.forget();
    } else {
        let program = claude::program().ok_or("notInstalled")?;
        let with = if api { "--console" } else { "--claudeai" };
        let args = ["auth", "login", with];
        mine.sign_in.run(program.as_os_str(), &args)?;
    }
    mine.runs.account().map(|_| ())
}

#[tauri::command(async)]
pub fn cancel_sign_in(agents: State<'_, Agents>, agent: Option<Who>) {
    agents.of(agent).sign_in.cancel();
}

/// Which of the person's agents: absent, Claude Code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Who {
    Claude,
    Codex,
    Gemini,
}

pub struct Agent {
    pub runs: Runs,
    pub billing: Arc<Billing>,
    pub sign_in: SignIn,
    /// To OpenLen, with the agent's own command.
    pub to_openlen: SignIn,
}
impl Agent {
    pub fn new(runs: Runs, billing: Arc<Billing>) -> Agent {
        Agent {
            runs,
            billing,
            sign_in: SignIn::default(),
            to_openlen: SignIn::default(),
        }
    }
    fn cancel(&self) {
        self.sign_in.cancel();
        self.to_openlen.cancel();
    }
}

/// Each with its account, its conversations and who pays for them.
pub struct Agents {
    pub claude: Agent,
    pub codex: Agent,
    pub gemini: Agent,
    pub asks_codex: Arc<Codex>,
    pub asks_gemini: Arc<Gemini>,
}
impl Agents {
    fn all(&self) -> [&Agent; 3] {
        [&self.claude, &self.codex, &self.gemini]
    }
    fn of(&self, who: Option<Who>) -> &Agent {
        match who {
            Some(Who::Codex) => &self.codex,
            Some(Who::Gemini) => &self.gemini,
            _ => &self.claude,
        }
    }
    /// The page that was listening is gone.
    pub fn leave(&self, window: &str) {
        for agent in self.all() {
            agent.cancel();
            agent.runs.leave_window(window);
        }
        // Its command went with the page.
        self.codex.runs.link().end(false);
    }
    pub fn shutdown(&self) {
        std::thread::scope(|all| {
            for agent in self.all() {
                agent.cancel();
                all.spawn(|| agent.runs.shutdown());
            }
        });
    }
}

/// The app's own folder for the agent.
pub struct Folder(pub PathBuf);

/// The system's window to choose files: what the person takes there is attached.
#[tauri::command(async)]
pub fn pick_files(window: WebviewWindow, held: State<'_, Files>) -> Vec<Shown> {
    let chosen = rfd::FileDialog::new().set_parent(&window).pick_files();
    held.admit(chosen.unwrap_or_default())
}

#[tauri::command(async)]
pub fn paste_file(
    held: State<'_, Files>,
    id: String,
    name: String,
    data: String,
) -> Result<Shown, Code> {
    held.paste(&id, &name, &data)
}

/// What the person drags over the window.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Drag {
    Over,
    Out,
    Dropped { files: Vec<Shown> },
}
#[derive(Default)]
pub struct Drags(Mutex<Option<Channel<Drag>>>);
impl Drags {
    pub fn tell(&self, drag: Drag) {
        if let Some(page) = &*self.0.lock().unwrap() {
            let _ = page.send(drag);
        }
    }
}

#[tauri::command(async)]
pub fn watch_drags(drags: State<'_, Drags>, updates: Channel<Drag>) {
    *drags.0.lock().unwrap() = Some(updates);
}

#[tauri::command(async)]
pub fn read_folders(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Where {
    let runs = &agents.of(agent).runs;
    runs.folders(&id)
}

/// The system's window to choose a folder for that conversation: one more or, `instead`, the one it works in. `title` is
/// only what the window says.
#[tauri::command(async)]
pub fn pick_folder(
    window: WebviewWindow,
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    title: String,
    instead: Option<bool>,
) -> Where {
    let runs = &agents.of(agent).runs;
    let ask = rfd::FileDialog::new().set_parent(&window).set_title(title);
    if let Some(folder) = ask.pick_folder() {
        if instead == Some(true) {
            runs.move_to(&id, folder);
        } else {
            runs.add_folder(&id, folder);
        }
    }
    runs.folders(&id)
}

#[tauri::command(async)]
pub fn leave_folder(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    folder: PathBuf,
) -> Where {
    let runs = &agents.of(agent).runs;
    runs.remove_folder(&id, &folder);
    runs.folders(&id)
}

#[tauri::command(async)]
pub fn open_folder(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    own: State<'_, Folder>,
    id: Option<String>,
) {
    let runs = &agents.of(agent).runs;
    // Until the first message it may not exist yet.
    let _ = std::fs::create_dir_all(&own.0);
    let folder = id.map_or_else(|| own.0.clone(), |id| runs.folders(&id).folder);
    links::open_folder(&folder);
}

/// A terminal for the person in the folder of that conversation. `output` gets nothing at all when it is over.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // As in `start_run`.
pub fn open_terminal(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    own: State<'_, Folder>,
    terminals: State<'_, Terminals>,
    id: String,
    chat: String,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    let _ = std::fs::create_dir_all(&own.0);
    let folder = runs.folders(&chat).folder;
    terminals.open(&id, &folder, (cols, rows), move |bytes| {
        let _ = output.send(InvokeResponseBody::Raw(bytes));
    })
}

#[tauri::command(async)]
pub fn write_terminal(terminals: State<'_, Terminals>, id: String, text: String) {
    terminals.write(&id, &text);
}

#[tauri::command(async)]
pub fn size_terminal(terminals: State<'_, Terminals>, id: String, cols: u16, rows: u16) {
    terminals.resize(&id, (cols, rows));
}

#[tauri::command(async)]
pub fn painted_terminal(terminals: State<'_, Terminals>, id: String, bytes: usize) {
    terminals.painted(&id, bytes);
}

#[tauri::command(async)]
pub fn close_terminal(terminals: State<'_, Terminals>, id: String) {
    terminals.close(&id);
}

/// The person's yes to what `paidApart` said.
#[tauri::command(async)]
pub fn accept_billing(agents: State<'_, Agents>, agent: Option<Who>) -> Result<(), Code> {
    agents.of(agent).billing.accept()
}

#[tauri::command(async)]
pub fn pays_apart(agents: State<'_, Agents>, agent: Option<Who>) -> bool {
    agents.of(agent).billing.is_apart()
}

/// Hears whether OpenLen waits for the person to sign in: `none`, `signIn` or `waiting`.
#[tauri::command(async)]
pub fn watch_openlen(agents: State<'_, Agents>, agent: Option<Who>, states: Channel<&'static str>) {
    let runs = &agents.of(agent).runs;
    runs.link().watch(move |state| {
        let _ = states.send(state);
    });
}

/// Opens OpenLen's own sign-in page in the person's browser. The page never names the address.
#[tauri::command(async)]
pub fn connect_openlen(app: AppHandle, agent: Option<Who>) -> Result<(), Code> {
    let agents = app.state::<Agents>();
    let link = agents.of(agent).runs.link();
    match link.accept() {
        Ok(url) => links::open(&url),
        // Codex gave no address: its command opens the browser, and takes as long as the person does.
        Err(_) if agent == Some(Who::Codex) => {
            let program = codex::program().ok_or("notInstalled")?;
            link.begin();
            let app = app.clone();
            std::thread::spawn(move || {
                let mine = &app.state::<Agents>().codex;
                let args = codex::openlen_sign_in();
                let args: Vec<_> = args.iter().map(String::as_str).collect();
                let done = mine.to_openlen.run(program.as_os_str(), &args);
                // Another click took its place.
                if done != Err("cancelled") {
                    mine.runs.link().end(done.is_ok());
                }
                if done.is_ok() {
                    mine.runs.renew();
                }
            });
        }
        Err(code) => return Err(code),
    }
    Ok(())
}

#[tauri::command(async)]
pub fn skip_openlen(agents: State<'_, Agents>, agent: Option<Who>) {
    let runs = &agents.of(agent).runs;
    runs.link().hush();
}

/// Hears whether the person is signed in to OpenLen: `in`, `out`, `waiting` or `failed`.
#[tauri::command(async)]
pub fn watch_len(len: State<'_, Len>, states: Channel<&'static str>) {
    len.watch(move |state| {
        let _ = states.send(state);
    });
}

#[tauri::command(async)]
pub fn sign_in_len(len: State<'_, Len>, locale: String) -> Result<(), Code> {
    links::open(&len.sign_in(&locale)?);
    Ok(())
}

#[tauri::command(async)]
pub fn cancel_len(len: State<'_, Len>) {
    len.cancel();
}

#[tauri::command(async)]
pub fn sign_out_len(len: State<'_, Len>) {
    len.sign_out();
}

#[tauri::command(async)]
pub fn forget_len(len: State<'_, Len>) {
    len.forget();
}

/// A page of OpenLen's in the person's browser.
#[tauri::command(async)]
pub fn open_len(len: State<'_, Len>, path: String) {
    len.open(&path);
}

/// A request of the chat with Len. `body` comes in base64.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // As in `start_run`.
pub fn ask_len(
    app: AppHandle,
    id: u32,
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: String,
    answer: Channel<InvokeResponseBody>,
) -> Result<(), Code> {
    let body = STANDARD.decode(body).map_err(|_| "unknown")?;
    if writes_to_len(&method, &path) {
        app.state::<Arc<Team>>().asked();
    }
    let ask = Ask {
        method,
        path,
        headers,
        body,
    };
    // A turn of Len's can take many minutes: not on a thread the other commands need.
    std::thread::spawn(move || {
        app.state::<Len>().ask(id, ask, |piece| {
            let _ = answer.send(match piece {
                Piece::Bytes(bytes) => InvokeResponseBody::Raw(bytes),
                said => InvokeResponseBody::Json(serde_json::to_string(&said).unwrap_or_default()),
            });
        });
    });
    Ok(())
}

#[tauri::command(async)]
pub fn read_team(team: State<'_, Arc<Team>>, project: String) -> TeamState {
    team.of(&project)
}

#[tauri::command(async)]
pub fn set_team(
    team: State<'_, Arc<Team>>,
    project: String,
    on: bool,
    agents: Vec<Who>,
    mode: String,
) -> Result<TeamState, Code> {
    team.set(&project, on, agents, &mode)
}

/// The system's window to choose where the team works. The page never names a folder.
#[tauri::command(async)]
pub fn pick_team_folder(
    window: WebviewWindow,
    team: State<'_, Arc<Team>>,
    project: String,
    title: String,
) -> TeamState {
    let ask = rfd::FileDialog::new().set_parent(&window).set_title(title);
    if let Some(folder) = ask.pick_folder() {
        team.choose(&project, folder);
    }
    team.of(&project)
}

/// A task Len gave to one of the person's agents.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // As in `start_run`.
pub fn start_team_run(
    window: WebviewWindow,
    agents: State<'_, Agents>,
    team: State<'_, Arc<Team>>,
    project: String,
    agent: Who,
    id: String,
    text: String,
    updates: Channel<Update>,
) -> Result<(), Code> {
    // An agent that doesn't say how much is used doesn't stop it.
    let limits = agents.asks_gemini.limits().unwrap_or_default().limits;
    let mine = limits.iter().filter(|l| l.of.is_none()).map(|l| l.used);
    let used = mine.reduce(f64::max);
    let order = Order {
        window: window.label(),
        project: &project,
        agent,
        id: &id,
        text,
    };
    let runs = &agents.of(Some(agent)).runs;
    team.start(runs, order, used, TIME, move |update| {
        let _ = updates.send(update);
    })
}

#[tauri::command(async)]
pub fn stop_len(len: State<'_, Len>, id: u32) {
    len.stop(id);
}
