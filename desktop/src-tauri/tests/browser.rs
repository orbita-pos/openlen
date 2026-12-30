//! What an agent may do in the browser, with an engine that only remembers what it was asked for.

use len_desktop::{
    allowed::{Allowed, Until},
    browser::{
        tools, At, Browser, Chats, Drive, Engine, Let, News, Now, Page, Seen, SiteAsk, Spot,
        TabRef, Told, NAMES,
    },
    commands::Who,
    family::ChatRef,
};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{channel, Receiver, Sender},
        Arc, Mutex,
    },
    time::Duration,
};

#[derive(Default)]
struct World {
    /// Where each tab's page is; one that isn't here is closed.
    at: Vec<(TabRef, String)>,
    asked: Vec<(String, Value)>,
    /// What `page.js` would say.
    eyes: Value,
    /// Where the page goes once it is clicked.
    leads: Option<String>,
    /// What happens meanwhile.
    then: Option<Box<dyn FnOnce() + Send>>,
    seen: Option<TabRef>,
    muted: Vec<(u32, bool)>,
    cleared: bool,
}
#[derive(Clone, Default)]
struct Fake(Arc<Mutex<World>>);
impl Engine for Fake {
    fn open(&self, tab: &TabRef) -> Result<(), String> {
        let mut world = self.0.lock().unwrap();
        world.at.push((tab.clone(), "about:blank".into()));
        Ok(())
    }
    fn close(&self, tab: &TabRef) {
        self.0.lock().unwrap().at.retain(|(c, _)| c != tab);
    }
    fn cdp(&self, tab: &TabRef, method: &str, params: Value, _: Duration) -> Result<Value, String> {
        let then = match method {
            "Input.insertText" => self.0.lock().unwrap().then.take(),
            _ => None,
        };
        if let Some(then) = then {
            then();
        }
        let mut world = self.0.lock().unwrap();
        world.asked.push((method.into(), params.clone()));
        let eyes = world.eyes.clone();
        let leads = world.leads.clone();
        let its = world.at.iter_mut().find(|(c, _)| c == tab);
        let (_, at) = its.ok_or("closed")?;
        Ok(match method {
            "Page.navigate" => {
                let to = params["url"].as_str().unwrap();
                if to.contains(":9999") {
                    return Ok(json!({"errorText": "net::ERR_CONNECTION_REFUSED"}));
                }
                *at = if to.contains("/leads") {
                    "https://other.example.net/".into()
                } else {
                    to.into()
                };
                json!({})
            }
            "Page.getFrameTree" => json!({"frameTree": {"frame": {"id": "F", "url": at.as_str()}}}),
            "Page.createIsolatedWorld" => json!({"executionContextId": 7}),
            "Page.captureScreenshot" => json!({"data": "UElD"}),
            "Page.getLayoutMetrics" => {
                json!({"cssVisualViewport": {"pageX": 0, "pageY": 10, "clientWidth": 2560, "clientHeight": 1000}})
            }
            "Input.dispatchMouseEvent" if params["type"] == "mouseReleased" => {
                if let Some(to) = leads {
                    *at = to;
                }
                json!({})
            }
            "Runtime.evaluate" => {
                let what = params["expression"].as_str().unwrap();
                match what {
                    "document.readyState" => json!({"result": {"value": "complete"}}),
                    "document.title" => json!({"result": {"value": "A title"}}),
                    "devicePixelRatio" => json!({"result": {"value": 2}}),
                    _ if params["contextId"] == 7 => json!({"result": {"value": eyes}}),
                    _ => json!({"result": {"type": "number", "value": 42}}),
                }
            }
            _ => json!({}),
        })
    }
    fn place(&self, seen: Option<(&TabRef, Spot)>) {
        self.0.lock().unwrap().seen = seen.map(|(c, _)| c.clone());
    }
    fn mute(&self, tab: &TabRef, on: bool) {
        self.0.lock().unwrap().muted.push((tab.id, on));
    }
    fn clear(&self) -> Result<(), String> {
        self.0.lock().unwrap().cleared = true;
        Ok(())
    }
}

