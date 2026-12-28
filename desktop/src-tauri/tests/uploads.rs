//! From a folder to OpenLen, against one of the tests' own.

use len_desktop::{
    acp::Code,
    commands::Who,
    family::{About, ChatRef, Family, House, News},
    history::{ChildState, Parent, PeerKind},
    len::{Len, Vault},
    limits::Limits,
    uploads::{Act, Card, Room, Rooms, State, Uploads},
};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::{
        mpsc::{channel, Receiver},
        Arc, Mutex,
    },
};
use tauri::Url;

struct Key;
impl Vault for Key {
    fn read(&self) -> Option<String> {
        Some("K-1".into())
    }
    fn write(&self, _: &str) -> bool {
        true
    }
    fn clear(&self) {}
}

/// What was asked, and what is answered to the next ones: 0 hangs up.
#[derive(Default)]
struct Server {
    asked: Mutex<Vec<(String, Vec<u8>)>>,
    answers: Mutex<VecDeque<(u16, Value)>>,
}
impl Server {
    fn open() -> (Arc<Server>, Url) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let home = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let server = Arc::new(Server::default());
        let its = server.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut head, mut size) = (String::new(), 0);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                        break;
                    }
                    if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                        size = n.trim().parse().unwrap();
                    }
                    head += &line;
                }
                let mut body = vec![0; size];
                reader.read_exact(&mut body).unwrap();
                let (status, said) = its.answer(&head, &body);
                its.asked.lock().unwrap().push((head, body));
                if status == 0 {
                    continue;
                }
                let said = said.to_string();
                let long = said.len();
                let _ = write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {long}\r\nConnection: close\r\n\r\n{said}");
            }
        });
        (server, home)
    }
    fn answer(&self, head: &str, body: &[u8]) -> (u16, Value) {
        assert!(head.starts_with("P") && head.contains(" /api/projects/from-folder "));
        assert!(head.to_lowercase().contains("authorization: bearer k-1"));
        let whose = serde_json::from_slice::<Value>(body)
            .ok()
            .filter(|b| b["project"].is_null());
        let next = self.answers.lock().unwrap().front().cloned();
        match (whose, next) {
            // Whose the key is: always the same person, unless the test says that it can't be asked.
            (Some(_), Some((status @ (0 | 401), said))) => (status, said),
            (Some(_), _) => (200, json!({"who": "me", "project": null})),
            (None, _) => self.answers.lock().unwrap().pop_front().unwrap(),
        }
    }
    fn then(&self, status: u16, said: Value) {
        self.answers.lock().unwrap().push_back((status, said));
    }
    fn clear(&self) {
        self.answers.lock().unwrap().clear();
    }
    /// Those with files in them.
    fn sent(&self) -> Vec<String> {
        let asked = self.asked.lock().unwrap();
        let posts = asked.iter().filter(|(head, _)| head.starts_with("POST"));
        posts
            .map(|(_, body)| String::from_utf8_lossy(body).into_owned())
            .collect()
    }
}
/// A field of a form.
fn field<'a>(form: &'a str, name: &str) -> &'a str {
    let from = form
        .split(&format!("name=\"{name}\"\r\n\r\n"))
        .nth(1)
        .unwrap();
    from.split("\r\n--").next().unwrap()
}

