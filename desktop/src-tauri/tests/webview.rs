//! The browser with the engine it has in the app: WebView2 in a window of this test's, with pages of this computer.
//! It runs in the first thread, as a window has to.

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    real::main();
}

#[cfg(windows)]
mod real {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use len_desktop::{
        browser::{Browser, Chats, Drive, News, Now, SiteAsk, Spot},
        commands::Who,
        family::ChatRef,
        webview::WebViews,
    };
    use serde_json::{json, Value};
    use std::{
        io::{Read, Write},
        net::TcpListener,
        path::PathBuf,
        sync::{mpsc::Receiver, Arc, Mutex},
        time::{Duration, Instant},
    };
    use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

    struct Turn;
    impl Chats for Turn {
        fn now(&self, _: &ChatRef) -> Option<Now> {
            Some(Now {
                run: "r".into(),
                plan: false,
            })
        }
        fn folders(&self, _: &ChatRef) -> Vec<PathBuf> {
            vec![]
        }
        fn ask(&self, _: &ChatRef, _: SiteAsk) -> Option<Receiver<bool>> {
            None
        }
    }

    const HTML: &str = r#"<!doctype html><title>Test</title><meta name=viewport content="width=device-width">
<style>body{margin:0;font:16px sans-serif}#far{margin-top:3000px}</style>
<button id=b onclick="this.textContent='trusted '+event.isTrusted">Press</button>
<form onsubmit="event.preventDefault();out.textContent='sent '+n.value"><label>Name <input id=n></label><input type=password id=p value=hunter2 aria-label=Key><button>Send</button></form>
<p id=out></p><select id=s aria-label=Color onchange="out.textContent='chose '+value"><option>Red<option>Blue</select>
<div id=host></div><iframe id=f style="border:5px solid;margin:20px" srcdoc="<button onclick=&quot;this.textContent='inner ok'&quot;>Inner</button>"></iframe>
<button onclick="alert('hey');this.textContent=confirm('sure?')">Asks</button>
<button onclick="history.pushState({},'','/other')">Moves</button>
<button onclick="location='file:///C:/Windows/win.ini'">File</button>
<button onclick="window.open('/popped')">Pops</button>
<button id=far onclick="this.textContent='far ok'">Far</button>
<script>host.attachShadow({mode:'open'}).innerHTML='<button onclick="this.textContent=\'shadow ok\'">Shadow</button>';
console.error('broken',{a:1});fetch('/missing');localStorage.kept??='';</script>"#;

