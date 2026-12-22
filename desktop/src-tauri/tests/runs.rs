use len_desktop::{
    acp::{Check, Launch, Ready},
    history::History,
    models::Pick,
    runs::{Event, Key, Runs, Update},
};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{channel, Receiver},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

fn launch(env: &[(&str, &str)]) -> Launch {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    Launch {
        program: "node".into(),
        args: vec![here.join("tests/fake-agent.mjs").into()],
        cwd: here,
        check: ready("me", env),
    }
}
fn ready(account: &'static str, env: &[(&str, &str)]) -> Check {
    let env: Vec<_> = env.iter().map(|(k, v)| (k.into(), v.into())).collect();
    Box::new(move || {
        Ok(Ready {
            account: account.into(),
            way: None,
            env: env.clone(),
        })
    })
}
/// A folder of its own for each test, gone with it.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Folder {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-runs-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Folder(dir)
    }
    fn history(&self) -> History {
        History::new(self.0.clone())
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
struct Test {
    runs: Runs,
    folder: Folder,
}
impl std::ops::Deref for Test {
    type Target = Runs;
    fn deref(&self) -> &Runs {
        &self.runs
    }
}
fn with(launch: Launch, grace: Duration) -> Test {
    let folder = Folder::new();
    Test {
        runs: Runs::new(launch, grace, folder.history()),
        folder,
    }
}
fn runs(env: &[(&str, &str)]) -> Test {
    with(launch(env), Duration::from_millis(400))
}
fn key(thread: &str, run: &str) -> Key {
    Key {
        thread_id: thread.into(),
        run_id: run.into(),
        project_id: "local".into(),
    }
}
struct Turn(Key, Receiver<Update>, Vec<Update>);
impl Turn {
    fn start(runs: &Runs, thread: &str, run: &str, text: &str) -> Turn {
        Turn::with(runs, thread, run, text, Pick::default())
    }
    fn with(runs: &Runs, thread: &str, run: &str, text: &str, choice: Pick) -> Turn {
        let (tx, rx) = channel();
        let key = key(thread, run);
        runs.start("main", key.clone(), text.into(), choice, move |u| {
            let _ = tx.send(u);
        })
        .unwrap();
        Turn(key, rx, vec![])
    }
    fn until(&mut self, done: impl Fn(&Event) -> bool) -> Event {
        let limit = Instant::now() + Duration::from_secs(20);
        loop {
            let left = limit.saturating_duration_since(Instant::now());
            let u = self.1.recv_timeout(left).expect("the event never came");
            self.2.push(u.clone());
            if done(&u.event) {
                return u.event;
            }
        }
    }
    fn end(&mut self) -> (String, Option<String>) {
        let e = self.until(|e| matches!(e, Event::End { .. }));
        // Nothing may follow the end, and the sequence has no holes.
        assert!(self.1.recv_timeout(Duration::from_millis(150)).is_err());
        for (i, u) in self.2.iter().enumerate() {
            assert_eq!((u.seq, &u.key), (i as u64, &self.0));
        }
        match e {
            Event::End { reason, code, .. } => (reason.into(), code.map(Into::into)),
            _ => unreachable!(),
        }
    }
    fn permission(&mut self) -> String {
        match self.until(|e| matches!(e, Event::Permission { .. })) {
            Event::Permission { id, options, .. } => {
                assert_eq!(options.len(), 2);
                id
            }
            _ => unreachable!(),
        }
    }
    fn text(&self) -> String {
        self.2
            .iter()
            .filter_map(|u| match &u.event {
                Event::Delta { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }
}
fn ended(reason: &str, code: Option<&str>) -> (String, Option<String>) {
    (reason.into(), code.map(Into::into))
}
fn alive(pid: &str) -> bool {
    let out = std::process::Command::new("tasklist")
        .args(["/NH", "/FI", &format!("PID eq {pid}")])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).contains(pid)
}

#[test]
fn first_event_before_ready() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "hello");
    assert_eq!(t.end(), ended("ok", None));
    // Its own words once, a gap where the tool was, and nobody else's.
    assert_eq!(t.text(), "Hello\n\nbye");
    let tools: Vec<_> =
        t.2.iter()
            .filter_map(|u| match &u.event {
                Event::Tool { id, label, state } => Some((id.as_str(), label.as_str(), *state)),
                _ => None,
            })
            .collect();
    assert_eq!(
        tools,
        [
            ("t1", "Read", "running"),
            ("t1", "Read a.txt", "running"),
            ("t1", "Read a.txt", "done")
        ]
    );
}

#[test]
fn asks_before_acting_and_keeps_the_session() {
    let runs = runs(&[]);
    Turn::start(&runs, "a", "1", "hello").end();
    let mut t = Turn::start(&runs, "a", "2", "seen");
    t.end();
    assert!(t.text().contains(r#""mode":"default""#), "{}", t.text());
    assert_eq!(t.text().matches("session/new").count(), 1);
}

#[test]
fn cancel_during_start() {
    let runs = runs(&[("FAKE_SLOW", "700")]);
    let mut t = Turn::start(&runs, "a", "1", "hello");
    std::thread::sleep(Duration::from_millis(100));
    let asked = Instant::now();
    runs.cancel("main", &t.0);
    runs.cancel("main", &t.0);
    assert_eq!(t.end(), ended("cancelled", None));
    assert!(asked.elapsed() < Duration::from_millis(500));
    // The cancelled words never reached the agent.
    let mut t = Turn::start(&runs, "a", "2", "seen");
    t.end();
    assert_eq!(t.text().matches("session/prompt").count(), 1);
}

#[test]
fn cancel_ignores_what_comes_late() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "hang");
    t.until(|e| matches!(e, Event::Delta { .. }));
    runs.cancel("main", &t.0);
    assert_eq!(t.end(), ended("cancelled", None));
    let mut t = Turn::start(&runs, "a", "2", "hello");
    assert_eq!(t.end(), ended("ok", None));
    assert_eq!(t.text(), "Hello\n\nbye");
}

#[test]
fn an_agent_that_ignores_the_stop_is_closed_and_comes_back() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "deaf");
    t.until(|e| matches!(e, Event::Delta { .. }));
    runs.cancel("main", &t.0);
    assert_eq!(t.end(), ended("cancelled", None));
    // The conversation goes on in a new process, resumed, never started over.
    let mut t = Turn::start(&runs, "a", "2", "seen");
    t.end();
    assert!(t.text().contains("session/resume"));
    assert!(!t.text().contains("session/new"));
}