/// How the person answers.
type Says = Sender<Option<Until>>;
#[derive(Default)]
struct Turns {
    run: Mutex<Option<String>>,
    plan: Mutex<bool>,
    asks: Mutex<Vec<(SiteAsk, Option<Says>)>>,
    folder: Mutex<Vec<PathBuf>>,
}
impl Chats for Turns {
    fn now(&self, _: &ChatRef) -> Option<Now> {
        let run = self.run.lock().unwrap().clone()?;
        Some(Now {
            run,
            plan: *self.plan.lock().unwrap(),
        })
    }
    fn folders(&self, _: &ChatRef) -> Vec<PathBuf> {
        self.folder.lock().unwrap().clone()
    }
    fn ask(&self, _: &ChatRef, ask: SiteAsk) -> Option<Receiver<Option<Until>>> {
        let (tells, hears) = channel();
        self.asks.lock().unwrap().push((ask, Some(tells)));
        Some(hears)
    }
}
impl Turns {
    fn next(&self, n: usize) -> (SiteAsk, Says) {
        for _ in 0..500 {
            if let Some((ask, tells)) = self.asks.lock().unwrap().get_mut(n) {
                return (ask.clone(), tells.take().unwrap());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("nobody was asked");
    }
    fn count(&self) -> usize {
        self.asks.lock().unwrap().len()
    }
}

/// A folder of its own, that goes with the test.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Folder {
        static MADE: AtomicU32 = AtomicU32::new(0);
        let n = MADE.fetch_add(1, Ordering::Relaxed);
        let name = format!("len-sites-{}-{n}", std::process::id());
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path).unwrap();
        Folder(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Set {
    world: Fake,
    turns: Arc<Turns>,
    browser: Arc<Browser>,
    kept: Folder,
}
fn set() -> Set {
    let (world, turns) = (Fake::default(), Arc::new(Turns::default()));
    *turns.run.lock().unwrap() = Some("r1".into());
    let resolves = Box::new(|_: &str| vec!["93.184.216.34".parse().unwrap()]);
    let kept = Folder::new();
    let (file, data) = (kept.0.join("sites.json"), kept.0.join("data"));
    let allowed = Arc::new(Allowed::new(file, data));
    let browser = Browser::new(Box::new(world.clone()), turns.clone(), resolves, allowed);
    Set {
        world,
        turns,
        browser: Arc::new(browser),
        kept,
    }
}
fn chat(id: &str) -> ChatRef {
    ChatRef {
        of: Who::Claude,
        id: id.into(),
    }
}
/// The `id`-th tab there was, of that chat.
fn tab(chat_id: &str, id: u32) -> TabRef {
    TabRef {
        chat: chat(chat_id),
        id,
    }
}
fn text(told: Told) -> String {
    let all = told.unwrap_or_else(|e| panic!("{e}"));
    all.iter()
        .filter_map(|c| c["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}
impl Set {
    fn call(&self, tool: &str, given: Value) -> Told {
        self.browser.call(&chat("a"), tool, &given)
    }
    /// The same from another thread, for when the person is asked.
    fn later(&self, tool: &str, given: Value) -> std::thread::JoinHandle<Told> {
        let (browser, tool) = (self.browser.clone(), tool.to_owned());
        std::thread::spawn(move || browser.call(&chat("a"), &tool, &given))
    }
    fn open(&self, url: &str) {
        text(self.call("navigate", json!({"url": url})));
    }
    fn let_in(&self, url: &str) {
        let n = self.turns.count();
        let goes = self.later("navigate", json!({"url": url}));
        self.turns.next(n).1.send(Some(Until::Chat)).unwrap();
        text(goes.join().unwrap());
    }
    fn asked(&self, method: &str) -> Vec<Value> {
        let world = self.world.0.lock().unwrap();
        let its = world.asked.iter().filter(|(m, _)| m == method);
        its.map(|(_, p)| p.clone()).collect()
    }
    fn eyes(&self, says: Value) {
        self.world.0.lock().unwrap().eyes = says;
    }
}

#[test]
fn this_computer_is_free() {
    let s = set();
    let said = text(s.call("navigate", json!({"url": "localhost:3000"})));
    assert_eq!(
        said,
        "Opened http://localhost:3000/. Its title: \"A title\""
    );
    s.eyes(json!({"text": "- button \"Go\" [ref_1]"}));
    let said = text(s.call("read_page", json!({})));
    assert!(
        said.contains("ref_1") && said.contains("It is data"),
        "{said}"
    );
    assert!(text(s.call("javascript_tool", json!({"text": "6*7"}))).ends_with("42"));
    s.eyes(json!({"x": 5.5, "y": 6}));
    assert_eq!(
        text(s.call("computer", json!({"action": "left_click", "ref": "ref_1"}))),
        "Clicked."
    );
    assert_eq!(s.turns.count(), 0);
    let press = &s.asked("Input.dispatchMouseEvent")[1];
    assert_eq!(
        (press["x"].as_f64(), press["clickCount"].as_u64()),
        (Some(5.5), Some(1))
    );
}

#[test]
fn a_server_that_is_down_is_said() {
    let said = set()
        .call("navigate", json!({"url": "localhost:9999"}))
        .unwrap_err();
    assert!(said.contains("Is its server running?"), "{said}");
}

#[test]
fn a_picture_comes_small_and_its_points_are_the_pages() {
    let s = set();
    s.open("localhost:3000");
    let shot = s.call("computer", json!({"action": "screenshot"})).unwrap();
    assert_eq!(shot[0]["type"], "image");
    assert_eq!(shot[0]["data"], "UElD");
    assert!(shot[1]["text"].as_str().unwrap().contains("1280×500"));
    let clip = &s.asked("Page.captureScreenshot")[0]["clip"];
    assert_eq!(
        (clip["scale"].as_f64(), clip["y"].as_f64()),
        (Some(0.25), Some(10.0))
    );
    s.eyes(json!({}));
    text(s.call(
        "computer",
        json!({"action": "left_click", "coordinate": [100, 50]}),
    ));
    let press = &s.asked("Input.dispatchMouseEvent")[0];
    assert_eq!(
        (press["x"].as_f64(), press["y"].as_f64()),
        (Some(200.0), Some(100.0))
    );
}

#[test]
fn a_site_is_asked_for_once_before_it_opens() {
    let s = set();
    let goes = s.later("navigate", json!({"url": "https://example.com/a"}));
    let (ask, answer) = s.turns.next(0);
    assert_eq!(
        ask,
        SiteAsk {
            host: "example.com".into(),
            home: false
        }
    );
    assert!(s.asked("Page.navigate").is_empty());
    answer.send(Some(Until::Chat)).unwrap();
    assert!(text(goes.join().unwrap()).starts_with("Opened https://example.com/a"));
    s.open("https://example.com/b");
    s.eyes(json!({"text": "hi"}));
    text(s.call("read_page", json!({})));
    assert_eq!(s.turns.count(), 1);
    let no = s
        .call("javascript_tool", json!({"text": "document.cookie"}))
        .unwrap_err();
    assert!(no.contains("only runs in pages of this computer"));
    // For that chat, and for nobody else.
    let (browser, other) = (s.browser.clone(), chat("b"));
    let goes = std::thread::spawn(move || {
        browser.call(&other, "navigate", &json!({"url": "https://example.com/"}))
    });
    s.turns.next(1).1.send(None).unwrap();
    assert!(goes.join().unwrap().is_err());
}

#[test]
fn a_yes_lasts_what_the_person_said_and_can_be_taken_back() {
    let s = set();
    let said = |host: &str, until| Let {
        host: host.into(),
        until,
    };
    for (n, (host, until)) in [
        ("one.example.com", Until::Chat),
        ("two.example.com", Until::App),
        ("zoo.example.com", Until::Always),
    ]
    .into_iter()
    .enumerate()
    {
        let goes = s.later("navigate", json!({"url": host}));
        s.turns.next(n).1.send(Some(until)).unwrap();
        text(goes.join().unwrap());
    }
    let all = [
        said("one.example.com", Until::Chat),
        said("two.example.com", Until::App),
        said("zoo.example.com", Until::Always),
    ];
    assert_eq!(s.browser.sites().all, all);
    // In another chat, only what is for all of them.
    let there = |host: &str| {
        s.browser
            .call(&chat("b"), "navigate", &json!({"url": host}))
            .is_ok()
    };
    assert!(there("two.example.com") && there("zoo.example.com"));
    assert_eq!(s.turns.count(), 3);
    // Only that site: not another one of the same owner.
    let goes = s.later("navigate", json!({"url": "a.zoo.example.com"}));
    s.turns.next(3).1.send(None).unwrap();
    assert!(goes.join().unwrap().is_err());
    // The next time the app opens.
    let again = Allowed::new(s.kept.0.join("sites.json"), s.kept.0.join("data"));
    assert!(again.has("zoo.example.com") && !again.has("two.example.com"));

    s.eyes(json!({"text": "hi"}));
    s.open("zoo.example.com");
    s.browser.forbid("zoo.example.com").unwrap();
    s.browser.forbid("one.example.com").unwrap();
    assert_eq!(s.browser.sites().all, [all[1].clone()]);
    let reads = s.later("read_page", json!({}));
    let (ask, tells) = s.turns.next(4);
    assert_eq!(ask.host, "zoo.example.com");
    tells.send(None).unwrap();
    assert!(reads.join().unwrap().is_err());
    let again = Allowed::new(s.kept.0.join("sites.json"), s.kept.0.join("data"));
    assert!(!again.has("zoo.example.com"));
    s.browser.clear().unwrap();
    assert!(s.browser.sites().all.is_empty());
}

#[test]
fn the_persons_network_is_never_for_longer_than_once() {
    let s = set();
    let goes = s.later("navigate", json!({"url": "http://192.168.1.1/"}));
    s.turns.next(0).1.send(Some(Until::Always)).unwrap();
    text(goes.join().unwrap());
    assert!(s.browser.sites().all.is_empty());
    let reads = s.later("read_page", json!({}));
    s.turns.next(1).1.send(None).unwrap();
    assert!(reads.join().unwrap().is_err());
}

#[test]
fn the_sessions_go_before_the_first_page_if_the_person_wants_it() {
    let kept = Folder::new();
    let (file, data) = (kept.0.join("sites.json"), kept.0.join("data"));
    let new = || Allowed::new(file.clone(), data.clone());
    std::fs::create_dir_all(data.join("deep")).unwrap();
    std::fs::write(data.join("deep/cookies"), "x").unwrap();
    let now = new();
    now.begin().unwrap();
    assert!(!now.fresh() && data.exists());
    now.allow("example.com", true);
    now.start_fresh(true).unwrap();
    now.begin().unwrap();
    assert!(data.exists(), "from the next time on");
    let next = new();
    assert!(next.fresh() && next.has("example.com"));
    next.begin().unwrap();
    assert!(!data.exists() && file.exists());
    std::fs::create_dir_all(&data).unwrap();
    next.begin().unwrap();
    assert!(data.exists(), "only once each time");
    next.start_fresh(false).unwrap();
    new().begin().unwrap();
    assert!(data.exists());
    std::fs::write(&file, "broken").unwrap();
    assert!(new().all().is_empty());
}

#[test]
fn a_no_is_for_the_whole_turn() {
    let s = set();
    let goes = s.later("navigate", json!({"url": "example.com"}));
    s.turns.next(0).1.send(None).unwrap();
    assert!(goes
        .join()
        .unwrap()
        .unwrap_err()
        .contains("doesn't want you at example.com"));
    assert!(s.call("navigate", json!({"url": "example.com"})).is_err());
    assert_eq!(s.turns.count(), 1);
    assert!(s.asked("Page.navigate").is_empty());
    *s.turns.run.lock().unwrap() = Some("r2".into());
    s.let_in("example.com");
}

#[test]
fn two_that_want_the_same_ask_once() {
    let s = set();
    let one = s.later("navigate", json!({"url": "example.com/1"}));
    let (_, answer) = s.turns.next(0);
    let two = s.later("navigate", json!({"url": "example.com/2"}));
    std::thread::sleep(Duration::from_millis(100));
    answer.send(Some(Until::Chat)).unwrap();
    text(one.join().unwrap());
    text(two.join().unwrap());
    assert_eq!(s.turns.count(), 1);
}

#[test]
fn a_question_nobody_can_answer_any_more_ends() {
    let s = set();
    let goes = s.later("navigate", json!({"url": "example.com"}));
    drop(s.turns.next(0));
    assert_eq!(goes.join().unwrap().unwrap_err(), "The turn was stopped.");
    *s.turns.run.lock().unwrap() = None;
    assert!(s
        .call("navigate", json!({"url": "localhost:3000"}))
        .is_err());
}

#[test]
fn the_persons_network_is_asked_for_each_time() {
    let s = set();
    s.world.0.lock().unwrap().eyes = json!({"text": "router"});
    let goes = s.later("navigate", json!({"url": "http://192.168.1.1/"}));
    let (ask, answer) = s.turns.next(0);
    assert!(ask.home);
    answer.send(Some(Until::Chat)).unwrap();
    text(goes.join().unwrap());
    let reads = s.later("read_page", json!({}));
    s.turns.next(1).1.send(Some(Until::Chat)).unwrap();
    text(reads.join().unwrap());
}

#[test]
fn what_a_page_leads_to_is_asked_for_before_it_is_seen() {
    let s = set();
    let goes = s.later("navigate", json!({"url": "http://localhost:3000/leads"}));
    let (ask, answer) = s.turns.next(0);
    assert_eq!(ask.host, "other.example.net");
    answer.send(None).unwrap();
    let said = goes.join().unwrap().unwrap_err();
    assert!(!said.contains("A title"), "{said}");

    let s = set();
    s.open("localhost:3000");
    s.eyes(json!({"x": 1, "y": 1}));
    s.world.0.lock().unwrap().leads = Some("https://bank.example.org/secret?token=1".into());
    let said = text(s.call("computer", json!({"action": "left_click", "ref": "ref_1"})));
    assert!(
        said.contains("went to bank.example.org") && !said.contains("token"),
        "{said}"
    );
}

#[test]
fn passwords_and_cards_are_the_persons_to_write() {
    let s = set();
    s.let_in("example.com");
    s.eyes(json!({"guarded": true, "any": true}));
    for (tool, given) in [
        ("computer", json!({"action": "type", "text": "secret"})),
        ("computer", json!({"action": "key", "text": "a"})),
        ("form_input", json!({"ref": "ref_1", "value": "x"})),
    ] {
        assert!(s
            .call(tool, given)
            .unwrap_err()
            .contains("Only your user writes there"));
    }
    // Another site's field inside the page could be a card's.
    s.eyes(json!({"frame": "https://pay.example.org/", "any": true}));
    assert!(s
        .call("computer", json!({"action": "type", "text": "4242"}))
        .is_err());
    assert!(s.asked("Input.insertText").is_empty());
    // On what they build, the agent can try its own forms.
    s.open("localhost:3000");
    s.eyes(json!({"guarded": true, "any": true}));
    text(s.call("computer", json!({"action": "type", "text": "test"})));
    assert_eq!(s.asked("Input.insertText").len(), 1);
}

#[test]
fn what_the_person_copied_isnt_reached() {
    let s = set();
    s.open("localhost:3000");
    s.eyes(json!({"any": true}));
    for keys in ["ctrl+v", "ctrl+c", "shift+Insert", "Nothing", "ctrl+"] {
        assert!(
            s.call("computer", json!({"action": "key", "text": keys}))
                .is_err(),
            "{keys}"
        );
    }
    text(s.call("computer", json!({"action": "key", "text": "ctrl+a Enter"})));
    let keys = s.asked("Input.dispatchKeyEvent");
    assert_eq!(keys.len(), 4);
    assert_eq!(
        (&keys[0]["modifiers"], &keys[0]["text"]),
        (&json!(2), &Value::Null)
    );
    assert_eq!(keys[2]["text"], "\r");
}

#[test]
fn in_plan_mode_it_only_looks() {
    let s = set();
    *s.turns.plan.lock().unwrap() = true;
    s.open("localhost:3000");
    s.call("computer", json!({"action": "screenshot"})).unwrap();
    for (tool, given) in [
        ("computer", json!({"action": "left_click", "ref": "ref_1"})),
        ("form_input", json!({"ref": "ref_1", "value": "x"})),
        ("javascript_tool", json!({"text": "1"})),
    ] {
        assert!(s.call(tool, given).unwrap_err().contains("plan mode"));
    }
}

#[test]
fn the_console_and_the_network_are_of_the_site_that_is_open() {
    let s = set();
    s.let_in("example.com");
    let a = tab("a", 1);
    let at = |url: &str| {
        s.browser.moved(
            &a,
            Page {
                url: url.into(),
                ..Page::default()
            },
        )
    };
    let logs = |text: &str| {
        let said = json!({"type": "error", "args": [{"value": text}, {"value": 3}]});
        s.browser.heard(&a, "Runtime.consoleAPICalled", &said);
    };
    at("https://example.com/");
    logs("its own");
    at("http://localhost:3000/");
    logs("mine");
    s.open("localhost:3000");
    let said = text(s.call("read_console_messages", json!({})));
    assert!(
        said.contains("[error] mine 3") && !said.contains("its own"),
        "{said}"
    );

    let asks = |id: &str, url: &str| {
        let said = json!({"requestId": id, "documentURL": "http://localhost:3000/", "request": {"method": "GET", "url": url}});
        s.browser.heard(&a, "Network.requestWillBeSent", &said);
    };
    asks("1", "http://localhost:3000/ok.js");
    asks("2", "http://localhost:3000/gone.js");
    for (id, status) in [("1", 200), ("2", 404)] {
        let said = json!({"requestId": id, "response": {"status": status}});
        s.browser.heard(&a, "Network.responseReceived", &said);
    }
    let said = text(s.call("read_network_requests", json!({"onlyFailed": true})));
    assert!(
        said.contains("gone.js → 404") && !said.contains("ok.js"),
        "{said}"
    );
}

#[test]
fn a_page_that_asks_something_is_answered_only_while_an_agent_is_at_it() {
    let s = set();
    s.open("localhost:3000");
    assert!(!s.browser.dialog(&tab("a", 1), "confirm", "Sure?"));
}

#[test]
fn eight_live_at_once_and_the_rest_come_back() {
    let s = set();
    for n in 0..9 {
        let to = json!({"url": format!("localhost:300{n}")});
        let its = chat(&n.to_string());
        text(s.browser.call(&its, "navigate", &to));
        let url = format!("http://localhost:300{n}/");
        s.browser.moved(
            &tab(&its.id, n + 1),
            Page {
                url,
                ..Page::default()
            },
        );
    }
    let alive = |id: &str| {
        s.world
            .0
            .lock()
            .unwrap()
            .at
            .iter()
            .any(|(c, _)| c.chat.id == id)
    };
    assert!(!alive("0") && alive("1") && alive("8"));
    s.eyes(json!({"text": "back"}));
    let said = text(s.browser.call(&chat("0"), "read_page", &json!({})));
    assert!(said.contains("http://localhost:3000/") && alive("0") && !alive("1"));
}

#[test]
fn the_person_goes_where_they_want_and_the_agent_doesnt_see_it() {
    let s = set();
    let heard = Arc::new(Mutex::new(vec![]));
    let hears = heard.clone();
    s.browser.watch(move |n| hears.lock().unwrap().push(n));
    let a = chat("a");
    let go = |to: &str| s.browser.drive(&a, Drive::Go { to: to.into() });
    assert_eq!(go("ana:hunter2@example.com"), Err("noAddress"));
    assert_eq!(go("how to cook"), Ok(None));
    let at = |s: &Set| s.world.0.lock().unwrap().at[0].1.clone();
    assert_eq!(at(&s), "https://www.google.com/search?q=how+to+cook");
    assert_eq!(go("example.com"), Ok(Some("https://example.com/".into())));
    assert!(!heard
        .lock()
        .unwrap()
        .iter()
        .any(|n| matches!(n, News::Opened { .. })));
    let reads = s.later("read_page", json!({}));
    s.turns.next(0).1.send(None).unwrap();
    assert!(reads.join().unwrap().is_err());
    s.browser.clear().unwrap();
    assert!(s.world.0.lock().unwrap().cleared && s.world.0.lock().unwrap().at.is_empty());
}

#[test]
fn closed_while_the_agent_is_at_it_it_can_be_opened_again() {
    let s = set();
    s.open("localhost:3000");
    s.eyes(json!({"any": true}));
    let browser = s.browser.clone();
    let closes = move || drop(browser.drive(&chat("a"), Drive::Close));
    s.world.0.lock().unwrap().then = Some(Box::new(closes));
    assert!(s
        .call("computer", json!({"action": "type", "text": "x"}))
        .is_err());
    s.open("localhost:3000");
}

#[test]
fn a_page_that_didnt_open_is_nobodys() {
    let s = set();
    s.open("localhost:3000");
    s.world.0.lock().unwrap().at[0].1 = "chrome-error://chromewebdata/".into();
    let said = s.call("read_page", json!({})).unwrap_err();
    assert!(said.contains("use navigate first"), "{said}");
    assert_eq!(s.turns.count(), 0);
}

#[test]
fn only_what_is_asked_for_is_a_size() {
    let s = set();
    s.open("localhost:3000");
    text(s.call("resize_window", json!({"preset": "mobile"})));
    let how = &s.asked("Emulation.setDeviceMetricsOverride")[0];
    assert_eq!((&how["width"], &how["mobile"]), (&json!(375), &json!(true)));
    assert!(s
        .call("resize_window", json!({"width": 5, "height": 5}))
        .is_err());
    text(s.call("resize_window", json!({"preset": "desktop"})));
}

#[test]
fn each_tool_is_told_whole() {
    let all = tools();
    let names: Vec<_> = all.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names, NAMES);
    for tool in &all {
        let given = tool["inputSchema"]["properties"].as_object().unwrap();
        for need in tool["inputSchema"]["required"].as_array().unwrap() {
            assert!(given.contains_key(need.as_str().unwrap()));
        }
    }
    assert!(set().call("start_chat", json!({})).is_err());
}

#[test]
fn the_person_points_without_asking_and_never_where_an_agent_is() {
    let s = set();
    let at = At { x: 0.5, y: 0.25 };
    assert_eq!(
        s.browser.under(&chat("a"), at, None),
        Err("browserFailed"),
        "nothing is open"
    );
    let go = Drive::Go {
        to: "https://example.com/".into(),
    };
    s.browser.drive(&chat("a"), go).unwrap();
    let its = Seen {
        id: "ref_1@5".into(),
        px: [10.0, 920.0, 300.0, 40.0],
        view: [0.0, 900.0, 1000.0, 800.0],
    };
    s.eyes(json!({"box": its}));
    assert_eq!(s.browser.under(&chat("a"), at, None), Ok(Some(its.clone())));
    s.eyes(json!({"all": [its, null]}));
    let ids = ["ref_1@5".to_owned(), "ref_2@5".to_owned()];
    let found = s.browser.whereabouts(&chat("a"), &ids);
    assert_eq!(found, Ok(vec![Some(its), None]));
    s.eyes(json!({"box": null}));
    assert_eq!(s.browser.under(&chat("a"), at, Some(50.0)), Ok(None));
    let its = s.asked("Runtime.evaluate");
    let last = its.last().unwrap()["expression"].as_str().unwrap();
    assert!(last.contains(r#"("scroll", {"by":50.0"#), "{last}");
    assert_eq!(s.turns.count(), 0);

    // An agent at work there.
    let (browser, seen) = (s.browser.clone(), Arc::new(Mutex::new(None)));
    let tells = seen.clone();
    s.let_in("https://example.com/");
    s.world.0.lock().unwrap().then = Some(Box::new(move || {
        *tells.lock().unwrap() = Some(browser.take(&chat("a"), at).unwrap_err());
    }));
    s.eyes(json!({"any": true}));
    text(s.call("computer", json!({"action": "type", "text": "x"})));
    assert_eq!(*seen.lock().unwrap(), Some("agentActs"));
}

#[test]
fn what_holds_a_secret_goes_without_its_picture() {
    let s = set();
    s.open("localhost:3000");
    let at = At { x: 0.5, y: 0.5 };
    let clip = json!({"x": 10, "y": 900, "width": 2000, "height": 100});
    s.eyes(json!({"kind": "button", "name": "Buy", "secret": false, "clip": clip}));
    let (what, picture) = s.browser.take(&chat("a"), at).unwrap();
    assert_eq!((what.kind.as_str(), what.name.as_str()), ("button", "Buy"));
    assert_eq!(picture.unwrap(), b"PIC");
    let asked = s.asked("Page.captureScreenshot");
    // 4000 of the screen's points, in 1280.
    assert_eq!(asked[0]["clip"]["scale"].as_f64(), Some(0.32));
    s.eyes(json!({"kind": "textbox", "secret": true, "clip": clip}));
    assert!(s.browser.take(&chat("a"), at).unwrap().1.is_none());
    assert_eq!(s.asked("Page.captureScreenshot").len(), 1);
    s.eyes(json!({"gone": true}));
    assert_eq!(s.browser.take(&chat("a"), at), Err("nothingThere"));
}

impl Set {
    fn person(&self, what: Drive) {
        self.browser.drive(&chat("a"), what).unwrap();
    }
    fn moved(&self, id: u32, url: &str) {
        let page = Page {
            url: url.into(),
            ..Page::default()
        };
        self.browser.moved(&tab("a", id), page);
    }
    /// The tabs as the window was last told, with the one in front.
    fn strip(&self) -> (Vec<u32>, u32, bool) {
        let last = Arc::new(Mutex::new(None));
        let hears = last.clone();
        self.browser.watch(move |n| {
            if let News::Tabs {
                tabs,
                front,
                closed,
                ..
            } = n
            {
                let ids = tabs.iter().map(|t| t.id).collect();
                *hears.lock().unwrap() = Some((ids, front, closed));
            }
        });
        let said = last.lock().unwrap().take();
        said.unwrap()
    }
    fn at(&self, id: u32) -> Option<String> {
        let world = self.world.0.lock().unwrap();
        let its = world.at.iter().find(|(t, _)| t.id == id);
        its.map(|(_, at)| at.clone())
    }
}

#[test]
fn the_person_opens_orders_and_closes_tabs() {
    let s = set();
    let go = |to: &str| s.person(Drive::Go { to: to.into() });
    go("localhost:3000");
    s.moved(1, "http://localhost:3000/");
    s.person(Drive::New);
    assert_eq!(s.strip(), (vec![1, 2], 2, false));
    go("localhost:3001");
    s.moved(2, "http://localhost:3001/");
    assert_eq!(s.at(1).unwrap(), "http://localhost:3000/");
    assert_eq!(s.at(2).unwrap(), "http://localhost:3001/");
    // One more goes beside the one in front.
    s.person(Drive::Select { tab: 1 });
    s.person(Drive::New);
    assert_eq!(s.strip().0, [1, 3, 2]);
    s.person(Drive::Turn { back: true });
    s.person(Drive::Turn { back: true });
    assert_eq!(s.strip().1, 2);
    s.person(Drive::Move { tab: 2, to: 0 });
    assert_eq!(s.strip(), (vec![2, 1, 3], 2, false));
    let spot = Spot {
        x: 0.0,
        y: 0.0,
        width: 300.0,
        height: 400.0,
        ratio: 1.0,
    };
    s.browser.place(Some((chat("a"), spot)));
    assert_eq!(s.world.0.lock().unwrap().seen, Some(tab("a", 2)));
    s.person(Drive::Mute { tab: 2, on: true });
    s.person(Drive::Shut { tab: None });
    assert_eq!(s.strip(), (vec![1, 3], 1, true));
    assert_eq!(s.world.0.lock().unwrap().seen, Some(tab("a", 1)));
    assert!(s.at(2).is_none());
    s.person(Drive::Reopen);
    assert_eq!(s.strip(), (vec![1, 4, 3], 4, false));
    assert_eq!(s.at(4).unwrap(), "http://localhost:3001/");
    assert_eq!(s.world.0.lock().unwrap().muted, [(2, true)]);
    s.person(Drive::Others { tab: 4 });
    s.person(Drive::Shut { tab: None });
    // There is always one.
    assert_eq!(s.strip(), (vec![5], 5, true));
    for _ in 0..19 {
        s.person(Drive::New);
    }
    assert_eq!(s.browser.drive(&chat("a"), Drive::New), Err("manyTabs"));
}

#[test]
fn the_agent_stays_in_its_tab_and_closes_only_its_own() {
    let s = set();
    s.open("localhost:3000");
    s.moved(1, "http://localhost:3000/");
    // The person goes to look at something else meanwhile.
    s.person(Drive::New);
    s.person(Drive::Go {
        to: "https://bank.example.com/mine".into(),
    });
    s.moved(2, "https://bank.example.com/mine");
    s.eyes(json!({"text": "hi"}));
    let read = |given: Value| s.call("read_page", given);
    assert!(text(read(json!({}))).contains("http://localhost:3000/"));
    let all = text(s.call("tabs_context", json!({})));
    assert!(
        all.contains("tabId 1 (yours without a tabId): http://localhost:3000/")
            && all.contains("tabId 2 (your user sees it): a page you haven't been let see"),
        "{all}"
    );
    assert!(!all.contains("bank"), "{all}");
    assert!(s.call("tabs_close", json!({"tabId": 2})).is_err());
    for no in [json!(9), json!("x"), json!(-1)] {
        assert!(read(json!({"tabId": no})).is_err());
    }
    let new = text(s.call("tabs_create", json!({})));
    assert!(new.contains("tabId 3"), "{new}");
    assert_eq!(s.strip().1, 2, "behind what the person sees");
    s.open("localhost:3001");
    assert_eq!(s.at(3).unwrap(), "http://localhost:3001/");
    text(s.call("tabs_select", json!({"tabId": "3"})));
    assert_eq!(s.strip().1, 3);
    text(s.call("tabs_close", json!({"tabId": 3})));
    s.person(Drive::Select { tab: 1 });
    s.person(Drive::Select { tab: 2 });
    // In another turn, it begins with what the person sees: and that one has to be asked.
    *s.turns.run.lock().unwrap() = Some("r2".into());
    let reads = s.later("read_page", json!({}));
    let (asked, tells) = s.turns.next(0);
    assert_eq!(asked.host, "bank.example.com");
    tells.send(None).unwrap();
    assert!(reads.join().unwrap().is_err());
}

#[test]
fn a_page_opens_others_in_tabs_but_not_in_a_storm() {
    let s = set();
    s.open("localhost:3000");
    let pops = |url: &str| s.browser.pops(&tab("a", 1), url);
    assert!(pops("file:///C:/Windows/win.ini").is_none());
    let new = pops("http://localhost:3000/b").unwrap();
    assert!(pops("http://localhost:3000/c").is_none());
    s.browser.wake(&new);
    assert_eq!(s.at(2).unwrap(), "http://localhost:3000/b");
    assert_eq!(s.strip(), (vec![1, 2], 2, false));
}
