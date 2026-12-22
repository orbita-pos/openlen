//! What the page can ask for. It names a conversation, its words and what the person chose in the system's own
//! windows; never a program or an argument. Only what the person types in their own terminal goes to a shell.

use crate::{
    acp::{hidden, Code},
    billing::Billing,
    claude,
    files::{Files, Shown},
    history::Turn,
    len::{Ask, Len, Piece},
    links,
    models::{self, Offer, Pick},
    openlen::Project,
    runs::{Key, Message, Runs, Update, Where},
    sign_in::SignIn,
    terminal::Terminals,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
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
    runs: State<'_, Runs>,
    held: State<'_, Files>,
    key: Key,
    text: String,
    choice: Option<Pick>,
    files: Option<Vec<String>>,
    updates: Channel<Update>,
) -> Result<(), Code> {
    let message = Message {
        text,
        pick: choice.unwrap_or_default(),
        files: held.find(&files.unwrap_or_default())?,
    };
    runs.start(window.label(), key, message, move |update| {
        // A page that is gone: `leave_window` stops its turns.
        let _ = updates.send(update);
    })
}

#[tauri::command(async)]
pub fn cancel_run(window: WebviewWindow, runs: State<'_, Runs>, key: Key) {
    runs.cancel(window.label(), &key);
}

#[tauri::command(async)]
pub fn decide_permission(
    window: WebviewWindow,
    runs: State<'_, Runs>,
    key: Key,
    id: String,
    option: String,
) -> Result<(), Code> {
    runs.decide(window.label(), &key, &id, &option)
}

/// The models of the person's Claude Code, once their account is one that serves.
#[tauri::command(async)]
pub fn read_models(runs: State<'_, Runs>, folder: State<'_, Folder>) -> Result<Offer, Code> {
    runs.last_account()?;
    let mut claude = hidden(claude::program().ok_or("notInstalled")?);
    claude.current_dir(&folder.0);
    models::ask(claude)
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
pub fn list_threads(runs: State<'_, Runs>) -> Result<Vec<Listed>, Code> {
    let account = runs.account()?;
    let all = runs.history().list(&account).into_iter();
    Ok(all
        .map(|t| Listed {
            working: runs.is_working(&t.id),
            id: t.id,
            title: t.title,
            active: t.active,
        })
        .collect())
}

#[tauri::command(async)]
pub fn read_thread(runs: State<'_, Runs>, id: String) -> Result<Vec<Turn>, Code> {
    let account = runs.last_account()?;
    runs.history().read(&account, &id).ok_or("stale")
}

/// The OpenLen project that conversation was about.
#[tauri::command(async)]
pub fn read_project(runs: State<'_, Runs>, id: String) -> Result<Option<Project>, Code> {
    let account = runs.last_account()?;
    Ok(runs.history().project(&account, &id))
}

#[tauri::command(async)]
pub fn rename_thread(runs: State<'_, Runs>, id: String, title: String) -> Result<(), Code> {
    runs.history().rename(&runs.last_account()?, &id, &title)
}

#[tauri::command(async)]
pub fn delete_thread(
    runs: State<'_, Runs>,
    held: State<'_, Files>,
    terminals: State<'_, Terminals>,
    id: String,
) -> Result<(), Code> {
    runs.delete(&runs.last_account()?, &id)?;
    held.forget(&id);
    terminals.close_of(&id);
    Ok(())
}

/// Claude Code's own sign-in, in the person's browser: with their Claude plan, or `api`, with Anthropic's Console.
/// Comes back when it is done, with whether the account serves.
#[tauri::command(async)]
pub fn sign_in(runs: State<'_, Runs>, sign_in: State<'_, SignIn>, api: bool) -> Result<(), Code> {
    let program = claude::program().ok_or("notInstalled")?;
    let with = if api { "--console" } else { "--claudeai" };
    sign_in.run(program.as_os_str(), &["auth", "login", with])?;
    runs.account().map(|_| ())
}

#[tauri::command(async)]
pub fn cancel_sign_in(sign_in: State<'_, SignIn>) {
    sign_in.cancel();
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
pub fn read_folders(runs: State<'_, Runs>, id: String) -> Where {
    runs.folders(&id)
}

/// The system's window to choose a folder for that conversation. `title` is only what the window says.
#[tauri::command(async)]
pub fn pick_folder(
    window: WebviewWindow,
    runs: State<'_, Runs>,
    id: String,
    title: String,
) -> Where {
    let ask = rfd::FileDialog::new().set_parent(&window).set_title(title);
    if let Some(folder) = ask.pick_folder() {
        runs.add_folder(&id, folder);
    }
    runs.folders(&id)
}

#[tauri::command(async)]
pub fn leave_folder(runs: State<'_, Runs>, id: String, folder: PathBuf) -> Where {
    runs.remove_folder(&id, &folder);
    runs.folders(&id)
}

#[tauri::command(async)]
pub fn open_folder(runs: State<'_, Runs>, own: State<'_, Folder>, id: Option<String>) {
    // Until the first message it may not exist yet.
    let _ = std::fs::create_dir_all(&own.0);
    let folder = id.map_or_else(|| own.0.clone(), |id| runs.folders(&id).folder);
    links::open_folder(&folder);
}

/// A terminal for the person in the folder of that conversation. `output` gets nothing at all when it is over.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // As in `start_run`.
pub fn open_terminal(
    runs: State<'_, Runs>,
    own: State<'_, Folder>,
    terminals: State<'_, Terminals>,
    id: String,
    chat: String,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Result<(), Code> {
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
pub fn accept_billing(billing: State<'_, Arc<Billing>>) -> Result<(), Code> {
    billing.accept()
}

#[tauri::command(async)]
pub fn pays_apart(billing: State<'_, Arc<Billing>>) -> bool {
    billing.is_apart()
}

/// Hears whether OpenLen waits for the person to sign in: `none`, `signIn` or `waiting`.
#[tauri::command(async)]
pub fn watch_openlen(runs: State<'_, Runs>, states: Channel<&'static str>) {
    runs.link().watch(move |state| {
        let _ = states.send(state);
    });
}

/// Opens OpenLen's own sign-in page in the person's browser. The page never names the address.
#[tauri::command(async)]
pub fn connect_openlen(runs: State<'_, Runs>) -> Result<(), Code> {
    links::open(&runs.link().accept()?);
    Ok(())
}

#[tauri::command(async)]
pub fn skip_openlen(runs: State<'_, Runs>) {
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
pub fn stop_len(len: State<'_, Len>, id: u32) {
    len.stop(id);
}
