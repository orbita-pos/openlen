use len_desktop::{
    acp::{Launch, Ready},
    dialect::Dialect,
    history::{Edit, History, Turn},
    runs::{Event, Key, Message, Runs},
    snapshots::{Changes, Snapshots, Why, BIG},
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::channel,
        Arc,
    },
    time::Duration,
};

struct Place(PathBuf, Snapshots);
impl Place {
    fn bare() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-snap-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("repo")).unwrap();
        let kept = Snapshots::new(dir.join("kept"));
        Place(dir, kept)
    }
    fn new() -> Place {
        let place = Place::bare();
        place.git(&["init", "-q", "-b", "main"]);
        for (key, value) in [("user.name", "Test"), ("user.email", "t@example.com")] {
            place.git(&["config", key, value]);
        }
        place.git(&["config", "core.autocrlf", "false"]);
        place.write("a.txt", "one\ntwo\nthree\n");
        place.write(".gitignore", "big/\n");
        place.save();
        place
    }
    fn at(&self) -> PathBuf {
        self.0.join("repo")
    }
    fn git(&self, args: &[&str]) {
        let done = Command::new("git")
            .arg("-C")
            .arg(self.at())
            .args(args)
            .output();
        let done = done.unwrap();
        assert!(
            done.status.success(),
            "{args:?} {}",
            String::from_utf8_lossy(&done.stderr)
        );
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
    fn turn(&self, id: &str, work: impl FnOnce()) {
        assert!(self.1.begin("chat", id, &self.at()));
        work();
        self.1.closing("chat");
        self.1.finish("chat");
    }
    fn changes(&self, turns: &[&str]) -> Changes {
        let turns: Vec<_> = turns.iter().map(|t| ("chat".to_owned(), turn(t))).collect();
        self.1.changes(&turns)
    }
    /// The name of each file, how it was and how it is.
    fn whole(&self, turns: &[&str]) -> Vec<(String, Option<String>, String)> {
        let all = self.changes(turns).whole.into_iter();
        let name = |e: &Edit| {
            let path = Path::new(&e.path).strip_prefix(self.at()).unwrap();
            path.to_string_lossy().replace('\\', "/")
        };
        all.map(|s| (name(&s.edit), s.edit.old, s.edit.new))
            .collect()
    }
    fn why(&self, turns: &[&str]) -> Vec<Option<Why>> {
        self.changes(turns).whole.iter().map(|s| s.why).collect()
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn turn(id: &str) -> Turn {
    Turn {
        id: id.into(),
        ended: Some(1),
        ..Turn::default()
    }
}
fn place(name: &str, old: Option<&str>, new: &str) -> (String, Option<String>, String) {
    (name.into(), old.map(Into::into), new.into())
}
/// Every file of a folder, with what it holds.
fn all(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut found = vec![];
    for f in fs::read_dir(dir).unwrap().flatten() {
        match f.path() {
            p if p.is_dir() => found.extend(all(&p)),
            p => found.push((p.clone(), fs::read(p).unwrap())),
        }
    }
    found.sort();
    found
}
fn copied(place: &Place) -> usize {
    fs::read_dir(place.0.join("kept/files")).map_or(0, Iterator::count)
}

#[test]
fn says_what_was_changed_made_and_deleted_and_leaves_git_alone() {
    let p = Place::new();
    p.write("gone.txt", "bye\n");
    p.write("años/ñ 1.txt", "x\n");
    p.save();
    p.write("draft.txt", "mine\n");
    let git = all(&p.at().join(".git"));
    p.turn("1", || {
        p.write("a.txt", "one\n2\nthree\n");
        p.write("new.txt", "hi\n");
        p.write("draft.txt", "yours\n");
        p.write("años/ñ 1.txt", "y\n");
        p.write("big/out.txt", "ignored");
        fs::remove_file(p.at().join("gone.txt")).unwrap();
    });
    assert_eq!(
        p.whole(&["1"]),
        [
            place("a.txt", Some("one\ntwo\nthree\n"), "one\n2\nthree\n"),
            place("años/ñ 1.txt", Some("x\n"), "y\n"),
            place("draft.txt", Some("mine\n"), "yours\n"),
            place("gone.txt", Some("bye\n"), ""),
            place("new.txt", None, "hi\n"),
        ]
    );
    let gone = p
        .changes(&["1"])
        .whole
        .iter()
        .map(|s| s.gone)
        .collect::<Vec<_>>();
    assert_eq!(gone, [false, false, false, true, false]);
    assert!(!p.changes(&["1"]).partial);
    assert!(git == all(&p.at().join(".git")));
}

#[test]
fn a_commit_in_the_middle_hides_nothing() {
    let p = Place::new();
    p.write("draft.txt", "mine\n");
    p.turn("1", || {
        p.write("a.txt", "1\n");
        p.write("new.txt", "hi\n");
        p.save();
    });
    let expected = [
        place("a.txt", Some("one\ntwo\nthree\n"), "1\n"),
        place("new.txt", None, "hi\n"),
    ];
    assert_eq!(p.whole(&["1"]), expected);
}

#[test]
fn what_the_person_does_between_two_messages_is_theirs() {
    let p = Place::new();
    p.turn("1", || p.write("a.txt", "agent 1\n"));
    p.turn("2", || p.write("a.txt", "agent 2\n"));
    let one = [place("a.txt", Some("one\ntwo\nthree\n"), "agent 2\n")];
    assert_eq!(p.whole(&["1", "2"]), one);
    p.write("a.txt", "person\n");
    p.write("b.txt", "person\n");
    p.turn("3", || p.write("a.txt", "agent 3\n"));
    let two = [
        one[0].clone(),
        place("a.txt", Some("person\n"), "agent 3\n"),
    ];
    assert_eq!(p.whole(&["1", "2", "3"]), two);
    assert_eq!(p.changes(&["1", "2", "3"]).last.len(), 1);
    // Left as it was: nothing to show.
    let was = "agent 3\n";
    p.turn("4", || p.write("a.txt", "x\n"));
    p.turn("5", || p.write("a.txt", was));
    assert_eq!(p.whole(&["4", "5"]), []);
}

#[test]
fn only_the_line_that_changed_with_windows_ends() {
    let p = Place::new();
    p.git(&["config", "core.autocrlf", "true"]);
    p.write("w.txt", "one\r\ntwo\r\n");
    p.save();
    p.turn("1", || p.write("w.txt", "one\r\n2\r\n"));
    assert_eq!(
        p.whole(&["1"]),
        [place("w.txt", Some("one\ntwo\n"), "one\n2\n")]
    );
    // What is kept is what there was, byte by byte.
    let moved = p.1.of("chat", "1").unwrap().moved;
    assert_eq!(
        p.1.bytes(moved[0].before.as_ref().unwrap()).unwrap(),
        b"one\r\ntwo\r\n"
    );
    p.turn("2", || p.write("w.txt", "one\n2\n"));
    assert_eq!(p.why(&["2"]), [Some(Why::Ends)]);
}

#[test]
fn keys_and_big_files_only_changed() {
    let p = Place::new();
    p.write(".env", "KEY=before");
    p.write("dump.bin", vec![1; BIG as usize + 1]);
    p.write("image.png", [0, 1, 2]);
    p.turn("1", || {
        p.write(".env", "KEY=after!");
        p.write("dump.bin", vec![2; BIG as usize + 1]);
        p.write("image.png", [0, 1, 3]);
    });
    let whys = [Why::Secret, Why::Big, Why::Binary].map(Some);
    assert_eq!(p.why(&["1"]), whys);
    assert!(p
        .changes(&["1"])
        .whole
        .iter()
        .all(|s| s.edit.long && s.edit.new.is_empty()));
    let kept = all(&p.0.join("kept"));
    assert!(!kept.iter().any(|(_, b)| b.windows(4).any(|w| w == b"KEY=")));
}

#[test]
fn nothing_the_repository_brings_is_run() {
    let p = Place::new();
    p.write(".gitattributes", "*.f filter=bad\n");
    p.write("x.f", "x\n");
    p.save();
    let ran = p.0.join("ran").to_string_lossy().replace('\\', "/");
    p.git(&[
        "config",
        "filter.bad.clean",
        &format!("touch '{ran}' && cat"),
    ]);
    p.git(&["config", "filter.bad.required", "true"]);
    p.git(&["config", "core.fsmonitor", &format!("touch '{ran}'")]);
    p.turn("1", || p.write("x.f", "y\n"));
    assert_eq!(p.whole(&["1"]), [place("x.f", Some("x\n"), "y\n")]);
    assert!(!p.0.join("ran").exists());
}

#[cfg(windows)]
#[test]
fn a_folder_that_leads_out_is_not_read() {
    let p = Place::new();
    let out = p.0.join("outside");
    fs::create_dir_all(&out).unwrap();
    fs::write(out.join("theirs.txt"), "private").unwrap();
    let done = Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .args([p.at().join("way"), out.clone()])
        .output();
    assert!(done.unwrap().status.success());
    p.turn("1", || {
        fs::write(out.join("theirs.txt"), "changed").unwrap()
    });
    assert_eq!(p.whole(&["1"]), []);
    assert!(!all(&p.0.join("kept")).iter().any(|(_, b)| b == b"private"));
    fs::remove_dir(p.at().join("way")).unwrap();
}

#[test]
fn from_a_folder_of_the_repository_and_in_a_merge() {
    let p = Place::new();
    p.write("sub/b.txt", "b\n");
    p.save();
    p.git(&["switch", "-q", "-c", "other"]);
    p.write("sub/b.txt", "theirs\n");
    p.save();
    p.git(&["switch", "-q", "main"]);
    p.write("sub/b.txt", "ours\n");
    p.save();
    let merge = Command::new("git")
        .arg("-C")
        .arg(p.at())
        .args(["merge", "-q", "other"])
        .output();
    assert!(!merge.unwrap().status.success());
    let sub = p.at().join("sub");
    assert!(p.1.begin("chat", "1", &sub));
    p.write("sub/b.txt", "both\n");
    p.write("a.txt", "outside of it\n");
    p.1.finish("chat");
    let all = p.whole(&["1"]);
    assert_eq!(
        (all.len(), &*all[0].0, &*all[0].2),
        (1, "sub/b.txt", "both\n")
    );
    assert!(all[0].1.as_ref().unwrap().contains("<<<<<<<"));
}

#[test]
fn without_git_or_after_a_crash_what_the_agent_said_stays() {
    let p = Place::bare();
    assert!(!p.1.begin("chat", "1", &p.at()));
    p.1.finish("chat");
    let edit = Edit {
        path: "C:/w/a.txt".into(),
        line: Some(3),
        old: Some("x".into()),
        new: "y".into(),
        long: false,
        secret: false,
    };
    let mut told = turn("1");
    assert!(!p.1.changes(&[("chat".into(), told.clone())]).partial);
    told.tools = vec![len_desktop::history::Step {
        id: "s".into(),
        label: "Edit".into(),
        state: "done".into(),
        output: None,
        ..Default::default()
    }];
    told.changes = vec![len_desktop::history::Change {
        id: "s".into(),
        edits: vec![edit.clone()],
    }];
    let seen = p.1.changes(&[("chat".into(), told)]);
    assert!(seen.partial);
    assert_eq!(seen.whole[0].edit, edit);

    let p = Place::new();
    assert!(p.1.begin("chat", "1", &p.at()));
    let again = Snapshots::new(p.0.join("kept"));
    assert!(again.of("chat", "1").is_none());
    assert!(!p.1.begin("../chat", "1", &p.at()) && p.1.of("..", "1").is_none());
}

#[test]
fn a_restart_keeps_it_and_the_conversation_takes_it_away() {
    let p = Place::new();
    p.write("draft.txt", "mine\n");
    p.turn("1", || p.write("draft.txt", "yours\n"));
    let again = Snapshots::new(p.0.join("kept"));
    assert_eq!(again.of("chat", "1").unwrap().moved.len(), 1);
    assert!(copied(&p) > 0);
    again.tidy(|t| t == "chat");
    assert_eq!(again.of("chat", "1").unwrap().moved.len(), 1);
    again.forget("chat");
    assert_eq!((copied(&p), again.of("chat", "1").is_none()), (0, true));
}

#[test]
fn the_oldest_go_when_there_is_no_room() {
    let p = Place::new();
    let few = Snapshots::holding(p.0.join("few"), 1000);
    for n in 0..12 {
        let id = n.to_string();
        assert!(few.begin("chat", &id, &p.at()), "{n}");
        p.write("a.txt", format!("{n}").repeat(100));
        few.finish("chat");
    }
    assert!(few.of("chat", "0").is_none() && few.of("chat", "11").is_some());
    let size: u64 = all(&p.0.join("few/files"))
        .iter()
        .map(|(_, b)| b.len() as u64)
        .sum();
    assert!(size <= 1000);
    // It doesn't fit at all: the turn goes on without.
    p.write("a.txt", "z".repeat(5000));
    assert!(!few.begin("chat", "x", &p.at()));
}

#[test]
fn who_reviews_also_gets_what_a_command_changed() {
    let p = Place::new();
    p.turn("1", || {
        p.write("a.txt", "one\n2\nthree\n");
        p.write("b.txt", "b\n");
    });
    let mut told = turn("1");
    let path = p.at().join("b.txt").to_string_lossy().to_uppercase();
    let edit = Edit {
        path,
        line: None,
        old: None,
        new: "b\n".into(),
        long: false,
        secret: false,
    };
    told.changes = vec![len_desktop::history::Change {
        id: "s".into(),
        edits: vec![edit],
    }];
    p.1.complete("chat", &mut told);
    let last = &told.changes[1].edits;
    assert_eq!(last.len(), 1);
    let close = (last[0].line, last[0].old.as_deref(), &*last[0].new);
    assert_eq!(close, (Some(2), Some("two"), "2"));
}

#[test]
fn a_turn_that_ends_any_way_leaves_what_it_changed() {
    let p = Place::new();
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
    };
    let grace = Duration::from_millis(400);
    let runs = Runs::new(launch, grace, History::new(p.0.join("threads")));
    let kept = Arc::new(Snapshots::new(p.0.join("runs")));
    runs.photograph(kept.clone());
    runs.move_to("chat", p.at());
    let told = |id: &str, text: &str| {
        let (tx, rx) = channel();
        let key = Key {
            thread_id: "chat".into(),
            run_id: id.into(),
            project_id: "local".into(),
        };
        let message = Message {
            text: text.into(),
            ..Message::default()
        };
        runs.start("main", key.clone(), message, move |u| {
            drop(tx.send(u.event))
        })
        .unwrap();
        loop {
            match rx.recv_timeout(Duration::from_secs(30)).unwrap() {
                Event::Delta { .. } => runs.cancel("main", &key),
                Event::End { reason, .. } => break reason,
                _ => {}
            }
        }
    };
    let ends = [
        ("1", "a command writes", "ok"),
        ("2", "a command writes and waits", "cancelled"),
        ("3", "a command writes and it dies", "failed"),
    ];
    for (id, text, reason) in ends {
        p.write("made.txt", "person\n");
        assert_eq!(told(id, text), reason);
        // Asked at once, as the window does.
        let moved = kept.of("chat", id).unwrap().moved;
        assert_eq!((moved.len(), &*moved[0].path), (1, "made.txt"), "{id}");
        let bytes = |s: &Option<_>| kept.bytes(s.as_ref().unwrap()).unwrap();
        assert_eq!(bytes(&moved[0].before), b"person\n");
        assert_eq!(bytes(&moved[0].after), format!("{id}\n").into_bytes());
    }
    let turns = runs.told("chat").unwrap().0;
    let turns: Vec<_> = turns.into_iter().map(|t| ("chat".to_owned(), t)).collect();
    let seen = kept.changes(&turns);
    assert_eq!(
        (seen.whole.len(), seen.last.len(), seen.partial),
        (3, 1, false)
    );
}

#[test]
fn many_pictures_are_not_copied_but_what_is_written_is() {
    let p = Place::new();
    let few = Snapshots::holding(p.0.join("few"), 10_000);
    for n in 0..5 {
        p.write(&format!("{n}.JPG"), [n; 400]);
    }
    p.write("long.txt", "w".repeat(2000));
    for id in ["1", "2"] {
        assert!(few.begin("chat", id, &p.at()));
        for n in 0..5 {
            p.write(&format!("{n}.JPG"), [id.as_bytes()[0]; 401]);
        }
        p.write("long.txt", id);
        few.finish("chat");
        let turns = [("chat".to_owned(), turn(id))];
        let seen = few.changes(&turns).last;
        let media = seen.iter().filter(|s| s.why == Some(Why::Binary)).count();
        assert_eq!((seen.len(), media), (6, 5));
        assert!(seen.iter().any(|s| s.why.is_none() && s.edit.new == id));
    }
    let pictures = all(&p.0.join("few/files"));
    let pictures: usize = pictures
        .iter()
        .map(|(_, b)| b.len())
        .filter(|n| *n > 1 && *n < 2000)
        .sum();
    assert!(pictures <= 2 * 1000, "{pictures}");
}