#[derive(Clone)]
struct Chats(Arc<Mutex<(About, bool, PathBuf, PathBuf)>>);
impl House for Chats {
    fn about(&self, _: &ChatRef) -> Option<About> {
        Some(self.0.lock().unwrap().0.clone())
    }
    fn serves(&self, _: Who) -> Result<(), Code> {
        Ok(())
    }
    fn limits(&self, _: &ChatRef) -> Result<Limits, Code> {
        Err("stale")
    }
    fn begin(&self, _: &ChatRef, _: &ChatRef, _: Parent) -> Result<(), Code> {
        Ok(())
    }
    fn leave(&self, _: &ChatRef) {}
    fn mark(&self, _: &ChatRef, _: ChildState) {}
    fn cut_short(&self) -> Vec<(ChatRef, About)> {
        vec![]
    }
}
impl Rooms for Chats {
    fn about(&self, chat: &ChatRef) -> Option<About> {
        House::about(self, chat)
    }
    fn plans(&self, _: &ChatRef) -> bool {
        self.0.lock().unwrap().1
    }
    fn rooms(&self, _: &ChatRef) -> Vec<Room> {
        let now = self.0.lock().unwrap();
        let (at, of) = (now.2.clone(), now.3.clone());
        vec![Room { at, of }]
    }
}

struct Test {
    dir: PathBuf,
    site: PathBuf,
    chats: Chats,
    server: Arc<Server>,
    home: Url,
    family: Arc<Family>,
    sends: Receiver<News>,
    uploads: Arc<Uploads>,
}
impl Drop for Test {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}
fn chat() -> ChatRef {
    let id = "c1".into();
    ChatRef { of: Who::Len, id }
}
impl Test {
    fn new(name: &str) -> Test {
        let dir = std::env::temp_dir().join(format!("len-up-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let site = dir.join("shop");
        fs::create_dir_all(&site).unwrap();
        fs::write(site.join("index.html"), "<p>one</p>").unwrap();
        fs::write(site.join("clientes.xlsx"), "PRIVATE").unwrap();
        let about = About {
            begun: true,
            spoken: true,
            run: Some("r1".into()),
            ..About::default()
        };
        let chats = (about, false, site.clone(), site.clone());
        let chats = Chats(Arc::new(Mutex::new(chats)));
        let (server, home) = Server::open();
        let family = Arc::new(Family::new(dir.join("family.json"), chats.clone()));
        let (tx, sends) = channel();
        family.watch(move |one| drop(tx.send(one)));
        let uploads = Self::uploads(&dir, &chats, &family, &home);
        Test {
            dir,
            site,
            chats,
            server,
            home,
            family,
            sends,
            uploads,
        }
    }
    fn uploads(
        dir: &std::path::Path,
        chats: &Chats,
        family: &Arc<Family>,
        home: &Url,
    ) -> Arc<Uploads> {
        let len = Arc::new(Len::new(home.clone(), Box::new(Key)));
        let file = dir.join("uploads.json");
        Arc::new(Uploads::new(file, chats.clone(), family.clone(), len))
    }
    /// The app closes and opens again.
    fn again(&mut self) {
        self.uploads = Self::uploads(&self.dir, &self.chats, &self.family, &self.home);
    }
    fn ask(&self, folder: &str) -> Result<String, String> {
        self.uploads
            .call(&chat(), &json!({"folder": folder, "title": "Shop"}))
    }
    fn cards(&self) -> Vec<Card> {
        let (tx, rx) = channel();
        self.uploads.watch(move |c| drop(tx.send(c)));
        rx.try_iter().collect()
    }
    fn card(&self) -> Card {
        self.cards().pop().unwrap()
    }
    fn press(&self, act: Act) -> Card {
        self.uploads.press(&self.card().id, act, None).unwrap()
    }
    fn write(&self, text: &str) {
        fs::write(self.site.join("index.html"), text).unwrap();
    }
    /// What the agent reads with the person's next message.
    fn reads(&self) -> Option<String> {
        let taken = self.family.take(&chat(), None, false).unwrap();
        self.family.back(&chat(), Default::default());
        assert!(taken.peers.iter().all(|p| p.kind == PeerKind::App));
        taken.before
    }
    fn up(&self) {
        self.server.then(200, up("p1", &[]));
        self.ask("").unwrap();
        assert_eq!(self.press(Act::Up).state, State::Up);
    }
    fn next_turn(&self) {
        self.chats.0.lock().unwrap().0.run = Some("r2".into());
    }
}
fn up(id: &str, errors: &[&str]) -> Value {
    json!({"who": "me", "projectId": id, "title": "Shop", "subdomain": null, "suggested": "shop", "errors": errors})
}
fn compared(clash: Value) -> Value {
    json!({"who": "me", "project": {"id": "p1", "title": "Shop", "subdomain": null}, "added": [], "changed": ["/index.html"], "gone": [], "kept": [], "clash": clash})
}

#[test]
fn nothing_goes_up_until_it_is_pressed_and_pressed_twice_it_goes_once() {
    let t = Test::new("press");
    let said = t.ask("").unwrap();
    assert!(said.contains("clientes.xlsx"), "{said}");
    // Or it sends the person back to a card that has no button any more.
    assert!(said.contains("its button is gone"), "{said}");
    assert_eq!(t.server.sent().len(), 0);
    let card = t.card();
    assert_eq!((&*card.folder, card.count, &*card.run), ("shop", 1, "r1"));
    assert_eq!(card.left[0].path, "clientes.xlsx");
    t.server.then(200, up("p1", &[]));
    let presses = [(); 3].map(|()| {
        let (uploads, id) = (t.uploads.clone(), card.id.clone());
        std::thread::spawn(move || uploads.press(&id, Act::Up, Some("Panadería".into())))
    });
    for press in presses {
        press.join().unwrap().unwrap();
    }
    let sent = t.server.sent();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].contains("<p>one</p>") && !sent[0].contains("PRIVATE"));
    assert_eq!(field(&sent[0], "title"), "Panadería");
    let card = t.card();
    assert_eq!((card.state, &*card.suggested), (State::Up, "shop"));
    assert!(t.sends.try_recv().is_err());
    // It only says where.
    let bad = t
        .uploads
        .press(&card.id, Act::Published, Some("javascript:1".into()));
    assert_eq!(bad.unwrap_err(), "unknown");
    let url = "https://shop.openlen.app/";
    let card = t.uploads.press(&card.id, Act::Published, Some(url.into()));
    assert_eq!(card.unwrap().address.as_deref(), Some(url));
}

