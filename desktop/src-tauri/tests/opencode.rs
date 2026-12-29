use len_desktop::{
    accounts::Accounts,
    history::History,
    models::Pick,
    opencode::{self, OpenCode},
    opencode_setup::Package,
    runs::{Event, Key, Message, Runs, Update},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{channel, Receiver},
        Arc, Mutex, Once,
    },
    time::Duration,
};
use tauri::Url;

const PLAN: &str = "opencode-go/glm";
const BALANCE: &str = "opencode/gpt";
const FREE: &str = "opencode/big-pickle";

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static ONCE: Once = Once::new();
        // As if they were in the person's own.
        ONCE.call_once(|| {
            for name in ["OPENCODE_API_KEY", "OPENCODE_CONFIG", "opencode_flags"] {
                std::env::set_var(name, "theirs");
            }
        });
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-opencode-{}-{n}", std::process::id()));
        fs::create_dir_all(dir.join("work")).unwrap();
        Place(dir.canonicalize().map(plain).unwrap())
    }
    fn work(&self) -> PathBuf {
        self.0.join("work")
    }
    fn opencode(&self) -> Arc<OpenCode> {
        let fake = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fake-opencode.mjs");
        let args = vec![fake.into()];
        Arc::new(OpenCode::of(self.0.join("home"), "node".into(), args))
    }
    fn runs(&self, opencode: Arc<OpenCode>) -> Runs {
        let history = History::new(self.0.join("threads"));
        Runs::new(
            opencode::launch(self.work(), opencode),
            Duration::from_secs(5),
            history,
        )
    }
    /// Who is signed in, and how the next sign-in goes.
    fn account(&self, its: Value) {
        fs::write(self.0.join("account"), its.to_string()).unwrap();
    }
    fn lines(&self, file: &str) -> Vec<String> {
        let all = fs::read_to_string(self.0.join(file)).unwrap_or_default();
        all.lines().map(str::to_owned).collect()
    }
    fn call(&self) -> Value {
        serde_json::from_str(self.lines("calls").last().unwrap()).unwrap()
    }
    fn heard(&self, what: &str) -> usize {
        self.lines("heard").iter().filter(|l| *l == what).count()
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn plain(path: PathBuf) -> PathBuf {
    let short = path.to_str().and_then(|p| p.strip_prefix(r"\\?\"));
    short.map(PathBuf::from).unwrap_or(path)
}

struct Turn {
    key: Key,
    events: Receiver<Update>,
    seen: Vec<Event>,
}
impl Turn {
    fn new(runs: &Runs, run: &str, text: &str, model: Option<&str>, mode: &str) -> Turn {
        let (tx, events) = channel();
        let key = Key {
            thread_id: "a".into(),
            run_id: run.into(),
            project_id: "local".into(),
        };
        let message = Message {
            text: text.into(),
            pick: Pick {
                model: model.map(str::to_owned),
                mode: Some(mode.into()),
                ..Pick::default()
            },
            ..Message::default()
        };
        let sink = move |u| {
            let _ = tx.send(u);
        };
        runs.start("main", key.clone(), message, sink).unwrap();
        let seen = vec![];
        Turn { key, events, seen }
    }
    /// Until it asks or ends.
    fn next(&mut self) -> Event {
        loop {
            let update = self.events.recv_timeout(Duration::from_secs(20)).unwrap();
            self.seen.push(update.event.clone());
            if matches!(update.event, Event::Permission { .. } | Event::End { .. }) {
                return update.event;
            }
        }
    }
    fn end(&mut self) -> (String, Option<String>, Option<String>) {
        match self.next() {
            Event::End {
                reason,
                code,
                detail,
            } => (reason.into(), code.map(Into::into), detail),
            other => panic!("{other:?}"),
        }
    }
    fn changes(&self) -> Value {
        let changes = self.seen.iter().filter_map(|e| match e {
            Event::Change(c) => Some(json!(c)["edits"].clone()),
            _ => None,
        });
        changes.collect()
    }
}
fn good(turn: &mut Turn) {
    assert_eq!(turn.end(), ("ok".into(), None, None));
}
fn failed(turn: &mut Turn, code: &str) {
    assert_eq!(turn.end(), ("failed".into(), Some(code.into()), None));
}

#[test]
fn it_starts_closed() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    good(&mut Turn::new(&runs, "1", "hello", None, "default"));
    let call = place.call();
    assert_eq!(call["args"], json!(["acp"]));
    let vars = call["vars"].as_object().unwrap();
    let theirs: Vec<_> = vars.keys().filter(|k| !k.starts_with("XDG_")).collect();
    assert_eq!(
        theirs,
        [
            "OPENCODE_DISABLE_CLAUDE_CODE",
            "OPENCODE_DISABLE_FREE_MODELS",
            "OPENCODE_DISABLE_PROJECT_CONFIG"
        ]
    );
    assert!(theirs.iter().all(|k| vars[*k] == "1"));
    for own in ["DATA", "CONFIG", "CACHE", "STATE"] {
        let folder = vars[&format!("XDG_{own}_HOME")].as_str().unwrap();
        assert!(Path::new(folder).starts_with(place.0.join("home")), "{own}");
    }
    assert_eq!(call["config"], opencode::config(&place.work()));
}

#[test]
fn it_asks_for_everything_but_looking_inside() {
    let place = Place::new();
    let c = opencode::config(&place.work());
    let rule = |action: &str, resource: &str, effect: &str| json!({"action": action, "resource": resource, "effect": effect});
    assert_eq!(
        c["policies"],
        json!([
            rule("provider.use", "*", "deny"),
            rule("provider.use", "opencode", "allow"),
            rule("provider.use", "opencode-go", "allow")
        ])
    );
    assert_eq!(
        c["permissions"],
        json!([
            rule("*", "*", "ask"),
            rule("read", "*", "allow"),
            rule("glob", "*", "allow"),
            rule("read", "*.env", "ask"),
            rule("read", "*.env.*", "ask"),
            rule("external_directory", "*", "ask"),
            rule("skill", "*", "deny"),
            rule("subagent", "*", "deny"),
            rule("execute", "*", "deny"),
            rule("todowrite", "*", "allow"),
            rule("question", "*", "allow"),
        ])
    );
    assert_eq!(c["share"], "disabled");
    assert_eq!(c["automations"], false);
    assert_eq!(c["update"], "disable");
    assert_eq!(c["snapshots"], false);
    // No model but the conversation's own.
    assert_eq!(c["model"], Value::Null);
    assert_eq!(c["agents"], json!({"title": {"disabled": true}}));
}

#[test]
fn the_projects_instructions_go_by_name() {
    let place = Place::new();
    let repo = place.work();
    let deep = repo.join("a/b");
    fs::create_dir_all(&deep).unwrap();
    for file in ["../AGENTS.md", "AGENTS.md", "CLAUDE.md", "a/CLAUDE.md"] {
        fs::write(repo.join(file), "x").unwrap();
    }
    let said = |folder: &Path| opencode::config(folder)["instructions"].clone();
    // Of nobody's repository: only its own.
    assert_eq!(said(&deep), json!([]));
    assert_eq!(said(&repo), json!([repo.join("AGENTS.md")]));
    fs::create_dir(repo.join(".git")).unwrap();
    let both = json!([repo.join("AGENTS.md"), repo.join("a").join("CLAUDE.md")]);
    let told: Vec<PathBuf> = serde_json::from_value(said(&deep)).unwrap();
    let both: Vec<PathBuf> = serde_json::from_value(both).unwrap();
    assert_eq!(told, both);
}

#[test]
fn without_the_program_it_says_so() {
    let place = Place::new();
    let opencode = OpenCode::new(place.0.clone());
    let made = || Package::pinned().program(&place.0);
    assert_eq!(made(), None);
    fs::create_dir(place.0.join("2.6.7")).unwrap();
    fs::write(place.0.join("2.6.7/opencode.exe"), "half").unwrap();
    assert_eq!(made(), None);
    // Nor is it looked for while it isn't offered.
    assert_eq!(opencode.program(), Err("notOffered"));
    assert_eq!(opencode.offer(), Err("notOffered"));
    let runs = place.runs(Arc::new(opencode));
    failed(
        &mut Turn::new(&runs, "1", "hello", None, "default"),
        "notOffered",
    );
    // Nothing can be sent, but what was said is still read.
    assert_eq!(runs.account(&None), Err("notOffered"));
    assert!(runs.whose("1").is_ok());
}

#[test]
fn its_chats_are_listed_before_it_is_opened() {
    let place = Place::new();
    let first = place.runs(place.opencode());
    good(&mut Turn::new(&first, "1", "hello", None, "default"));
    first.shutdown();
    // Opened another day, and nobody has asked for it yet.
    let history = History::new(place.0.join("threads"));
    let accounts = Arc::new(Accounts::only(opencode::whose()));
    let launch = opencode::launch(place.work(), place.opencode());
    let again = Runs::with_accounts(launch, Duration::from_secs(5), history, accounts);
    let started = place.lines("heard").len();
    assert_eq!(again.list().len(), 1);
    assert!(again.whose("a").is_ok());
    assert_eq!(place.lines("heard").len(), started);
}

#[test]
fn nobody_chose_and_it_is_one_of_the_plan() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    good(&mut Turn::new(&runs, "1", "hello", None, "default"));
    let heard = place.lines("heard");
    let at = |what: String| heard.iter().position(|l| *l == what).unwrap();
    let set = at(format!("session/set_config_option={PLAN}"));
    assert!(set < at("session/prompt".into()));
    // The same after its program is another one.
    runs.close("a");
    let runs = place.runs(place.opencode());
    good(&mut Turn::new(&runs, "2", "hello", None, "default"));
    assert_eq!(place.heard("session/resume"), 1);
    let set = format!("session/set_config_option={PLAN}");
    assert_eq!(place.heard(&set), 2);
}

#[test]
fn without_a_plan_nobody_spends_the_balance_for_them() {
    let place = Place::new();
    place.account(
        json!({"connections": [{"type": "credential", "id": "crd_1"}], "without": ["opencode-go"]}),
    );
    let opencode = place.opencode();
    let offer = opencode.offer().unwrap();
    assert_eq!(offer.model, None);
    assert!(offer.models.iter().all(|m| m.credits));
    let runs = place.runs(opencode);
    let mut turn = Turn::new(&runs, "1", "hello", None, "default");
    failed(&mut turn, "choiceRefused");
    assert_eq!(place.heard("session/prompt"), 0);
}

#[test]
fn the_balance_waits_for_a_yes() {
    let place = Place::new();
    let opencode = place.opencode();
    let runs = place.runs(opencode.clone());
    let turn = |runs: &Runs, run: &str| Turn::new(runs, run, "hello", Some(BALANCE), "default");
    failed(&mut turn(&runs, "1"), "usesBalance");
    assert_eq!(place.heard("session/prompt"), 0);
    opencode.accept(BALANCE).unwrap();
    good(&mut turn(&runs, "2"));
    // That one, not the others; and also another day.
    let other = Some("opencode/claude");
    assert_eq!(opencode.serves(other), Err("usesBalance"));
    let again = place.opencode();
    assert_eq!(again.serves(Some(BALANCE)).as_deref(), Ok(BALANCE));
    // In another account it is asked again, and that yes doesn't bring back the ones before.
    place.account(json!({"connections": [{"type": "credential", "id": "crd_2"}]}));
    let theirs = place.opencode();
    assert_eq!(theirs.serves(Some(BALANCE)), Err("usesBalance"));
    theirs.accept("opencode/claude").unwrap();
    assert_eq!(theirs.serves(Some(BALANCE)), Err("usesBalance"));
}

#[test]
fn neither_the_free_ones_nor_anybody_elses() {
    let place = Place::new();
    let opencode = place.opencode();
    // Said yes to when they were offered.
    fs::create_dir_all(place.0.join("home")).unwrap();
    fs::write(
        place.0.join("home/accepted.json"),
        json!([FREE]).to_string(),
    )
    .unwrap();
    for id in [
        FREE,
        "anthropic/claude",
        "opencode/gone",
        "opencode-go/gone",
        "",
    ] {
        assert_eq!(opencode.serves(Some(id)), Err("choiceRefused"), "{id}");
        assert_eq!(opencode.accept(id), Err("choiceRefused"), "{id}");
    }
    let runs = place.runs(opencode);
    let mut turn = Turn::new(&runs, "1", "hello", Some(FREE), "default");
    failed(&mut turn, "choiceRefused");
    assert_eq!(place.heard("session/prompt"), 0);
}

#[test]
fn the_plans_come_first() {
    let place = Place::new();
    let offer = place.opencode().offer().unwrap();
    let seen: Vec<_> = offer.models.iter().map(|m| (&*m.id, m.credits)).collect();
    let all = [(PLAN, false), ("opencode/claude", true), (BALANCE, true)];
    assert_eq!(seen, all);
    assert_eq!(offer.models[2].name, "GPT");
    assert_eq!(offer.model.as_deref(), Some(PLAN));
}

#[test]
fn signed_out_nothing_is_sent() {
    let place = Place::new();
    let lapsed = json!({"type": "credential", "id": "crd_1", "status": {"status": "needs_auth"}});
    for all in [json!([]), json!([lapsed])] {
        place.account(json!({"connections": all}));
        let opencode = place.opencode();
        assert_eq!(opencode.offer(), Err("signedOut"));
        assert_eq!(opencode.accept(BALANCE), Err("choiceRefused"));
        let runs = place.runs(opencode);
        let mut turn = Turn::new(&runs, "1", "hello", Some(PLAN), "default");
        failed(&mut turn, "signedOut");
    }
    assert_eq!(place.heard("session/prompt"), 0);
}

#[test]
fn it_signs_in_with_the_code_of_its_page() {
    let place = Place::new();
    // One that lapsed: it doesn't stay beside the new one.
    let lapsed = json!({"type": "credential", "id": "crd_old", "status": {"status": "needs_auth"}});
    place.account(json!({"connections": [lapsed], "signs": "complete"}));
    let opencode = place.opencode();
    assert_eq!(opencode.serves(Some(PLAN)), Err("signedOut"));
    let (told, opened) = (Mutex::new(vec![]), Mutex::new(vec![]));
    let hears = |code: &str| told.lock().unwrap().push(code.to_owned());
    let opens = |url: &Url| opened.lock().unwrap().push(url.to_string());
    opencode.connect(opencode.begins(), hears, opens).unwrap();
    assert_eq!(*told.lock().unwrap(), ["ABCD-1234"]);
    let opened = opened.lock().unwrap();
    assert_eq!(opened.len(), 1);
    assert!(opened[0].starts_with("https://opencode.ai/console/device?"));
    assert_eq!(place.heard("DELETE /api/credential/crd_old"), 1);
    assert_eq!(opencode.serves(Some(PLAN)).as_deref(), Ok(PLAN));
    // It is over: there is nothing to open again.
    assert_eq!(opencode.reopen(|_| panic!("opened")), Err("stale"));
}

#[test]
fn asked_again_it_says_how_it_is_now() {
    let place = Place::new();
    let opencode = place.opencode();
    assert_eq!(opencode.serves(None).as_deref(), Ok(PLAN));
    opencode.offer().unwrap();
    // What was seen a moment ago is told as it is.
    assert_eq!(place.lines("served").len(), 1);
    place.account(json!({"connections": []}));
    assert_eq!(opencode.offer(), Err("signedOut"));
    assert_eq!(opencode.serves(None), Err("signedOut"));
}

#[test]
fn a_page_that_isnt_its_own_isnt_opened() {
    let place = Place::new();
    let url = "https://example.com/console/device?user_code=ABCD-1234";
    place.account(json!({"connections": [], "signs": "complete", "url": url}));
    let opencode = place.opencode();
    let said = opencode.connect(opencode.begins(), |_| panic!("told"), |_| panic!("opened"));
    assert_eq!(said, Err("signInFailed"));
}

#[test]
fn a_sign_in_can_be_opened_again_and_left() {
    let place = Place::new();
    place.account(json!({"connections": []}));
    let opencode = place.opencode();
    std::thread::scope(|all| {
        let (tell, told) = channel();
        let hears = move |code: &str| tell.send(code.to_owned()).unwrap();
        let open = all.spawn(|| opencode.connect(opencode.begins(), hears, |_| {}));
        told.recv_timeout(Duration::from_secs(20)).unwrap();
        let again = AtomicU32::new(0);
        let opens = |_: &Url| {
            again.fetch_add(1, Ordering::Relaxed);
        };
        assert_eq!(opencode.reopen(opens), Ok(()));
        assert_eq!(again.load(Ordering::Relaxed), 1);
        opencode.cancel();
        assert_eq!(open.join().unwrap(), Err("cancelled"));
    });
    let left = "DELETE /api/integration/opencode/connect/oauth/con_1";
    assert_eq!(place.heard(left), 1);
    assert_eq!(opencode.reopen(|_| panic!("opened")), Err("stale"));
    assert_eq!(opencode.offer(), Err("signedOut"));
    // Cancelled while its program was still coming.
    let turn = opencode.begins();
    opencode.cancel();
    let said = opencode.connect(turn, |_| panic!("told"), |_| panic!("opened"));
    assert_eq!(said, Err("cancelled"));
    // Refused there, it says so.
    place.account(json!({"connections": [], "signs": "failed"}));
    assert_eq!(
        opencode.connect(opencode.begins(), |_| {}, |_| {}),
        Err("signInFailed")
    );
}

#[test]
fn disconnected_it_forgets_the_yes_and_keeps_the_chats() {
    let place = Place::new();
    let opencode = place.opencode();
    let runs = place.runs(opencode.clone());
    good(&mut Turn::new(&runs, "1", "hello", None, "default"));
    opencode.accept(BALANCE).unwrap();
    assert!(place.0.join("home/balance.json").is_file());
    opencode.disconnect().unwrap();
    assert_eq!(place.heard("DELETE /api/credential/crd_1"), 1);
    assert!(!place.0.join("home/balance.json").exists());
    assert_eq!(opencode.serves(Some(PLAN)), Err("signedOut"));
    failed(
        &mut Turn::new(&runs, "2", "hello", None, "default"),
        "signedOut",
    );
    assert_eq!(runs.list().len(), 1);
    assert_eq!(runs.told("a").unwrap().0.len(), 1);
}

#[test]
fn a_new_file_shows_in_the_changes() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let path = place.work().join("a.txt");
    let text = format!("write {}", path.display());
    let mut turn = Turn::new(&runs, "1", &text, None, "default");
    let Event::Permission {
        id,
        title,
        detail,
        options,
        ..
    } = turn.next()
    else {
        panic!("it didn't ask")
    };
    assert_eq!(title, text);
    assert_eq!(detail, Some(format!("{}\n+ hola\n", path.display())));
    // Never one that nobody could take back.
    let offered: Vec<_> = options.iter().map(|o| &*o.id).collect();
    assert_eq!(offered, ["once", "reject"]);
    assert_eq!(turn.changes(), json!([]));
    runs.decide("main", &turn.key, &id, "once").unwrap();
    good(&mut turn);
    let changes = turn.changes();
    assert_eq!(changes[0][0]["path"], json!(path));
    assert_eq!(changes[0][0]["old"], Value::Null);
    assert_eq!(changes[0][0]["new"], "hola");
}

