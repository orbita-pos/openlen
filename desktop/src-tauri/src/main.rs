#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use len_desktop::{
    billing::Billing,
    claude::{self, Parts},
    commands::{self, Drag, Drags},
    files::Files,
    history::History,
    len::{self, Credential, Len},
    links,
    runs::Runs,
    sign_in::SignIn,
    terminal::{shell, Terminals},
};
use std::{error::Error, sync::Arc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, DragDropEvent, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// How long Claude has to stop when asked before its process is closed.
const GRACE: Duration = Duration::from_secs(8);

/// In development, apart: those conversations belong to another folder of Claude's, and couldn't be gone on with here.
fn runs(app: &AppHandle, billing: Arc<Billing>) -> Result<Runs, Box<dyn Error>> {
    let (data, paths) = (app.path().app_local_data_dir()?, app.path());
    let (parts, kept, pasted) = if cfg!(debug_assertions) {
        (Parts::of_the_repo(), "threads-dev", "pasted-dev")
    } else {
        let parts = Parts::installed(paths.resource_dir()?, paths.document_dir()?);
        (parts, "threads", "pasted")
    };
    app.manage(commands::Folder(parts.cwd.clone()));
    let history = History::new(data.join(kept));
    let files = Files::new(data.join(pasted));
    files.sweep(|thread| history.has(thread));
    app.manage(files);
    Ok(Runs::new(claude::launch(parts, billing), GRACE, history))
}

fn main() {
    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        // Two of them would write the same conversations: opening it again brings the one there is.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            // The browser gives the sign-in back by opening the app again.
            if let Some(url) = len::way_back(&args) {
                let app = app.clone();
                std::thread::spawn(move || app.state::<Len>().back(&url));
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    let (shell, args) = shell();
    builder
        .manage(Terminals::new(shell, args))
        .manage(SignIn::default())
        .manage(Drags::default())
        .invoke_handler(tauri::generate_handler![
            commands::start_run,
            commands::cancel_run,
            commands::decide_permission,
            commands::list_threads,
            commands::read_thread,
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
            commands::watch_drags,
            commands::read_folders,
            commands::pick_folder,
            commands::leave_folder,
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
            commands::stop_len
        ])
        .setup(|app| {
            let kept = app.path().app_local_data_dir()?.join("billing.json");
            let billing = Arc::new(Billing::new(kept));
            app.manage(billing.clone());
            app.manage(runs(app.handle(), billing)?);
            let vault = Credential::new(&format!("OpenLen/{}", app.config().identifier));
            app.manage(Len::new(len::home(), Box::new(vault)));
            let dev = app.config().build.dev_url.clone();
            let (on_web, dev_too) = (app.handle().clone(), dev.clone());
            let elsewhere = move |url: &tauri::Url| {
                let path = len_desktop::of_openlen(url, dev_too.as_ref())?;
                on_web.state::<Len>().open(&path);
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
                        window.state::<SignIn>().cancel();
                        window.state::<Terminals>().close_all();
                        window.state::<Len>().stop_all();
                        window.state::<Runs>().leave_window(window.label());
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
                app.state::<SignIn>().cancel();
                app.state::<Terminals>().close_all();
                app.state::<Runs>().shutdown();
            }
        });
}