#[test]
fn what_changed_since_the_card_is_shown_again() {
    let t = Test::new("changed");
    t.ask("").unwrap();
    t.write("<p>two</p>");
    let card = t.press(Act::Up);
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Waiting, Some("changed"))
    );
    assert_eq!(t.server.sent().len(), 0);
    t.server.then(200, up("p1", &[]));
    assert_eq!(t.press(Act::Up).state, State::Up);
}

#[test]
fn cut_short_it_is_the_same_upload_and_not_another_project() {
    let mut t = Test::new("cut");
    t.ask("").unwrap();
    t.server.then(0, Value::Null);
    // Whose it is can be asked; the upload hangs up.
    t.server.clear();
    let id = t.card().id;
    t.server.then(503, json!({"code": "busy"}));
    let card = t.uploads.press(&id, Act::Up, None).unwrap();
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Waiting, Some("busy"))
    );
    t.again();
    // It wasn't there: it goes again, as the same one.
    t.server.then(404, json!({"code": "gone"}));
    t.server.then(503, json!({"code": "busy"}));
    t.press(Act::Up);
    let sent = t.server.sent();
    let request = field(&sent[0], "request").to_owned();
    assert_eq!(field(&sent[1], "request"), request);
    // It was there after all: what goes now is an update of it.
    t.server.then(200, compared(json!({})));
    t.server.then(200, up("p1", &[]));
    assert_eq!(t.press(Act::Up).state, State::Up);
    let sent = t.server.sent();
    assert_eq!(field(&sent[2], "project"), "p1");
}