#[test]
fn permission_wrong_thread() {
    let runs = runs(&[]);
    let mut a = Turn::start(&runs, "a", "1", "ask");
    let mut b = Turn::start(&runs, "b", "1", "ask");
    let (pa, _pb) = (a.permission(), b.permission());
    assert!(runs.decide("main", &key("c", "1"), &pa, "once").is_err());
    assert!(runs.decide("main", &key("a", "2"), &pa, "once").is_err());
    assert!(runs.decide("other", &a.0, &pa, "once").is_err());
    assert!(runs.decide("main", &a.0, "p404", "once").is_err());
    assert!(runs.decide("main", &a.0, &pa, "always").is_err());
    // None of those used it up; the right one does, once.
    runs.decide("main", &a.0, &pa, "no").unwrap();
    assert!(runs.decide("main", &a.0, &pa, "once").is_err());
    assert_eq!(a.end(), ended("ok", None));
    assert_eq!(a.text(), "may I? no");
    runs.cancel("main", &b.0);
    assert_eq!(b.end(), ended("cancelled", None));
}

#[test]
fn another_window_cannot_stop_it() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "ask");
    let id = t.permission();
    runs.cancel("other", &t.0);
    runs.decide("main", &t.0, &id, "once").unwrap();
    assert_eq!(t.end(), ended("ok", None));
}

#[test]
fn a_withdrawn_permission_closes() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "withdraw");
    let id = t.permission();
    t.until(|e| matches!(e, Event::Settled { id: x } if *x == id));
    assert!(runs.decide("main", &t.0, &id, "once").is_err());
    assert_eq!(t.end(), ended("ok", None));
}

