use len_desktop::{
    acp::{Launch, Ready},
    dialect::Dialect,
    files::Files,
    handover,
    history::{Change, Edit, History, Step, Turn},
    runs::{Event, Key, Message, Runs},
    snapshots::{Item, Plan, Returned, Snapshots, Stay, BIG},
};
use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::channel,
        Arc,
    },
    time::Duration,
};

struct Place(PathBuf, Arc<Snapshots>);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-back-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("repo")).unwrap();
        let place = Place(dir.clone(), Arc::new(Snapshots::new(dir.join("kept"))));
        place.git(&["init", "-q", "-b", "main"]);
        for (key, value) in [("user.name", "Test"), ("user.email", "t@example.com")] {
            place.git(&["config", key, value]);
        }
        place.git(&["config", "core.autocrlf", "false"]);
        place.write("a.txt", "one\n");
        place.write("b.txt", "bee\r\n");
        place.write(".gitignore", "out/\n");
        place.save();
        place
    }
    fn at(&self) -> PathBuf {
        self.0.join("repo")
    }
    fn git(&self, args: &[&str]) {
        let mut git = Command::new("git");
        let done = git.arg("-C").arg(self.at()).args(args).output().unwrap();
        let why = String::from_utf8_lossy(&done.stderr);
        assert!(done.status.success(), "{args:?} {why}");
    }
    fn save(&self) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", "x"]);
    }
    fn write(&self, name: &str, said: impl AsRef<[u8]>) {
        let file = self.at().join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, said).unwrap();
    }
    fn delete(&self, name: &str) {
        fs::remove_file(self.at().join(name)).unwrap();
    }
    fn read(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.at().join(name)).ok()
    }
    fn turn(&self, id: &str, work: impl FnOnce()) {
        assert!(self.1.begin("chat", id, &self.at()));
        work();
        self.1.closing("chat");
        self.1.finish("chat");
    }
    fn plan(&self, turns: &[&str]) -> Plan {
        self.1.plan(&all(turns), &self.at())
    }
    /// Each file, whether it would go, and why it stays.
    fn files(&self, turns: &[&str]) -> Vec<(String, bool, Option<Stay>)> {
        let plan = self.plan(turns);
        assert_eq!(plan.cant, None);
        let one = |Item { path, gone, stays }| (path, gone, stays);
        plan.files.into_iter().map(one).collect()
    }
    fn back(&self, turns: &[&str], files: &[&str]) -> Returned {
        let files: Vec<_> = files.iter().map(|f| (*f).to_owned()).collect();
        let done = self.1.put_back("new", &all(turns), &self.at(), &files);
        done.unwrap()
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
/// Each with a step: without its photo it isn't known what it did.
fn turn(id: &str) -> Turn {
    let step = Step {
        id: "t".into(),
        label: "Bash".into(),
        state: "done".into(),
        output: None,
        ..Default::default()
    };
    Turn {
        id: id.into(),
        ended: Some(1),
        tools: vec![step],
        ..Turn::default()
    }
}
fn all(turns: &[&str]) -> Vec<(String, Turn)> {
    let one = |t: &&str| ("chat".to_owned(), turn(t));
    turns.iter().map(one).collect()
}
fn file(name: &str, gone: bool, stays: Option<Stay>) -> (String, bool, Option<Stay>) {
    (name.into(), gone, stays)
}
fn done(done: &[&str], left: &[&str]) -> Returned {
    let own = |all: &[&str]| all.iter().map(|f| (*f).to_owned()).collect();
    Returned {
        done: own(done),
        left: own(left),
    }
}

#[test]
fn what_was_changed_made_and_deleted_goes_back_and_can_be_undone() {
    let p = Place::new();
    p.turn("1", || p.write("a.txt", "two\n"));
    p.turn("2", || {
        p.write("a.txt", "three\n");
        p.write("new/ñ 1.txt", "new\n");
        p.delete("b.txt");
    });
    let both = ["a.txt", "b.txt", "new/ñ 1.txt"];
    let plan = p.files(&["1", "2"]);
    let [a, b, new] = both;
    assert_eq!(
        plan,
        [
            file(a, false, None),
            file(b, false, None),
            file(new, true, None)
        ]
    );
    assert_eq!(p.back(&["1", "2"], &both), done(&[new, a, b], &[]));
    assert_eq!(p.read(a).unwrap(), "one\n");
    assert_eq!(p.read(b).unwrap(), "bee\r\n");
    assert_eq!(p.read(new), None);
    assert!(p.files(&["1", "2"]).iter().all(|f| f.2.is_some()));
    let undone = p.1.undo("new").unwrap();
    assert_eq!((undone.done.len(), undone.left.len()), (3, 0));
    assert_eq!(p.read(a).unwrap(), "three\n");
    assert_eq!((p.read(b), p.read(new).unwrap()), (None, "new\n".into()));
    assert_eq!(p.1.undo("new"), Err("noUndo"));
    // Nothing of ours is left there.
    let left = fs::read_dir(p.at()).unwrap().flatten();
    assert!(!left
        .into_iter()
        .any(|f| f.file_name().to_string_lossy().ends_with(".tmp")));
}

#[test]
fn only_from_that_message_and_only_the_chosen_ones() {
    let p = Place::new();
    p.turn("1", || p.write("a.txt", "two\n"));
    p.turn("2", || {
        p.write("a.txt", "three\n");
        p.write("b.txt", "bye\n");
    });
    assert_eq!(p.back(&["2"], &["a.txt"]), done(&["a.txt"], &[]));
    assert_eq!(p.read("a.txt").unwrap(), "two\n");
    assert_eq!(p.read("b.txt").unwrap(), "bye\n");
}

#[test]
fn what_somebody_else_changed_stays() {
    let p = Place::new();
    p.turn("1", || {
        p.write("a.txt", "agent\n");
        p.write("c.txt", "agent\n");
        p.write("d.txt", "agent\n");
        p.delete("b.txt");
    });
    // Between two of its messages, and after the last.
    p.write("a.txt", "mine\n");
    p.turn("2", || p.write("a.txt", "agent again\n"));
    p.write("b.txt", "mine\n");
    p.write("c.txt", "mine\n");
    let changed = Some(Stay::Changed);
    assert_eq!(
        p.files(&["1", "2"]),
        [
            file("a.txt", false, changed),
            file("b.txt", false, changed),
            file("c.txt", true, changed),
            file("d.txt", true, None),
        ]
    );
    // Asked for all the same, they stay.
    let returned = p.back(&["1", "2"], &["a.txt", "b.txt", "c.txt", "d.txt", "x"]);
    assert_eq!(
        returned,
        done(&["d.txt"], &["a.txt", "b.txt", "c.txt", "x"])
    );
    assert_eq!(p.read("a.txt").unwrap(), "agent again\n");
    assert_eq!(p.read("c.txt").unwrap(), "mine\n");
}

#[test]
fn keys_big_ones_and_those_out_of_reach_stay() {
    let p = Place::new();
    p.write(".env", "KEY=1");
    p.save();
    p.turn("1", || {
        p.write(".env", "KEY=2");
        p.write("big.txt", vec![b'x'; BIG as usize + 1]);
        p.write("out/made.js", "x");
    });
    let mut told = turn("1");
    let edit = |path: PathBuf| Edit {
        path: path.to_string_lossy().into_owned(),
        line: None,
        old: None,
        new: String::new(),
        long: false,
        secret: false,
    };
    let edits = vec![
        edit(p.at().join("out/made.js")),
        edit(p.0.join("plan.md")),
        edit(p.at().join("a.txt")),
    ];
    told.changes = vec![Change {
        id: "t".into(),
        edits,
    }];
    let plan = p.1.plan(&[("chat".into(), told)], &p.at());
    let why: Vec<_> = plan.files.into_iter().map(|f| f.stays).collect();
    for stay in [Stay::Secret, Stay::Big, Stay::Ignored, Stay::Outside] {
        assert!(why.contains(&Some(stay)), "{stay:?} {why:?}");
    }
    assert_eq!(why.len(), 4);
}

#[test]
fn a_name_that_only_changes_its_capitals_isnt_lost() {
    let p = Place::new();
    p.turn("1", || {
        fs::rename(p.at().join("a.txt"), p.at().join("A.txt")).unwrap();
    });
    let files = p.files(&["1"]);
    assert!(
        files.iter().all(|f| f.2 == Some(Stay::Changed)),
        "{files:?}"
    );
    p.back(&["1"], &["a.txt", "A.txt"]);
    assert_eq!(p.read("A.txt").unwrap(), "one\n");
}

#[test]
fn a_folder_that_leads_out_isnt_followed() {
    let p = Place::new();
    p.write("in/x.txt", "one\n");
    p.save();
    p.turn("1", || p.write("in/x.txt", "two\n"));
    let out = p.0.join("out");
    fs::create_dir_all(&out).unwrap();
    fs::write(out.join("x.txt"), "two\n").unwrap();
    fs::remove_dir_all(p.at().join("in")).unwrap();
    let link = p.at().join("in");
    let made = Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(&link)
        .arg(&out)
        .output();
    assert!(made.unwrap().status.success());
    assert_eq!(
        p.files(&["1"]),
        [file("in/x.txt", false, Some(Stay::Outside))]
    );
    p.back(&["1"], &["in/x.txt"]);
    assert_eq!(fs::read_to_string(out.join("x.txt")).unwrap(), "two\n");
    fs::remove_dir(link).unwrap();
}

#[test]
fn undoing_leaves_what_was_changed_after() {
    let p = Place::new();
    p.turn("1", || {
        p.write("a.txt", "two\n");
        p.write("b.txt", "two\n");
    });
    p.back(&["1"], &["a.txt", "b.txt"]);
    p.write("a.txt", "mine\n");
    assert_eq!(p.1.undo("new").unwrap(), done(&["b.txt"], &["a.txt"]));
    assert_eq!(p.read("a.txt").unwrap(), "mine\n");
    // It can still be asked for.
    p.write("a.txt", "one\n");
    assert!(p.1.undo("new").unwrap().left.is_empty());
    assert_eq!(p.read("a.txt").unwrap(), "two\n");
}

#[test]
fn one_that_cant_be_written_is_said_and_the_rest_can_be_undone() {
    use std::os::windows::fs::OpenOptionsExt;
    let p = Place::new();
    p.turn("1", || {
        p.write("a.txt", "two\n");
        p.write("b.txt", "two\n");
    });
    // Another program has it, and only lets it be read.
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(p.at().join("a.txt"))
        .unwrap();
    assert_eq!(
        p.back(&["1"], &["a.txt", "b.txt"]),
        done(&["b.txt"], &["a.txt"])
    );
    drop(held);
    assert!(p.1.undo("new").unwrap().left.is_empty());
    assert_eq!(
        (p.read("a.txt"), p.read("b.txt")),
        (Some("two\n".into()), Some("two\n".into()))
    );
}

#[test]
fn without_a_way_to_undo_it_nothing_is_touched() {
    let p = Place::new();
    p.turn("1", || p.write("a.txt", "two\n"));
    fs::write(p.0.join("kept/turns/new"), "in the way").unwrap();
    let files = ["a.txt".to_owned()];
    let said = p.1.put_back("new", &all(&["1"]), &p.at(), &files);
    assert_eq!(said, Err("noUndo"));
    assert_eq!(p.read("a.txt").unwrap(), "two\n");
}

#[test]
fn it_isnt_offered_without_a_photo_nor_on_another_branch() {
    let p = Place::new();
    p.turn("1", || p.write("a.txt", "two\n"));
    assert_eq!(p.plan(&["1", "unseen"]).cant, Some("noPhoto"));
    p.git(&["switch", "-q", "-c", "other"]);
    assert_eq!(p.plan(&["1"]).cant, Some("otherBranch"));
    p.git(&["switch", "-q", "main"]);
    assert_eq!(p.plan(&["1"]).cant, None);
    p.turn("2", || p.git(&["switch", "-q", "other"]));
    p.git(&["switch", "-q", "main"]);
    assert_eq!(p.plan(&["2"]).cant, Some("otherBranch"));
}

struct Chats(Place, Runs, Files);
impl Chats {
    fn new(env: &'static [(&str, &str)]) -> Chats {
        let place = Place::new();
        let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let launch = Launch {
            program: "node".into(),
            args: vec![here.join("tests/fake-agent.mjs").into()],
            cwd: here,
            dialect: Dialect::Claude,
            lets: None,
            clears: None,
            serves: None,
            calls: None,
            check: Box::new(move |_, _| {
                Ok(Ready {
                    cant: None,
                    program: None,
                    args: vec![],
                    account: "me".into(),
                    way: None,
                    env: env.iter().map(|(k, v)| (k.into(), v.into())).collect(),
                })
            }),
        };
        let history = History::new(place.0.join("chats"));
        let runs = Runs::new(launch, Duration::from_millis(400), history);
        runs.photograph(place.1.clone());
        runs.move_to("a", place.at());
        let files = Files::new(place.0.join("pasted"));
        Chats(place, runs, files)
    }
    fn say(&self, chat: &str, turn: &str, text: &str) -> String {
        let (tx, rx) = channel();
        let key = Key {
            thread_id: chat.into(),
            run_id: turn.into(),
            project_id: "local".into(),
        };
        let message = Message {
            text: text.into(),
            ..Message::default()
        };
        let sink = move |u| drop(tx.send(u));
        self.1.start("main", key, message, sink).unwrap();
        let mut said = String::new();
        loop {
            match rx.recv_timeout(Duration::from_secs(20)).unwrap().event {
                Event::Delta { text } => said += &text,
                Event::End { .. } => return said,
                _ => {}
            }
        }
    }
    fn back(&self, turn: &str, new: &str) -> bool {
        let earlier = self.1.history().before("claude", "a", turn).unwrap();
        let forks = earlier.as_ref().is_some_and(|e| e.fork.is_some());
        self.1.go_on_from(new, &self.1, "a", earlier).unwrap();
        let kept = self
            .2
            .write(new, "conversation.md", b"what was said")
            .unwrap();
        self.1.spare(new, self.2.find(&[kept.id]).unwrap());
        forks
    }
    fn began(&self, chat: &str, turn: &str) -> serde_json::Value {
        serde_json::from_str(&self.say(chat, turn, "began")).unwrap()
    }
}

#[test]
fn it_goes_on_from_a_copy_until_that_message() {
    let c = Chats::new(&[("FAKE_CURSORS", "1")]);
    for turn in ["1", "2", "3"] {
        c.say("a", turn, "pid");
    }
    assert!(c.back("3", "b"));
    let began = c.began("b", "1");
    let forked = &began["forked"];
    assert_eq!(
        (&forked["sessionId"], &forked["cursorId"]),
        (&"s1".into(), &"after:s1-2".into())
    );
    assert_eq!(forked["cwd"], c.0.at().to_string_lossy().as_ref());
    assert_eq!(began["files"], serde_json::json!([]));
    // It is painted under what was said until then, and only that.
    let parts = handover::chain(|_, id| c.1.told(id), c.1.earlier_of("b"));
    let ids: Vec<_> = parts[0].turns.iter().map(|t| &*t.id).collect();
    assert_eq!((ids, parts[0].back), (vec!["1", "2"], true));
    // The next message is of the copy, and the first one is as it was.
    assert_eq!(c.began("b", "2")["forked"], *forked);
    assert_eq!(c.1.told("a").unwrap().0.len(), 3);
    // From there too.
    let again = c.1.history().before("claude", "b", "1").unwrap().unwrap();
    assert_eq!(again.until, "2");
    let later = c.1.history().before("claude", "b", "2").unwrap().unwrap();
    assert_eq!(later.fork.unwrap().session, "s1-copy");
}

#[test]
fn before_the_first_message_there_is_nothing() {
    let c = Chats::new(&[("FAKE_CURSORS", "1")]);
    c.say("a", "1", "pid");
    assert!(!c.back("1", "b"));
    let began = c.began("b", "1");
    assert_eq!(
        (&began["forked"], began["files"].as_array().unwrap().len()),
        (&serde_json::Value::Null, 0)
    );
    assert_eq!(c.1.folders("b").folder, c.0.at());
    assert!(c.1.history().before("claude", "a", "no").is_none());
}

#[test]
fn an_agent_that_says_no_marks_isnt_asked_for_a_copy() {
    let c = Chats::new(&[]);
    c.say("a", "1", "pid");
    c.say("a", "2", "pid");
    assert!(!c.back("2", "b"));
    assert_eq!(c.began("b", "1")["forked"], serde_json::Value::Null);
}

#[test]
fn a_copy_that_cant_be_made_reads_what_was_said() {
    let c = Chats::new(&[("FAKE_CURSORS", "1"), ("FAKE_NO_FORK", "1")]);
    c.say("a", "1", "pid");
    c.say("a", "2", "pid");
    assert!(c.back("2", "b"));
    let began = c.began("b", "1");
    assert_eq!(began["forked"], serde_json::Value::Null);
    let files = began["files"].as_array().unwrap();
    assert!(files.len() == 1 && files[0].as_str().unwrap().ends_with("conversation.md"));
    let kept = &c.1.told("b").unwrap().0[0];
    assert_eq!(kept.files.len(), 1);
}

#[test]
fn the_files_of_a_conversation_go_back_unless_it_works() {
    let c = Chats::new(&[]);
    c.say("a", "1", "pid");
    c.say("a", "2", "a command writes");
    let plan = c.1.plan_return("a", "2");
    assert_eq!(plan.cant, None);
    let files: Vec<_> = plan.files.into_iter().map(|f| f.path).collect();
    assert!(!files.is_empty());
    fs::write(c.0.at().join(".git/MERGE_HEAD"), "x").unwrap();
    assert_eq!(c.1.plan_return("a", "2").cant, Some("merging"));
    fs::remove_file(c.0.at().join(".git/MERGE_HEAD")).unwrap();
    let returned = c.1.return_files("a", "2", "b", &files).unwrap();
    assert_eq!((returned.done.len(), returned.left.len()), (files.len(), 0));
    assert!(c.1.undo_return("b").unwrap().left.is_empty());
    assert_eq!(c.1.plan_return("a", "never").cant, Some("stale"));
    // Another one at work there.
    c.1.move_to("w", c.0.at());
    let key = Key {
        thread_id: "w".into(),
        run_id: "1".into(),
        project_id: "local".into(),
    };
    let (tx, rx) = channel();
    let message = Message {
        text: "hang".into(),
        ..Message::default()
    };
    let sink = move |u| drop(tx.send(u));
    c.1.start("main", key.clone(), message, sink).unwrap();
    rx.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(c.1.plan_return("a", "2").cant, Some("busy"));
    c.1.cancel("main", &key);
    while !matches!(
        rx.recv_timeout(Duration::from_secs(20)).unwrap().event,
        Event::End { .. }
    ) {}
}