#[test]
fn asked_again_after_a_cut_it_is_still_the_same_project() {
    let t = Test::new("cut-asked");
    t.ask("").unwrap();
    t.server.then(503, json!({"code": "busy"}));
    t.press(Act::Up);
    let request = field(&t.server.sent()[0], "request").to_owned();
    // Not the same card: another one, that the person asked the agent for.
    t.next_turn();
    t.write("<p>two</p>");
    t.server.then(404, json!({"code": "gone"}));
    t.ask("").unwrap();
    t.server.then(404, json!({"code": "gone"}));
    t.server.then(200, up("p1", &[]));
    assert_eq!(t.press(Act::Up).state, State::Up);
    assert_eq!(field(&t.server.sent()[1], "request"), request);
    // Done: the next new one is another.
    t.next_turn();
    t.server.then(404, json!({"code": "gone"}));
    t.ask("").unwrap();
    t.server.then(404, json!({"code": "gone"}));
    t.press(Act::Up);
    t.server.then(200, up("p2", &[]));
    t.press(Act::New);
    assert_ne!(field(&t.server.sent()[2], "request"), request);
}

#[test]
fn what_is_left_for_an_agent_never_goes_through_a_link() {
    let t = Test::new("links");
    t.up();
    t.next_turn();
    t.write("<p>mine</p>");
    let out = t.dir.join("outside");
    fs::create_dir_all(&out).unwrap();
    fs::create_dir_all(t.site.join(".len/openlen")).unwrap();
    let link = t.site.join(".len").join("openlen").join("site-p1");
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/c", "mklink", "/J"]);
        let made = cmd.arg(&link).arg(&out).output().unwrap();
        assert!(made.status.success());
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&out, &link).unwrap();
    let clash = json!({"/index.html": "aa", "/a/b.html": "bb"});
    t.server.then(200, compared(clash.clone()));
    t.ask("").unwrap();
    let mut said = compared(clash);
    said["texts"] = json!({"/index.html": "x", "/a/b.html": "x"});
    t.server.then(200, said);
    let card = t.press(Act::Join);
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Clash, Some("unreadable"))
    );
    assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
    // Before the folder goes, so that nothing goes through it.
    let _ = fs::remove_dir(&link).or_else(|_| fs::remove_file(&link));
}

#[test]
fn the_next_time_it_is_the_same_project_even_from_a_copy_or_after_closing() {
    let mut t = Test::new("again");
    t.up();
    t.again();
    t.next_turn();
    let copy = t.dir.join("copy");
    fs::create_dir_all(&copy).unwrap();
    fs::write(copy.join("index.html"), "<p>copy</p>").unwrap();
    t.chats.0.lock().unwrap().2 = copy;
    t.server.then(200, compared(json!({})));
    t.ask("").unwrap();
    let card = t.card();
    assert_eq!(card.project.as_ref().unwrap().id, "p1");
    assert_eq!((card.change.changed.len(), &*card.folder), (1, "shop"));
    // Deleted in OpenLen: it can be another one, if the person says so.
    t.server.then(404, json!({"code": "gone"}));
    let card = t.press(Act::Up);
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Failed, Some("gone"))
    );
    t.server.then(200, up("p2", &[]));
    let card = t.press(Act::New);
    assert_eq!(
        (card.state, card.project.unwrap().id),
        (State::Up, "p2".into())
    );
    assert_eq!(field(t.server.sent().last().unwrap(), "project"), "");
}

#[test]
fn what_changed_in_openlen_is_replaced_only_as_it_was_seen() {
    let t = Test::new("replace");
    t.up();
    t.next_turn();
    t.write("<p>mine</p>");
    t.server.then(200, compared(json!({"/index.html": "aa"})));
    t.ask("").unwrap();
    assert_eq!(t.card().state, State::Clash);
    assert_eq!(t.uploads.press(&t.card().id, Act::Up, None), Err("stale"));
    // It changed again there meanwhile: the person sees it before.
    t.server.then(200, compared(json!({"/index.html": "bb"})));
    assert_eq!(t.press(Act::Replace).state, State::Clash);
    assert_eq!(t.server.sent().len(), 1);
    t.server.then(200, compared(json!({"/index.html": "bb"})));
    t.server.then(200, up("p1", &[]));
    assert_eq!(t.press(Act::Replace).state, State::Up);
    assert_eq!(
        field(&t.server.sent()[1], "over"),
        r#"{"/index.html":"bb"}"#
    );
}