#[test]
fn agent_exited() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "die");
    let id = t.permission();
    assert_eq!(t.end(), ended("failed", Some("exited")));
    assert!(runs.decide("main", &t.0, &id, "once").is_err());
    let mut t = Turn::start(&runs, "a", "2", "hello");
    assert_eq!(t.end(), ended("ok", None));
}

#[test]
fn two_parallel_threads() {
    let runs = runs(&[]);
    let mut a = Turn::start(&runs, "a", "1", "hang");
    a.until(|e| matches!(e, Event::Delta { .. }));
    let mut b = Turn::start(&runs, "b", "1", "hello");
    assert_eq!(b.end(), ended("ok", None));
    assert!(a.1.try_recv().is_err());
    let busy = runs.start(
        "main",
        key("a", "2"),
        "hello".into(),
        Pick::default(),
        |_| {},
    );
    assert!(busy.is_err());
    runs.cancel("main", &a.0);
    assert_eq!(a.end(), ended("cancelled", None));
}

#[test]
fn failures_say_why() {
    let runs = runs(&[]);
    for (text, reason, code) in [
        ("fail", "failed", "agent"),
        ("signedout", "failed", "signedOut"),
        ("refuse", "failed", "refused"),
        ("limit", "limit", "limit"),
    ] {
        let mut t = Turn::start(&runs, "a", text, text);
        assert_eq!(t.end(), ended(reason, Some(code)), "{text}");
        if text == "fail" {
            let last = t.2.last().unwrap();
            assert!(
                matches!(&last.event, Event::End { detail: Some(d), .. } if d == "Usage limit reached")
            );
        }
    }
}

#[test]
fn nothing_starts_without_a_confirmed_account() {
    let mut l = launch(&[]);
    l.program = "this-must-not-run".into();
    l.check = Box::new(|| Err("paidApart"));
    let runs = with(l, Duration::from_secs(1));
    let mut t = Turn::start(&runs, "a", "1", "hello");
    assert_eq!(t.end(), ended("failed", Some("paidApart")));
}

#[test]
fn a_missing_program_and_a_signed_out_start() {
    let mut l = launch(&[]);
    l.program = "this-does-not-exist".into();
    let missing = with(l, Duration::from_secs(1));
    let mut t = Turn::start(&missing, "a", "1", "hello");
    assert_eq!(t.end(), ended("failed", Some("notInstalled")));
    let out = runs(&[("FAKE_SIGNED_OUT", "1")]);
    let mut t = Turn::start(&out, "a", "1", "hello");
    assert_eq!(t.end(), ended("failed", Some("signedOut")));
}

#[test]
fn closing_leaves_no_process() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "child");
    t.until(|e| matches!(e, Event::Delta { .. }));
    let text = t.text();
    let pids: Vec<_> = text.split(' ').collect();
    assert!(pids.iter().all(|p| alive(p)));
    runs.shutdown();
    std::thread::sleep(Duration::from_millis(500));
    assert!(pids.iter().all(|p| !alive(p)), "{pids:?}");
    assert!(runs
        .start(
            "main",
            key("a", "2"),
            "hello".into(),
            Pick::default(),
            |_| {}
        )
        .is_err());
}

#[test]
fn a_page_that_is_gone_leaves_no_process() {
    let runs = runs(&[]);
    let mut busy = Turn::start(&runs, "a", "1", "child");
    busy.until(|e| matches!(e, Event::Delta { .. }));
    let mut idle = Turn::start(&runs, "b", "1", "pid");
    idle.end();
    let text = format!("{} {}", busy.text(), idle.text());
    runs.leave_window("other");
    std::thread::sleep(Duration::from_millis(300));
    assert!(text.split(' ').all(alive));
    runs.leave_window("main");
    assert_eq!(busy.end(), ended("cancelled", None));
    let limit = Instant::now() + Duration::from_secs(6);
    while text.split(' ').any(alive) {
        assert!(Instant::now() < limit, "still there: {text}");
        std::thread::sleep(Duration::from_millis(100));
    }
    // The app goes on: the new page starts its own.
    assert_eq!(
        Turn::start(&runs, "a", "2", "hello").end(),
        ended("ok", None)
    );
}