    fn serve() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for call in listener.incoming() {
                let mut call = call.unwrap();
                std::thread::spawn(move || {
                    let mut asked = [0; 4096];
                    let n = call.read(&mut asked).unwrap_or(0);
                    let asked = String::from_utf8_lossy(&asked[..n]).into_owned();
                    let found = !asked.contains("/missing") && !asked.contains("favicon");
                    let (status, body) = if found {
                        ("200 OK", HTML)
                    } else {
                        ("404 Not Found", "")
                    };
                    let _ = write!(call, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                });
            }
        });
        port
    }

    struct Test {
        browser: Arc<Browser>,
        chat: ChatRef,
        news: Arc<Mutex<Vec<News>>>,
    }
    impl Test {
        fn call(&self, tool: &str, given: Value) -> Result<Vec<Value>, String> {
            self.browser.call(&self.chat, tool, &given)
        }
        fn text(&self, tool: &str, given: Value) -> String {
            let said = self.call(tool, given.clone());
            let said = said.unwrap_or_else(|e| panic!("{tool} {given}: {e}"));
            said.iter().filter_map(|c| c["text"].as_str()).collect()
        }
        fn read(&self) -> String {
            self.text("read_page", json!({}))
        }
        fn press(&self, name: &str) -> String {
            let page = self.read();
            let line = page.lines().find(|l| l.contains(&format!("\"{name}")));
            let line = line.unwrap_or_else(|| panic!("no {name} in {page}"));
            let at = line.rfind("[ref_").unwrap();
            let what = line[at + 1..].trim_end_matches(']');
            self.text("computer", json!({"action": "left_click", "ref": what}))
        }
        fn js(&self, code: &str) -> String {
            let said = self.text("javascript_tool", json!({"text": code}));
            said.lines().last().unwrap().to_owned()
        }
        /// How big the picture is, as it says itself.
        fn shot(&self) -> (u32, u32, String) {
            let said = self
                .call("computer", json!({"action": "screenshot"}))
                .unwrap();
            let all = STANDARD.decode(said[0]["data"].as_str().unwrap()).unwrap();
            let mut at = 2;
            while !matches!(all[at + 1], 0xC0..=0xC2) {
                at += 2 + usize::from(u16::from_be_bytes([all[at + 2], all[at + 3]]));
            }
            let n = |i: usize| u32::from(u16::from_be_bytes([all[at + i], all[at + i + 1]]));
            (n(7), n(5), said[1]["text"].as_str().unwrap().to_owned())
        }
    }

    fn all(app: &AppHandle, test: &Test, port: u16) {
        let home = format!("http://localhost:{port}/");
        let window = app.get_webview_window("main").unwrap();
        let step = |name: &str| println!("ok  {name}");

        assert!(test
            .text("navigate", json!({"url": home}))
            .contains("\"Test\""));
        assert_eq!(
            test.js("typeof __TAURI_INTERNALS__ + typeof __TAURI__ + typeof __TAURI_INVOKE_KEY__"),
            "undefined".repeat(3)
        );
        step("a page has no way in to the app");

        let page = test.read();
        assert!(page.contains("Inner") && page.contains("Shadow"), "{page}");
        assert!(
            !page.contains("hunter2") && page.contains("filled in, hidden"),
            "{page}"
        );
        step("it reads frames and shadows, and never a password");

        let (w, h, _) = test.shot();
        assert!(w > 1000 && h > 600, "{w}×{h}");
        step("out of sight it is painted");

        // As the person types in the chat.
        let had = focus(app);
        test.press("Press");
        assert_eq!(test.js("b.textContent"), "trusted true");
        assert_eq!(focus(app), had, "it took the keyboard");
        step("it presses as a person does, without taking the keyboard");

        for (name, did) in [
            ("Inner", "inner ok"),
            ("Shadow", "shadow ok"),
            ("Far", "far ok"),
        ] {
            test.press(name);
            assert!(test.read().contains(did), "{name}");
        }
        let (w, h, says) = test.shot();
        assert!(says.contains(&format!("{w}×{h}")), "{says} {w}×{h}");
        step("inside frames, shadows and far below");

        test.js("scrollTo(0,0);n.focus()");
        test.text("computer", json!({"action": "type", "text": "José"}));
        assert_eq!(test.js("document.hasFocus()"), "true");
        assert_eq!(test.js("n.value"), "José");
        test.text("computer", json!({"action": "key", "text": "Enter"}));
        assert_eq!(test.js("out.textContent"), "sent José");
        test.text(
            "computer",
            json!({"action": "key", "text": "ctrl+a Backspace"}),
        );
        assert_eq!(test.js("n.value.length"), "0");
        let page = test.read();
        let list = page.lines().find(|l| l.contains("Color")).unwrap();
        let list = list[list.rfind("[ref_").unwrap() + 1..]
            .trim_end_matches(']')
            .to_owned();
        assert!(test
            .call("computer", json!({"action": "left_click", "ref": list}))
            .is_err());
        test.text("form_input", json!({"ref": list, "value": "Blue"}));
        assert_eq!(test.js("out.textContent"), "chose Blue");
        step("it writes, presses keys and chooses");

        let said = test.press("Asks");
        assert!(said.contains("hey") && said.contains("sure?"), "{said}");
        assert!(test.read().contains("\"true\""));
        step("what the page asks doesn't stop it");

        let said = test.text("read_console_messages", json!({"onlyErrors": true}));
        assert!(said.contains("broken"), "{said}");
        let said = test.text("read_network_requests", json!({"onlyFailed": true}));
        assert!(said.contains("/missing → 404"), "{said}");
        step("the console and the network");

        let said = test.press("Moves");
        assert!(said.contains("/other"), "{said}");
        let url = test
            .news
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find_map(|n| match n {
                News::Page { page, .. } => Some((page.url.clone(), page.back)),
                _ => None,
            });
        assert_eq!(url, Some((format!("{home}other"), true)));
        assert!(test
            .text("navigate", json!({"url": "back"}))
            .contains(&home));
        assert!(test.call("navigate", json!({"url": "back"})).is_err());
        step("back, and no further than where it began");

        test.press("File");
        assert_eq!(test.js("location.protocol"), "http:");
        test.press("Pops");
        assert_eq!(test.js("location.pathname"), "/popped");
        assert!(test
            .call("navigate", json!({"url": "file:///C:/Windows/win.ini"}))
            .is_err());
        let down = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let said = test
            .call(
                "navigate",
                json!({"url": format!("http://localhost:{down}")}),
            )
            .unwrap_err();
        assert!(said.contains("server running"), "{said}");
        step("no files, no other windows, and a server that is down");

        test.text("navigate", json!({"url": home}));
        let ratio = window.scale_factor().unwrap();
        let spot = Spot {
            x: 500.0 * ratio,
            y: 50.0 * ratio,
            width: 300.0 * ratio,
            height: 500.0 * ratio,
            ratio,
        };
        test.browser.place(Some((test.chat.clone(), spot)));
        test.text("computer", json!({"action": "wait", "duration": 0.3}));
        assert_eq!(test.js("innerWidth"), "300");
        step("where the panel is");
        test.text("resize_window", json!({"preset": "mobile"}));
        test.text("navigate", json!({"url": home}));
        assert_eq!(
            test.js("innerWidth+'×'+innerHeight+' '+matchMedia('(pointer:coarse)').matches"),
            "375×812 true"
        );
        let (w, h, _) = test.shot();
        assert!(w.abs_diff(375) < 3 && h.abs_diff(812) < 3, "{w}×{h}");
        test.press("Press");
        assert_eq!(test.js("b.textContent"), "trusted true");
        test.js("scrollTo(0,0);window.hits=[];addEventListener('pointerdown',e=>hits.push([e.clientX,e.clientY,e.pointerType]),true)");
        test.text(
            "computer",
            json!({"action": "left_click", "coordinate": [200, 700]}),
        );
        test.text(
            "computer",
            json!({"action": "left_click", "coordinate": [100, 300]}),
        );
        assert_eq!(
            test.js("hits.map(([x,y])=>Math.round(x)+','+Math.round(y)).join(' ')"),
            "200,700 100,300"
        );
        test.press("Far");
        assert!(test.read().contains("far ok"));
        step("a phone, painted smaller than it is");
        test.text("resize_window", json!({"preset": "desktop"}));
        assert_eq!(test.js("innerWidth"), "300");

        window.minimize().unwrap();
        std::thread::sleep(Duration::from_millis(400));
        test.shot();
        window.unminimize().unwrap();
        test.browser.place(None);
        test.shot();
        step("with the window down, and with the panel closed");

        test.js("localStorage.kept='yes'");
        test.browser.clear().unwrap();
        test.text("navigate", json!({"url": home}));
        assert_eq!(test.js("localStorage.kept==''"), "true");
        step("what sites kept is forgotten");

        assert!(test
            .browser
            .picture(&test.chat)
            .unwrap()
            .starts_with("data:image/jpeg;base64,/9j/"));
        test.browser.drive(&test.chat, Drive::Close).unwrap();
        assert!(test.browser.picture(&test.chat).is_none());
        step("closed");
    }

    fn focus(app: &AppHandle) -> usize {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetFocus;
        let (tells, hears) = std::sync::mpsc::channel();
        // SAFETY: it only asks.
        app.run_on_main_thread(move || tells.send(unsafe { GetFocus() } as usize).unwrap())
            .unwrap();
        hears.recv().unwrap()
    }

    pub fn main() {
        let kept = std::env::temp_dir().join(format!("len-browser-{}", std::process::id()));
        let data = kept.clone();
        let done = Arc::new(Mutex::new(None));
        let tells = done.clone();
        let port = serve();
        tauri::Builder::default()
            .setup(move |app| {
                let blank = WebviewUrl::External("about:blank".parse().unwrap());
                WebviewWindowBuilder::new(app, "main", blank)
                    .inner_size(1000.0, 760.0)
                    .data_directory(data.join("window"))
                    .build()?;
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    let engine = WebViews::new(app.clone(), data.join("pages"));
                    let hears = engine.hears();
                    let resolves = Box::new(|_: &str| vec![]);
                    let browser =
                        Arc::new(Browser::new(Box::new(engine), Arc::new(Turn), resolves));
                    assert!(hears.set(Arc::downgrade(&browser)).is_ok());
                    let news = Arc::new(Mutex::new(vec![]));
                    let hears = news.clone();
                    browser.watch(move |n| hears.lock().unwrap().push(n));
                    let chat = ChatRef {
                        of: Who::Claude,
                        id: "a".into(),
                    };
                    let test = Test {
                        browser,
                        chat,
                        news,
                    };
                    let began = Instant::now();
                    let how = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        all(&app, &test, port)
                    }));
                    println!("{:?}", began.elapsed());
                    *tells.lock().unwrap() = Some(how.is_ok());
                    let _ = app.run_on_main_thread(WebViews::shut);
                    app.exit(0);
                });
                Ok(())
            })
            .build(tauri::generate_context!())
            .unwrap()
            .run_return(|_, _| {});
        // WebView2 lets go of its files a moment later.
        for _ in 0..20 {
            if std::fs::remove_dir_all(&kept).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        if *done.lock().unwrap() != Some(true) {
            std::process::exit(1);
        }
    }
}
