//! Len in a folder: this app, its agent as it travels, and an OpenLen of the test's own.

use len_desktop::{
    accounts::Accounts,
    claude::Parts,
    commands::Who,
    family::House,
    history::History,
    homes::Homes,
    len::{Ask, Len, Piece, Vault},
    len_local::{launch, Local},
    models::Pick,
    runs::{Event, Key, Message, Runs, Update},
};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    sync::{mpsc::channel, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::Url;

const KEY: &str = "K-the-key";
struct Kept(Mutex<Option<String>>);
impl Vault for Kept {
    fn read(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn write(&self, _: &str) -> bool {
        true
    }
    fn clear(&self) {}
}

/// As `scripts/bundle-agent.mjs` leaves it. Made once.
fn agent() -> &'static Path {
    static MADE: OnceLock<PathBuf> = OnceLock::new();
    MADE.get_or_init(|| {
        let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let out = std::env::temp_dir().join(format!("len-local-{}.mjs", std::process::id()));
        let mut build = Command::new("node");
        build.arg(desktop.join("scripts/build-len.mjs")).arg(&out);
        assert!(build.status().unwrap().success());
        out
    })
}

struct Asked {
    line: String,
    head: String,
    body: Value,
}
type Answer = Box<dyn Fn(&Asked, &mut TcpStream) + Send + Sync>;

/// Until the test ends. Each request, in its own thread.
fn openlen(answer: Answer) -> (Url, Arc<Mutex<Vec<Asked>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let home = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let asked: Arc<Mutex<Vec<Asked>>> = Arc::default();
    let (all, answer) = (asked.clone(), Arc::new(answer));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (mut stream, all, answer) = (stream.unwrap(), all.clone(), answer.clone());
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut head, mut size) = (String::new(), 0);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 {
                        return;
                    }
                    if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                        size = n.trim().parse().unwrap();
                    }
                    if line.trim().is_empty() {
                        break;
                    }
                    head += &line;
                }
                let mut body = vec![0; size];
                reader.read_exact(&mut body).unwrap();
                let one = Asked {
                    line: head.lines().next().unwrap_or_default().into(),
                    head,
                    body: serde_json::from_slice(&body).unwrap_or_default(),
                };
                answer(&one, &mut stream);
                all.lock().unwrap().push(one);
            });
        }
    });
    (home, asked)
}
/// What the person has in OpenLen, asked beside the model: an OpenLen from before doesn't know it.
fn beside(asked: &Asked, to: &mut TcpStream) -> bool {
    let its = asked.line.contains("/local/web ");
    if its {
        send(to, 400, r#"{"code":"invalid"}"#);
    }
    its
}
fn send(to: &mut TcpStream, status: u16, body: &str) {
    let size = body.len();
    let head =
        format!("HTTP/1.1 {status} X\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n");
    let _ = to.write_all((head + body).as_bytes());
}
fn offer() -> String {
    let mode = |id: &str, name: &str| json!({"id": id, "name": name, "compaction": {"thresholdTokens": 100_000, "retainTokens": 1000}});
    let mut modes = [mode("len", "Len"), mode("mini", "Len Spark")];
    modes[0]["efforts"] = json!(["low", "high"]);
    json!({"v": 1, "effort": "high", "who": "u1", "modes": modes, "balance": 900, "allotment": 1000}).to_string()
}
/// What the model says, a line each.
fn says(lines: &[Value]) -> String {
    let done = [
        json!({"type": "charged", "centicredits": 7, "balance": 893}),
        json!({"type": "done", "stopReason": {"kind": "end_turn"}}),
    ];
    let lines = lines.iter().chain(&done);
    lines.map(|l| format!("{l}\n\n")).collect()
}

struct App {
    runs: Runs,
    local: Arc<Local>,
    len: Arc<Len>,
    dir: PathBuf,
}
impl Drop for App {
    fn drop(&mut self) {
        self.runs.shutdown();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn app(name: &str, home: Url, key: Option<&str>) -> App {
    let dir = std::env::temp_dir().join(format!("len-local-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("work")).unwrap();
    let kept = Kept(Mutex::new(key.map(Into::into)));
    let len = Arc::new(Len::new(home, Box::new(kept)));
    let local = Arc::new(Local::new(len.clone(), dir.join("chats")));
    let parts = Parts {
        node: "node".into(),
        adapter: agent().into(),
        cwd: dir.join("work"),
    };
    let launch = launch(parts, local.clone());
    let args: Vec<_> = launch.args.iter().map(|a| a.to_string_lossy()).collect();
    assert!(!args.iter().any(|a| a.contains(KEY) || a.contains("http")));
    let history = History::new(dir.join("threads"));
    let accounts = Arc::new(Accounts::none());
    let runs = Runs::with_accounts(launch, Duration::from_secs(4), history, accounts);
    App {
        runs,
        local,
        len,
        dir,
    }
}
fn key(run: &str) -> Key {
    Key {
        thread_id: "one".into(),
        run_id: run.into(),
        project_id: "local".into(),
    }
}
impl App {
    /// Says yes to what it asks for; `each` hears everything.
    fn turn(&self, run: &str, text: &str, each: impl Fn(&Event)) -> Vec<Event> {
        let (tx, rx) = channel::<Update>();
        let message = Message {
            text: text.into(),
            pick: Pick::default(),
            ..Message::default()
        };
        let sink = move |u| drop(tx.send(u));
        self.runs.start("main", key(run), message, sink).unwrap();
        let mut events = vec![];
        loop {
            let event = rx.recv_timeout(Duration::from_secs(30)).unwrap().event;
            each(&event);
            if let Event::Permission { id, options, .. } = &event {
                self.runs
                    .decide("main", &key(run), id, &options[0].id)
                    .unwrap();
            }
            let last = matches!(event, Event::End { .. });
            events.push(event);
            if last {
                return events;
            }
        }
    }
}
fn ended(events: &[Event]) -> (&'static str, Option<&'static str>) {
    match events.last() {
        Some(Event::End { reason, code, .. }) => (reason, *code),
        _ => panic!("no end"),
    }
}

#[test]
fn works_in_the_folder_and_the_key_stays_here() {
    let turns = Mutex::new(vec![
        says(&[json!({"type": "text_delta", "text": "It says hello."})]),
        says(&[
            json!({"type": "function_call", "name": "bash", "args": {"command": "cat b.txt; env", "description": "see"}}),
        ]),
        says(&[
            json!({"type": "function_call", "name": "Write", "args": {"file_path": "b.txt", "content": "hello"}}),
        ]),
    ]);
    let (home, asked) = openlen(Box::new(move |asked, to| match &asked.line[..4] {
        "GET " => send(to, 200, &offer()),
        _ if beside(asked, to) => {}
        _ => send(to, 200, &turns.lock().unwrap().pop().unwrap()),
    }));
    let app = app("whole", home, Some(KEY));
    let events = app.turn("r1", "write it", |_| {});
    assert_eq!(ended(&events), ("ok", None), "{events:?}");
    assert_eq!(
        std::fs::read_to_string(app.dir.join("work/b.txt")).unwrap(),
        "hello"
    );
    let words = events.iter().filter_map(|e| match e {
        Event::Delta { text } => Some(text.as_str()),
        _ => None,
    });
    assert_eq!(words.collect::<String>(), "It says hello.");
    let mut spent = events.iter().filter_map(|e| match e {
        Event::Spent { spent, balance } => Some((*spent, *balance)),
        _ => None,
    });
    assert_eq!(spent.next_back(), Some((21, 893.0)));
    let changes = |e: &&Event| matches!(e, Event::Change(c) if c.edits[0].new == "hello");
    assert_eq!(events.iter().filter(changes).count(), 1);
    let kept = app.runs.history().read(&app.local.who().unwrap(), "one");
    assert_eq!(kept.unwrap()[0].spent, 21);

    let asked = asked.lock().unwrap();
    let posts: Vec<_> = asked
        .iter()
        .filter(|a| a.line.starts_with("POST") && !a.line.contains("/local/web "))
        .collect();
    assert_eq!(posts.len(), 3);
    for one in &posts {
        assert_eq!(one.line, "POST /api/agent/local HTTP/1.1");
        assert!(one.head.contains(&format!("Bearer {KEY}")));
        // Neither what it wrote nor what the command saw of its own variables has it.
        assert!(!one.body.to_string().contains(KEY));
    }
    let last = posts[2].body["messages"].to_string();
    assert!(last.contains("PATH="), "{last}");
}

#[test]
fn says_why_it_cant() {
    let cases = [
        (402, "no_credits", "spent"),
        (426, "update_app", "updateApp"),
        (403, "plan", "modelPlan"),
        (413, "too_big", "tooLong"),
        (401, "unauthorized", "signedOut"),
    ];
    for (status, code, told) in cases {
        let (home, _) = openlen(Box::new(move |asked, to| match &asked.line[..4] {
            "GET " => send(to, 200, &offer()),
            _ if beside(asked, to) => {}
            _ => send(to, status, &json!({"code": code}).to_string()),
        }));
        let app = app(code, home, Some(KEY));
        assert_eq!(ended(&app.turn("r1", "hi", |_| {})), ("failed", Some(told)));
        // A key that is no longer good isn't kept.
        assert_eq!(app.len.mark().is_none(), status == 401);
    }
    // With all its person's calls in use it waits its turn.
    let tries = Arc::new(Mutex::new(0));
    let (home, _) = openlen(Box::new(move |asked, to| match &asked.line[..4] {
        "GET " => send(to, 200, &offer()),
        _ if beside(asked, to) => {}
        _ => {
            let mut tries = tries.lock().unwrap();
            *tries += 1;
            match *tries {
                1 => send(to, 429, r#"{"code":"busy"}"#),
                _ => send(to, 402, r#"{"code":"no_credits"}"#),
            }
        }
    }));
    let busy = app("busy", home, Some(KEY));
    assert_eq!(ended(&busy.turn("r1", "hi", |_| {})).1, Some("spent"));
    // Before anything is opened.
    let (home, asked) = openlen(Box::new(|_, to| send(to, 404, r#"{"code":"off"}"#)));
    let off = app("off", home.clone(), Some(KEY));
    assert_eq!(off.local.offer().err(), Some("lenOff"));
    assert_eq!(ended(&off.turn("r1", "hi", |_| {})).1, Some("lenOff"));
    asked.lock().unwrap().clear();
    let out = app("out", home, None);
    assert_eq!(ended(&out.turn("r1", "hi", |_| {})).1, Some("signedOut"));
    assert!(asked.lock().unwrap().is_empty());
}

#[test]
fn stopped_it_tells_openlen() {
    let (home, asked) = openlen(Box::new(|asked, to| match &asked.line[..4] {
        "GET " => send(to, 200, &offer()),
        _ if beside(asked, to) => {}
        "POST" => {
            let _ = to.write_all(b"HTTP/1.1 200 X\r\nConnection: close\r\n\r\n{\"type\":\"text_delta\",\"text\":\"Hm\"}\n");
            std::thread::sleep(Duration::from_secs(20));
        }
        _ => send(to, 200, "{}"),
    }));
    let app = app("stop", home, Some(KEY));
    let began = Instant::now();
    let events = app.turn("r1", "hi", |e| {
        if matches!(e, Event::Delta { .. }) {
            app.runs.cancel("main", &key("r1"));
        }
    });
    assert_eq!(ended(&events).0, "cancelled");
    assert!(began.elapsed() < Duration::from_secs(15));
    let told = || {
        let asked = asked.lock().unwrap();
        asked
            .iter()
            .any(|a| a.line.starts_with("DELETE /api/agent/local?id="))
    };
    while !told() {
        assert!(began.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn the_window_cant_ask_for_it_nor_for_the_key() {
    let (home, asked) = openlen(Box::new(|_, to| send(to, 200, "{}")));
    let app = app("window", home, Some(KEY));
    let ask = |path: &str| {
        let (path, method) = (path.to_owned(), "POST".into());
        let ask = Ask {
            method,
            path,
            headers: vec![],
            body: b"{}".into(),
        };
        let ok = Mutex::new(false);
        app.len.ask(1, ask, |p| {
            if let Piece::End { ok: well } = p {
                *ok.lock().unwrap() = well;
            }
        });
        ok.into_inner().unwrap()
    };
    for path in [
        "/api/agent/local",
        "/api/agent/local?x=1",
        "/api/agent/local/web",
        "/api/agent/%6cocal",
        "/api//agent//local",
        "/api/x/../agent/local",
        "/api/movil/%6clave",
    ] {
        assert!(!ask(path), "{path}");
    }
    assert!(asked.lock().unwrap().is_empty());
    assert!(ask("/api/agent"));
}

#[test]
fn whose_they_are_is_asked_once_for_each_key() {
    let (home, asked) = openlen(Box::new(|_, to| send(to, 200, &offer())));
    let app = app("whose", home.clone(), Some(KEY));
    let who = app.local.who().unwrap();
    // Also after opening the app again.
    let again = Local::new(app.len.clone(), app.dir.join("chats"));
    assert_eq!(again.who().unwrap(), who);
    assert_eq!(asked.lock().unwrap().len(), 1);
    let kept = std::fs::read_to_string(app.dir.join("chats/whose.json")).unwrap();
    assert!(!kept.contains(KEY) && !kept.contains("u1"));
    let limits = app.local.limits().unwrap();
    assert_eq!(limits.credits.unwrap().balance, 900.0);
    let offer = app.local.offer().unwrap();
    assert_eq!(offer.model.as_deref(), Some("len"));
    assert_eq!(offer.models[1].name, "Len Spark");
    assert_eq!(offer.models[0].efforts, ["low", "high"]);
    // An OpenLen from before says nothing of it.
    assert!(offer.models[1].efforts.is_empty());
    assert_eq!(offer.effort.as_deref(), Some("high"));
}

#[test]
fn another_chat_isnt_offered_to_it_when_it_cant_pay() {
    let work = |name: &str, status: u16, balance: i64| {
        let answer = move |_: &Asked, to: &mut TcpStream| {
            let mut said: Value = serde_json::from_str(&offer()).unwrap();
            said["balance"] = balance.into();
            send(to, status, &said.to_string());
        };
        let app = app(name, openlen(Box::new(answer)).0, Some(KEY));
        let local = app.local.clone();
        let homes = Homes::new(
            vec![(Who::Len, app.runs.clone())],
            Box::new(move |_, _| local.limits()),
        );
        homes.serves(Who::Len)
    };
    assert_eq!(work("pays", 200, 1), Ok(()));
    assert_eq!(work("broke", 200, 0), Err("planLimit"));
    assert_eq!(work("away", 404, 1), Err("lenOff"));
}
