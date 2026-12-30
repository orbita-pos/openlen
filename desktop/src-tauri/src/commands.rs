//! What the page can ask for. It names a conversation, its words and what the person chose in the system's own
//! windows; never a program or an argument. Only what the person types in their own terminal goes to a shell.

use crate::{
    accounts::{Account, Home},
    acp::Code,
    allowed::Allowed,
    billing::Billing,
    boxes::{self, Boxes},
    branches::{Closing, Copy, Desk, Left, Named, Old, Place, Used},
    browser::{self, At, Browser, Drive, Pointed, Seen, Sites, Spot},
    claude,
    codex::{self, Codex},
    commands_of::Given,
    family::{Card, ChatRef, Family, GoOn, News},
    files::{Files, Shown},
    gemini::Gemini,
    handover::{self, Part},
    here,
    history::{Change, ChildState, Earlier, Review, Turn},
    install::{Installer, Recipe},
    len::{writes_to_len, Ask, Len, Piece},
    len_local::Local,
    limits::Limits,
    links,
    models::{self, Offer, Pick},
    notices::Notices,
    opencode::{self, OpenCode},
    opencode_setup::Setup,
    openlen::Project,
    questions::Said,
    resumes::{self, Resumes},
    review,
    runs::{Key, Message, Outside, Runs, Update, Where},
    sign_in::SignIn,
    snapshots::{Changes, Plan, Returned},
    team::{Order, Team, TeamState, TIME},
    terminal::Terminals,
    updates::{self, Updates},
    uploads::{self, Act, Uploads},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    cell::RefCell,
    collections::HashMap,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{Channel, InvokeResponseBody, Response},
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
    mentions: Option<Vec<String>>,
    place: Option<Place>,
    delivery: Option<String>,
    updates: Channel<Update>,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    let message = Message {
        text,
        pick: choice.unwrap_or_default(),
        files: held.find(&files.unwrap_or_default())?,
        mentions: mentions.unwrap_or_default(),
        place: place.unwrap_or_default(),
        ..Message::default()
    };
    let sent = delivery.as_deref();
    runs.say(window.label(), key, message, sent, move |update| {
        // A page that is gone: `leave_window` stops its turns.
        let _ = updates.send(update);
    })
}

/// False when it has to wait for the agent to finish.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // As in `start_run`.
pub fn add_to_run(
    window: WebviewWindow,
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    key: Key,
    text: String,
    files: Option<Vec<String>>,
    mentions: Option<Vec<String>>,
) -> Result<bool, Code> {
    let files = held.find(&files.unwrap_or_default())?;
    let runs = &agents.of(agent).runs;
    let mentions = mentions.unwrap_or_default();
    let added = runs.add(window.label(), &key, &text, &files, &mentions)?;
    if added {
        let of = agent.unwrap_or(Who::Claude);
        agents.family.person_wrote(&ChatRef {
            of,
            id: key.thread_id,
        });
    }
    Ok(added)
}

/// Hears of the cards there are and of the chats that have to go on, now and from here on.
#[tauri::command(async)]
pub fn watch_family(agents: State<'_, Agents>, news: Channel<News>) {
    agents.family.watch(move |one| {
        let _ = news.send(one);
    });
}

/// The person answers a card: that is what opens a chat.
#[tauri::command(async)]
pub fn press_card(
    agents: State<'_, Agents>,
    id: String,
    open: bool,
    agent: Option<Who>,
    copy: Option<bool>,
) -> Result<Card, Code> {
    let copy = copy.unwrap_or_default();
    agents.family.press(&id, open, agent, copy)
}

/// That chat, stopped because the plan ran out, goes on by itself when it is back; or, with `on` false, it doesn't any
/// more. Only ever because the person said so.
#[tauri::command(async)]
pub fn wait_for_plan(
    resumes: State<'_, Resumes>,
    agent: Option<Who>,
    id: String,
    on: bool,
    choice: Option<Pick>,
    names: Option<Vec<String>>,
) -> Result<(), Code> {
    let of = agent.unwrap_or(Who::Claude);
    let chat = ChatRef { of, id };
    if !on {
        resumes.stop(&chat);
        return Ok(());
    }
    resumes.wait(chat, choice.unwrap_or_default(), names.unwrap_or_default())
}

/// The person says that a chat that didn't go on at its time does it now.
#[tauri::command(async)]
pub fn resume_now(
    resumes: State<'_, Resumes>,
    agent: Option<Who>,
    id: String,
    choice: Option<Pick>,
    names: Option<Vec<String>>,
) -> Result<(), Code> {
    let of = agent.unwrap_or(Who::Claude);
    let chat = ChatRef { of, id };
    resumes.now(chat, choice.unwrap_or_default(), names.unwrap_or_default())
}