/// The app closed and opened again: new processes, the same folder.
fn reopened(t: &Test, account: &'static str, env: &[(&str, &str)]) -> Runs {
    let mut l = launch(env);
    l.check = ready(account, env);
    Runs::new(l, Duration::from_millis(400), t.folder.history())
}

#[test]
fn restart_replay_once() {
    let first = runs(&[]);
    Turn::start(&first, "a", "1", "hello").end();
    first.shutdown();
    let again = reopened(&first, "me", &[]);
    let list = again.history().list("me");
    assert_eq!(list.len(), 1);
    assert_eq!(
        (list[0].id.as_str(), list[0].title.as_str()),
        ("a", "hello")
    );
    let mut t = Turn::start(&again, "a", "2", "seen");
    assert_eq!(t.end(), ended("ok", None));
    // The agent goes on from its own session, and nothing of before is said twice.
    assert!(t.text().contains("session/resume") && !t.text().contains("session/new"));
    let turns = again.history().read("me", "a").unwrap();
    assert_eq!(turns.len(), 2);
    assert_eq!(turns[0].answer, "Hello\n\nbye");
    assert_eq!(turns[0].tools[0].label, "Read a.txt");
    assert_eq!(turns[0].end.as_ref().unwrap().reason, "ok");
}

#[test]
fn different_account_hidden() {
    let first = runs(&[]);
    Turn::start(&first, "a", "1", "hello").end();
    first.shutdown();
    let other = reopened(&first, "somebody else", &[]);
    assert!(other.history().list("somebody else").is_empty());
    assert!(other.history().read("somebody else", "a").is_none());
    let mut t = Turn::start(&other, "a", "2", "hello");
    assert_eq!(t.end(), ended("failed", Some("otherAccount")));
    assert_eq!(other.history().read("me", "a").unwrap().len(), 1);
}

#[test]
fn crash_mid_turn() {
    let first = runs(&[]);
    let mut t = Turn::start(&first, "a", "1", "hang");
    t.until(|e| matches!(e, Event::Delta { .. }));
    // Read as another process would, with this one still at it: what a sudden death leaves.
    let limit = Instant::now() + Duration::from_secs(5);
    let turns = loop {
        let turns = first.folder.history().read("me", "a").unwrap();
        if turns[0].answer == "half" {
            break turns;
        }
        assert!(Instant::now() < limit, "never written: {turns:?}");
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(turns[0].text, "hang");
    assert!(turns[0].end.is_none());
    let again = reopened(&first, "me", &[]);
    let mut t = Turn::start(&again, "a", "2", "seen");
    t.end();
    // Gone on with, and the cut request isn't sent again.
    assert!(t.text().contains("session/resume"));
    assert_eq!(t.text().matches("session/prompt").count(), 1);
    assert_eq!(again.history().read("me", "a").unwrap().len(), 2);
}

#[test]
fn resume_unavailable() {
    let first = runs(&[]);
    Turn::start(&first, "a", "1", "hello").end();
    first.shutdown();
    let again = reopened(&first, "me", &[("FAKE_NO_RESUME", "1")]);
    let mut t = Turn::start(&again, "a", "2", "hello");
    assert_eq!(t.end(), ended("failed", Some("resumeFailed")));
    // What was said stays readable, and the next message starts a session.
    assert_eq!(again.history().read("me", "a").unwrap().len(), 2);
    let mut t = Turn::start(&again, "a", "3", "seen");
    assert_eq!(t.end(), ended("ok", None));
    assert!(t.text().contains("session/new"));
}

#[test]
fn delete_thread() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "hang");
    t.until(|e| matches!(e, Event::Delta { .. }));
    assert!(runs.is_working("a"));
    assert_eq!(runs.delete("me", "a"), Err("busy"));
    runs.cancel("main", &t.0);
    t.end();
    assert!(!runs.is_working("a"));
    let mut p = Turn::start(&runs, "a", "2", "pid");
    p.end();
    assert_eq!(runs.delete("somebody else", "a"), Err("stale"));
    assert_eq!(runs.delete("me", "a"), Ok(()));
    assert!(runs.history().list("me").is_empty());
    let limit = Instant::now() + Duration::from_secs(6);
    while alive(&p.text()) {
        assert!(Instant::now() < limit, "its agent is still there");
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn a_name_that_is_a_path_is_refused() {
    let runs = runs(&[]);
    for bad in ["", "..", "../a", "a/b", "a\\b", "C:a", "a.json"] {
        let started = runs.start(
            "main",
            key(bad, "1"),
            "hello".into(),
            Pick::default(),
            |_| {},
        );
        assert!(started.is_err(), "{bad}");
        assert!(runs.history().read("me", bad).is_none());
    }
}

#[test]
fn claude_dies_and_its_adapter_does_not() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "lost");
    assert_eq!(t.end(), ended("failed", Some("exited")));
    let said = &runs.history().read("me", "a").unwrap()[0];
    assert_eq!(said.answer, "half");
    // The adapter's «start a new session» isn't true here: the next message goes on in the same one.
    assert!(said.end.as_ref().unwrap().detail.is_none());
    let mut t = Turn::start(&runs, "a", "2", "seen");
    assert_eq!(t.end(), ended("ok", None));
    assert!(t.text().contains("session/resume"), "{}", t.text());
}