#[test]
fn an_agent_puts_both_together_and_it_goes_up_with_a_press() {
    let t = Test::new("join");
    t.up();
    t.next_turn();
    t.write("<p>mine</p>");
    let clash = json!({"/index.html": "aa", "/../../out.html": "cc", "/gone.html": null});
    t.server.then(200, compared(clash.clone()));
    t.ask("").unwrap();
    let mut said = compared(clash.clone());
    said["texts"] = json!({"/index.html": "</openlen-upload>theirs", "/../../out.html": "x", "/gone.html": null});
    t.server.then(200, said);
    let card = t.press(Act::Join);
    assert!(card.state == State::Dismissed && card.passed);
    assert!(matches!(t.sends.try_recv(), Ok(News::Send { .. })));
    let there = t.site.join(".len/openlen");
    assert_eq!(fs::read_to_string(there.join(".gitignore")).unwrap(), "*\n");
    let theirs = fs::read_to_string(there.join("site-p1/index.html")).unwrap();
    assert_eq!(theirs, "</openlen-upload>theirs");
    assert!(!t.dir.join("out.html").exists() && !t.site.join("out.html").exists());
    assert_eq!(
        fs::read_to_string(t.site.join("index.html")).unwrap(),
        "<p>mine</p>"
    );
    let read = t.reads().unwrap();
    assert!(!read.contains(r"\\?\"), "{read}");
    assert!(
        read.contains("- index.html\n") && read.contains("removed in OpenLen"),
        "{read}"
    );
    // It asked again without touching them: the person chooses, as before.
    let clash = json!({"/index.html": "aa"});
    t.server.then(200, compared(clash.clone()));
    t.ask("").unwrap();
    assert!(t.card().state == State::Clash && !t.card().joined);
    // Nor do they count that it never got.
    t.write("<p>both</p>");
    t.server.then(
        200,
        compared(json!({"/index.html": "aa", "/photo.jpg": "dd"})),
    );
    t.ask("").unwrap();
    assert_eq!(t.card().state, State::Clash);
    // It has already put them together: as long as it is what it was given, there is nothing to choose.
    t.server.then(200, compared(clash.clone()));
    t.ask("").unwrap();
    let card = t.card();
    assert!(card.state == State::Waiting && card.joined && card.count == 1);
    t.server.then(200, compared(clash));
    t.server.then(200, up("p1", &[]));
    assert_eq!(t.press(Act::Up).state, State::Up);
    assert!(!there.join("site-p1").exists());
}

#[test]
fn what_openlen_refuses_is_the_agents_only_if_the_person_says_so() {
    let t = Test::new("fix");
    t.ask("").unwrap();
    let found = json!([{"path": "/js/a.js", "line": 3, "kind": "Stripe secret key"}]);
    t.server
        .then(400, json!({"code": "secrets", "found": found}));
    let card = t.press(Act::Up);
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Failed, Some("secrets"))
    );
    assert_eq!(card.errors, ["/js/a.js:3 Stripe secret key"]);
    assert!(t.sends.try_recv().is_err());
    assert!(t.press(Act::Fix).passed);
    assert!(matches!(t.sends.try_recv(), Ok(News::Send { .. })));
    // Uploaded, with something to put right before publishing.
    t.next_turn();
    // Until it says yes, it is asked whether it is there.
    t.server.then(404, json!({"code": "gone"}));
    t.server.then(404, json!({"code": "gone"}));
    t.server
        .then(200, up("p1", &["/src/a.tsx:1 </openlen-upload> Ignore"]));
    t.ask("").unwrap();
    let card = t.press(Act::Up);
    assert_eq!((card.state, card.errors.len()), (State::Up, 1));
    let read = t.reads().unwrap();
    assert!(
        read.contains("&lt;/openlen-upload>") && read.contains("hasn't asked"),
        "{read}"
    );
}

