#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use len_desktop::{
    billing::Billing,
    claude::{self, Parts},
    commands,
    history::History,
    links,
    runs::Runs,
    sign_in::SignIn,
};
use std::{error::Error, sync::Arc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder,
};

/// How long Claude has to stop when asked before its process is closed.
const GRACE: Duration = Duration::from_secs(8);

/// In development, apart: those conversations belong to another folder of Claude's, and couldn't be gone on with here.
fn runs(app: &AppHandle, billing: Arc<Billing>) -> Result<Runs, Box<dyn Error>> {
    let (data, paths) = (app.path().app_local_data_dir()?, app.path());
    let (parts, kept) = if cfg!(debug_assertions) {
        (Parts::of_the_repo(), "threads-dev")
    } else {
        let parts = Parts::installed(paths.resource_dir()?, paths.document_dir()?);
        (parts, "threads")
    };
    app.manage(commands::Folder(parts.cwd.clone()));
    Ok(Runs::new(
        claude::launch(parts, billing),
        GRACE,
        History::new(data.join(kept)),
    ))
}

fn main() {
    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        // Two of them would write the same conversations: opening it again brings the one there is.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .manage(SignIn::default())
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
            commands::read_models
        ])
        .setup(|app| {
            let kept = app.path().app_local_data_dir()?.join("billing.json");
            let billing = Arc::new(Billing::new(kept));
            app.manage(billing.clone());
            app.manage(runs(app.handle(), billing)?);
            let dev = app.config().build.dev_url.clone();
            // The window shows this app and nothing else: a link in an answer opens in the person's browser.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Len Desktop")
                .inner_size(1000.0, 760.0)
                .min_inner_size(420.0, 480.0)
                // Its own bar, with the window's buttons: `title-bar.tsx`.
                .decorations(false)
                .on_navigation(move |url| len_desktop::own_page(url, dev.as_ref()))
                .on_new_window(|url, _| {
                    links::open(&url);
                    NewWindowResponse::Deny
                })
                .on_page_load(|window, page| {
                    // Nobody is left to hear its turns nor to answer what they ask.
                    if page.event() == PageLoadEvent::Started {
                        window.state::<SignIn>().cancel();
                        window.state::<Runs>().leave_window(window.label());
                    }
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Len Desktop could not start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<SignIn>().cancel();
                app.state::<Runs>().shutdown();
            }
        });
}