#[test]
fn refused_it_changes_nothing() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let text = format!("write {}", place.work().join("a.txt").display());
    let mut turn = Turn::new(&runs, "1", &text, None, "default");
    let Event::Permission { id, .. } = turn.next() else {
        panic!("it didn't ask")
    };
    let gone = runs.decide("main", &turn.key, &id, "always");
    assert_eq!(gone, Err("stale"));
    runs.decide("main", &turn.key, &id, "reject").unwrap();
    assert_eq!(turn.end().0, "cancelled");
    assert_eq!(turn.changes(), json!([]));
}

#[test]
fn accept_edits_stays_in_the_folder() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let write = |path: PathBuf| format!("write {}", path.display());
    let inside = write(place.work().join("a.txt"));
    good(&mut Turn::new(&runs, "0", &inside, None, "acceptEdits"));
    let ask = [
        (
            "acceptEdits",
            write(place.work().join(".opencode/plugins/x.js")),
        ),
        ("acceptEdits", write(place.work().join("opencode.json"))),
        ("acceptEdits", write(place.0.join("outside.txt"))),
        ("acceptEdits", "run dir".into()),
        ("plan", inside.clone()),
        ("default", inside),
    ];
    for (i, (mode, text)) in ask.iter().enumerate() {
        let mut turn = Turn::new(&runs, &format!("r{i}"), text, None, mode);
        let Event::Permission { id, .. } = turn.next() else {
            panic!("{mode} {text}")
        };
        runs.decide("main", &turn.key, &id, "reject").unwrap();
        turn.end();
    }
}

