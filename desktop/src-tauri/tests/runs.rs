use len_desktop::{
    accounts::{Accounts, Home},
    acp::{Check, Launch, Ready},
    allowed::Until,
    browser::SiteAsk,
    commands::Who,
    dialect::Dialect,
    files::Files,
    history::{
        Change, Edit, Ending, Folders, History, Origin, Peer, PeerKind, Review, Turn as Kept,
    },
    models::Pick,
    others::ChatsAsk,
    questions::Said,
    runs::{Event, Key, Message, Runs, Update},
};
use serde_json::json;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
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
        dialect: Dialect::Claude,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        check: ready("me", env),
    }
}
fn ready(account: &'static str, env: &[(&str, &str)]) -> Check {
    let env: Vec<_> = env.iter().map(|(k, v)| (k.into(), v.into())).collect();
    Box::new(move |_, _| {
        Ok(Ready {
            cant: None,
            program: None,
            args: vec![],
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
fn hello() -> Message {
    Message {
        text: "hello".into(),
        ..Message::default()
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
        let message = Message {
            text: text.into(),
            pick: choice,
            files: vec![],
            ..Message::default()
        };
        runs.start("main", key.clone(), message, move |u| {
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
            Event::Permission {
                id, options, site, ..
            } => {
                // A site's yes can last three ways.
                let all = if site.is_some_and(|s| !s.home) { 4 } else { 2 };
                assert_eq!(options.len(), all);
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
                Event::Tool {
                    id, label, state, ..
                } => Some((id.as_str(), label.as_str(), *state)),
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
fn a_step_tells_why_it_failed_and_it_is_kept() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "runs");
    t.end();
    let told: Vec<_> =
        t.2.iter()
            .filter_map(|u| match &u.event {
                Event::Tool { state, output, .. } => Some((*state, output.as_deref())),
                _ => None,
            })
            .collect();
    assert_eq!(
        told,
        [("running", None), ("failed", Some("Exit code 1\n2 failed"))]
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
    t.until(|e| matches!(e, Event::Settled { id: x, .. } if *x == id));
    assert!(runs.decide("main", &t.0, &id, "once").is_err());
    assert_eq!(t.end(), ended("ok", None));
}

fn question(t: &mut Turn) -> String {
    match t.until(|e| matches!(e, Event::Permission { .. })) {
        Event::Permission { id, questions, .. } => {
            assert_eq!(questions.unwrap()[0].question, "Which colour?");
            id
        }
        _ => unreachable!(),
    }
}
fn said(selected: &[&str], custom: Option<&str>) -> [Said; 1] {
    let selected = selected.iter().map(|s| s.to_string()).collect();
    let (id, custom) = ("question_0".into(), custom.map(Into::into));
    [Said {
        id,
        selected,
        custom,
    }]
}

#[test]
fn a_question_is_answered_skipped_or_goes_with_the_turn() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "question");
    let id = question(&mut t);
    let answer = |said: &[Said]| runs.answer("main", &t.0, &id, "answer", said);
    // What wasn't offered, or nothing, leaves it there to be answered.
    assert!(answer(&said(&["Green"], None)).is_err());
    assert!(answer(&[]).is_err());
    assert!(runs.decide("other", &t.0, &id, "skip").is_err());
    answer(&said(&["Blue"], None)).unwrap();
    assert!(answer(&said(&["Red"], None)).is_err());
    assert_eq!(t.end(), ended("ok", None));
    assert_eq!(
        t.text(),
        r#"{"action":"accept","content":{"question_0":"Blue"}}"#
    );

    let mut t = Turn::start(&runs, "a", "2", "question");
    let id = question(&mut t);
    runs.decide("main", &t.0, &id, "skip").unwrap();
    t.end();
    assert_eq!(t.text(), r#"{"action":"decline"}"#);

    let mut t = Turn::start(&runs, "a", "3", "unquestion");
    let id = question(&mut t);
    t.until(|e| matches!(e, Event::Settled { id: x, allowed: None } if *x == id));
    assert_eq!(t.end(), ended("ok", None));

    let mut t = Turn::start(&runs, "a", "4", "question");
    question(&mut t);
    runs.cancel("main", &t.0);
    assert_eq!(t.end(), ended("cancelled", None));
}

#[test]
fn each_agent_is_answered_in_its_own_way() {
    let of = |dialect| {
        let mut l = launch(&[]);
        l.dialect = dialect;
        with(l, Duration::from_millis(400))
    };
    let said = |id: &str, selected: &[&str], custom: Option<&str>| {
        [Said {
            id: id.into(),
            selected: selected.iter().map(|s| s.to_string()).collect(),
            custom: custom.map(Into::into),
        }]
    };
    let runs = of(Dialect::Codex);
    let mut t = Turn::start(&runs, "a", "1", "codex question");
    let id = question(&mut t);
    let green = said("colour", &[], Some("Green"));
    runs.answer("main", &t.0, &id, "answer", &green).unwrap();
    t.end();
    assert_eq!(
        t.text(),
        r#"{"action":"accept","content":{"colour":"None of the above","colour_note":"Green"}}"#
    );
    // The ones it asks while it goes on working.
    let mut t = Turn::start(&runs, "a", "2", "codex aside");
    let id = question(&mut t);
    let red = said("question_0", &["Red"], None);
    runs.answer("main", &t.0, &id, "answer", &red).unwrap();
    t.end();
    assert_eq!(
        t.text(),
        r#"{"action":"accept","content":{"question_0":"Red"}}"#
    );
    // It may be over before they answer: nothing is said in the person's name, then or when they stop it.
    let mut t = Turn::start(&runs, "a", "3", "codex left");
    let id = question(&mut t);
    assert_eq!(t.end(), ended("ok", None));
    assert!(runs.answer("main", &t.0, &id, "answer", &red).is_err());
    let mut t = Turn::start(&runs, "a", "4", "codex aside");
    question(&mut t);
    runs.cancel("main", &t.0);
    t.end();
    let mut t = Turn::start(&runs, "a", "5", "late");
    t.end();
    assert_eq!(t.text(), r#"["error","error"]"#);

    let runs = of(Dialect::Gemini);
    let mut t = Turn::start(&runs, "a", "1", "gemini question");
    let id = question(&mut t);
    let blue = said("q1", &["Blue"], None);
    runs.answer("main", &t.0, &id, "answer", &blue).unwrap();
    t.end();
    assert_eq!(t.text(), r#"{"action":"accept","content":{"q1":"2"}}"#);
}

#[test]
fn a_form_of_a_servers_is_never_shown() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "password");
    t.end();
    assert_eq!(t.text(), r#"{"action":"cancel"}"#);
    assert!(!t
        .2
        .iter()
        .any(|u| matches!(u.event, Event::Permission { .. })));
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
    let busy = runs.start("main", key("a", "2"), hello(), |_| {});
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
    l.check = Box::new(|_, _| Err("paidApart"));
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
    assert!(runs.start("main", key("a", "2"), hello(), |_| {}).is_err());
    // It was the app that closed, not the agent.
    assert_eq!(t.end(), ended("failed", Some("interrupted")));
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
    let list = again.history().list(&[(None, "me".into())]);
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
    assert!(other
        .history()
        .list(&[(None, "somebody else".into())])
        .is_empty());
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
    assert!(first.folder.history().was_cut("a"));
    let again = reopened(&first, "me", &[]);
    let mut t = Turn::start(&again, "a", "2", "seen");
    t.end();
    // Gone on with, and the cut request isn't sent again.
    assert!(t.text().contains("session/resume"));
    assert_eq!(t.text().matches("session/prompt").count(), 1);
    assert_eq!(again.history().read("me", "a").unwrap().len(), 2);
}

#[test]
fn only_what_was_cut_with_something_done_can_go_on() {
    let folder = Folder::new();
    let history = History::new(folder.0.join("threads"));
    let ended = |reason: &str, code: Option<&str>| {
        Some(Ending {
            reason: reason.into(),
            code: code.map(Into::into),
            detail: None,
        })
    };
    let save = |session: Option<&str>, turn: &Kept| {
        let (none, folders) = (Origin::default(), Folders::default());
        history
            .save("me", &None, "a", session, None, &folders, &none, turn)
            .unwrap();
    };
    let half = |end| Kept {
        id: "1".into(),
        text: "do it".into(),
        answer: "half".into(),
        end,
        ..Kept::default()
    };
    for (end, can) in [
        (None, true),
        (ended("failed", Some("exited")), true),
        (ended("limit", Some("limit")), true),
        (ended("ok", None), false),
        // The person stopped it.
        (ended("cancelled", None), false),
        (ended("failed", Some("spent")), false),
        (ended("failed", Some("refused")), false),
    ] {
        save(Some("s"), &half(end.clone()));
        assert_eq!(history.was_cut("a"), can, "{end:?}");
    }
    save(Some("s"), &half(None));
    // Told to go on, and it couldn't: it can be tried again.
    let told = Kept {
        id: "2".into(),
        from: vec![Peer {
            of: "claude".into(),
            id: "cut".into(),
            title: "Len Desktop".into(),
            kind: PeerKind::App,
            text: "go on".into(),
        }],
        end: ended("failed", Some("offline")),
        ..Kept::default()
    };
    save(Some("s"), &told);
    assert!(history.was_cut("a"));
    // Its agent has lost it.
    save(None, &told);
    assert!(!history.was_cut("a"));
    // The person's own message that nothing was done with is sent again, not gone on from.
    let asked = Kept {
        id: "3".into(),
        text: "and this".into(),
        end: ended("failed", Some("offline")),
        ..Kept::default()
    };
    save(Some("s"), &asked);
    assert!(!history.was_cut("a"));
    assert!(!history.was_cut("b") && !history.was_cut("../a"));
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
    assert!(runs.history().list(&[(None, "me".into())]).is_empty());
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
        let started = runs.start("main", key(bad, "1"), hello(), |_| {});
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
    assert!(said["client"]["elicitation"]["form"].is_object());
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

/// The same agent, speaking as Codex's adapter does.
fn codex() -> Test {
    let mut l = launch(&[]);
    l.dialect = Dialect::Codex;
    with(l, Duration::from_millis(400))
}

#[test]
fn codex_is_told_its_choices_by_its_own_names() {
    let runs = codex();
    let mut pick = choice(Some("gpt"), Some("low"));
    pick.mode = Some("plan".into());
    let mut t = Turn::with(&runs, "a", "1", "chosen", pick.clone());
    assert_eq!(t.end(), ended("ok", None));
    let said = t.text();
    for one in [
        "model=gpt",
        "reasoning_effort=low",
        "collaboration_mode=plan",
    ] {
        assert!(said.contains(one), "{said}");
    }
    pick.mode = Some("auto".into());
    let mut t = Turn::with(&runs, "a", "2", "seen", pick);
    t.end();
    assert!(t.text().contains("mode\":\"agent\""), "{}", t.text());
}

#[test]
fn codex_asks_by_the_step_and_the_person_reads_what_for() {
    let runs = codex();
    let mut t = Turn::start(&runs, "a", "1", "codex openlen");
    match t.until(|e| matches!(e, Event::Permission { .. })) {
        Event::Permission { openlen, .. } => assert_eq!(openlen.unwrap().tool, "edit_file"),
        _ => unreachable!(),
    }
    runs.cancel("main", &key("a", "1"));
    t.end();
    let mut t = Turn::start(&runs, "a", "2", "codex edit");
    match t.until(|e| matches!(e, Event::Permission { .. })) {
        Event::Permission { title, detail, .. } => {
            assert_eq!(title, "Editing files");
            assert_eq!(detail.as_deref(), Some("C:/w/a.txt\n- a\n+ b\n"));
        }
        _ => unreachable!(),
    }
    runs.cancel("main", &key("a", "2"));
    t.end();
}

#[test]
fn codex_without_openlen_offers_to_sign_in_and_shows_no_failure() {
    let runs = codex();
    let (tx, states) = channel();
    runs.link().watch(move |s| {
        let _ = tx.send(s);
    });
    let next = || states.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(next(), "none");
    let mut t = Turn::start(&runs, "a", "1", "codex signed out");
    assert_eq!(t.end(), ended("ok", None));
    assert!(!t.2.iter().any(|u| matches!(u.event, Event::Tool { .. })));
    assert_eq!(next(), "signIn");
    let link = runs.link();
    // There is no address: its own command opens the browser.
    assert_eq!(link.accept().unwrap_err(), "stale");
    assert_eq!(next(), "signIn");
    link.begin();
    assert_eq!(next(), "waiting");
    link.end(Some(&None));
    assert_eq!(next(), "none");
}

#[test]
fn gemini_asks_for_a_file_and_the_window_answers_for_who_chose_so() {
    let mut l = launch(&[]);
    l.dialect = Dialect::Gemini;
    l.lets = Some(Arc::new(|mode, call, folders, _| {
        mode == "acceptEdits" && call["kind"] == "edit" && folders.len() == 1
    }));
    let runs = with(l, Duration::from_millis(400));
    let mut t = Turn::start(&runs, "a", "1", "gemini edit");
    match t.until(|e| matches!(e, Event::Permission { .. })) {
        Event::Permission { title, detail, .. } => {
            assert_eq!(title, "File a.txt");
            assert_eq!(detail.as_deref(), Some("C:\\w\\a.txt\n+ b\n"));
        }
        _ => unreachable!(),
    }
    runs.cancel("main", &key("a", "1"));
    t.end();
    let mut pick = choice(Some("g"), Some("low"));
    pick.mode = Some("acceptEdits".into());
    let mut t = Turn::with(&runs, "a", "2", "gemini edit", pick.clone());
    assert_eq!(t.end(), ended("ok", None));
    let asked = |t: &Turn| {
        t.2.iter()
            .any(|u| matches!(u.event, Event::Permission { .. }))
    };
    assert!(!asked(&t));
    let changed = t.2.iter().find_map(|u| match &u.event {
        Event::Change(c) => Some(c.edits[0].path.clone()),
        _ => None,
    });
    assert_eq!(changed.as_deref(), Some("C:\\w\\a.txt"));
    let mut t = Turn::with(&runs, "a", "3", "seen", pick.clone());
    t.end();
    assert!(t.text().contains("mode\":\"accept-edits\""), "{}", t.text());
    let mut t = Turn::with(&runs, "a", "4", "chosen", pick.clone());
    t.end();
    assert!(t.text().contains("thought_level=low"), "{}", t.text());
    let mut t = Turn::with(&runs, "a", "5", "servers", pick);
    t.end();
    assert!(t.text().contains("\"servers\":[]"), "{}", t.text());
}

#[test]
fn how_full_the_conversation_is_shows_and_is_kept() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "usage");
    assert_eq!(t.end(), ended("ok", None));
    let said = t.2.iter().filter_map(|u| match u.event {
        Event::Context(c) => Some(c.used),
        _ => None,
    });
    assert_eq!(said.collect::<Vec<_>>(), [250, 300]);
    let kept = runs.history().read("me", "a").unwrap();
    assert_eq!(kept[0].context.map(|c| (c.used, c.size)), Some((300, 1000)));
}

/// Changes who pays between two messages of the same chat, and says what each one's process was.
fn paid_by(then: Result<Option<String>, &'static str>) -> (Test, Turn, String) {
    let now = Arc::new(Mutex::new(Ok(None)));
    let asked = now.clone();
    let mut l = launch(&[]);
    l.check = Box::new(move |_, _| {
        asked.lock().unwrap().clone().map(|way| Ready {
            cant: None,
            program: None,
            args: vec![],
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
        mode: None,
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

#[test]
fn asks_as_much_as_was_chosen_and_never_less_than_offered() {
    let runs = runs(&[]);
    let said = |run: &str, words: &str, mode: Option<&str>| {
        let pick = Pick {
            mode: mode.map(Into::into),
            ..Pick::default()
        };
        let mut t = Turn::with(&runs, "a", run, words, pick);
        assert_eq!(t.end(), ended("ok", None));
        t
    };
    let mode = |t: &Turn| t.text().split("mode\":").nth(1).unwrap().to_owned();
    assert_eq!(mode(&said("1", "seen", None)), "\"default\"}");
    assert_eq!(mode(&said("2", "seen", Some("plan"))), "\"plan\"}");
    assert_eq!(mode(&said("6", "seen", Some("auto"))), "\"auto\"}");
    // One that asks for nothing isn't offered here.
    let asks = said("3", "seen", Some("bypassPermissions"));
    assert_eq!(mode(&asks), "\"default\"}");
    // The agent leaves the plan by itself: the window hears it, and the next message puts it where it was chosen.
    let left = said("4", "leave the plan", Some("plan"));
    let heard = left.2.iter().any(|u| {
        matches!(
            u.event,
            Event::Mode {
                mode: "acceptEdits"
            }
        )
    });
    assert!(heard);
    assert_eq!(mode(&said("5", "seen", Some("plan"))), "\"plan\"}");
}

#[test]
fn what_changed_in_files_is_told_and_kept() {
    let t = runs(&[]);
    let mut turn = Turn::start(&t, "a", "1", "edit");
    assert_eq!(turn.end(), ended("ok", None));
    let kept = t.folder.history().read("me", "a").unwrap();
    let kept = serde_json::to_value(&kept[0].changes).unwrap();
    let edit = |path: &str, line: Option<u64>, old: Option<&str>, new: &str, long: bool| serde_json::json!({"path": path, "line": line, "old": old, "new": new, "long": long});
    // What it did, not what it was going to do; not the one that failed; the subagent's too.
    assert_eq!(
        kept,
        serde_json::json!([
            {"id": "e1", "edits": [edit("C:/w/a.txt", Some(3), Some("x\na"), "x\nb", false)]},
            {"id": "e3", "edits": [edit("C:/w/new.txt", None, None, "hi", false)]},
            {"id": "e4", "edits": [edit("C:/w/big.txt", None, Some(""), "", true)]},
        ])
    );
    let told = turn
        .2
        .iter()
        .filter(|u| matches!(u.event, Event::Change(_)));
    assert_eq!(told.count(), 4);
}

#[test]
fn works_in_the_folder_chosen_before_it_began() {
    let t = runs(&[]);
    let (one, two, three) = (Folder::new(), Folder::new(), Folder::new());
    for f in [&one, &two, &three] {
        std::fs::create_dir_all(&f.0).unwrap();
    }
    let place = |run: &str| {
        let mut turn = Turn::start(&t, "a", run, "place");
        assert_eq!(turn.end(), ended("ok", None));
        serde_json::from_str::<serde_json::Value>(&turn.text()).unwrap()
    };
    let shown = t.runs.folders("a");
    assert!(shown.own && !shown.begun);
    t.add_folder("a", one.0.clone());
    t.add_folder("a", two.0.clone());
    t.add_folder("a", two.0.clone());
    let first = serde_json::json!({"cwd": one.0, "additionalDirectories": [two.0]});
    assert_eq!(place("1"), first);
    // Begun, it doesn't move: what is chosen now is one more, and Claude is opened again with it.
    t.add_folder("a", three.0.clone());
    t.remove_folder("a", &one.0);
    t.remove_folder("a", &two.0);
    let shown = t.runs.folders("a");
    assert!(shown.begun && !shown.own);
    let then = serde_json::json!({"cwd": one.0, "additionalDirectories": [three.0]});
    assert_eq!(place("2"), then);
    // It is kept with the conversation, and another one has its own.
    let kept = t.folder.history().folders("a").unwrap();
    assert_eq!(
        (kept.cwd, kept.more),
        (Some(one.0.clone()), vec![three.0.clone()])
    );
    assert!(t.runs.folders("b").own);
    // The list says the first one, and nothing of the app's own.
    assert_eq!(Turn::start(&t, "b", "1", "ask me nothing").end().0, "ok");
    let said: Vec<_> = t
        .runs
        .list()
        .into_iter()
        .map(|e| (e.id, e.folder))
        .collect();
    assert_eq!(
        said,
        [("b".into(), None), ("a".into(), Some(one.0.clone()))]
    );
    std::fs::remove_dir_all(&one.0).unwrap();
    let mut gone = Turn::start(&t, "a", "3", "place");
    assert_eq!(gone.end(), ended("failed", Some("folderGone")));
}

#[test]
fn a_new_conversation_can_go_back_to_the_apps_own_folder() {
    let t = runs(&[]);
    t.add_folder("a", "C:/one".into());
    t.add_folder("a", "C:/two".into());
    t.remove_folder("a", "C:/one".as_ref());
    let shown = t.runs.folders("a");
    assert_eq!(
        (shown.folder, shown.more.len()),
        (PathBuf::from("C:/two"), 0)
    );
    t.remove_folder("a", "C:/two".as_ref());
    assert!(t.runs.folders("a").own);
}

#[test]
fn the_folders_go_with_an_empty_chat() {
    let (t, other) = (runs(&[]), runs(&[]));
    let (one, two) = (Folder::new(), Folder::new());
    for f in [&one, &two] {
        std::fs::create_dir_all(&f.0).unwrap();
        t.add_folder("a", f.0.clone());
    }
    other.take_folders("a", &t);
    let shown = other.runs.folders("a");
    assert_eq!((&shown.folder, &shown.more), (&one.0, &vec![two.0.clone()]));
    // Given up halfway, it still works where they said.
    assert_eq!(t.runs.folders("a").folder, one.0);
    // Back with none chosen, it has none: not the ones it had before.
    other.remove_folder("a", &two.0);
    other.remove_folder("a", &one.0);
    t.add_folder("a", two.0.clone());
    t.take_folders("a", &other);
    assert!(t.runs.folders("a").own);
    // Begun, it works where it began.
    t.add_folder("a", one.0.clone());
    Turn::start(&t, "a", "1", "place").end();
    other.add_folder("a", two.0.clone());
    t.take_folders("a", &other);
    assert_eq!(t.runs.folders("a").folder, one.0);
    other.take_folders("a", &t);
    assert_eq!(other.runs.folders("a").folder, two.0);
}

#[test]
fn a_conversation_changes_its_folder_only_before_it_begins() {
    let t = runs(&[]);
    let (one, two) = (Folder::new(), Folder::new());
    for f in [&one, &two] {
        std::fs::create_dir_all(&f.0).unwrap();
    }
    t.add_folder("a", one.0.clone());
    t.add_folder("a", two.0.clone());
    t.move_to("a", two.0.clone());
    let shown = t.runs.folders("a");
    assert_eq!((&shown.folder, shown.more.len()), (&two.0, 0));
    Turn::start(&t, "a", "1", "place").end();
    t.move_to("a", one.0.clone());
    assert_eq!(t.runs.folders("a").folder, two.0);
}

#[test]
fn files_go_with_the_message() {
    let t = runs(&[]);
    let here = Folder::new();
    std::fs::create_dir_all(&here.0).unwrap();
    let write = |name: &str, bytes: &[u8]| {
        let path = here.0.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    };
    let png = b"\x89PNG\r\n\x1a\nrest";
    let files = Files::new(here.0.join("pasted"));
    let shown = files.admit(vec![
        write("my photo.png", png),
        write("notes.md", "caf\u{e9}".as_bytes()),
        write("long.txt", &[b'a'; 200_001]),
        write("app.zip", b"PK\x03\x04\0"),
        here.0.clone(),
        here.0.join("nowhere.txt"),
    ]);
    assert_eq!(shown.len(), 4);
    assert!(shown[0]
        .image
        .as_ref()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    assert!(shown[1..].iter().all(|f| f.image.is_none()));
    let ids: Vec<_> = shown.iter().map(|f| f.id.clone()).collect();
    let send = |run: &str| {
        let message = Message {
            text: "prompt".into(),
            files: files.find(&ids).unwrap(),
            ..Message::default()
        };
        let (tx, rx) = channel();
        let key = key("a", run);
        t.start("main", key.clone(), message, move |u| {
            let _ = tx.send(u);
        })
        .unwrap();
        let mut turn = Turn(key, rx, vec![]);
        let end = turn.end();
        (end, turn.text())
    };
    let (end, text) = send("1");
    assert_eq!(end, ended("ok", None));
    let uri = |name: &str| {
        let place = here.0.join(name).to_string_lossy().replace('\\', "/");
        format!("file:///{place}")
    };
    let sent: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        sent,
        serde_json::json!([
            {"type": "text", "text": "prompt"},
            {"type": "resource", "resource": {"uri": uri("my photo.png"), "mimeType": "image/png", "blob": "iVBORw0KGgpyZXN0"}},
            {"type": "resource", "resource": {"uri": uri("notes.md"), "mimeType": "text/plain", "blob": "Y2Fmw6k="}},
            {"type": "resource_link", "uri": uri("long.txt"), "name": "long.txt"},
            {"type": "resource_link", "uri": uri("app.zip"), "name": "app.zip"},
        ])
    );
    let kept = t.folder.history().read("me", "a").unwrap();
    assert_eq!(kept[0].files.len(), 4);
    assert_eq!(kept[0].files[0].name, "my photo.png");
    // Gone meanwhile: nothing is sent without it.
    std::fs::remove_file(here.0.join("app.zip")).unwrap();
    assert_eq!(send("2").0, ended("failed", Some("fileGone")));
    assert_eq!(files.find(&["99".into()]), Err("fileGone"));
}

#[test]
fn what_is_pasted_is_kept_with_its_conversation() {
    let here = Folder::new();
    let files = Files::new(here.0.clone());
    let paste = |thread: &str, name: &str| files.paste(thread, name, "aGk=");
    let one = paste("a", "..\\..\\CON.txt").unwrap();
    let two = paste("a", "..\\..\\CON.txt").unwrap();
    assert!(one.name.starts_with("1-") && two.name.starts_with("2-"));
    let place = files.find(&[one.id]).unwrap().remove(0).path;
    assert_eq!(place.parent().unwrap(), here.0.join("a"));
    paste("b", "x").unwrap();
    assert_eq!(paste("../b", "x"), Err("notAttached"));
    assert_eq!(files.paste("a", "x", "not base64"), Err("notAttached"));
    let ours = files.write("a", "talk.md", b"hi").unwrap();
    assert_eq!((&*ours.name, ours.size), ("talk.md", 2));
    assert_eq!(files.write("../b", "x", b"hi"), Err("notAttached"));
    files.sweep(|thread| thread == "b");
    assert!(!here.0.join("a").exists() && here.0.join("b").exists());
    files.forget("b");
    assert!(!here.0.join("b").exists());
}

/// Two accounts: the usual one, and «w» in a folder of its own. Whose each is can change.
struct Two {
    test: Test,
    accounts: Arc<Accounts>,
    whose_w: Arc<Mutex<&'static str>>,
}
fn w() -> Home {
    Some("w".into())
}
impl Two {
    fn new() -> Two {
        Two::of(Dialect::Claude)
    }
    fn of(dialect: Dialect) -> Two {
        let folder = Folder::new();
        let (file, root) = (folder.0.join("of/accounts.json"), folder.0.join("of/all"));
        std::fs::create_dir_all(root.join("w")).unwrap();
        let kept = r#"{"version":1,"chosen":null,"usual":{"name":null,"who":null},"more":[{"id":"w","name":"Work","who":null}]}"#;
        std::fs::write(&file, kept).unwrap();
        let accounts = Arc::new(Accounts::new(file, root));
        let whose_w = Arc::new(Mutex::new("worker"));
        let now = whose_w.clone();
        let mut l = launch(&[]);
        l.dialect = dialect;
        l.check = Box::new(move |_, home| {
            Ok(Ready {
                cant: None,
                program: None,
                args: vec![],
                account: home.map_or("me", |_| *now.lock().unwrap()).into(),
                way: None,
                env: home
                    .map(|h| ("FAKE_HOME".into(), h.file_name().unwrap().into()))
                    .into_iter()
                    .collect(),
            })
        });
        let grace = Duration::from_millis(400);
        let runs = Runs::with_accounts(l, grace, folder.history(), accounts.clone());
        Two {
            test: Test { runs, folder },
            accounts,
            whose_w,
        }
    }
    /// That one goes on in another chat, kept in `w` whichever is chosen.
    fn begins_in_w(&self, from: &str, new: &str) {
        self.test.go_on(new, &self.test, "claude", from).unwrap();
        self.test.begin_in(new, w());
    }
    /// Who answers there, and its process.
    fn answers(&self, thread: &str, run: &str) -> (String, String) {
        let mut t = Turn::start(&self.test, thread, run, "home");
        assert_eq!(t.end(), ended("ok", None));
        let text = t.text();
        let (home, pid) = text.split_once(' ').unwrap();
        (home.into(), pid.into())
    }
}

#[test]
fn each_conversation_keeps_its_account() {
    let two = Two::new();
    let (home, pid) = two.answers("a", "1");
    assert_eq!(home, "usual");
    two.accounts.choose(w()).unwrap();
    assert_eq!(two.answers("b", "1").0, "w");
    // The same process as before: choosing another changes nothing of it.
    assert_eq!(two.answers("a", "2"), ("usual".into(), pid));
    two.accounts.choose(None).unwrap();
    assert_eq!(two.answers("b", "2").0, "w");
    assert_eq!((two.test.home_of("a"), two.test.home_of("b")), (None, w()));
    let list = two.test.list();
    let seen: Vec<_> = list.iter().map(|e| (&*e.id, e.home.clone())).collect();
    assert_eq!(seen, [("b", w()), ("a", None)]);
}

#[test]
fn choosing_another_leaves_what_works_alone() {
    let two = Two::new();
    let mut a = Turn::start(&two.test, "a", "1", "ask");
    let asked = a.permission();
    two.accounts.choose(w()).unwrap();
    let (home, _) = two.answers("b", "1");
    assert_eq!(home, "w");
    two.test.decide("main", &a.0, &asked, "once").unwrap();
    assert_eq!(a.end(), ended("ok", None));
}

#[test]
fn another_person_in_that_folder_gets_nothing() {
    let two = Two::new();
    two.accounts.choose(w()).unwrap();
    two.answers("b", "1");
    *two.whose_w.lock().unwrap() = "somebody else";
    let mut t = Turn::start(&two.test, "b", "2", "home");
    assert_eq!(t.end(), ended("failed", Some("otherAccount")));
    assert!(t.text().is_empty());
    assert!(two.test.list().is_empty());
}

#[test]
fn somebody_else_in_one_of_geminis_doesnt_pass_for_its_owner() {
    let two = Two::of(Dialect::Gemini);
    two.test.account(&w()).unwrap();
    *two.whose_w.lock().unwrap() = "me";
    // Also in a conversation that hasn't begun: it would go to the usual account.
    assert_eq!(two.test.account(&w()).err(), Some("signedOut"));
    assert_eq!(two.accounts.who(&w()).as_deref(), Some("worker"));
    *two.whose_w.lock().unwrap() = "worker";
    two.test.account(&w()).unwrap();
}

#[test]
fn leaving_an_account_takes_only_its_own() {
    let two = Two::new();
    let (_, mine) = two.answers("a", "1");
    two.accounts.choose(w()).unwrap();
    let (_, theirs) = two.answers("b", "1");
    let mut b = Turn::start(&two.test, "b", "2", "hang");
    b.until(|e| matches!(e, Event::Delta { .. }));
    two.test.stop_home(&w());
    assert_eq!(b.end(), ended("cancelled", None));
    assert!(!alive(&theirs) && alive(&mine));
    assert!(two.test.history().has("b"));
    assert_eq!(two.test.forget_home(&w()), ["b"]);
    assert!(!two.test.history().has("b"));
    assert_eq!(two.answers("a", "2"), ("usual".into(), mine));
}

#[test]
fn a_conversation_from_before_is_of_the_usual_one() {
    let two = Two::new();
    two.answers("a", "1");
    let file = two.test.folder.0.join("a.json");
    let mut kept: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    kept.as_object_mut().unwrap().remove("home");
    std::fs::write(&file, kept.to_string()).unwrap();
    two.accounts.choose(w()).unwrap();
    assert_eq!(two.test.home_of("a"), None);
    assert_eq!(two.answers("a", "2").0, "usual");
}

#[test]
fn a_spent_plan_has_its_own_code() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "spent");
    assert_eq!(t.end(), ended("failed", Some("spent")));
    let last = t.2.last().map(|u| &u.event);
    assert!(
        matches!(last, Some(Event::End { detail: Some(d), .. }) if d == "You've hit your limit")
    );
    let mut other = Turn::start(&runs, "a", "2", "fail");
    assert_eq!(other.end(), ended("failed", Some("agent")));
}

#[test]
fn it_begins_in_the_account_it_was_given() {
    let two = Two::new();
    let place = std::env::temp_dir();
    two.test.move_to("a", place.clone());
    two.answers("a", "1");
    two.begins_in_w("a", "b");
    assert_eq!(two.test.home_of("b"), w());
    assert_eq!(two.test.folders("b").folder, place);
    assert_eq!(two.answers("b", "1").0, "w");
    assert_eq!(two.test.history().home("b"), Some(w()));
    assert_eq!(two.accounts.chosen(), None);
    assert_eq!(two.answers("a", "2").0, "usual");
}

#[test]
fn one_that_is_gone_isnt_replaced() {
    let two = Two::new();
    two.answers("a", "1");
    two.begins_in_w("a", "b");
    two.accounts.remove("w", |_| Ok(())).unwrap();
    two.test.forget_home(&w());
    let mut t = Turn::start(&two.test, "b", "1", "home");
    assert_eq!(t.end(), ended("failed", Some("stale")));
    assert!(t.text().is_empty() && !two.test.history().has("b"));
}

#[test]
fn only_a_new_conversation_can_be_given_an_account() {
    let two = Two::new();
    two.answers("a", "1");
    two.answers("b", "1");
    two.test.begin_in("b", w());
    assert_eq!(two.test.home_of("b"), None);
    assert_eq!(two.answers("b", "2").0, "usual");
    for (from, new) in [("a", "b"), ("a", "../c"), ("never", "c")] {
        assert_eq!(two.test.go_on(new, &two.test, "claude", from), Err("stale"));
    }
}

#[test]
fn one_removed_while_it_begins_isnt_replaced_either() {
    let two = Two::new();
    two.answers("a", "1");
    two.begins_in_w("a", "b");
    // Written down by its first turn, and gone with its account.
    two.answers("b", "1");
    two.accounts.remove("w", |_| Ok(())).unwrap();
    two.test.forget_home(&w());
    let mut t = Turn::start(&two.test, "b", "2", "home");
    assert_eq!(t.end(), ended("failed", Some("stale")));
    assert!(t.text().is_empty());
}

#[test]
fn openlen_is_wanted_in_the_account_of_that_chat() {
    let two = Two::new();
    two.accounts.choose(w()).unwrap();
    Turn::start(&two.test, "b", "1", "codex signed out").end();
    two.accounts.choose(None).unwrap();
    assert_eq!(two.test.link().wanted(), Some(w()));
    // Another account waits too: one done, it is still offered.
    Turn::start(&two.test, "a", "1", "codex signed out").end();
    let link = two.test.link();
    assert_eq!(link.wanted(), Some(None));
    let (tx, states) = channel();
    link.watch(move |s| {
        let _ = tx.send(s);
    });
    let next = || states.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(next(), "signIn");
    link.begin();
    link.end(Some(&None));
    assert_eq!((next(), next()), ("waiting", "signIn"));
    assert_eq!(link.wanted(), Some(w()));
    // Nor is one that is gone.
    two.test.forget_home(&w());
    assert_eq!((next(), link.wanted()), ("none", None));
}

#[test]
fn what_was_said_can_be_read_when_nothing_can_be_sent() {
    let held = Arc::new(AtomicBool::new(false));
    let now = held.clone();
    let mut l = launch(&[]);
    l.check = Box::new(move |_, _| {
        Ok(Ready {
            program: None,
            args: vec![],
            account: "me".into(),
            way: None,
            env: vec![],
            cant: now.load(Ordering::Relaxed).then_some("noSandbox"),
        })
    });
    let t = with(l, Duration::from_millis(400));
    assert_eq!(Turn::start(&t, "a", "1", "hello").end(), ended("ok", None));
    held.store(true, Ordering::Relaxed);
    let mut turn = Turn::start(&t, "a", "2", "hello");
    assert_eq!(turn.end(), ended("failed", Some("noSandbox")));
    assert!(turn.text().is_empty());
    assert_eq!(t.account(&None), Err("noSandbox"));
    assert_eq!(t.accounts().who(&None).as_deref(), Some("me"));
    assert!(t.whose("a").is_ok() && t.list().len() == 1);
}

fn review() -> Review {
    Review {
        of: "codex".into(),
        id: "from".into(),
        title: "Review: the menu".into(),
    }
}
/// A review of a conversation that changed something, by `t`.
fn reviewing() -> (Test, Test) {
    let (from, t) = (runs(&[]), runs(&[]));
    Turn::start(&from, "from", "1", "edit").end();
    t.begin_review("a", &from, review()).unwrap();
    (from, t)
}
fn asked_the_person(t: &Turn) -> bool {
    t.2.iter()
        .any(|u| matches!(u.event, Event::Permission { .. }))
}

#[test]
fn a_review_never_lets_it_write() {
    let (_from, t) = reviewing();
    for (n, words) in [
        "wants edit",
        "wants delete",
        "wants move",
        "wants other",
        "wants switch_mode",
        "wants nothing said",
        "wants edit as codex",
        "wants openlen as codex",
        "wants a tool as codex",
        "wants a tool as claude",
        "wants a told tool as codex",
        "wants a secret",
        "wants a secret by its input",
        "leaves the plan and wants edit",
    ]
    .into_iter()
    .enumerate()
    {
        let mut turn = Turn::start(&t, "a", &n.to_string(), words);
        assert_eq!(turn.end(), ended("ok", None), "{words}");
        assert!(!asked_the_person(&turn), "{words}");
        assert!(turn.text().starts_with("no "), "{words}: {}", turn.text());
    }
    // Nor by the rules of who chose not to be asked.
    let mut l = launch(&[]);
    l.lets = Some(Arc::new(|_: &str, _: &_, _: &[PathBuf], _: Option<&_>| {
        true
    }));
    let sure = with(l, Duration::from_millis(400));
    sure.begin_review("a", &_from, review()).unwrap();
    let mut turn = Turn::start(&sure, "a", "1", "wants edit");
    turn.end();
    assert!(turn.text().starts_with("no "));
}

#[test]
fn what_was_in_a_secret_file_is_not_told_under_its_new_name() {
    let t = runs(&[]);
    Turn::start(&t, "a", "1", "codex moves").end();
    let turns = t.history().read(&t.whose("a").unwrap(), "a").unwrap();
    let said = len_desktop::review::text(&turns, None, &[]).unwrap();
    assert!(
        said.contains("config.txt") && !said.contains("KEY="),
        "{said}"
    );
}

#[test]
fn a_review_still_asks_for_commands() {
    let (_from, t) = reviewing();
    for (run, words) in [
        ("1", "wants a command"),
        ("2", "wants a told command"),
        ("3", "wants a page"),
    ] {
        let mut turn = Turn::start(&t, "a", run, words);
        let id = turn.permission();
        t.decide("main", &turn.0, &id, "once").unwrap();
        assert_eq!(turn.end(), ended("ok", None));
        assert!(turn.text().starts_with("once "));
    }
    // Any other conversation is asked for everything, as always.
    let mut turn = Turn::start(&t, "b", "1", "wants edit");
    turn.permission();
}

#[test]
fn a_review_goes_in_plan_whatever_was_chosen_and_without_openlen() {
    let (_from, t) = reviewing();
    let all = || Pick {
        mode: Some("acceptEdits".into()),
        ..Pick::default()
    };
    for (run, words) in [("1", "seen"), ("2", "leave the plan"), ("3", "seen")] {
        let mut turn = Turn::with(&t, "a", run, words, all());
        turn.end();
        assert!(words != "seen" || turn.text().contains("mode\":\"plan\""));
    }
    let mut turn = Turn::start(&t, "a", "4", "servers");
    turn.end();
    assert!(turn.text().contains("servers\":[]"), "{}", turn.text());
}

#[test]
fn claude_has_nothing_to_edit_with_in_a_review_also_on_coming_back() {
    let (_from, t) = reviewing();
    let place = |runs: &Runs, id: &str, run: &str| {
        let mut turn = Turn::start(runs, id, run, "place");
        turn.end();
        turn.text()
    };
    let none = "disallowedTools\":[\"Edit\",\"MultiEdit\",\"Write\",\"NotebookEdit\"]";
    assert!(place(&t, "a", "1").contains(none));
    assert!(!place(&t, "b", "1").contains("disallowedTools"));
    t.shutdown();
    let again = reopened(&t, "me", &[]);
    assert!(place(&again, "a", "2").contains(none));
}

#[test]
fn a_review_works_where_the_other_did() {
    let (from, t) = (runs(&[]), runs(&[]));
    let (one, two) = (Folder::new(), Folder::new());
    for f in [&one, &two] {
        std::fs::create_dir_all(&f.0).unwrap();
        from.add_folder("from", f.0.clone());
    }
    Turn::start(&from, "from", "1", "edit").end();
    t.begin_review("a", &from, review()).unwrap();
    assert_eq!(
        (t.folders("a").folder, t.folders("a").more),
        (one.0.clone(), vec![two.0.clone()])
    );
}

#[test]
fn a_review_is_still_one_after_a_restart() {
    let (_from, t) = reviewing();
    Turn::start(&t, "a", "1", "hello").end();
    t.shutdown();
    let again = reopened(&t, "me", &[]);
    assert_eq!(again.review_of("a"), Some(review()));
    let mut turn = Turn::start(&again, "a", "2", "wants edit");
    turn.end();
    assert!(turn.text().starts_with("no "));
    let list = again.history().list(&[(None, "me".into())]);
    assert_eq!(list[0].title, "Review: the menu");
    // The person's own name for it stays.
    again.history().rename("me", "a", "Mine").unwrap();
    Turn::start(&again, "a", "3", "hello").end();
    let list = again.history().list(&[(None, "me".into())]);
    assert_eq!(list[0].title, "Mine");
    assert_eq!(again.review_of("a"), Some(review()));
}

#[test]
fn a_chat_at_work_or_gone_is_not_reviewed() {
    let (from, t) = (runs(&[]), runs(&[]));
    assert_eq!(t.begin_review("a", &from, review()), Err("stale"));
    let mut turn = Turn::start(&from, "from", "1", "hang");
    turn.until(|e| matches!(e, Event::Delta { .. }));
    assert_eq!(t.begin_review("a", &from, review()), Err("busy"));
    from.cancel("main", &turn.0);
    turn.end();
    Turn::start(&t, "used", "1", "hello").end();
    assert_eq!(t.begin_review("used", &from, review()), Err("stale"));
    assert_eq!(t.begin_review("../a", &from, review()), Err("stale"));
    assert_eq!(t.review_of("a"), None);
}

#[test]
fn a_review_that_goes_on_in_another_chat_is_still_one() {
    let (_from, t) = reviewing();
    Turn::start(&t, "a", "1", "hello").end();
    t.go_on("b", &t, "claude", "a").unwrap();
    assert_eq!(t.review_of("b"), Some(review()));
    let mut turn = Turn::start(&t, "b", "1", "wants edit");
    turn.end();
    assert!(turn.text().starts_with("no "));
}

#[test]
fn leaving_a_review_unsent_leaves_nothing() {
    let (_from, t) = reviewing();
    assert_eq!(t.review_of("a"), Some(review()));
    t.leave("a");
    assert_eq!(t.review_of("a"), None);
    assert!(!t.history().has("a"));
}

#[test]
fn a_chat_goes_on_from_another_agents() {
    let (from, t) = (runs(&[]), runs(&[]));
    let (one, two) = (Folder::new(), Folder::new());
    for f in [&one, &two] {
        std::fs::create_dir_all(&f.0).unwrap();
        from.add_folder("from", f.0.clone());
    }
    Turn::start(&from, "from", "1", "Fix the menu").end();
    Turn::start(&from, "from", "2", "hello").end();
    let file = from.folder.0.join("from.json");
    let before = std::fs::read(&file).unwrap();
    t.go_on("a", &from, "codex", "from").unwrap();
    let earlier = t.earlier_of("a").unwrap();
    assert_eq!(
        (earlier.of.as_str(), earlier.until.as_str()),
        ("codex", "2")
    );
    assert!(!t.history().has("a"));
    Turn::start(&t, "a", "1", "go on").end();
    let place = |t: &Runs| (t.folders("a").folder, t.folders("a").more);
    assert_eq!(place(&t), (one.0.clone(), vec![two.0.clone()]));
    // The one it comes from stays as it was.
    assert_eq!(std::fs::read(&file).unwrap(), before);
    t.shutdown();
    let again = reopened(&t, "me", &[]);
    assert_eq!(again.earlier_of("a"), Some(earlier.clone()));
    assert_eq!(place(&again), place(&t));
    let title = || {
        again.history().list(&[(None, "me".into())])[0]
            .title
            .clone()
    };
    assert_eq!(title(), "Fix the menu");
    again.history().rename("me", "a", "Mine").unwrap();
    again.history().rename("me", "a", "").unwrap();
    assert_eq!(title(), "Fix the menu");
    let (turns, before) = again.told("a").unwrap();
    assert_eq!((turns.len(), before), (1, Some(earlier)));
}

#[test]
fn what_somebody_else_said_is_not_told() {
    let first = runs(&[]);
    Turn::start(&first, "a", "1", "hello").end();
    assert!(first.told("a").is_some());
    first.shutdown();
    let other = reopened(&first, "somebody else", &[]);
    Turn::start(&other, "b", "1", "hello").end();
    assert!(other.told("b").is_some());
    assert!(other.told("a").is_none());
}

#[test]
fn the_conversation_goes_again_after_one_that_never_got_there() {
    let (from, first) = (runs(&[]), runs(&[]));
    Turn::start(&from, "from", "1", "hello").end();
    first.shutdown();
    let mut l = launch(&[]);
    let times = Arc::new(AtomicU32::new(0));
    let (count, good) = (times.clone(), ready("me", &[]));
    l.check = Box::new(
        move |folder, own| match count.fetch_add(1, Ordering::SeqCst) {
            0 => Err("signedOut"),
            _ => good(folder, own),
        },
    );
    let t = Runs::new(l, Duration::from_millis(400), first.folder.history());
    t.go_on("a", &from, "codex", "from").unwrap();
    let file = first.folder.0.join("conversation.md");
    std::fs::create_dir_all(&first.folder.0).unwrap();
    std::fs::write(&file, "what was said").unwrap();
    let said = len_desktop::files::Attached {
        name: "conversation.md".into(),
        path: file,
        size: 13,
    };
    let one = Message {
        text: "hello".into(),
        files: vec![said],
        ..Message::default()
    };
    let (tx, rx) = channel();
    let first_key = key("a", "1");
    let sent = t.start("main", first_key.clone(), one, move |u| {
        let _ = tx.send(u);
    });
    sent.unwrap();
    let end = Turn(first_key, rx, vec![]).end();
    assert_eq!(end, ended("failed", Some("signedOut")));
    // Written again instead of tried again: without it the agent would know nothing.
    Turn::start(&t, "a", "2", "hello").end();
    Turn::start(&t, "a", "3", "hello").end();
    let turns = t.history().read("me", "a").unwrap();
    let names: Vec<_> = turns.iter().map(|t| t.files.len()).collect();
    assert_eq!(names, [1, 0]);
}

#[test]
fn what_was_secret_is_known_without_the_chat_that_said_so() {
    let from = Folder::new();
    let history = from.history();
    let change = |id: &str, path: &str, secret| len_desktop::history::Turn {
        id: id.into(),
        changes: vec![Change {
            id: "e".into(),
            edits: vec![Edit {
                path: path.into(),
                line: None,
                old: None,
                new: "KEY".into(),
                long: false,
                secret,
            }],
        }],
        ..Default::default()
    };
    let place = Folders::default();
    let save = |id: &str, origin: &Origin, turn| {
        history
            .save("me", &None, id, None, None, &place, origin, &turn)
            .unwrap();
    };
    save(
        "one",
        &Origin::default(),
        change("1", "C:/w/keys.txt", true),
    );
    let earlier = history.leave_off("claude", "one");
    let origin = Origin {
        earlier,
        ..Origin::default()
    };
    save("two", &origin, change("2", "C:/w/Keys.txt", false));
    history.delete("me", "one").unwrap();
    let known = history.leave_off("codex", "two").unwrap().secret;
    let turns = history.read("me", "two").unwrap();
    let said = len_desktop::review::text(&turns, None, &known).unwrap();
    assert!(!said.contains("KEY"), "{said}");
}

#[test]
fn not_from_one_at_work_nor_gone() {
    let (from, t) = (runs(&[]), runs(&[]));
    assert_eq!(t.go_on("a", &from, "codex", "from"), Err("stale"));
    let mut turn = Turn::start(&from, "from", "1", "hang");
    turn.until(|e| matches!(e, Event::Delta { .. }));
    assert_eq!(t.go_on("a", &from, "codex", "from"), Err("busy"));
    from.cancel("main", &turn.0);
    turn.end();
    Turn::start(&t, "used", "1", "hello").end();
    assert_eq!(t.go_on("used", &from, "codex", "from"), Err("stale"));
    assert_eq!(t.go_on("../a", &from, "codex", "from"), Err("stale"));
    assert_eq!((t.earlier_of("a"), t.earlier_of("used")), (None, None));
}

#[test]
fn left_unsent_leaves_nothing() {
    let (from, t) = (runs(&[]), runs(&[]));
    Turn::start(&from, "from", "1", "hello").end();
    t.go_on("a", &from, "codex", "from").unwrap();
    t.leave("a");
    assert_eq!(t.earlier_of("a"), None);
    assert!(!t.history().has("a"));
}

#[test]
fn a_review_goes_on_with_another_agent_as_one() {
    let (_from, by) = reviewing();
    Turn::start(&by, "a", "1", "hello").end();
    let t = runs(&[]);
    t.go_on("b", &by, "gemini", "a").unwrap();
    assert_eq!(t.review_of("b"), Some(review()));
    let mut turn = Turn::start(&t, "b", "1", "wants edit");
    turn.end();
    assert!(turn.text().starts_with("no "));
    assert_eq!(t.earlier_of("b").unwrap().id, "a");
}

fn add(t: &Runs, turn: &Turn, text: &str) -> Result<bool, &'static str> {
    t.add("main", &turn.0, text, &[], &[])
}

#[test]
fn what_is_added_while_it_works_goes_into_the_same_turn() {
    let t = runs(&[("FAKE_STEERS", "1")]);
    let mut turn = Turn::start(&t, "a", "1", "works");
    turn.until(|e| matches!(e, Event::Delta { .. }));
    let place = Folder::new();
    std::fs::create_dir_all(&place.0).unwrap();
    std::fs::write(place.0.join("n.txt"), "note").unwrap();
    let files = Files::new(place.0.join("pasted"));
    let shown = files.admit(vec![place.0.join("n.txt")]);
    let held = files.find(&[shown[0].id.clone()]).unwrap();
    assert_eq!(t.add("main", &turn.0, "blue", &held, &[]), Ok(true));
    assert_eq!(add(&t, &turn, "finish"), Ok(true));
    assert_eq!(turn.end(), ended("ok", None));
    assert!(turn.text().starts_with("half +blue+"), "{}", turn.text());
    // It is read again after a restart, with its file, and whoever goes on hears all of it.
    let kept = &t.folder.history().read("me", "a").unwrap()[0];
    assert_eq!(kept.added, ["blue", "finish"]);
    assert_eq!(kept.files[0].name, "n.txt");
    assert_eq!(kept.asked(), "works\n\nblue\n\nfinish");
}

#[test]
fn what_is_written_before_it_hears_the_message_goes_in_too() {
    let t = runs(&[("FAKE_STEERS", "1"), ("FAKE_SLOW", "400")]);
    let mut turn = Turn::start(&t, "a", "1", "works");
    assert_eq!(add(&t, &turn, "finish"), Ok(true));
    assert_eq!(turn.end(), ended("ok", None));
}

#[test]
fn what_cant_go_in_waits() {
    let cant = runs(&[]);
    let mut turn = Turn::start(&cant, "a", "1", "works");
    assert_eq!(add(&cant, &turn, "blue"), Ok(false));
    cant.cancel("main", &turn.0);
    turn.end();
    let t = runs(&[("FAKE_STEERS", "1")]);
    let mut turn = Turn::start(&t, "a", "1", "works");
    turn.until(|e| matches!(e, Event::Delta { .. }));
    assert_eq!(add(&t, &turn, "too late"), Ok(false));
    assert_eq!(add(&t, &turn, "/compact now"), Ok(false));
    assert_eq!(add(&t, &turn, "/src/a.ts is wrong"), Ok(true));
    // Nobody else's window adds to it.
    assert_eq!(t.add("other", &turn.0, "x", &[], &[]), Err("stale"));
    t.cancel("main", &turn.0);
    turn.end();
    assert_eq!(add(&t, &turn, "blue"), Ok(false));
    assert!(!turn.text().contains("blue"));
    let kept = &t.folder.history().read("me", "a").unwrap()[0];
    assert_eq!(kept.added, ["/src/a.ts is wrong"]);
}

#[test]
fn its_tasks_are_told_and_kept() {
    let t = runs(&[]);
    let mut turn = Turn::start(&t, "a", "1", "tasks");
    assert_eq!(turn.end(), ended("ok", None));
    let told = turn.2.iter().filter_map(|u| match &u.event {
        Event::Tasks { tasks } => Some(
            tasks
                .iter()
                .map(|t| format!("{} {}", t.content, t.status))
                .collect::<Vec<_>>(),
        ),
        _ => None,
    });
    let told: Vec<_> = told.collect();
    let last = ["Read completed", "Write in_progress"];
    assert_eq!(
        told,
        [vec!["Read in_progress", "Write pending"], last.to_vec()]
    );
    let kept = &t.folder.history().read("me", "a").unwrap()[0];
    assert_eq!(
        serde_json::json!(kept.tasks),
        serde_json::json!([{"content": "Read", "status": "completed"}, {"content": "Write", "status": "in_progress"}])
    );
}

#[test]
fn the_branch_goes_with_the_folder() {
    let t = runs(&[]);
    assert_eq!(t.runs.folders("a").branch, None);
    let place = Folder::new();
    std::fs::create_dir_all(place.0.join(".git")).unwrap();
    std::fs::write(place.0.join(".git/HEAD"), "ref: refs/heads/one\n").unwrap();
    t.add_folder("a", place.0.clone());
    assert_eq!(t.runs.folders("a").branch.as_deref(), Some("one"));
}

#[test]
fn the_browser_asks_in_the_turn_and_never_after_it() {
    let runs = runs(&[]);
    let site = || SiteAsk {
        host: "example.com".into(),
        home: false,
    };
    assert!(runs.ask_site("a", site()).is_none() && runs.now("a").is_none());
    let mut t = Turn::start(&runs, "a", "1", "ask");
    t.permission();
    assert_eq!(runs.now("a").unwrap().run, "1");
    let hears = runs.ask_site("a", site()).unwrap();
    let id = t.permission();
    let Event::Permission { site: asked, .. } = &t.2.last().unwrap().event else {
        unreachable!()
    };
    assert_eq!(asked.as_ref(), Some(&site()));
    assert!(runs.decide("main", &t.0, &id, "other").is_err());
    assert!(runs.decide("main", &t.0, &id, "yes").is_err());
    runs.decide("main", &t.0, &id, "chat").unwrap();
    assert_eq!(hears.recv(), Ok(Some(Until::Chat)));
    for (option, until) in [
        ("app", Some(Until::App)),
        ("always", Some(Until::Always)),
        ("no", None),
    ] {
        let hears = runs.ask_site("a", site()).unwrap();
        let id = t.permission();
        runs.decide("main", &t.0, &id, option).unwrap();
        assert_eq!(hears.recv(), Ok(until));
    }
    // Of their own network, only that time.
    let home = SiteAsk {
        host: "192.168.1.1".into(),
        home: true,
    };
    let hears = runs.ask_site("a", home).unwrap();
    let id = t.permission();
    assert!(runs.decide("main", &t.0, &id, "always").is_err());
    runs.decide("main", &t.0, &id, "yes").unwrap();
    assert_eq!(hears.recv(), Ok(Some(Until::Chat)));
    let hears = runs.ask_site("a", site()).unwrap();
    t.permission();
    runs.cancel("main", &t.0);
    t.end();
    assert!(hears.recv().is_err());
    assert!(runs.ask_site("a", site()).is_none());
}

#[test]
fn it_asks_in_the_turn_to_see_the_chats_with_another() {
    let runs = runs(&[]);
    let ask = ChatsAsk {
        of: Who::Codex,
        same: false,
    };
    assert!(runs.ask_chats("a", ask).is_none());
    let mut t = Turn::start(&runs, "a", "1", "ask");
    let first = t.permission();
    let hears = runs.ask_chats("a", ask).unwrap();
    let id = t.permission();
    let said = serde_json::to_value(&t.2.last().unwrap().event).unwrap();
    assert_eq!(said["chats"], json!({"of": "codex", "same": false}));
    runs.decide("main", &t.0, &id, "yes").unwrap();
    assert_eq!(hears.recv(), Ok(true));
    runs.decide("main", &t.0, &first, "no").unwrap();
    t.end();
}

#[test]
fn a_helper_works_under_the_step_that_launched_it() {
    let runs = runs(&[]);
    let mut t = Turn::start(&runs, "a", "1", "helpers");
    t.end();
    // What they say is theirs.
    assert_eq!(t.text(), "Meanwhile");
    let turns = runs.history().read(&runs.whose("a").unwrap(), "a").unwrap();
    let kept: Vec<_> = turns[0]
        .tools
        .iter()
        .map(|s| {
            let (of, output) = (s.of.as_deref(), s.output.as_deref());
            (s.id.as_str(), s.state.as_str(), s.helper, of, output)
        })
        .collect();
    assert_eq!(
        kept,
        [
            ("h1", "done", true, None, Some("The menu is fine")),
            ("s1", "done", false, Some("h1"), None),
            ("h1b", "done", false, Some("h1"), None),
            ("s2", "failed", false, Some("h1"), Some("2 failed")),
            ("h2", "done", true, None, Some("There are 3")),
            ("s3", "done", false, Some("h2"), None),
        ]
    );
    // Its launch being over isn't its end.
    let h2 = t.2.iter().filter_map(|u| match &u.event {
        Event::Tool { id, state, .. } if id == "h2" => Some(*state),
        _ => None,
    });
    assert_eq!(h2.collect::<Vec<_>>(), ["running", "done"]);
}

#[test]
fn a_helper_of_codexs_is_its_launch_until_it_ends() {
    let runs = codex();
    let mut t = Turn::start(&runs, "a", "1", "codex helpers");
    t.end();
    let turns = runs.history().read(&runs.whose("a").unwrap(), "a").unwrap();
    let kept = turns[0].tools.iter();
    let kept: Vec<_> = kept
        .map(|s| (s.label.as_str(), s.state.as_str(), s.helper))
        .collect();
    assert_eq!(
        kept,
        [
            ("one", "done", true),
            ("two", "failed", true),
            ("three", "done", true),
            // One nobody saw launched is a step like any other.
            ("completed subagent other", "done", false),
        ]
    );
    let one = t.2.iter().filter_map(|u| match &u.event {
        Event::Tool { id, state, .. } if id == "c-one" => Some(*state),
        _ => None,
    });
    assert_eq!(one.collect::<Vec<_>>(), ["running", "done"]);
}

#[test]
fn a_file_is_given_from_the_folder_and_from_nowhere_else() {
    let runs = runs(&[]);
    let none = runs.present("a", &json!({"files": [{"path": "a.pdf"}]}));
    assert!(none.is_err());
    let place = Folder::new();
    let out = Folder::new();
    std::fs::create_dir_all(&place.0).unwrap();
    std::fs::create_dir_all(&out.0).unwrap();
    std::fs::write(place.0.join("a.pdf"), "one").unwrap();
    std::fs::write(place.0.join(".env"), "KEY=1").unwrap();
    std::fs::write(out.0.join("b.pdf"), "two").unwrap();
    runs.add_folder("a", place.0.clone());
    let mut t = Turn::start(&runs, "a", "1", "hang");
    t.until(|e| matches!(e, Event::Delta { .. }));
    let give = |path: &str| {
        runs.present(
            "a",
            &json!({"files": [{"path": path, "description": " The menu "}]}),
        )
    };
    give("a.pdf").unwrap();
    // Again, it is the same card.
    give(&place.0.join("a.pdf").to_string_lossy()).unwrap();
    for no in [
        ".env",
        "gone.pdf",
        "",
        ".",
        &out.0.join("b.pdf").to_string_lossy(),
    ] {
        assert!(give(no).is_err(), "{no}");
    }
    assert!(runs.present("a", &json!({"files": []})).is_err());
    let given = t.until(|e| matches!(e, Event::Delivered { .. }));
    let Event::Delivered { files } = given else {
        unreachable!()
    };
    let one = &files[0];
    assert_eq!((one.name.as_str(), one.size), ("a.pdf", 3));
    assert_eq!(one.description.as_deref(), Some("The menu"));
    assert_eq!(
        std::fs::read(runs.delivered("a", &one.id).unwrap()).unwrap(),
        b"one"
    );
    runs.cancel("main", &t.0);
    t.end();
    assert!(give("a.pdf").is_err());
    // It is kept, once, and looked at again when it is opened.
    let turns = runs.history().read(&runs.whose("a").unwrap(), "a").unwrap();
    assert_eq!(turns[0].delivered, files);
    assert!(runs.delivered("a", &one.id).is_ok());
    assert_eq!(runs.delivered("a", "another"), Err("stale"));
    std::fs::remove_file(place.0.join("a.pdf")).unwrap();
    assert_eq!(runs.delivered("a", &one.id), Err("fileGone"));
}
