//! What isn't sent is there the next time, and only that.

use len_desktop::{
    accounts::Accounts,
    acp::{Launch, Ready},
    boxes::Boxes,
    commands::Who,
    dialect::Dialect,
    family::ChatRef,
    files::Files,
    history::{History, Review},
    runs::{Event, Key, Message, Runs},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::channel,
        Arc,
    },
    time::Duration,
};

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-boxes-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("work")).unwrap();
        Place(dir)
    }
    /// The app opens: nothing of what it had in memory is left.
    fn open(&self) -> App {
        let (runs, other) = (self.agent("threads"), self.agent("threads-other"));
        let boxes = Boxes::new(self.0.join("boxes.json"), |c| match c.of {
            Who::Claude => &runs,
            _ => &other,
        });
        let files = Files::new(self.0.join("pasted"));
        files.sweep(|t| runs.history().has(t) || boxes.has(t));
        App {
            runs,
            other,
            boxes,
            files,
        }
    }
    fn agent(&self, name: &str) -> Runs {
        let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let ready = || Ready {
            cant: None,
            program: None,
            args: vec![],
            account: "me".into(),
            way: None,
            env: vec![],
        };
        let launch = Launch {
            program: "node".into(),
            args: vec![here.join("tests/fake-agent.mjs").into()],
            cwd: here,
            dialect: Dialect::Claude,
            lets: None,
            clears: None,
            serves: None,
            calls: None,
            check: Box::new(move |_, _| Ok(ready())),
        };
        let history = History::new(self.0.join(name));
        let accounts = Arc::new(Accounts::none());
        Runs::with_accounts(launch, Duration::from_millis(400), history, accounts)
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct App {
    runs: Runs,
    other: Runs,
    boxes: Boxes,
    files: Files,
}
fn chat(id: &str) -> ChatRef {
    ChatRef {
        of: Who::Claude,
        id: id.into(),
    }
}
impl App {
    fn keep(&self, id: &str, text: &str, files: &[String], more: Value) {
        let kept = self
            .boxes
            .keep(&self.runs, &self.files, chat(id), text.into(), files, more);
        kept.unwrap();
    }
    fn left(&self) -> Vec<len_desktop::boxes::Left> {
        self.boxes
            .read(|c| c.of == Who::Claude, &self.runs, &self.files)
    }
    fn send(&self, id: &str) {
        let key = Key {
            thread_id: id.into(),
            run_id: "1".into(),
            project_id: "local".into(),
        };
        let (tx, rx) = channel();
        let message = Message {
            text: "hello".into(),
            ..Message::default()
        };
        let sent = self.runs.start("main", key, message, move |u| {
            let _ = tx.send(u.event);
        });
        sent.unwrap();
        while !matches!(
            rx.recv_timeout(Duration::from_secs(20)).unwrap(),
            Event::End { .. }
        ) {}
    }
}

#[test]
fn one_that_had_not_begun_is_as_it_was() {
    let place = Place::new();
    let app = place.open();
    app.runs.move_to("a", place.0.join("work"));
    // The usual account, chosen for it, isn't the same as none chosen.
    app.runs.begin_in("a", None);
    fs::write(place.0.join("there.txt"), "x").unwrap();
    fs::write(place.0.join("gone.txt"), "x").unwrap();
    let mut files = app
        .files
        .admit(vec![place.0.join("there.txt"), place.0.join("gone.txt")]);
    files.push(app.files.write("a", "changes.md", b"y").unwrap());
    files.push(app.files.paste("a", "pasted.txt", "aGk=").unwrap());
    let ids: Vec<_> = files.into_iter().map(|f| f.id).collect();
    app.keep("a", "Fix the menu", &ids, json!({"place": {"copy": true}}));
    drop(app);
    fs::remove_file(place.0.join("gone.txt")).unwrap();

    let app = place.open();
    let left = app.left();
    let [its] = &left[..] else { panic!("{left:?}") };
    assert_eq!(
        (its.id.as_str(), its.text.as_str(), its.begun),
        ("a", "Fix the menu", false)
    );
    let names: Vec<_> = its.files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["there.txt", "changes.md", "1-pasted.txt"]);
    assert_eq!(its.more, json!({"place": {"copy": true}}));
    assert_eq!(its.home, Some((None,)));
    assert_eq!(its.folder, Some(place.0.join("work")));
    assert_eq!(app.runs.folders("a").folder, place.0.join("work"));
    // And it wasn't sent.
    assert!(!app.runs.history().has("a"));
}

#[test]
fn a_review_still_only_reads() {
    let place = Place::new();
    let app = place.open();
    app.send("theirs");
    let review = Review {
        of: "claude".into(),
        id: "theirs".into(),
        title: "Review".into(),
    };
    app.other
        .begin_review("r", &app.runs, review.clone())
        .unwrap();
    let of = ChatRef {
        of: Who::Codex,
        id: "r".into(),
    };
    let kept = app
        .boxes
        .keep(&app.other, &app.files, of, "Look".into(), &[], Value::Null);
    kept.unwrap();
    drop(app);
    let app = place.open();
    assert_eq!(app.other.review_of("r"), Some(review));
    assert!(app.left().is_empty());
}

#[test]
fn what_was_sent_or_deleted_does_not_come_back() {
    let place = Place::new();
    let app = place.open();
    app.keep("emptied", "x", &[], Value::Null);
    app.keep("emptied", " ", &[], Value::Null);
    app.keep("deleted", "x", &[], Value::Null);
    app.boxes.forget(&chat("deleted")).unwrap();
    // The app died between the two.
    app.keep("sent", "hello", &[], Value::Null);
    app.send("sent");
    app.send("begun");
    app.keep("begun", "and then", &[], Value::Null);
    app.send("lost");
    app.keep("lost", "x", &[], Value::Null);
    app.runs.delete("me", "lost").unwrap();
    drop(app);
    let left = place.open().left();
    let ids: Vec<_> = left.iter().map(|l| (l.id.as_str(), l.begun)).collect();
    assert_eq!(ids, [("begun", true)]);
}

#[test]
fn a_name_that_is_a_place_is_not_kept() {
    let place = Place::new();
    let app = place.open();
    let kept = app.boxes.keep(
        &app.runs,
        &app.files,
        chat("../x"),
        "x".into(),
        &[],
        Value::Null,
    );
    assert_eq!(kept, Err("stale"));
    let ids = ["99".to_owned()];
    let kept = app.boxes.keep(
        &app.runs,
        &app.files,
        chat("a"),
        "x".into(),
        &ids,
        Value::Null,
    );
    assert_eq!(kept, Err("fileGone"));
}