fn states(t: &Turn) -> Vec<&'static str> {
    let of = |u: &Update| match &u.event {
        Event::Project { draft } => Some(draft.state),
        _ => None,
    };
    t.2.iter().filter_map(of).collect()
}

#[test]
fn a_write_cut_short_is_said_to_be_unknown() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "write");
    let id = t.permission();
    runs.decide("main", &key("a", "1"), &id, "once").unwrap();
    t.until(|e| matches!(e, Event::Delta { .. }));
    runs.cancel("main", &key("a", "1"));
    assert_eq!(t.end(), ended("cancelled", None));
    assert_eq!(states(&t), ["saving", "unknown"]);
}

#[test]
fn a_write_nobody_allowed_is_not() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "write");
    t.permission();
    runs.cancel("main", &key("a", "1"));
    assert_eq!(t.end(), ended("cancelled", None));
    assert!(states(&t).is_empty());
}

#[test]
fn the_project_is_kept_with_its_conversation() {
    let first = runs(&[]);
    Turn::start(&first, "a", "1", "open").end();
    Turn::start(&first, "b", "1", "hello").end();
    first.shutdown();
    let history = first.folder.history();
    assert_eq!(
        history.project("me", "a").unwrap().title.as_deref(),
        Some("Bakery")
    );
    assert!(history.project("me", "b").is_none());
    assert!(history.project("somebody else", "a").is_none());
    // Gone on with after a restart, a permission still knows its name.
    let again = Runs::new(launch(&[]), Duration::from_millis(400), history);
    let mut t = Turn::start(&again, "a", "2", "write");
    match t.until(|e| matches!(e, Event::Permission { .. })) {
        Event::Permission { openlen, .. } => {
            let about = openlen.unwrap();
            assert_eq!(
                (about.title.as_deref(), about.other),
                (Some("Bakery"), false)
            );
        }
        _ => unreachable!(),
    }
    again.shutdown();
}

#[test]
fn openlen_is_there_without_touching_anybodys_settings() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "servers");
    t.end();
    let said: serde_json::Value = serde_json::from_str(&t.text()).unwrap();
    assert_eq!(said["servers"][0]["name"], "openlen");
    assert_eq!(said["servers"][0]["headers"], serde_json::json!([]));
    assert!(said["client"]["elicitation"]["url"].is_object());
}

