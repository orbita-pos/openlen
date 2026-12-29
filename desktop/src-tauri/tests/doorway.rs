use len_desktop::{
    accounts::Accounts,
    acp::{Launch, Ready},
    commands::Who,
    dialect::Dialect,
    doorway::{Door, Doorway},
    family::{Card, ChatRef, Family, News},
    history::{History, PeerKind},
    homes::Homes,
    limits::{Limit, Limits},
    models::Pick,
    runs::{Event, Key, Message, Runs, Update},
};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpStream,
    path::PathBuf,
    sync::{
        mpsc::{channel, Receiver},
        Arc, Mutex,
    },
    time::Duration,
};

type Heard = Arc<Mutex<Vec<(ChatRef, String, Value)>>>;
fn chat(id: &str) -> ChatRef {
    ChatRef {
        of: Who::Claude,
        id: id.into(),
    }
}
fn doorway() -> (Doorway, Heard) {
    let heard = Heard::default();
    let hears = heard.clone();
    let doorway = Doorway::new(Arc::new(move |chat, tool, given| {
        let one = (chat.clone(), tool.to_owned(), given.clone());
        hears.lock().unwrap().push(one);
        if tool == "start_chat" {
            Ok(vec![json!({"type": "text", "text": "a card"})])
        } else {
            Err("no".into())
        }
    }));
    (doorway, heard)
}
struct At {
    host: String,
    key: String,
}
fn at(door: &Door) -> At {
    let server = door.server();
    let url = server["url"].as_str().unwrap();
    let host = url.strip_prefix("http://").unwrap();
    At {
        host: host.strip_suffix("/mcp").unwrap().into(),
        key: server["headers"][0]["value"].as_str().unwrap().into(),
    }
}
fn raw(host: &str, sent: &str) -> (u16, String) {
    let mut call = TcpStream::connect(host).unwrap();
    call.set_read_timeout(Some(Duration::from_secs(15)))
        .unwrap();
    let _ = call.write_all(sent.as_bytes());
    let mut said = vec![];
    let _ = call.read_to_end(&mut said);
    let said = String::from_utf8(said).unwrap();
    let status = said.split(' ').nth(1).and_then(|s| s.parse().ok());
    let body = said.split_once("\r\n\r\n").map_or("", |(_, b)| b);
    (status.unwrap_or_default(), body.into())
}
fn post(at: &At, body: &str, more: &str) -> (u16, String) {
    let (host, key, long) = (&at.host, &at.key, body.len());
    let sent = format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\nAuthorization: {key}\r\nContent-Length: {long}\r\n{more}\r\n{body}");
    raw(host, &sent)
}
fn ask(at: &At, method: &str, params: Value) -> Value {
    let said = json!({"jsonrpc": "2.0", "id": 7, "method": method, "params": params});
    let (status, body) = post(at, &said.to_string(), "");
    assert_eq!(status, 200);
    let body: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["id"], 7);
    body
}

#[test]
fn speaks_as_a_server_of_tools() {
    let (doorway, heard) = doorway();
    let door = doorway.door(&chat("mine")).unwrap();
    let at = at(&door);
    let hello = ask(&at, "initialize", json!({"protocolVersion": "2025-06-18"}));
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    let how = hello["result"]["instructions"].as_str().unwrap();
    for told in ["present", "list_chats", "read_chat"] {
        assert!(how.contains(told), "{how}");
    }
    let other = ask(&at, "initialize", json!({"protocolVersion": "1999-01-01"}));
    assert_eq!(other["result"]["protocolVersion"], "2025-11-25");
    let note = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
    assert_eq!(post(&at, &note.to_string(), "").0, 202);
    let tools = ask(&at, "tools/list", json!({}))["result"]["tools"].clone();
    let names: Vec<_> = tools
        .as_array()
        .unwrap()
        .iter()
        .map(|t| &t["name"])
        .collect();
    let first = [
        "start_chat",
        "message_chat",
        "list_chats",
        "read_chat",
        len_desktop::uploads::NAME,
        "present",
    ];
    assert_eq!(names[..6], first);
    assert_eq!(names[6..], len_desktop::browser::NAMES);
    let needs = &tools[0]["inputSchema"]["required"];
    assert_eq!(*needs, json!(["title", "message", "background"]));
    assert_eq!(ask(&at, "ping", json!({}))["result"], json!({}));
    assert_eq!(ask(&at, "prompts/list", json!({}))["error"]["code"], -32601);
    // The key says who calls, whatever it is told.
    let given = json!({"title": "x", "chat": "another", "from": "another"});
    let done = ask(
        &at,
        "tools/call",
        json!({"name": "start_chat", "arguments": given}),
    );
    assert_eq!(done["result"]["content"][0]["text"], "a card");
    assert_eq!(done["result"]["isError"], false);
    let failed = ask(&at, "tools/call", json!({"name": "message_chat"}));
    assert_eq!(failed["result"]["isError"], true);
    let heard = heard.lock().unwrap();
    assert!(heard.iter().all(|(c, ..)| *c == chat("mine")));
    assert_eq!(heard.len(), 2);
}

