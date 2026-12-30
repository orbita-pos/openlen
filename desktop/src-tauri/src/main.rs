#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use len_desktop::{
    accounts::{Accounts, Home},
    allowed::Allowed,
    billing::Billing,
    boxes::Boxes,
    branches::Desk,
    bring,
    browser::{self, Browser},
    claude::{self, Parts},
    codex::{self, Codex},
    commands::{self, Agent, Agents, Drag, Drags, Pressed, Who},
    doorway::Doorway,
    family::Family,
    files::Files,
    gemini::{self, Gemini},
    history::History,
    homes::Homes,
    install::Installer,
    len::{self, Credential, Len},
    len_local::{self, Local},
    links,
    notices::Notices,
    opencode::{self, OpenCode},
    opencode_setup::{Package, Setup},
    others::{self, Others},
    resumes::Resumes,
    runs::{Runs, PRESENT},
    snapshots::Snapshots,
    team::Team,
    terminal::{shell, Terminals},
    updates::{self, Updates},
    uploads::{self, Uploads},
    webview::WebViews,
};
use serde_json::json;
use std::{env, error::Error, sync::Arc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, DragDropEvent, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// How long an agent has to stop when asked before its process is closed.
const GRACE: Duration = Duration::from_secs(8);
/// For all of it, before the installer of a new version starts: it closes what is left.
const CLOSES: Duration = Duration::from_secs(20);

/// In development, apart: those conversations belong to another folder of the agents', and couldn't be gone on with here.
fn agents(app: &AppHandle, signed: Arc<Len>) -> Result<Agents, Box<dyn Error>> {
    let (data, paths) = (app.path().app_local_data_dir()?, app.path());
    let dev = cfg!(debug_assertions);
    let parts = |package: &str, file: &str| -> Result<Parts, Box<dyn Error>> {
        Ok(if dev {
            Parts::of_the_repo(package)
        } else {
            Parts::installed(paths.resource_dir()?, paths.document_dir()?, file)
        })
    };
    let kept = |name: &str| data.join(format!("{name}{}", if dev { "-dev" } else { "" }));
    let (for_claude, for_codex, for_len) = (
        parts("claude-agent-acp", "agent.mjs")?,
        parts("codex-acp", "codex.mjs")?,
        parts("", "len.mjs")?,
    );
    let own = for_claude.cwd.clone();
    let folder = own.clone();
    app.manage(commands::Folder(own.clone()));
    app.manage(Arc::new(Team::new(kept("team").with_extension("json"))));
    let asks_codex = Arc::new(Codex::new(env::temp_dir()));
    let billing = Arc::new(Billing::new(data.join("billing.json")));
    let launch = claude::launch(for_claude, billing.clone());
    let desk = Arc::new(Desk::default());
    desk.shelf.keep_in(kept("copies").with_extension("json"));
    let more = if dev { "accounts-dev" } else { "accounts" };
    let accounts = |file: &str, whose: &str| {
        let file = kept(file).with_extension("json");
        Arc::new(Accounts::new(file, data.join(more).join(whose)))
    };
    let history = History::new(kept("threads"));
    let runs = Runs::beside(
        desk.clone(),
        launch,
        GRACE,
        history,
        accounts("accounts", "claude"),
    );
    let claude = Agent::new(runs, billing);
    let billing = Arc::new(Billing::new(data.join("billing-codex.json")));
    let launch = codex::launch(for_codex, asks_codex.clone(), billing.clone());
    let history = History::new(kept("threads-codex"));
    let theirs = accounts("accounts-codex", "codex");
    let runs = Runs::beside(desk.clone(), launch, GRACE, history, theirs);
    let codex = Agent::new(runs, billing);
    let name = if dev {
        "len-desktop-dev"
    } else {
        "len-desktop"
    };
    let asks_gemini = Arc::new(Gemini::new(env::temp_dir(), name));
    let billing = Arc::new(Billing::new(data.join("billing-gemini.json")));
    let launch = gemini::launch(own.clone(), asks_gemini.clone(), billing.clone());
    let history = History::new(kept("threads-gemini"));
    let theirs = accounts("accounts-gemini", "gemini");
    let runs = Runs::beside(desk.clone(), launch, GRACE, history, theirs);
    let gemini = Agent::new(runs, billing);
    let its = kept("opencode");
    let asks_opencode = Arc::new(OpenCode::new(its.clone()));
    app.manage(Setup::new(its, Package::pinned()));
    app.manage(Installer::new(kept("installing")));
    let launch = opencode::launch(own, asks_opencode.clone());
    let history = History::new(kept("threads-opencode"));
    let theirs = Arc::new(Accounts::only(opencode::whose()));
    let runs = Runs::beside(desk.clone(), launch, GRACE, history, theirs);
    // Who pays is asked for each model, in `opencode.rs`: this one is never written.
    let billing = Arc::new(Billing::new(data.join("billing-opencode.json")));
    let opencode = Agent::new(runs, billing);
    let for_len = if dev {
        len_local::parts_of_the_repo(&for_len)
    } else {
        for_len
    };
    let asks_len = Arc::new(Local::new(signed.clone(), kept("len-chats")));
    let launch = len_local::launch(for_len, asks_len.clone());
    let history = History::new(kept("threads-len"));
    let theirs = accounts("accounts-len", "len");
    let runs = Runs::beside(desk.clone(), launch, GRACE, history, theirs);
    let billing = Arc::new(Billing::new(data.join("billing-len.json")));
    let len = Agent::new(runs, billing);
    let boxes = Boxes::new(kept("boxes").with_extension("json"), |c| match c.of {
        Who::Claude => &claude.runs,
        Who::Codex => &codex.runs,
        Who::Gemini => &gemini.runs,
        Who::OpenCode => &opencode.runs,
        Who::Len => &len.runs,
    });
    let files = Files::new(kept("pasted"));
    files.sweep(|t| {
        let all = [&claude, &codex, &gemini, &opencode, &len];
        all.iter().any(|a| a.runs.history().has(t)) || boxes.has(t)
    });
    app.manage(files);
    app.manage(boxes);
    let snapshots = Arc::new(Snapshots::new(kept("snapshots")));
    let each = [
        (Who::Claude, &claude),
        (Who::Codex, &codex),
        (Who::Gemini, &gemini),
        (Who::OpenCode, &opencode),
        (Who::Len, &len),
    ];
    let each = each.map(|(who, agent)| (who, agent.runs.clone()));
    let asks = (asks_codex.clone(), asks_gemini.clone(), asks_len.clone());
    let all = each.clone();
    let used = move |who: Who, home: &Home| {
        let its = all.iter().find(|(w, _)| *w == who);
        let own = its.map_or(Ok(None), |(_, runs)| runs.accounts().folder(home))?;
        commands::limits_of((&asks.0, &asks.1, &asks.2), who, own.as_deref(), &folder)
    };
    let homes = Homes::new(each.to_vec(), Box::new(used));
    let family = Arc::new(Family::new(kept("family").with_extension("json"), homes));
    let resumes = Resumes::new(kept("resumes").with_extension("json"), family.clone());
    family.listen(resumes.clone());
    resumes.run();
    app.manage(resumes);
    let engine = WebViews::new(app.clone(), kept("browser"));
    let sites = kept("browser-sites").with_extension("json");
    let allowed = Arc::new(Allowed::new(sites, kept("browser")));
    let begins = allowed.clone();
    // Now, and not when a page is opened: it may be long until then.
    std::thread::spawn(move || begins.begin());
    app.manage(allowed.clone());
    let hears = engine.hears();
    let chats = Arc::new(each.to_vec());
    let browser = Arc::new(Browser::new(
        Box::new(engine),
        chats,
        browser::lookup(),
        allowed,
    ));
    let _ = hears.set(Arc::downgrade(&browser));
    app.manage(browser.clone());
    let rooms = each.to_vec();
    let uploads = kept("uploads").with_extension("json");
    let uploads = Arc::new(Uploads::new(uploads, rooms, family.clone(), signed));
    app.manage(uploads.clone());
    let answers = family.clone();
    let others = Others::new(Box::new(each.to_vec()));
    let chats = each.to_vec();
    let doorway = Doorway::new(Arc::new(move |chat, tool, given| {
        if browser::NAMES.contains(&tool) {
            return browser.call(chat, tool, given);
        }
        let said = if tool == uploads::NAME {
            uploads.call(chat, given)?
        } else if tool == PRESENT {
            let its = chats.iter().find(|(who, _)| *who == chat.of);
            let (_, runs) = its.ok_or("This chat isn't there any more.")?;
            runs.present(&chat.id, given)?
        } else if others::NAMES.contains(&tool) {
            others.call(chat, tool, given)?
        } else {
            answers.call(chat, tool, given)?
        };
        Ok(vec![json!({"type": "text", "text": said})])
    }));
    let chats: Vec<_> = each.iter().map(|(_, runs)| runs.clone()).collect();
    let its = snapshots.clone();
    // It reads all there is: nobody waits for it.
    std::thread::spawn(move || its.tidy(|t| chats.iter().any(|r| r.history().has(t))));
    for (who, runs) in each {
        runs.photograph(snapshots.clone());
        runs.join(who, family.clone(), doorway.clone());
    }
    Ok(Agents {
        family,
        claude,
        codex,
        gemini,
        opencode,
        len,
        asks_codex,
        asks_gemini,
        asks_opencode,
        asks_len,
    })
}

/// What the app has going on, before it closes. In the window's thread.
fn close(app: &AppHandle) {
    app.state::<Notices>().clear();
    app.state::<Terminals>().close_all();
    WebViews::shut();
    app.state::<Setup>().cancel();
    app.state::<Installer>().cancel();
    app.state::<Agents>().shutdown();
}

fn updates(app: &AppHandle) -> Result<Updates, Box<dyn Error>> {
    let own = app.clone();
    let ask = updates::published(app.clone(), move || {
        let (done, closed) = std::sync::mpsc::channel();
        let app = own.clone();
        let goes = own.run_on_main_thread(move || {
            close(&app);
            let _ = done.send(());
        });
        if goes.is_ok() {
            let _ = closed.recv_timeout(CLOSES);
        }
    });
    let version = app.package_info().version.to_string();
    let off = app.path().app_local_data_dir()?.join("updates-off");
    Ok(Updates::new(version, off, ask))
}

fn main() {
    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        // Two of them would write the same conversations: opening it again brings the one there is.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            // The browser gives the sign-in back by opening the app again.
            if let Some(url) = len::way_back(&args) {
                let app = app.clone();
                std::thread::spawn(move || app.state::<Arc<Len>>().back(&url));
            }
            bring(app);
        }));
    }
    let (shell, args) = shell();
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Terminals::new(shell, args))
        .manage(Drags::default())
        .manage(Pressed::default())
        .invoke_handler(tauri::generate_handler![
            commands::start_run,
            commands::watch_family,
            commands::press_card,
            commands::watch_uploads,
            commands::press_upload,
            commands::watch_browser,
            commands::place_browser,
            commands::drive_browser,
            commands::picture_browser,
            commands::save_browser_picture,
            commands::pages_here,
            commands::point_browser,
            commands::find_in_browser,
            commands::take_from_browser,
            commands::clear_browser,
            commands::browser_sites,
            commands::forbid_site,
            commands::start_fresh,
            commands::open_outside,
            commands::see_child,
            commands::add_to_run,
            commands::cancel_run,
            commands::decide_permission,
            commands::list_threads,
            commands::read_thread,
            commands::read_delivered,
            commands::show_delivered,
            commands::rename_thread,
            commands::delete_thread,
            commands::sign_in,
            commands::cancel_sign_in,
            commands::read_project,
            commands::watch_openlen,
            commands::connect_openlen,
            commands::skip_openlen,
            commands::accept_billing,
            commands::pays_apart,
            commands::open_folder,
            commands::read_models,
            commands::pick_files,
            commands::paste_file,
            commands::read_file,
            commands::watch_drags,
            commands::watch_notices,
            commands::show_notice,
            commands::drop_notice,
            commands::keep_box,
            commands::read_boxes,
            commands::read_folders,
            commands::read_limits,
            commands::pick_folder,
            commands::list_branches,
            commands::list_commands,
            commands::list_mentionable,
            commands::read_copy,
            commands::read_closing,
            commands::bring_copy,
            commands::delete_copy,
            commands::any_copies,
            commands::list_copies,
            commands::clear_copy,
            commands::leave_folder,
            commands::carry_folders,
            commands::open_terminal,
            commands::write_terminal,
            commands::size_terminal,
            commands::painted_terminal,
            commands::close_terminal,
            commands::watch_len,
            commands::sign_in_len,
            commands::cancel_len,
            commands::sign_out_len,
            commands::forget_len,
            commands::open_len,
            commands::ask_len,
            commands::stop_len,
            commands::read_team,
            commands::set_team,
            commands::pick_team_folder,
            commands::start_team_run,
            commands::list_accounts,
            commands::list_kept_threads,
            commands::check_account,
            commands::count_chats,
            commands::go_on_chat,
            commands::read_earlier,
            commands::review_chat,
            commands::read_review,
            commands::read_changes,
            commands::plan_return,
            commands::return_files,
            commands::undo_return,
            commands::wait_for_plan,
            commands::resume_now,
            commands::was_cut,
            commands::go_on,
            commands::watch_resumes,
            commands::choose_account,
            commands::rename_account,
            commands::add_account,
            commands::remove_account,
            commands::read_account_limits,
            commands::connect_opencode,
            commands::cancel_opencode,
            commands::reopen_opencode,
            commands::disconnect_opencode,
            commands::install_agent,
            commands::cancel_install,
            commands::list_outside,
            commands::bring_chat,
            commands::accept_model,
            commands::check_model,
            commands::watch_updates,
            commands::look_for_update,
            commands::turn_updates,
            commands::read_going_on,
            commands::put_update
        ])
        .setup(|app| {
            let vault = Credential::new(&format!("OpenLen/{}", app.config().identifier));
            let signed = Arc::new(Len::new(len::home(), Box::new(vault)));
            app.manage(signed.clone());
            app.manage(agents(app.handle(), signed)?);
            let updates = updates(app.handle())?;
            updates.run();
            app.manage(updates);
            let on_press = app.handle().clone();
            let notices = Notices::new(&app.config().identifier, move |id| {
                bring(&on_press);
                on_press.state::<Pressed>().tell(id);
            });
            app.manage(notices);
            let dev = app.config().build.dev_url.clone();
            let (on_web, dev_too) = (app.handle().clone(), dev.clone());
            let elsewhere = move |url: &tauri::Url| {
                let path = len_desktop::of_openlen(url, dev_too.as_ref())?;
                on_web.state::<Arc<Len>>().open(&path);
                Some(())
            };
            let opened = elsewhere.clone();
            // The window shows this app and nothing else: a link in an answer opens in the person's browser.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Len Desktop")
                .inner_size(1000.0, 760.0)
                .min_inner_size(420.0, 480.0)
                // Its own bar, with the window's buttons: `title-bar.tsx`.
                .decorations(false)
                .on_navigation(move |url| {
                    elsewhere(url).is_none() && len_desktop::own_page(url, dev.as_ref())
                })
                .on_new_window(move |url, _| {
                    if opened(&url).is_none() {
                        links::open(&url);
                    }
                    NewWindowResponse::Deny
                })
                .on_page_load(|window, page| {
                    // Nobody is left to hear its turns nor to answer what they ask.
                    if page.event() == PageLoadEvent::Started {
                        window.state::<Notices>().clear();
                        window.state::<Terminals>().close_all();
                        window.state::<Arc<Browser>>().leave();
                        window.state::<Arc<Len>>().stop_all();
                        window.state::<Setup>().cancel();
                        window.state::<Installer>().cancel();
                        window.state::<Agents>().leave(window.label());
                    }
                })
                .build()?;
            let app = app.handle().clone();
            window.on_window_event(move |event| {
                let WindowEvent::DragDrop(event) = event else {
                    return;
                };
                let drags = app.state::<Drags>();
                match event {
                    DragDropEvent::Enter { .. } => drags.tell(Drag::Over),
                    DragDropEvent::Leave => drags.tell(Drag::Out),
                    DragDropEvent::Drop { paths, .. } => {
                        // Reading them would hold the window.
                        let (app, paths) = (app.clone(), paths.clone());
                        std::thread::spawn(move || {
                            let files = app.state::<Files>().admit(paths);
                            app.state::<Drags>().tell(Drag::Dropped { files });
                        });
                    }
                    _ => {}
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Len Desktop could not start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                close(app);
            }
        });
}
