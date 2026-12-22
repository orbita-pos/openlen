//! What the page can ask for. It names a conversation and its words; never a program, a folder or an argument.

use crate::{
    acp::{hidden, Code},
    billing::Billing,
    claude,
    history::Turn,
    links,
    models::{self, Offer, Pick},
    openlen::Project,
    runs::{Key, Runs, Update},
    sign_in::SignIn,
};
use serde::Serialize;
use std::{path::PathBuf, sync::Arc};
use tauri::{ipc::Channel, State, WebviewWindow};

#[tauri::command(async)]
pub fn start_run(
    window: WebviewWindow,
    runs: State<'_, Runs>,
    key: Key,
    text: String,
    choice: Option<Pick>,
    updates: Channel<Update>,
) -> Result<(), Code> {
    let choice = choice.unwrap_or_default();
    runs.start(window.label(), key, text, choice, move |update| {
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
pub fn delete_thread(runs: State<'_, Runs>, id: String) -> Result<(), Code> {
    runs.delete(&runs.last_account()?, &id)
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

/// Where the agent works.
pub struct Folder(pub PathBuf);

#[tauri::command(async)]
pub fn open_folder(folder: State<'_, Folder>) {
    // Until the first message it may not exist yet.
    let _ = std::fs::create_dir_all(&folder.0);
    links::open_folder(&folder.0);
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