#[test]
fn nobody_else_gets_in() {
    let (doorway, heard) = doorway();
    let door = doorway.door(&chat("mine")).unwrap();
    let gone = doorway.door(&chat("gone")).unwrap();
    let (mine, old) = (at(&door), at(&gone));
    drop(gone);
    let call = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "start_chat"}});
    let call = call.to_string();
    assert_eq!(post(&old, &call, "").0, 403);
    assert_eq!(post(&mine, &call, "Origin: http://127.0.0.1\r\n").0, 403);
    assert_eq!(post(&mine, &call, "Host: evil.example\r\n").0, 403);
    let long = call.len();
    let (host, key) = (&mine.host, &mine.key);
    let rebound = format!("POST /mcp HTTP/1.1\r\nHost: evil.example\r\nAuthorization: {key}\r\nContent-Length: {long}\r\n\r\n{call}");
    assert_eq!(raw(host, &rebound).0, 403);
    let without =
        format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\nContent-Length: {long}\r\n\r\n{call}");
    assert_eq!(raw(host, &without).0, 403);
    let get = format!("GET /mcp HTTP/1.1\r\nHost: {host}\r\nAuthorization: {key}\r\n\r\n");
    assert_eq!(raw(host, &get).0, 405);
    let huge = format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\nAuthorization: {key}\r\nContent-Length: 262145\r\n\r\n");
    assert_eq!(raw(host, &huge).0, 413);
    assert_eq!(post(&mine, "not json", "").0, 400);
    assert!(heard.lock().unwrap().is_empty());
}

