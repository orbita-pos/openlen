//! What the app keeps for Len's team, whatever the window asks.

use len_desktop::{
    accounts::Accounts,
    acp::{hidden, say, Launch, Ready},
    commands::Who,
    dialect::Dialect,
    history::History,
    len::writes_to_len,
    runs::{Event, Key, Runs, Update},
    team::{Order, Team},
};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{channel, Receiver},
        Arc,
    },
    time::Duration,
};

const LONG: Duration = Duration::from_secs(60);

struct Test {
    team: Arc<Team>,
    runs: Runs,
    dir: PathBuf,
}
impl Test {
    fn new(way: Option<&'static str>) -> Test {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-team-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("work")).unwrap();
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
                    way: way.map(Into::into),
                    env: vec![],
                })
            }),
        };
        let history = History::new(dir.join("threads"));
        let accounts = Accounts::new(dir.join("accounts.json"), dir.join("accounts"));
        let grace = Duration::from_millis(400);
        Test {
            team: Arc::new(Team::new(dir.join("team.json"))),
            runs: Runs::with_accounts(launch, grace, history, Arc::new(accounts)),
            dir,
        }
    }
    /// With a folder and Gemini in it.
    fn on(way: Option<&'static str>) -> Test {
        let t = Test::new(way);
        t.team.choose("p", t.work());
        t.team.set("p", true, vec![Who::Gemini], "default").unwrap();
        t
    }
    fn work(&self) -> PathBuf {
        self.dir.join("work")
    }
    fn admit(&self, id: &str, used: Option<f64>) -> Result<PathBuf, &'static str> {
        self.team.admit("p", Who::Gemini, id, used)
    }
    fn start(&self, id: &str, text: &str, limit: Duration) -> Receiver<Update> {
        let (tx, rx) = channel();
        let order = Order {
            window: "main",
            project: "p",
            agent: Who::Gemini,
            id,
            text: text.into(),
        };
        let sink = move |u| {
            let _ = tx.send(u);
        };
        self.team
            .start(&self.runs, order, None, limit, sink)
            .unwrap();
        rx
    }
}
impl Drop for Test {
    fn drop(&mut self) {
        self.runs.shutdown();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn until(rx: &Receiver<Update>, done: impl Fn(&Event) -> bool) -> Event {
    loop {
        let u = rx
            .recv_timeout(Duration::from_secs(20))
            .expect("it never came");
        if done(&u.event) {
            return u.event;
        }
    }
}
fn end(rx: &Receiver<Update>) -> (&'static str, Option<&'static str>) {
    match until(rx, |e| matches!(e, Event::End { .. })) {
        Event::End { reason, code, .. } => (reason, code),
        _ => unreachable!(),
    }
}
fn asked(rx: &Receiver<Update>) -> String {
    match until(rx, |e| matches!(e, Event::Permission { .. })) {
        Event::Permission { id, .. } => id,
        _ => unreachable!(),
    }
}
fn key(id: &str) -> Key {
    Key {
        thread_id: id.into(),
        run_id: id.into(),
        project_id: "team".into(),
    }
}

#[test]
fn off_by_default_and_never_on_without_a_folder() {
    let t = Test::new(None);
    let first = t.team.of("p");
    assert!(!first.team.on && first.team.folder.is_none() && first.team.mode == "default");
    assert_eq!(first.device.len(), 36);
    let on = |mode| t.team.set("p", true, vec![Who::Gemini, Who::Claude], mode);
    assert_eq!(on("default").err(), Some("noFolder"));
    assert_eq!(t.admit("a", None), Err("teamOff"));
    t.team.choose("p", t.work());
    assert_eq!(on("auto").err(), Some("badMode"));
    assert!(!t.team.of("p").team.on);
    // Only the ones this version lets in.
    assert_eq!(on("acceptEdits").unwrap().team.agents, [Who::Gemini]);
    // After a restart, the same computer and the same choice; another project has none.
    let again = Team::new(t.dir.join("team.json"));
    assert_eq!(again.of("p").device, first.device);
    assert!(again.of("p").team.on && again.of("p").team.mode == "acceptEdits");
    assert!(!again.of("q").team.on);
}

#[test]
fn the_folder_is_the_persons_and_no_other() {
    let t = Test::on(None);
    assert_eq!(t.admit("a", None), Ok(t.work()));
    t.team.over("a");
    let rx = t.start("b", "place", LONG);
    let mut said = String::new();
    until(&rx, |e| {
        matches!(e, Event::Delta { .. }) || matches!(e, Event::End { .. })
    });
    end(&rx);
    let kept = t.runs.history().read("me", "b").unwrap();
    said.push_str(&kept[0].answer);
    let place: serde_json::Value = serde_json::from_str(&said).unwrap();
    assert_eq!(place["cwd"], t.work().to_string_lossy().as_ref());
}

#[test]
fn a_folder_that_is_gone_starts_nothing() {
    let t = Test::on(None);
    std::fs::remove_dir_all(t.work()).unwrap();
    assert_eq!(t.admit("a", None), Err("folderGone"));
    assert!(!t.team.is_running("a"));
}

#[test]
fn one_at_a_time_and_eight_for_each_message() {
    let t = Test::on(None);
    for n in 0..8 {
        let id = format!("r{n}");
        t.admit(&id, None).unwrap();
        assert!(t.team.is_running(&id));
        assert_eq!(t.admit("other", None), Err("teamBusy"));
        t.team.over("other"); // not that one
        assert!(t.team.is_running(&id));
        t.team.over(&id);
    }
    assert_eq!(t.admit("ninth", None), Err("teamLimit"));
    t.team.asked();
    assert!(t.admit("ninth", None).is_ok());
    for (method, path, is) in [
        ("POST", "/api/agent", true),
        ("post", "/api/agent?x=1", true),
        ("GET", "/api/agent", false),
        ("POST", "/api/agent/device-runs/a/beat", false),
    ] {
        assert_eq!(writes_to_len(method, path), is, "{method} {path}");
    }
}

#[test]
fn over_ninety_percent_it_does_not_start_and_unknown_does() {
    let t = Test::on(None);
    assert_eq!(t.admit("a", Some(90.1)), Err("planLimit"));
    assert!(t.admit("a", Some(90.0)).is_ok());
    t.team.over("a");
    assert!(t.admit("a", None).is_ok());
}

#[test]
fn an_account_paid_apart_sends_nothing() {
    let t = Test::on(Some("API key"));
    let rx = t.start("a", "hello", LONG);
    assert_eq!(end(&rx), ("failed", Some("paidApart")));
    assert!(!t.runs.history().has("a"));
    assert!(!t.team.is_running("a"));
}

#[test]
fn thirty_minutes_without_counting_what_waits_for_the_person() {
    let t = Test::on(None);
    // Starting it counts, and with every test at once that takes a while.
    let limit = Duration::from_secs(5);
    let rx = t.start("a", "ask", limit);
    let id = asked(&rx);
    std::thread::sleep(limit * 2);
    assert!(t.team.is_running("a"), "waiting for the person isn't work");
    t.runs.decide("main", &key("a"), &id, "once").unwrap();
    assert_eq!(end(&rx), ("ok", None));
    let rx = t.start("b", "hang", limit);
    assert_eq!(end(&rx), ("limit", Some("tooLong")));
    assert!(!t.team.is_running("b"));
}

#[test]
fn once_done_its_agent_is_closed_and_the_conversation_stays() {
    let alive = |pid: &str| {
        let out = std::process::Command::new("tasklist")
            .args(["/NH", "/FI", &format!("PID eq {pid}")])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(pid)
    };
    let t = Test::on(None);
    // By itself, and stopped for working too long.
    for (id, text, limit, reason) in [
        ("a", "pid", LONG, "ok"),
        ("b", "child", Duration::from_secs(5), "limit"),
    ] {
        let rx = t.start(id, text, limit);
        assert_eq!(end(&rx).0, reason);
        let said = t.runs.history().read("me", id).unwrap()[0].answer.clone();
        let pid = said.split(' ').next().unwrap();
        assert!(pid.parse::<u32>().is_ok(), "{said}");
        let gone = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(200));
            !alive(pid)
        });
        assert!(gone, "{id}: its agent is still open");
        assert!(t.runs.history().has(id));
    }
}

