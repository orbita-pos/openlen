use len_desktop::{
    acp::{Launch, Ready},
    dialect::Dialect,
    history::History,
    runs::{Event, Key, Message, Outside, Runs},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::channel,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-bring-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        for name in ["own/inside", "work"] {
            fs::create_dir_all(dir.join(name)).unwrap();
        }
        Place(dir)
    }
    fn runs(&self, has: &Value, env: &[(&str, &str)]) -> Runs {
        let mut all = vec![("FAKE_OUTSIDE".to_owned(), has.to_string())];
        all.extend(env.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())));
        let launch = Launch {
            program: "node".into(),
            args: vec![Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fake-agent.mjs")
                .into()],
            cwd: self.0.join("own"),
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
                    env: all.iter().map(|(k, v)| (k.into(), v.into())).collect(),
                })
            }),
        };
        let history = History::new(self.0.join("threads"));
        Runs::new(launch, Duration::from_millis(300), history)
    }
    fn chat(&self, name: &str, folder: &str, days: u64) -> Value {
        let folder = self.0.join(folder);
        json!({"sessionId": name, "cwd": folder, "title": format!("About {name}"), "updatedAt": ago(days)})
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// That many days ago, as the agents write it.
fn ago(days: u64) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let day = i64::try_from(now.as_secs() / 86400 - days).unwrap() + 719_468;
    let (era, of) = (day / 146_097, day % 146_097);
    let year = (of - of / 1460 + of / 36524 - of / 146_096) / 365;
    let left = of - (365 * year + year / 4 - year / 100);
    let month = (5 * left + 2) / 153;
    let date = left - (153 * month + 2) / 5 + 1;
    let (month, more) = if month < 10 {
        (month + 3, 0)
    } else {
        (month - 9, 1)
    };
    format!(
        "{:04}-{month:02}-{date:02}T00:00:00.000Z",
        era * 400 + year + more
    )
}

fn names(found: &[Outside]) -> Vec<&str> {
    found.iter().map(|o| o.session.as_str()).collect()
}

fn asks(runs: &Runs, id: &str, text: &str) -> String {
    let key = Key {
        thread_id: id.into(),
        run_id: format!("run-{text}"),
        project_id: "local".into(),
    };
    let (tx, rx) = channel();
    let message = Message {
        text: text.into(),
        ..Message::default()
    };
    runs.start("main", key, message, move |u| drop(tx.send(u.event)))
        .unwrap();
    let mut said = String::new();
    loop {
        match rx.recv_timeout(Duration::from_secs(20)).expect("an end") {
            Event::Delta { text } => said += &text,
            Event::End { reason, code, .. } => {
                assert_eq!((reason, code), ("ok", None));
                return said;
            }
            _ => {}
        }
    }
}

#[test]
fn those_of_the_last_days_out_of_this_app_the_latest_first() {
    let place = Place::new();
    let mut nowhere = place.chat("relative", "work", 1);
    nowhere["cwd"] = json!("work");
    let has = json!([
        place.chat("new", "work", 1),
        place.chat("own", "own/inside", 2),
        nowhere,
        place.chat("gone", "deleted", 3),
        place.chat("month", "work", 29),
        place.chat("old", "work", 40),
        place.chat("older", "work", 41),
    ]);
    let runs = place.runs(&has, &[]);
    let found = runs.outside().unwrap();
    assert_eq!(names(&found), ["new", "gone", "month"]);
    assert_eq!(found[0].title, "About new");
    assert_eq!(found[0].folder, place.0.join("work"));
    let gone: Vec<_> = found.iter().map(|o| o.gone).collect();
    assert_eq!(gone, [false, true, false]);
    // Listing keeps nothing.
    assert!(runs.list().is_empty());
}