#[test]
fn it_is_open_only_while_a_chat_is() {
    let (doorway, _) = doorway();
    assert!(!doorway.is_open());
    let (one, two) = (
        doorway.door(&chat("a")).unwrap(),
        doorway.door(&chat("b")).unwrap(),
    );
    let host = at(&one).host;
    assert_eq!(host, at(&two).host);
    drop(one);
    assert!(doorway.is_open());
    drop(two);
    assert!(!doorway.is_open());
    let closed = |host: &str| TcpStream::connect(host).is_err();
    let mut tries = 0;
    while !closed(&host) && tries < 50 {
        tries += 1;
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(closed(&host));
    let door = doorway.door(&chat("c")).unwrap();
    ask(&at(&door), "ping", json!({}));
}

/// Two agents with their conversations, joined, as the app has them.
struct App {
    dir: PathBuf,
    runs: [Runs; 2],
    family: Arc<Family>,
    news: Receiver<News>,
}
impl Drop for App {
    fn drop(&mut self) {
        self.runs.iter().for_each(Runs::shutdown);
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn launch() -> Launch {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    Launch {
        program: "node".into(),
        args: vec![here.join("tests/fake-agent.mjs").into()],
        cwd: here,
        dialect: Dialect::Claude,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        check: Box::new(|_, _| {
            Ok(Ready {
                cant: None,
                program: None,
                args: vec![],
                account: "me".into(),
                way: None,
                env: vec![],
            })
        }),
    }
}
impl App {
    fn new(name: &str) -> App {
        let dir = std::env::temp_dir().join(format!("len-door-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let runs = ["a", "b"].map(|of| {
            let history = History::new(dir.join(of));
            let accounts = Arc::new(Accounts::none());
            Runs::with_accounts(launch(), Duration::from_millis(400), history, accounts)
        });
        let whose = [Who::Claude, Who::Gemini];
        let all: Vec<_> = whose.into_iter().zip(runs.clone()).collect();
        let used = |who, _: &_| {
            let used = if who == Who::Claude { 10.0 } else { 89.0 };
            let (minutes, of, resets) = (300, None, Value::Null);
            let limits = vec![Limit {
                minutes,
                of,
                used,
                resets,
            }];
            Ok(Limits {
                limits,
                ..Limits::default()
            })
        };
        let homes = Homes::new(all.clone(), Box::new(used));
        let family = Arc::new(Family::new(dir.join("family.json"), homes));
        let answers = family.clone();
        let doorway = Doorway::new(Arc::new(move |c, t, g| {
            let said = answers.call(c, t, g)?;
            Ok(vec![json!({"type": "text", "text": said})])
        }));
        for (who, runs) in all {
            runs.join(who, family.clone(), doorway.clone());
        }
        let (tx, news) = channel();
        family.watch(move |one| drop(tx.send(one)));
        App {
            dir,
            runs,
            family,
            news,
        }
    }
    fn of(&self, who: Who) -> &Runs {
        &self.runs[usize::from(who == Who::Gemini)]
    }
    /// Has it say that, or what its family told it to, and waits for the end.
    fn turn(&self, chat: &ChatRef, run: &str, text: &str, sent: Option<&str>) -> Vec<Event> {
        let (tx, rx) = channel::<Update>();
        let key = Key {
            thread_id: chat.id.clone(),
            run_id: run.into(),
            project_id: "local".into(),
        };
        let message = Message {
            text: text.into(),
            pick: Pick {
                mode: Some("acceptEdits".into()),
                ..Pick::default()
            },
            ..Message::default()
        };
        let runs = self.of(chat.of);
        runs.say("main", key, message, sent, move |u| drop(tx.send(u)))
            .unwrap();
        let mut events = vec![];
        loop {
            let event = rx.recv_timeout(Duration::from_secs(20)).unwrap().event;
            let last = matches!(event, Event::End { .. });
            events.push(event);
            if last {
                return events;
            }
        }
    }
    fn next(&self) -> News {
        self.news.recv_timeout(Duration::from_secs(20)).unwrap()
    }
    fn card(&self) -> Card {
        loop {
            if let News::Card { card } = self.next() {
                return *card;
            }
        }
    }
    fn sent(&self) -> (String, ChatRef) {
        loop {
            if let News::Send { id, chat } = self.next() {
                return (id, chat);
            }
        }
    }
}
fn said(events: &[Event]) -> String {
    let words = events.iter().filter_map(|e| match e {
        Event::Delta { text } => Some(text.as_str()),
        _ => None,
    });
    words.collect()
}

#[test]
fn a_chat_opens_another_and_hears_what_came_of_it() {
    let app = App::new("whole");
    let top = chat("top");
    let events = app.turn(&top, "r1", "opens another", None);
    // It went through its door, without asking the person for anything.
    assert!(!events.iter().any(|e| matches!(e, Event::Permission { .. })));
    assert!(
        said(&events).contains("card under your answer"),
        "{events:?}"
    );
    let card = app.card();
    assert_eq!(
        (&card.from, &*card.run, &*card.title),
        (&top, "r1", "Texts")
    );
    assert_eq!(card.agents, [Who::Claude, Who::Gemini]);
    let opened = app.family.press(&card.id, true, Some(Who::Gemini), false);
    let child = opened.unwrap().child.unwrap();
    assert_eq!(child.of, Who::Gemini);
    let (id, to) = app.sent();
    assert_eq!(to, child);
    let events = app.turn(
        &child,
        "c1",
        "what the window says doesn't count",
        Some(&id),
    );
    let Event::From { peers, pick } = &events[0] else {
        panic!("{events:?}")
    };
    assert_eq!(
        (peers[0].kind, &*peers[0].text),
        (PeerKind::Brief, "Write a.txt")
    );
    assert_eq!(pick.mode.as_deref(), Some("acceptEdits"));
    // Both agents get the door, and its folder is the other's.
    let runs = app.of(Who::Gemini);
    let turns = runs.told(&child.id).unwrap().0;
    assert_eq!((turns.len(), &*turns[0].text), (1, ""));
    let about = runs.about(&child.id).unwrap();
    assert_eq!((&*about.title, about.spoken), ("Texts", false));
    assert_eq!(about.pick.mode.as_deref(), Some("acceptEdits"));
    let (id, to) = app.sent();
    assert_eq!(to, top);
    let events = app.turn(&top, "r2", "", Some(&id));
    let Event::From { peers, pick } = &events[0] else {
        panic!("{events:?}")
    };
    assert_eq!((peers[0].kind, &peers[0].id), (PeerKind::Report, &child.id));
    // It goes on as it was answering.
    assert_eq!(pick.mode.as_deref(), Some("acceptEdits"));
    // The last thing it said, without what it said before its steps.
    assert_eq!(peers[0].text, "All done");
    let turns = app.of(Who::Claude).told("top").unwrap().0;
    assert_eq!(turns[1].from[0].title, "Texts");
}

#[test]
fn another_servers_tool_of_that_name_still_asks() {
    let app = App::new("other");
    let (tx, rx) = channel::<Update>();
    let key = Key {
        thread_id: "top".into(),
        run_id: "r1".into(),
        project_id: "local".into(),
    };
    let message = Message {
        text: "opens another by another server".into(),
        ..Message::default()
    };
    let runs = app.of(Who::Claude);
    runs.say("main", key.clone(), message, None, move |u| {
        drop(tx.send(u))
    })
    .unwrap();
    let asks = loop {
        match rx.recv_timeout(Duration::from_secs(20)).unwrap().event {
            Event::Permission { title, .. } => break title,
            Event::End { .. } => panic!("not asked"),
            _ => {}
        }
    };
    assert_eq!(asks, "start_chat");
    runs.cancel("main", &key);
}