#[test]
fn a_command_that_never_answers_is_closed_in_time() {
    let node = |code: &str| {
        let mut command = hidden("node");
        command.args(["-e", code]);
        command
    };
    let limit = Duration::from_secs(10);
    let said = say(
        &mut node("console.log('x'.repeat(200000)); process.exitCode = 3"),
        limit,
    );
    let said = said.unwrap();
    assert_eq!((said.stdout.len(), said.status.code()), (200_001, Some(3)));
    for code in [
        "setInterval(() => {}, 1e3)",
        // It says all it had to say, and stays.
        "require('fs').closeSync(1); setInterval(() => {}, 1e3)",
    ] {
        let started = std::time::Instant::now();
        let late = say(&mut node(code), Duration::from_secs(1)).unwrap_err();
        assert_eq!(late.kind(), std::io::ErrorKind::TimedOut);
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}

#[test]
fn settled_says_whether_it_was_allowed() {
    let t = Test::on(None);
    for (id, option, yes) in [("a", "once", true), ("b", "no", false)] {
        let rx = t.start(id, "ask", LONG);
        let asked = asked(&rx);
        t.runs.decide("main", &key(id), &asked, option).unwrap();
        let settled = until(&rx, |e| matches!(e, Event::Settled { .. }));
        assert!(matches!(settled, Event::Settled { allowed, .. } if allowed == Some(yes)));
        end(&rx);
    }
    let rx = t.start("c", "withdraw", LONG);
    let settled = until(&rx, |e| matches!(e, Event::Settled { .. }));
    assert!(matches!(settled, Event::Settled { allowed: None, .. }));
    end(&rx);
    // And each step says what kind it is.
    let rx = t.start("d", "fetches", LONG);
    let step = until(&rx, |e| matches!(e, Event::Tool { state: "done", .. }));
    assert!(matches!(step, Event::Tool { kind: Some(k), .. } if k == "fetch"));
    end(&rx);
}

#[test]
fn it_stays_in_the_usual_account() {
    let t = Test::on(None);
    let work = t
        .runs
        .accounts()
        .add("Work", |_| Ok(()), |_| Ok("w".into()));
    assert_eq!(t.runs.home_of("one of the person's"), work.unwrap());
    let rx = t.start("t1", "hello", LONG);
    assert_eq!(t.runs.home_of("t1"), None);
    assert_eq!(end(&rx).0, "ok");
    assert_eq!(t.runs.home_of("t1"), None);
}