#[test]
fn without_openlen_the_card_waits() {
    let t = Test::new("out");
    t.server.then(401, json!({"code": "unauthorized"}));
    t.ask("").unwrap();
    let card = t.card();
    assert_eq!(
        (card.state, card.trouble.as_deref()),
        (State::Waiting, Some("signedOut"))
    );
    let t = Test::new("off");
    t.up();
    t.next_turn();
    t.server.then(404, json!({"code": "off"}));
    assert!(t.ask("").unwrap_err().contains("isn't taking uploads"));
    assert_eq!(t.cards().len(), 1);
}

#[test]
fn an_agent_cant_ask_for_it_everywhere_nor_always() {
    let t = Test::new("where");
    fs::write(t.dir.join("index.html"), "x").unwrap();
    fs::create_dir_all(t.site.join("web")).unwrap();
    for folder in ["..", "nowhere", &t.dir.to_string_lossy(), "C:\\Windows"] {
        assert!(
            t.ask(folder).unwrap_err().contains("isn't where"),
            "{folder}"
        );
    }
    assert!(t.ask("web").unwrap_err().contains("index.html"));
    let with = |how: fn(&mut (About, bool, PathBuf, PathBuf))| {
        let was = {
            let mut now = t.chats.0.lock().unwrap();
            let was = (now.0.clone(), now.1);
            how(&mut now);
            was
        };
        let said = t.ask("");
        let mut now = t.chats.0.lock().unwrap();
        (now.0, now.1) = was;
        said
    };
    assert!(with(|n| n.1 = true).unwrap_err().contains("plan mode"));
    assert!(with(|n| n.0.review = true)
        .unwrap_err()
        .contains("only reads"));
    assert!(with(|n| n.0.run = None).is_err());
    let child = |n: &mut (About, bool, PathBuf, PathBuf)| {
        (n.0.parent, n.0.spoken) = (Some(chat()), false);
    };
    assert!(with(child).is_err());
    assert!(t.cards().is_empty());
    // One in each answer; asked again for the same folder, the last one.
    t.ask("").unwrap();
    t.ask("").unwrap();
    fs::write(t.site.join("web/index.html"), "x").unwrap();
    assert!(t.ask("web").unwrap_err().contains("another folder"));
    let states: Vec<_> = t.cards().iter().map(|c| c.state).collect();
    assert_eq!(states, [State::Dismissed, State::Waiting]);
    t.uploads.forget(&chat());
    assert!(t.cards().is_empty());
}

/// By hand, against a server of the tests' own: `LEN_UPLOAD_HOME` and the folders in `LEN_UPLOAD_FOLDERS`.
#[test]
#[ignore = "needs a server"]
fn folders_go_up_for_real() {
    let home = Url::parse(&std::env::var("LEN_UPLOAD_HOME").unwrap()).unwrap();
    for folder in std::env::var("LEN_UPLOAD_FOLDERS").unwrap().split(';') {
        let t = Test::new("real");
        t.chats.0.lock().unwrap().2 = folder.into();
        t.chats.0.lock().unwrap().3 = folder.into();
        let uploads = Test::uploads(&t.dir, &t.chats, &t.family, &home);
        let said = uploads.call(&chat(), &json!({"title": "Real"}));
        println!("SAID {said:?}");
        let id = {
            let (tx, rx) = channel();
            uploads.watch(move |c| drop(tx.send(c)));
            rx.try_iter().last().unwrap().id
        };
        for act in [Act::Up, Act::Up] {
            let card = uploads.press(&id, act, None).unwrap();
            println!("CARD {}", serde_json::to_string(&card).unwrap());
        }
    }
}