#[test]
fn signing_in_to_openlen_waits_for_the_person() {
    let runs = runs(&[]);
    let (tx, states) = channel();
    runs.link().watch(move |s| {
        let _ = tx.send(s);
    });
    let next = || states.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(next(), "none");
    assert_eq!(runs.link().accept().unwrap_err(), "stale");
    let mut t = Turn::start(&runs, "a", "1", "signin");
    t.end();
    // Another server's address is never offered.
    assert_eq!(t.text(), "other decline ");
    assert_eq!((next(), next()), ("none", "signIn"));
    runs.link().hush();
    assert_eq!(next(), "none");
    Turn::start(&runs, "a", "2", "about openlen").end();
    assert_eq!(next(), "signIn");
    let page = runs.link().accept().unwrap();
    assert_eq!(page.host_str(), Some("openlen.com"));
    assert_eq!((next(), next()), ("waiting", "none"));
}

#[test]
fn another_chat_still_waiting_is_offered_again() {
    let runs = runs(&[]);
    Turn::start(&runs, "a", "1", "signin").end();
    Turn::start(&runs, "b", "1", "signin").end();
    let (tx, states) = channel();
    runs.link().watch(move |s| {
        let _ = tx.send(s);
    });
    let next = || states.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(next(), "signIn");
    runs.link().accept().unwrap();
    // One is done: nobody is in the browser for the other.
    assert_eq!((next(), next()), ("waiting", "signIn"));
}

/// Changes who pays between two messages of the same chat, and says what each one's process was.
fn paid_by(then: Result<Option<String>, &'static str>) -> (Test, Turn, String) {
    let now = Arc::new(Mutex::new(Ok(None)));
    let asked = now.clone();
    let mut l = launch(&[]);
    l.check = Box::new(move || {
        asked.lock().unwrap().clone().map(|way| Ready {
            account: "me".into(),
            way,
            env: vec![],
        })
    });
    let runs = with(l, Duration::from_secs(1));
    let mut first = Turn::start(&runs, "a", "1", "pid");
    first.end();
    *now.lock().unwrap() = then;
    let second = Turn::start(&runs, "a", "2", "pid");
    (runs, second, first.text())
}

#[test]
fn an_open_chat_asks_who_pays_before_each_message() {
    let (_runs, mut t, _) = paid_by(Err("paidApart"));
    assert_eq!(t.end(), ended("failed", Some("paidApart")));
    assert!(t.text().is_empty());
}

#[test]
fn an_open_chat_changes_process_with_who_pays() {
    let (runs, mut t, before) = paid_by(Ok(Some("key".into())));
    assert_eq!(t.end(), ended("ok", None));
    assert_ne!(t.text(), before);
    assert!(!alive(&before));
    // It is the same conversation.
    let mut t = Turn::start(&runs, "a", "3", "seen");
    t.end();
    assert!(t.text().contains("session/resume") && !t.text().contains("session/new"));
    let (_runs, mut t, before) = paid_by(Ok(None));
    t.end();
    assert_eq!(t.text(), before);
}

fn choice(model: Option<&str>, effort: Option<&str>) -> Pick {
    Pick {
        model: model.map(Into::into),
        effort: effort.map(Into::into),
    }
}

#[test]
fn answers_with_what_was_chosen() {
    let runs = runs(&[]);
    let said = |run: &str, c: Pick| {
        let mut t = Turn::with(&runs, "a", run, "chosen", c);
        assert_eq!(t.end(), ended("ok", None));
        t.text()
    };
    assert_eq!(said("1", choice(None, None)), "[]");
    let both = choice(Some("sonnet"), Some("low"));
    assert_eq!(said("2", both.clone()), r#"["model=sonnet","effort=low"]"#);
    // Said once, not before every message.
    assert_eq!(said("3", both), r#"["model=sonnet","effort=low"]"#);
}

#[test]
fn a_refused_choice_sends_nothing() {
    let runs = runs(&[]);
    let mut t = Turn::with(&runs, "a", "1", "hello", choice(Some("gone"), None));
    assert_eq!(t.end(), ended("failed", Some("choiceRefused")));
    let mut t = Turn::with(&runs, "a", "2", "seen", choice(Some("sonnet"), None));
    assert_eq!(t.end(), ended("ok", None));
    assert_eq!(t.text().matches("session/prompt").count(), 1);
}