/// Whether that chat's last turn was cut short and it can go on from there.
#[tauri::command(async)]
pub fn was_cut(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> bool {
    let runs = &agents.of(agent).runs;
    !runs.is_working(&id) && runs.history().was_cut(&id)
}

/// The person presses for it to go on.
#[tauri::command(async)]
pub fn go_on(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    choice: Option<Pick>,
) -> Result<(), Code> {
    let of = agent.unwrap_or(Who::Claude);
    let runs = &agents.of(agent).runs;
    if runs.is_working(&id) {
        return Err("busy");
    }
    if !runs.history().was_cut(&id) {
        return Err("stale");
    }
    let chat = ChatRef { of, id };
    let pick = choice.unwrap_or_default();
    agents.family.go_on(&chat, pick, GoOn::Cut)
}

/// Hears of the chats that wait for their plan, all of them each time.
#[tauri::command(async)]
pub fn watch_resumes(resumes: State<'_, Resumes>, news: Channel<Vec<resumes::Shown>>) {
    resumes.watch(move |all| {
        let _ = news.send(all);
    });
}

/// Hears of the app's new versions, now and from here on.
#[tauri::command(async)]
pub fn watch_updates(updates: State<'_, Updates>, news: Channel<updates::Shown>) {
    updates.watch(move |now| {
        let _ = news.send(now);
    });
}

/// The person asks whether there is one.
#[tauri::command(async)]
pub fn look_for_update(updates: State<'_, Updates>) {
    updates.look(true);
}

#[tauri::command(async)]
pub fn turn_updates(updates: State<'_, Updates>, on: bool) -> Result<(), Code> {
    updates.turn(on)
}

/// What closing the app now would cut short.
#[derive(Serialize)]
pub struct GoingOn {
    working: bool,
    terminal: bool,
}

#[tauri::command(async)]
pub fn read_going_on(
    agents: State<'_, Agents>,
    uploads: State<'_, Arc<Uploads>>,
    installer: State<'_, Installer>,
    setup: State<'_, Setup>,
    terminals: State<'_, Terminals>,
) -> GoingOn {
    GoingOn {
        working: agents.any_working()
            || uploads.is_sending()
            || installer.is_working()
            || setup.is_working(),
        terminal: terminals.any(),
    }
}

/// The person says so: the app closes and opens again as the version that is here. The page says none.
#[tauri::command(async)]
pub fn put_update(updates: State<'_, Updates>) -> Result<(), Code> {
    updates.put()
}

/// Hears of the folders that agents ask to upload, now and from here on.
#[tauri::command(async)]
pub fn watch_uploads(uploads: State<'_, Arc<Uploads>>, news: Channel<uploads::Card>) {
    uploads.watch(move |one| {
        let _ = news.send(one);
    });
}

/// The person answers one: that is what uploads it. The page says which card, never a folder.
#[tauri::command(async)]
pub fn press_upload(
    uploads: State<'_, Arc<Uploads>>,
    id: String,
    act: Act,
    said: Option<String>,
) -> Result<uploads::Card, Code> {
    uploads.press(&id, act, said)
}

/// Hears of the chats' pages, now and from here on.
#[tauri::command(async)]
pub fn watch_browser(browser: State<'_, Arc<Browser>>, news: Channel<browser::News>) {
    browser.watch(move |one| {
        let _ = news.send(one);
    });
}

fn page_of(agent: Option<Who>, chat: String) -> ChatRef {
    ChatRef {
        of: agent.unwrap_or(Who::Claude),
        id: chat,
    }
}

/// Where that chat's page is seen. Without a place, none is.
#[tauri::command(async)]
pub fn place_browser(
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
    spot: Option<Spot>,
) {
    browser.place(spot.map(|spot| (page_of(agent, chat), spot)));
}

#[tauri::command(async)]
pub fn drive_browser(
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
    drive: Drive,
) -> Result<Option<String>, Code> {
    browser.drive(&page_of(agent, chat), drive)
}

/// How it looks now, for what has to pass over it: the page itself is painted over everything of the window's.
#[tauri::command(async)]
pub fn picture_browser(
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
) -> Option<String> {
    browser.picture(&page_of(agent, chat))
}

/// Keeps how it looks now where the person says. False when they say nowhere.
#[tauri::command(async)]
pub fn save_browser_picture(
    window: WebviewWindow,
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
    name: String,
) -> Result<bool, Code> {
    let shot = browser.png(&page_of(agent, chat)).ok_or("browserFailed")?;
    let ask = rfd::FileDialog::new().set_parent(&window);
    let ask = ask.add_filter("PNG", &["png"]).set_file_name(name + ".png");
    let Some(at) = ask.save_file() else {
        return Ok(false);
    };
    std::fs::write(at, shot).map_err(|_| "browserFailed")?;
    Ok(true)
}

/// The pages there are running on this computer.
#[tauri::command(async)]
pub fn pages_here() -> Vec<here::Here> {
    here::pages()
}

/// What is at that place of the picture, for the person who is pointing.
#[tauri::command(async)]
pub fn point_browser(
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
    at: At,
    scroll: Option<f64>,
) -> Result<Option<Seen>, Code> {
    browser.under(&page_of(agent, chat), at, scroll)
}

/// Where what they chose before is now.
#[tauri::command(async)]
pub fn find_in_browser(
    browser: State<'_, Arc<Browser>>,
    agent: Option<Who>,
    chat: String,
    ids: Vec<String>,
) -> Result<Vec<Option<Seen>>, Code> {
    browser.whereabouts(&page_of(agent, chat), &ids)
}

#[derive(serde::Serialize)]
pub struct Taken {
    #[serde(flatten)]
    what: Pointed,
    image: Option<Shown>,
}
/// What they chose there, for the box of that chat. Nothing is sent.
#[tauri::command(async)]
pub fn take_from_browser(
    browser: State<'_, Arc<Browser>>,
    held: State<'_, Files>,
    agent: Option<Who>,
    chat: String,
    at: At,
    name: String,
) -> Result<Taken, Code> {
    let (what, picture) = browser.take(&page_of(agent, chat.clone()), at)?;
    let image = picture.and_then(|p| held.write(&chat, &format!("{name}.jpg"), &p).ok());
    Ok(Taken { what, image })
}

#[tauri::command(async)]
pub fn clear_browser(browser: State<'_, Arc<Browser>>) -> Result<(), Code> {
    browser.clear()
}

/// Where the agents can be without asking.
#[tauri::command(async)]
pub fn browser_sites(browser: State<'_, Arc<Browser>>) -> Sites {
    browser.sites()
}
#[tauri::command(async)]
pub fn forbid_site(browser: State<'_, Arc<Browser>>, host: String) -> Result<(), Code> {
    browser.forbid(&host)
}
/// Whether the person's sessions in the sites are forgotten each time the app opens.
#[tauri::command(async)]
pub fn start_fresh(allowed: State<'_, Arc<Allowed>>, on: bool) -> Result<(), Code> {
    allowed.start_fresh(on)
}

/// That page, in the person's own browser.
#[tauri::command(async)]
pub fn open_outside(url: tauri::Url) {
    links::open(&url);
}

/// The person has seen what came of that chat.
#[tauri::command(async)]
pub fn see_child(agents: State<'_, Agents>, agent: Option<Who>, id: String) {
    let runs = &agents.of(agent).runs;
    if !runs.is_working(&id) {
        let _ = runs.history().set_child(&id, None);
    }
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
    answers: Option<Vec<Said>>,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    let said = answers.unwrap_or_default();
    runs.answer(window.label(), &key, &id, &option, &said)
}

/// The models of the person's agent, once their account is one that serves.
#[tauri::command(async)]
pub fn read_models(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    folder: State<'_, Folder>,
) -> Result<Offer, Code> {
    let runs = &agents.of(agent).runs;
    let home = runs.accounts().chosen();
    runs.last_account(&home)?;
    let own = runs.accounts().folder(&home)?;
    match agent {
        Some(Who::Codex) => return Ok(agents.asks_codex.known(own.as_deref())?.1.offer),
        Some(Who::Gemini) => return agents.asks_gemini.offer(own.as_deref()),
        Some(Who::OpenCode) => return agents.asks_opencode.offer(),
        Some(Who::Len) => return agents.asks_len.offer(),
        None | Some(Who::Claude) => {}
    }
    let mut claude = claude::command(own.as_deref())?;
    claude.current_dir(&folder.0);
    models::ask(claude)
}

/// How much of the plan that conversation goes on with is used, asked only when the person looks.
#[tauri::command(async)]
pub fn read_limits(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    folder: State<'_, Folder>,
    chat: Option<String>,
) -> Result<Limits, Code> {
    let runs = &agents.of(agent).runs;
    let chosen = || runs.accounts().chosen();
    let home = chat.map_or_else(chosen, |id| runs.home_of(&id));
    runs.last_account(&home)?;
    agents.limits(agent, &home, &folder)
}

/// How much of the plan of one of their accounts is used.
#[tauri::command(async)]
pub fn read_account_limits(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    folder: State<'_, Folder>,
    account: Home,
) -> Result<Limits, Code> {
    // The person just looks: that one of them is signed out changes nothing of the one in use.
    agents.of(agent).runs.last_account(&account)?;
    agents.limits(agent, &account, &folder)
}

/// How much of the plan of the account in that folder of the agent's is used, as it says.
pub fn limits_of(
    (codex, gemini, len): (&Codex, &Gemini, &Local),
    who: Who,
    own: Option<&Path>,
    folder: &Path,
) -> Result<Limits, Code> {
    match who {
        Who::Codex => return codex.limits(own),
        Who::Gemini => return gemini.limits(own),
        // To know it, this app would have to hold the person's key.
        Who::OpenCode => return Ok(Limits::default()),
        Who::Len => return len.limits(),
        Who::Claude => {}
    }
    let mut claude = claude::command(own)?;
    claude.current_dir(folder);
    models::limits(claude)
}

/// The person's accounts of that agent, the usual one first.
#[tauri::command(async)]
pub fn list_accounts(agents: State<'_, Agents>, agent: Option<Who>) -> Vec<Account> {
    agents.of(agent).runs.accounts().list()
}

/// New conversations begin with it. Only ever because the person said so.
#[tauri::command(async)]
pub fn choose_account(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    account: Home,
) -> Result<(), Code> {
    agents.of(agent).runs.accounts().choose(account)
}

#[tauri::command(async)]
pub fn rename_account(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    account: Home,
    name: String,
) -> Result<(), Code> {
    agents.of(agent).runs.accounts().rename(account, &name)
}

/// One more, with the agent's own sign-in in the person's browser. Comes back when it is done.
#[tauri::command(async)]
pub fn add_account(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    name: String,
) -> Result<Home, Code> {
    if matches!(agent, Some(Who::OpenCode | Who::Len)) {
        return Err("stale");
    }
    let mine = agents.of(agent);
    // So that the same one twice is noticed. Signed out, there is nobody to be the same as.
    let _ = mine.runs.account(&None);
    let sign_in = |own: &Path| mine.sign_in.run_once(|| agents.login(agent, own));
    let whose = |own: &Path| agents.whose(agent, own);
    mine.runs.accounts().add(&name, sign_in, whose)
}

/// Signs it out and forgets its conversations. The usual one isn't this app's to remove.
#[tauri::command(async)]
pub fn remove_account(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    terminals: State<'_, Terminals>,
    uploads: State<'_, Arc<Uploads>>,
    boxes: State<'_, Boxes>,
    account: String,
) -> Result<(), Code> {
    let mine = agents.of(agent);
    let runs = &mine.runs;
    let home = Some(account.clone());
    runs.accounts().remove(&account, |own| {
        // Finished after this, a sign-in would leave a session in a folder that is nobody's.
        mine.sign_in.cancel();
        if agent == Some(Who::Codex) {
            mine.to_openlen.cancel();
            runs.link().end(None);
        }
        runs.stop_home(&home);
        agents.sign_out(agent, own)
    })?;
    for id in runs.forget_home(&home) {
        held.forget(&id);
        if let Some(snapshots) = runs.snapshots() {
            snapshots.forget(&id);
        }
        terminals.close_of(&id);
        let of = agent.unwrap_or(Who::Claude);
        let chat = ChatRef { of, id };
        uploads.forget(&chat);
        let _ = boxes.forget(&chat);
        agents.family.gone(&chat);
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Listed {
    id: String,
    /// Of which account.
    home: Home,
    title: String,
    active: u64,
    working: bool,
    /// The one that opened it, if it is still there.
    parent: Option<ChatRef>,
    state: Option<ChildState>,
    /// The person's folder it works in, if they chose one.
    folder: Option<PathBuf>,
}

/// The conversations of the account in use, or why there is none to use.
#[tauri::command(async)]
pub fn list_threads(
    agents: State<'_, Agents>,
    team: State<'_, Arc<Team>>,
    agent: Option<Who>,
) -> Result<Vec<Listed>, Code> {
    let runs = &agents.of(agent).runs;
    // Only of the one in use is it asked now; of the others, whose they were is enough to list what they said.
    runs.account(&runs.accounts().chosen())?;
    Ok(listed(runs, &team))
}

/// The same when the one in use can't work: the others go on.
#[tauri::command(async)]
pub fn list_kept_threads(
    agents: State<'_, Agents>,
    team: State<'_, Arc<Team>>,
    agent: Option<Who>,
) -> Vec<Listed> {
    listed(&agents.of(agent).runs, &team)
}

fn listed(runs: &Runs, team: &Team) -> Vec<Listed> {
    runs.list()
        .into_iter()
        // One that Len's task is still in shows when it is over: read before, it would look cut short.
        .filter(|t| !team.is_running(&t.id))
        .map(|t| Listed {
            working: runs.is_working(&t.id),
            id: t.id,
            home: t.home,
            title: t.title,
            active: t.active,
            parent: t.parent.and_then(|p| ChatRef::of(&p)),
            state: t.state,
            folder: t.folder,
        })
        .collect()
}

#[tauri::command(async)]
pub fn read_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Vec<Turn>, Code> {
    let runs = &agents.of(agent).runs;
    runs.history().read(&runs.whose(&id)?, &id).ok_or("stale")
}

/// The longest file that is looked at in the window.
const LOOKED_AT: u64 = 50 * 1024 * 1024;

/// What a file that an agent gave the person holds. The page says which one, never where it is.
#[tauri::command(async)]
pub fn read_delivered(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    file: String,
) -> Result<tauri::ipc::Response, Code> {
    let path = agents.of(agent).runs.delivered(&id, &file)?;
    let size = std::fs::metadata(&path).map_or(0, |m| m.len());
    if size > LOOKED_AT {
        return Err("fileTooBig");
    }
    let bytes = std::fs::read(path).map_err(|_| "fileGone")?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The same, picked out in the file explorer. It isn't opened: it could be a program.
#[tauri::command(async)]
pub fn show_delivered(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    file: String,
) -> Result<(), Code> {
    links::show_file(&agents.of(agent).runs.delivered(&id, &file)?);
    Ok(())
}

/// The OpenLen project that conversation was about.
#[tauri::command(async)]
pub fn read_project(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Option<Project>, Code> {
    let runs = &agents.of(agent).runs;
    Ok(runs.history().project(&runs.whose(&id)?, &id))
}

#[tauri::command(async)]
pub fn rename_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    title: String,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    runs.history().rename(&runs.whose(&id)?, &id, &title)
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // Half are what Tauri hands over, not what the page sends.
pub fn delete_thread(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    terminals: State<'_, Terminals>,
    browser: State<'_, Arc<Browser>>,
    uploads: State<'_, Arc<Uploads>>,
    boxes: State<'_, Boxes>,
    id: String,
    copy: Option<bool>,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    let account = runs.whose(&id)?;
    if copy == Some(true) {
        // Of a conversation that can be deleted, and before it: if the copy can't go, neither does it.
        if runs.is_working(&id) {
            return Err("busy");
        }
        runs.history().read(&account, &id).ok_or("stale")?;
        terminals.close_of(&id);
        runs.remove_copy(&id, |folder| agents.use_it(folder, &id))?;
    }
    let session = runs.history().session(&account, &id).ok().flatten();
    runs.delete(&account, &id)?;
    if let Some(snapshots) = runs.snapshots() {
        snapshots.forget(&id);
    }
    if let (Some(Who::Len), Some(session)) = (agent, session) {
        agents.asks_len.forget(&session);
    }
    held.forget(&id);
    terminals.close_of(&id);
    let of = agent.unwrap_or(Who::Claude);
    let chat = ChatRef { of, id };
    browser.gone(&chat);
    uploads.forget(&chat);
    let _ = boxes.forget(&chat);
    agents.family.gone(&chat);
    Ok(())
}

/// The agent's own sign-in, in the person's browser: with their plan or, only Claude Code, `api`, with Anthropic's
/// Console. Comes back when it is done, with whether the account serves.
/// `account`: which of theirs; absent, the usual one.
#[tauri::command(async)]
pub fn sign_in(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    api: bool,
    account: Home,
) -> Result<(), Code> {
    let mine = agents.of(agent);
    let accounts = mine.runs.accounts();
    if let Some(own) = accounts.folder(&account)? {
        mine.sign_in.run_once(|| agents.login(agent, &own))?;
        let back = agents.whose(agent, &own);
        // Somebody else doesn't stay, nor whoever can't be told: later they would pass for who it was.
        back.and_then(|back| accounts.still(&account, &back))
            // Removed meanwhile, its folder is nobody's.
            .and_then(|()| accounts.folder(&account).map(drop))
            .inspect_err(|_| {
                let _ = agents.sign_out(agent, &own);
            })?;
    } else {
        let mut login = match agent {
            Some(Who::Codex) => agents.asks_codex.sign_in(None)?,
            Some(Who::Gemini) => agents.asks_gemini.sign_in(None)?,
            Some(Who::OpenCode | Who::Len) => return Err("stale"),
            None | Some(Who::Claude) => claude::command(None)?,
        };
        match agent {
            Some(Who::Codex | Who::Gemini | Who::OpenCode | Who::Len) => &mut login,
            // Claude Code keeps Console's sign-in outside an account's folder: only the usual one can go with it.
            None | Some(Who::Claude) => login.args([
                "auth",
                "login",
                if api { "--console" } else { "--claudeai" },
            ]),
        };
        mine.sign_in.run(login)?;
        agents.asks_gemini.forget();
    }
    mine.runs.account(&account).map(|_| ())
}

#[tauri::command(async)]
pub fn cancel_sign_in(agents: State<'_, Agents>, agent: Option<Who>) {
    agents.of(agent).sign_in.cancel();
}

/// Which of the person's agents: absent, Claude Code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Who {
    Claude,
    Codex,
    Gemini,
    #[serde(rename = "opencode")]
    OpenCode,
    /// In a folder, with this computer's tools. The one that makes pages is another.
    Len,
}

impl Who {
    /// As the window calls it.
    pub fn name(self) -> &'static str {
        match self {
            Who::Claude => "claude",
            Who::Codex => "codex",
            Who::Gemini => "gemini",
            Who::OpenCode => "opencode",
            Who::Len => "len",
        }
    }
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
    pub opencode: Agent,
    pub len: Agent,
    pub asks_codex: Arc<Codex>,
    pub asks_gemini: Arc<Gemini>,
    pub asks_opencode: Arc<OpenCode>,
    pub asks_len: Arc<Local>,
    pub family: Arc<Family>,
}
impl Agents {
    fn all(&self) -> [&Agent; 5] {
        [
            &self.claude,
            &self.codex,
            &self.gemini,
            &self.opencode,
            &self.len,
        ]
    }
    fn desk(&self) -> &Desk {
        self.claude.runs.desk()
    }
    fn used(&self) -> Vec<Used> {
        let each = [
            Who::Claude,
            Who::Codex,
            Who::Gemini,
            Who::OpenCode,
            Who::Len,
        ];
        let of = |who: Who| {
            let places = self.of(Some(who)).runs.places().into_iter();
            places.map(move |(id, folders, active)| Used {
                chat: ChatRef { of: who, id },
                folders,
                active,
            })
        };
        each.into_iter().flat_map(of).collect()
    }
    /// A conversation other than that one works in that folder, whoever answers there.
    fn use_it(&self, folder: &Path, but: &str) -> bool {
        self.all().iter().any(|a| a.runs.uses(folder, but))
    }
    /// Also for one that goes on from another, in the copy of that one.
    fn copy_of(&self, who: Option<Who>, id: &str) -> Option<(&Runs, Copy)> {
        let runs = &self.of(who).runs;
        let at = Some(runs.folders(id)).filter(|w| !w.own && runs.review_of(id).is_none())?;
        let copy = self.all().iter().find_map(|a| a.runs.copy_with(&at.folder));
        Some((runs, copy?))
    }
    fn of(&self, who: Option<Who>) -> &Agent {
        match who {
            Some(Who::Codex) => &self.codex,
            Some(Who::Gemini) => &self.gemini,
            Some(Who::OpenCode) => &self.opencode,
            Some(Who::Len) => &self.len,
            None | Some(Who::Claude) => &self.claude,
        }
    }
    fn limits(&self, who: Option<Who>, home: &Home, folder: &Folder) -> Result<Limits, Code> {
        let own = self.of(who).runs.accounts().folder(home)?;
        let asks = (&*self.asks_codex, &*self.asks_gemini, &*self.asks_len);
        let who = who.unwrap_or(Who::Claude);
        limits_of(asks, who, own.as_deref(), &folder.0)
    }
    /// The sign-in with their plan, in an account's own folder.
    fn login(&self, agent: Option<Who>, own: &Path) -> Result<Command, Code> {
        match agent {
            Some(Who::Codex) => return self.asks_codex.sign_in(Some(own)),
            Some(Who::Gemini) => return self.asks_gemini.sign_in(Some(own)),
            // Nobody signs in to it.
            Some(Who::OpenCode | Who::Len) => return Err("stale"),
            None | Some(Who::Claude) => {}
        }
        let mut login = claude::command(Some(own))?;
        login.args(["auth", "login", "--claudeai"]).current_dir(own);
        Ok(login)
    }
    fn whose(&self, agent: Option<Who>, own: &Path) -> Result<String, Code> {
        match agent {
            Some(Who::Codex) => self.asks_codex.whose(own),
            Some(Who::Gemini) => self.asks_gemini.whose(own),
            Some(Who::OpenCode | Who::Len) => Err("stale"),
            None | Some(Who::Claude) => claude::whose(own),
        }
    }
    /// What was said up to there, the oldest first: with which of them doesn't matter.
    fn told(&self, last: Option<Earlier>) -> Vec<Part> {
        self.told_in(last, |_, _| {})
    }
    /// `hears`: each turn as it is read, and the conversation it is of.
    fn told_in(&self, last: Option<Earlier>, hears: impl Fn(&str, &mut Turn)) -> Vec<Part> {
        let who = |of: &str| {
            serde_json::from_value(of.into())
                .ok()
                .map(|w| self.of(Some(w)))
        };
        let read = |of: &str, id: &str| {
            let mut told = who(of)?.runs.told(id)?;
            told.0.iter_mut().for_each(|t| hears(id, t));
            Some(told)
        };
        handover::chain(read, last)
    }
    /// All that was changed there, also before another agent went on.
    fn changed(&self, of: Who, id: &str) -> Result<String, Code> {
        let runs = &self.of(Some(of)).runs;
        let last = runs.history().leave_off(of.name(), id).ok_or("stale")?;
        let known = last.secret.clone();
        let parts = self.told_in(Some(last), |of, turn| {
            if let Some(snapshots) = runs.snapshots() {
                snapshots.complete(of, turn);
            }
        });
        if parts.last().is_none_or(|p| p.gone) {
            return Err("stale");
        }
        let turns: Vec<Turn> = parts.into_iter().flat_map(|p| p.turns).collect();
        let place = runs.folders(id).folder;
        review::text(&turns, Some(&place), &known).ok_or("nothingToReview")
    }
    fn sign_out(&self, agent: Option<Who>, own: &Path) -> Result<(), Code> {
        match agent {
            Some(Who::Codex) => self.asks_codex.sign_out(own),
            Some(Who::Gemini) => self.asks_gemini.sign_out(own),
            Some(Who::OpenCode | Who::Len) => Err("stale"),
            None | Some(Who::Claude) => claude::sign_out(own),
        }
    }
    /// The page that was listening is gone.
    pub fn leave(&self, window: &str) {
        for agent in self.all() {
            agent.cancel();
            agent.runs.leave_window(window);
        }
        self.asks_opencode.cancel();
        // Its command went with the page.
        self.codex.runs.link().end(None);
    }
    pub fn any_working(&self) -> bool {
        self.all().iter().any(|a| a.runs.any_working())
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

/// What one of them holds: Len works on OpenLen's server, so the chat with him uploads it.
#[tauri::command(async)]
pub fn read_file(held: State<'_, Files>, id: String) -> Result<Response, Code> {
    held.read(&id).map(Response::new)
}

/// What the box of that conversation holds and hasn't been sent. Without anything, it is forgotten.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)] // Half are what Tauri hands over, not what the page sends.
pub fn keep_box(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    boxes: State<'_, Boxes>,
    id: String,
    text: String,
    files: Vec<String>,
    more: Value,
) -> Result<(), Code> {
    let of = agent.unwrap_or(Who::Claude);
    let runs = &agents.of(agent).runs;
    boxes.keep(runs, &held, ChatRef { of, id }, text, &files, more)
}

/// Those that were left, to be filled in again.
#[tauri::command(async)]
pub fn read_boxes(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    boxes: State<'_, Boxes>,
) -> Vec<boxes::Left> {
    let of = agent.unwrap_or(Who::Claude);
    boxes.read(|c| c.of == of, &agents.of(agent).runs, &held)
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

/// Who hears that a notice was pressed.
#[derive(Default)]
pub struct Pressed(Mutex<Option<Channel<String>>>);
impl Pressed {
    pub fn tell(&self, id: &str) {
        if let Some(page) = &*self.0.lock().unwrap() {
            let _ = page.send(id.to_owned());
        }
    }
}

#[tauri::command(async)]
pub fn watch_notices(pressed: State<'_, Pressed>, updates: Channel<String>) {
    *pressed.0.lock().unwrap() = Some(updates);
}

/// False when Windows doesn't show them: the person turned them off, or the app isn't installed.
#[tauri::command(async)]
pub fn show_notice(
    notices: State<'_, Notices>,
    id: String,
    title: String,
    body: String,
    quiet: bool,
) -> bool {
    notices.show(&id, &title, &body, quiet)
}

#[tauri::command(async)]
pub fn drop_notice(notices: State<'_, Notices>, id: String) {
    notices.drop(&id);
}

#[tauri::command(async)]
pub fn read_folders(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Where {
    let runs = &agents.of(agent).runs;
    runs.folders(&id)
}

/// The branches that the first message of that conversation can go to, the latest first.
#[tauri::command(async)]
pub fn list_branches(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Vec<Named> {
    agents.of(agent).runs.branches(&id)
}

/// What a message of that conversation can point at with an `@`.
#[tauri::command(async)]
pub fn list_mentionable(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Vec<String> {
    agents.of(agent).runs.mentionable(&id)
}

/// The commands its agent gives there. The first time it takes as long as the agent does to open.
#[tauri::command(async)]
pub fn list_commands(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Vec<Given>, Code> {
    agents.of(agent).runs.commands(&id)
}

/// The copy that conversation works in and what deleting it would come to. None: it has none.
#[tauri::command(async)]
pub fn read_copy(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Option<Left> {
    let runs = &agents.of(agent).runs;
    runs.copy_of(&id, |folder| agents.use_it(folder, &id))
}

/// The copy that conversation works in, how it stands before the branch it came from. None: it works in none, or only
/// reads what is there.
#[tauri::command(async)]
pub fn read_closing(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Option<Closing> {
    let (runs, copy) = agents.copy_of(agent, &id)?;
    Some(runs.closing(&id, &copy))
}

/// Brings its commits to that branch, in the person's folder. `seen`: what they were shown. If it can't be, why, and
/// what git said.
#[tauri::command(async)]
pub fn bring_copy(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    seen: String,
) -> Result<(), (Code, Option<String>)> {
    let (runs, copy) = agents.copy_of(agent, &id).ok_or(("moved", None))?;
    runs.bring_copy(&id, &copy, &seen)
}

/// Deletes the copy, if nothing would be lost but what `read_copy` says. The conversation stays, and its branch.
#[tauri::command(async)]
pub fn delete_copy(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    terminals: State<'_, Terminals>,
    id: String,
) -> Result<(), Code> {
    let runs = &agents.of(agent).runs;
    if runs.is_working(&id) {
        return Err("busy");
    }
    terminals.close_of(&id);
    runs.remove_copy(&id, |folder| agents.use_it(folder, &id))
}

/// There is some copy that the app made, whoever works in it.
#[tauri::command(async)]
pub fn any_copies(agents: State<'_, Agents>) -> bool {
    let shelf = &agents.desk().shelf;
    shelf.learn(|| agents.used().into_iter().map(|u| u.folders).collect());
    shelf.any()
}

/// All the copies there are, also those that no conversation works in any more, and what deleting each would lose.
#[tauri::command(async)]
pub fn list_copies(agents: State<'_, Agents>) -> Vec<Old> {
    let desk = agents.desk();
    desk.shelf.list(desk, &agents.used())
}

/// Deletes one of them, if it is as the person was shown. `lose`: they said yes to losing what isn't committed. Its
/// conversations and its branch stay.
#[tauri::command(async)]
pub fn clear_copy(
    agents: State<'_, Agents>,
    id: String,
    seen: String,
    lose: bool,
) -> Result<(), Code> {
    let desk = agents.desk();
    let leave = |folder: &Path| agents.all().iter().try_for_each(|a| a.runs.let_go(folder));
    let which = (&*id, &*seen, lose);
    desk.shelf.clear(desk, &agents.used(), which, leave)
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

/// The same conversation, before it begins, with another agent. The page names no folder.
#[tauri::command(async)]
pub fn carry_folders(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    from: Option<Who>,
    id: String,
) -> Where {
    let runs = &agents.of(agent).runs;
    // With itself it would lose them.
    if agent.unwrap_or(Who::Claude) != from.unwrap_or(Who::Claude) {
        runs.take_folders(&id, &agents.of(from).runs);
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
pub fn accept_billing(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    account: Home,
) -> Result<(), Code> {
    let mine = agents.of(agent);
    let own = mine.runs.accounts().folder(&account)?;
    mine.billing.accept(own.as_deref())
}

#[tauri::command(async)]
pub fn pays_apart(agents: State<'_, Agents>, agent: Option<Who>, account: Home) -> bool {
    let mine = agents.of(agent);
    let own = mine.runs.accounts().folder(&account);
    own.is_ok_and(|own| mine.billing.is_apart(own.as_deref()))
}

/// Whether that one of their accounts can work now.
#[tauri::command(async)]
pub fn check_account(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    account: Home,
) -> Result<(), Code> {
    agents.of(agent).runs.account(&account).map(|_| ())
}

/// Prepares `id`, which hasn't begun, with `begin`, and writes down for it all that was said in `from` and, in a review,
/// what it reviews. That one may be gone: then it goes on without.
fn pass_on(
    agents: &Agents,
    held: &Files,
    (by, of): (Who, Who),
    (from, id): (&str, &str),
    before: Option<&str>,
    begin: impl FnOnce(&Runs, &Runs, Option<Earlier>) -> Result<(), Code>,
) -> Result<Vec<Shown>, Code> {
    let (runs, theirs) = (&agents.of(Some(by)).runs, &agents.of(Some(of)).runs);
    let review = theirs.review_of(from);
    if review.as_ref().is_some_and(|r| r.of == by.name()) {
        return Err("stale");
    }
    let history = theirs.history();
    let last = match before {
        Some(turn) => history.before(of.name(), from, turn),
        None => history.leave_off(of.name(), from).map(Some),
    };
    let Some(mut last) = last else {
        let working = theirs.is_working(from);
        return Err(if working { "busy" } else { "notBegun" });
    };
    let forks = last
        .as_ref()
        .is_some_and(|l| l.fork.is_some() && l.of == by.name());
    if let Some(last) = last.as_mut().filter(|_| !forks) {
        last.fork = None;
    }
    let parts = agents.told(last.clone());
    if last.is_some() && parts.last().is_none_or(|p| p.gone) && !forks {
        return Err("stale");
    }
    begin(runs, theirs, last)?;
    let files = || {
        let mut files = vec![];
        if !parts.is_empty() {
            let said = handover::text(&parts);
            files.push(held.write(id, "conversation.md", said.as_bytes())?);
        }
        let changed = review.and_then(|r| {
            let of = serde_json::from_value(r.of.into()).ok()?;
            agents.changed(of, &r.id).ok()
        });
        if let Some(changed) = changed {
            files.push(held.write(id, "changes.md", changed.as_bytes())?);
        }
        Ok(files)
    };
    let files = files().inspect_err(|_: &Code| {
        runs.leave(id);
        held.forget(id);
    })?;
    if !forks {
        return Ok(files);
    }
    // It remembers by itself. They stay here in case it can't.
    let ids: Vec<_> = files.into_iter().map(|f| f.id).collect();
    runs.spare(id, held.find(&ids)?);
    Ok(vec![])
}

/// Prepares `id`, which hasn't begun, to go on from `from`, a conversation with `of`: with all that was said, or only
/// until that message. Nothing is sent, and that one stays as it was.
#[tauri::command(async)]
pub fn go_on_chat(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    of: Option<Who>,
    from: String,
    id: String,
    before: Option<String>,
) -> Result<Vec<Shown>, Code> {
    let (by, of) = (agent.unwrap_or(Who::Claude), of.unwrap_or(Who::Claude));
    if by == of && before.is_none() {
        return Err("stale");
    }
    let (chats, before) = ((&*from, &*id), before.as_deref());
    pass_on(
        &agents,
        &held,
        (by, of),
        chats,
        before,
        |runs, theirs, last| {
            runs.go_on_from(&id, theirs, &from, last)?;
            if by == of {
                runs.begin_in(&id, theirs.home_of(&from));
            }
            Ok(())
        },
    )
}

/// Which files would go back to how they were before that message, and which stay.
#[tauri::command(async)]
pub fn plan_return(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    turn: String,
) -> Plan {
    agents.of(agent).runs.plan_return(&id, &turn)
}

/// Gives back those files, by their names in the plan. `to`: the conversation that goes on from there.
#[tauri::command(async)]
pub fn return_files(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
    turn: String,
    to: String,
    files: Vec<String>,
) -> Result<Returned, Code> {
    let runs = &agents.of(agent).runs;
    runs.return_files(&id, &turn, &to, &files)
}

/// `id`: the conversation they were given back for.
#[tauri::command(async)]
pub fn undo_return(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    id: String,
) -> Result<Returned, Code> {
    agents.of(agent).runs.undo_return(&id)
}

/// What was said before that conversation, the oldest first: none if it doesn't go on from another.
#[tauri::command(async)]
pub fn read_earlier(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Vec<Part> {
    agents.told(agents.of(agent).runs.earlier_of(&id))
}

/// Prepares `id`, which hasn't begun, to review what `from` changed: that comes as a file, and it will only read. Nothing
/// is sent.
#[tauri::command(async)]
pub fn review_chat(
    agents: State<'_, Agents>,
    agent: Option<Who>,
    held: State<'_, Files>,
    of: Option<Who>,
    from: String,
    id: String,
    title: String,
) -> Result<Shown, Code> {
    let (by, of) = (agent.unwrap_or(Who::Claude), of.unwrap_or(Who::Claude));
    if by == of {
        return Err("stale");
    }
    let (runs, theirs) = (&agents.of(agent).runs, &agents.of(Some(of)).runs);
    let said = agents.changed(of, &from)?;
    let review = Review {
        of: of.name().into(),
        id: from,
        title,
    };
    runs.begin_review(&id, theirs, review)?;
    let file = held.write(&id, "changes.md", said.as_bytes());
    file.inspect_err(|_| runs.leave(&id))
}

/// What a conversation changed, once its turns are over, and what the one at work says it has.
#[derive(Default, Serialize)]
pub struct Changed {
    #[serde(flatten)]
    done: Changes,
    working: Option<Working>,
}
#[derive(Serialize)]
pub struct Working {
    id: String,
    changes: Vec<Change>,
}

/// Also what was changed before another agent, or another account, went on.
#[tauri::command(async)]
pub fn read_changes(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Changed {
    let runs = &agents.of(agent).runs;
    let Some(snapshots) = runs.snapshots() else {
        return Changed::default();
    };
    let whose = RefCell::new(HashMap::new());
    let hears = |of: &str, turn: &mut Turn| {
        whose.borrow_mut().insert(turn.id.clone(), of.to_owned());
    };
    let parts = agents.told_in(runs.earlier_of(&id), hears);
    let before = parts.into_iter().flat_map(|p| p.turns);
    let mut mine = runs.told(&id).map(|(turns, _)| turns).unwrap_or_default();
    // One that the app died with has no end either, but nobody works on it.
    let last = mine.pop_if(|t| t.ended.is_none() && runs.is_working(&id));
    let whose = |t: &Turn| whose.borrow().get(&t.id).cloned().unwrap_or(id.clone());
    let turns: Vec<_> = before.chain(mine).map(|t| (whose(&t), t)).collect();
    Changed {
        done: snapshots.changes(&turns),
        working: last.map(|t| Working {
            id: t.id,
            changes: t.changes,
        }),
    }
}

/// What that conversation reviews, or will.
#[tauri::command(async)]
pub fn read_review(agents: State<'_, Agents>, agent: Option<Who>, id: String) -> Option<Review> {
    agents.of(agent).runs.review_of(&id)
}

/// How many conversations go with it, also those somebody else left there.
#[tauri::command(async)]
pub fn count_chats(agents: State<'_, Agents>, agent: Option<Who>, account: Home) -> usize {
    agents.of(agent).runs.history().list_in(&account).len()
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
            // In the account of the chat that asked for it, whichever is chosen.
            let home = link.wanted().ok_or("stale")?;
            let own = agents.codex.runs.accounts().folder(&home)?;
            let mut login = agents.asks_codex.command(own.as_deref())?;
            login.args(codex::openlen_sign_in());
            link.begin();
            let app = app.clone();
            std::thread::spawn(move || {
                let mine = &app.state::<Agents>().codex;
                let done = mine.to_openlen.run(login);
                // Another click took its place.
                if done != Err("cancelled") {
                    mine.runs.link().end(done.is_ok().then_some(&home));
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
pub fn watch_len(len: State<'_, Arc<Len>>, states: Channel<&'static str>) {
    len.watch(move |state| {
        let _ = states.send(state);
    });
}

#[tauri::command(async)]
pub fn sign_in_len(len: State<'_, Arc<Len>>, locale: String) -> Result<(), Code> {
    links::open(&len.sign_in(&locale)?);
    Ok(())
}

#[tauri::command(async)]
pub fn cancel_len(len: State<'_, Arc<Len>>) {
    len.cancel();
}

#[tauri::command(async)]
pub fn sign_out_len(len: State<'_, Arc<Len>>) {
    len.sign_out();
}

#[tauri::command(async)]
pub fn forget_len(len: State<'_, Arc<Len>>) {
    len.forget();
}

/// A page of OpenLen's in the person's browser.
#[tauri::command(async)]
pub fn open_len(len: State<'_, Arc<Len>>, path: String) {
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
        app.state::<Arc<Len>>().ask(id, ask, |piece| {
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
    // Always the usual account. An agent that doesn't say how much is used doesn't stop it.
    let limits = agents.asks_gemini.limits(None).unwrap_or_default().limits;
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
pub fn stop_len(len: State<'_, Arc<Len>>, id: u32) {
    len.stop(id);
}

/// How far connecting OpenCode is: how much of it has come and, once here, the code that its page has to show.
#[derive(Clone, Serialize)]
#[serde(untagged)]
pub enum Connecting {
    Coming { done: u64, all: u64 },
    Code { code: String },
}

/// Makes OpenCode ready and signs the person in to it, because they asked. Which one, from where and which page opens
/// isn't for the page to say.
#[tauri::command(async)]
pub fn connect_opencode(
    setup: State<'_, Setup>,
    agents: State<'_, Agents>,
    steps: Channel<Connecting>,
) -> Result<(), Code> {
    if !opencode::OFFERED {
        return Err("notOffered");
    }
    let turn = agents.asks_opencode.begins();
    if agents.asks_opencode.program().is_err() {
        setup.run(|done, all| {
            let _ = steps.send(Connecting::Coming { done, all });
        })?;
    }
    let hears = |code: &str| {
        let _ = steps.send(Connecting::Code { code: code.into() });
    };
    agents.asks_opencode.connect(turn, hears, links::open)
}

#[tauri::command(async)]
pub fn cancel_opencode(setup: State<'_, Setup>, agents: State<'_, Agents>) {
    setup.cancel();
    agents.asks_opencode.cancel();
}

/// The page where they finish, again.
#[tauri::command(async)]
pub fn reopen_opencode(agents: State<'_, Agents>) -> Result<(), Code> {
    agents.asks_opencode.reopen(links::open)
}

/// Signs them out of it here. Its chats stay.
#[tauri::command(async)]
pub fn disconnect_opencode(agents: State<'_, Agents>) -> Result<(), Code> {
    agents.opencode.runs.stop_home(&None);
    agents.asks_opencode.disconnect()
}

/// Installs that agent of the person's, because they asked, with its makers' installer. From where isn't for the page to say.
#[tauri::command(async)]
pub fn install_agent(installer: State<'_, Installer>, agent: Who) -> Result<(), Code> {
    installer.run(Recipe::of(agent).ok_or("stale")?)
}

#[tauri::command(async)]
pub fn cancel_install(installer: State<'_, Installer>) {
    installer.cancel();
}

/// The chats that the person has with that agent out of this app. Nothing is sent.
#[tauri::command(async)]
pub fn list_outside(agents: State<'_, Agents>, agent: Who) -> Result<Vec<Outside>, Code> {
    agents.of(Some(agent)).runs.outside()
}

/// Makes `id` a copy of one of those. Nothing is sent.
#[tauri::command(async)]
pub fn bring_chat(
    agents: State<'_, Agents>,
    agent: Who,
    session: String,
    id: String,
) -> Result<(), Code> {
    agents.of(Some(agent)).runs.bring_chat(&session, &id)
}

/// The person's yes to one of OpenCode's that spends their balance.
#[tauri::command(async)]
pub fn accept_model(agents: State<'_, Agents>, model: String) -> Result<(), Code> {
    agents.asks_opencode.accept(&model)
}

/// Whether a message can go with that one, or it waits for their yes.
#[tauri::command(async)]
pub fn check_model(agents: State<'_, Agents>, model: String) -> Result<(), Code> {
    agents.asks_opencode.serves(Some(&model)).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{history::History, homes::Homes};
    use std::time::Duration;

    #[test]
    fn opencode_never_falls_to_claude() {
        let dir = std::env::temp_dir().join(format!("len-commands-{}", std::process::id()));
        let asks_opencode = Arc::new(OpenCode::new(dir.clone()));
        let agent = |name: &str| {
            let launch = opencode::launch(dir.clone(), asks_opencode.clone());
            let history = History::new(dir.join(name));
            let billing = Arc::new(Billing::new(dir.join("billing.json")));
            Agent::new(Runs::new(launch, Duration::ZERO, history), billing)
        };
        let nobody = Len::new(
            crate::len::home(),
            Box::new(crate::len::Credential::new("")),
        );
        let local = Arc::new(Local::new(Arc::new(nobody), dir.join("len")));
        let agents = Agents {
            claude: agent("a"),
            codex: agent("b"),
            gemini: agent("c"),
            opencode: agent("d"),
            len: agent("e"),
            asks_len: local.clone(),
            asks_codex: Arc::new(Codex::new(dir.clone())),
            asks_gemini: Arc::new(Gemini::new(dir.clone(), "len-desktop-test")),
            asks_opencode: asks_opencode.clone(),
            family: Arc::new(Family::new(
                dir.join("family.json"),
                Homes::new(vec![], Box::new(|_, _| Err("stale"))),
            )),
        };
        let who: Option<Who> = serde_json::from_str("\"opencode\"").unwrap();
        assert_eq!(who, Some(Who::OpenCode));
        assert!(std::ptr::eq(agents.of(who), &agents.opencode));
        assert!(std::ptr::eq(agents.of(None), &agents.claude));
        assert_eq!(agents.login(who, &dir).err(), Some("stale"));
        assert_eq!(agents.whose(who, &dir), Err("stale"));
        assert_eq!(agents.sign_out(who, &dir), Err("stale"));
        assert_eq!(agents.all().len(), 5);
        let len: Option<Who> = serde_json::from_str("\"len\"").unwrap();
        assert!(std::ptr::eq(agents.of(len), &agents.len));
        assert_eq!(agents.login(len, &dir).err(), Some("stale"));
        let limits = limits_of(
            (&agents.asks_codex, &agents.asks_gemini, &agents.asks_len),
            Who::OpenCode,
            None,
            &dir,
        )
        .unwrap();
        assert!(limits.limits.is_empty());
    }
}
