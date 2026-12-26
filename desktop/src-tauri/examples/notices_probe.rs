//! Real notices, on this computer, in the name of the installed app. It shows one, puts another in its place, and takes it
//! back; `press` minimizes a window, shows one for 60 s and says whether pressing it brought the window.
use len_desktop::{bring, notices::Notices};
use std::{env, process::exit, thread, time::Duration};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const APP: &str = "com.openlen.desktop";
const CHAT: &str = "opencode:123e4567-e89b-12d3-a456-426614174000";

fn main() {
    if env::args().any(|a| a == "press") {
        return press();
    }
    let notices = Notices::new(APP, |_| {});
    let show = |id: &str, title: &str, body: &str, quiet| {
        println!("{id}: shown {}", notices.show(id, title, body, quiet));
    };
    let asks = "Claude quiere permiso: npm test";
    show(CHAT, "Prueba de avisos", asks, false);
    thread::sleep(Duration::from_secs(3));
    show(CHAT, "Prueba de avisos", "Claude terminó <b>&", true);
    show("claude:other", "Otro chat", "Claude terminó", true);
    thread::sleep(Duration::from_secs(4));
    notices.drop(CHAT);
    println!("dropped one");
    thread::sleep(Duration::from_secs(4));
    notices.clear();
    println!("cleared");
}

fn press() {
    let page = WebviewUrl::External("about:blank".parse().unwrap());
    tauri::Builder::default()
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, "main", page)
                .title("Prueba de avisos")
                .build()?;
            let on_press = app.handle().clone();
            app.manage(Notices::new(APP, move |id| {
                bring(&on_press);
                thread::sleep(Duration::from_millis(700));
                let window = on_press.get_webview_window("main").unwrap();
                println!(
                    "pressed {id}: minimized {:?}, in front {:?}",
                    window.is_minimized(),
                    window.is_focused()
                );
            }));
            let app = app.handle().clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_secs(2));
                let _ = window.minimize();
                let notices = app.state::<Notices>();
                let body = "Púlsame: tiene que abrirse una ventana en blanco";
                let shown = notices.show(CHAT, "Prueba de avisos", body, false);
                println!("shown {shown}");
                thread::sleep(Duration::from_secs(60));
                notices.clear();
                exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap();
}