#[test]
fn one_comes_whole_and_goes_on_in_its_copy() {
    let place = Place::new();
    let runs = place.runs(&json!([place.chat("s1", "work", 2)]), &[]);
    let when = runs.outside().unwrap()[0].updated;
    assert_eq!(runs.bring_chat("s1", "here"), Ok(()));
    let list = runs.list();
    assert_eq!(
        (list.len(), &*list[0].title, list[0].active),
        (1, "About s1", when)
    );
    assert_eq!(list[0].folder, Some(place.0.join("work")));
    let turns = runs.history().read("me", "here").unwrap();
    let said: Vec<_> = turns.iter().map(|t| (&*t.text, &*t.answer)).collect();
    let first = "I look at it.\n\nDone.";
    assert_eq!(said, [("Make a list", first), ("Add milk", "Added.")]);
    let steps: Vec<_> = turns[0]
        .tools
        .iter()
        .map(|t| (&*t.label, &*t.state))
        .collect();
    assert_eq!(steps, [("Write list.md", "done"), ("Run it", "failed")]);
    let edit = &turns[0].changes[0].edits[0];
    assert_eq!((&*edit.path, &*edit.new), ("C:/w/list.md", "- bread\n"));
    assert!(turns.iter().all(|t| t.end.as_ref().unwrap().reason == "ok"));
    let marks: Vec<_> = turns.iter().map(|t| t.mark.clone().unwrap()).collect();
    assert_eq!(
        (&*marks[0].cursor, &*marks[1].cursor),
        ("before:u2", "after:a3")
    );
    let copy = runs.history().session("me", "here").unwrap().unwrap();
    assert!(copy != "s1" && marks.iter().all(|m| m.session == copy));
    // Its next message goes to the copy, in its folder: the other one isn't opened again.
    let seen: Value = serde_json::from_str(&asks(&runs, "here", "seen")).unwrap();
    let seen = seen["seen"].to_string();
    assert!(
        seen.contains("session/resume") && !seen.contains("session/fork"),
        "{seen}"
    );
    let at: Value = serde_json::from_str(&asks(&runs, "here", "place")).unwrap();
    assert_eq!(at["cwd"], json!(place.0.join("work")));
    // The list says so, and it can come again.
    assert!(runs.outside().unwrap()[0].brought);
    assert_eq!(runs.bring_chat("s1", "again"), Ok(()));
    assert_eq!(runs.list().len(), 2);
}

#[test]
fn only_one_that_was_listed_and_only_to_a_new_chat() {
    let place = Place::new();
    let has = json!([
        place.chat("s1", "work", 1),
        place.chat("gone", "deleted", 1)
    ]);
    let runs = place.runs(&has, &[]);
    assert_eq!(runs.bring_chat("s1", "here"), Err("stale"));
    runs.outside().unwrap();
    assert_eq!(runs.bring_chat("other", "here"), Err("stale"));
    assert_eq!(runs.bring_chat("gone", "here"), Err("folderGone"));
    assert_eq!(runs.bring_chat("s1", "../here"), Err("stale"));
    assert_eq!(runs.bring_chat("s1", "here"), Ok(()));
    assert_eq!(runs.bring_chat("s1", "here"), Err("stale"));
}

#[test]
fn one_that_cant_be_told_leaves_nothing() {
    for why in ["FAKE_NO_FORK", "FAKE_NO_LOAD", "FAKE_EMPTY"] {
        let place = Place::new();
        let gone = place.0.join("gone");
        let has = json!([place.chat("s1", "work", 1)]);
        let runs = place.runs(
            &has,
            &[(why, "1"), ("FAKE_DELETED", gone.to_str().unwrap())],
        );
        runs.outside().unwrap();
        assert_eq!(runs.bring_chat("s1", "here"), Err("bringFailed"), "{why}");
        assert!(runs.list().is_empty());
        // The copy goes too, and never the one they had.
        let deleted = fs::read_to_string(&gone).ok();
        assert_eq!(deleted.is_some(), why != "FAKE_NO_FORK", "{why}");
        assert!(deleted.is_none_or(|d| d != "s1"));
    }
}

#[test]
fn an_agent_that_cant_says_so() {
    let place = Place::new();
    let runs = place.runs(&json!([]), &[("FAKE_OUTSIDE", "")]);
    assert_eq!(runs.outside(), Err("bringFailed"));
}