#[test]
fn out_of_the_plan_by_itself_it_asks() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let mut turn = Turn::new(&runs, "1", "leave", None, "plan");
    good(&mut turn);
    let told = |e: &Event| matches!(e, Event::Mode { mode } if *mode == "default");
    assert!(turn.seen.iter().any(told));
    // Asked again, it plans again.
    good(&mut Turn::new(&runs, "2", "hello", None, "plan"));
    assert_eq!(place.heard("session/set_mode=plan"), 2);
}

#[test]
fn it_says_when_it_tries_again() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let mut turn = Turn::new(&runs, "1", "retry", None, "default");
    good(&mut turn);
    let told = turn.seen.iter().filter_map(|e| match e {
        Event::Retry { waiting, at } => Some((*waiting, *at)),
        _ => None,
    });
    let told: Vec<_> = told.collect();
    assert_eq!(
        told,
        [(true, Some(1_790_942_405_000)), (true, None), (false, None)]
    );
}

#[test]
fn spent_it_keeps_its_words() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let mut turn = Turn::new(&runs, "1", "spent", None, "default");
    let (reason, code, detail) = turn.end();
    assert_eq!((&*reason, code.as_deref()), ("failed", Some("spent")));
    assert_eq!(detail.as_deref(), Some("Usage limit reached"));
    assert_eq!(place.heard("session/prompt"), 1);
}

#[test]
fn its_list_is_told_as_the_others_tell_theirs() {
    let place = Place::new();
    let runs = place.runs(place.opencode());
    let mut turn = Turn::new(&runs, "1", "tasks", None, "default");
    good(&mut turn);
    let mut told = turn.seen.iter().map(|e| json!(e));
    let first = told.next().unwrap();
    let tasks = json!([{"content": "Read", "status": "in_progress"}]);
    assert_eq!(first, json!({"kind": "tasks", "tasks": tasks}));
    // And not as a step besides.
    assert_eq!(told.next().unwrap()["kind"], "end");
}
