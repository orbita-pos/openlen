use len_desktop::{
    acp::Code,
    commands::Who,
    family::{About, ChatRef, Family, GoOn, House, News, Over, CUT, PLAN},
    history::{ChildState, Parent},
    limits::{Limit, Limits},
    models::Pick,
    resumes::{Resumes, Shown, Standing},
};
use serde_json::json;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{channel, Receiver},
        Arc, Mutex,
    },
};

const MINUTE: u64 = 60_000;
const HOUR: u64 = 60 * MINUTE;
const NOW: u64 = 1_800_000_000_000;

#[derive(Default)]
struct Plan {
    said: Mutex<Option<Result<Limits, Code>>>,
    asked: Mutex<Vec<ChatRef>>,
    gone: Mutex<bool>,
    /// What happens while the agent answers.
    meanwhile: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}
struct Home(Arc<Plan>);
impl House for Home {
    fn about(&self, _: &ChatRef) -> Option<About> {
        (!*self.0.gone.lock().unwrap()).then(|| About {
            title: "Shop".into(),
            begun: true,
            ..About::default()
        })
    }
    fn serves(&self, _: Who) -> Result<(), Code> {
        Ok(())
    }
    fn limits(&self, chat: &ChatRef) -> Result<Limits, Code> {
        self.0.asked.lock().unwrap().push(chat.clone());
        let meanwhile = self.0.meanwhile.lock().unwrap().take();
        if let Some(it) = meanwhile {
            it();
        }
        self.0.said.lock().unwrap().clone().unwrap()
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

struct Folder(PathBuf);
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Test {
    resumes: Resumes,
    family: Arc<Family>,
    plan: Arc<Plan>,
    news: Receiver<News>,
    folder: Folder,
}
fn chat() -> ChatRef {
    ChatRef {
        of: Who::Claude,
        id: "a".into(),
    }
}
fn pick() -> Pick {
    Pick {
        model: Some("opus".into()),
        effort: None,
        mode: Some("auto".into()),
    }
}
fn used(used: f64, back: Option<u64>) -> Result<Limits, Code> {
    Ok(Limits {
        limits: vec![Limit {
            minutes: 300,
            of: None,
            used,
            resets: back.map_or(json!(null), |at| json!(at / 1000)),
        }],
        ..Limits::default()
    })
}
fn over(reason: &'static str, code: Option<Code>, read: bool) -> Over {
    Over {
        reason,
        code,
        said: String::new(),
        files: vec![],
        branch: None,
        by_person: false,
        read,
    }
}

impl Test {
    fn new() -> Test {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-resumes-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Test::open(Arc::default(), Folder(dir), NOW)
    }
    fn open(plan: Arc<Plan>, folder: Folder, now: u64) -> Test {
        let family = Family::new(folder.0.join("family.json"), Home(plan.clone()));
        let family = Arc::new(family);
        let resumes = Resumes::at(folder.0.join("resumes.json"), family.clone(), now);
        family.listen(resumes.clone());
        let (tx, news) = channel();
        family.watch(move |one| drop(tx.send(one)));
        Test {
            resumes,
            family,
            plan,
            news,
            folder,
        }
    }
    fn again(self, now: u64) -> Test {
        let Test { plan, folder, .. } = self;
        Test::open(plan, folder, now)
    }
    fn says(&self, limits: Result<Limits, Code>) {
        *self.plan.said.lock().unwrap() = Some(limits);
    }
    fn tick_wait(&self) -> Result<(), Code> {
        let names = vec!["opus".into()];
        self.resumes.wait_at(chat(), pick(), names, || NOW)
    }
    /// Ticked, for two hours from now.
    fn waiting() -> Test {
        let t = Test::new();
        t.says(used(100.0, Some(NOW + 2 * HOUR)));
        t.tick_wait().unwrap();
        t.goes_by(NOW, NOW + 2 * HOUR);
        assert!(t.sends().is_empty());
        t
    }
    /// The clock goes from one to the other as when the computer is awake.
    fn goes_by(&self, from: u64, to: u64) {
        for now in (from..=to).step_by(MINUTE as usize) {
            self.resumes.tick(now);
        }
    }
    fn seen(&self) -> Vec<Shown> {
        let (tx, rx) = channel();
        self.resumes.watch(move |all| drop(tx.send(all)));
        rx.try_recv().unwrap()
    }
    fn stands(&self) -> Option<Standing> {
        self.seen().first().map(|s| s.state)
    }
    fn sends(&self) -> Vec<String> {
        let id = |n| match n {
            News::Send { id, .. } => Some(id),
            News::Card { .. } => None,
        };
        self.news.try_iter().filter_map(id).collect()
    }
    fn ends(&self, how: Over) {
        self.family.over(&chat(), &how);
        self.family.settle(&chat());
    }
}

#[test]
fn it_goes_on_when_the_plan_is_back_as_the_chat_was() {
    let t = Test::waiting();
    let seen = t.seen();
    assert_eq!(
        (seen[0].at, &*seen[0].title),
        (Some(NOW + 2 * HOUR), "Shop")
    );
    t.says(used(1.0, None));
    t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + MINUTE);
    let sent = t.sends();
    assert_eq!(sent.len(), 1);
    assert!(t.seen().is_empty());
    let taken = t.family.take(&chat(), Some(&sent[0]), false).unwrap();
    assert_eq!(taken.pick, Some(pick()));
    assert_eq!(taken.peers[0].id, PLAN);
    assert!(taken
        .before
        .unwrap()
        .contains("Continue where you left off"));
    t.ends(over("ok", None, true));
    t.goes_by(NOW + 3 * HOUR, NOW + 4 * HOUR);
    assert!(t.sends().is_empty() && t.seen().is_empty());
    assert!(t.plan.asked.lock().unwrap().iter().all(|c| *c == chat()));
}

#[test]
fn one_that_was_cut_short_goes_on_when_it_is_told_to() {
    let t = Test::new();
    t.family.go_on(&chat(), pick(), GoOn::Cut).unwrap();
    let sent = t.sends().remove(0);
    let taken = t.family.take(&chat(), Some(&sent), false).unwrap();
    assert_eq!((&*taken.peers[0].id, taken.pick), (CUT, Some(pick())));
    let block = taken.before.unwrap();
    assert!(block.contains("cut short") && !block.contains("plan"));
}

#[test]
fn it_is_offered_only_with_a_time_to_wait_for() {
    let t = Test::new();
    for (limits, code) in [
        (used(100.0, None), "noTime"),
        (used(100.0, Some(NOW + 25 * HOUR)), "tooFar"),
        (Ok(Limits::default()), "noTime"),
        (Err("signedOut"), "signedOut"),
    ] {
        t.says(limits);
        assert_eq!(t.tick_wait(), Err(code));
    }
    for of in [Who::Len, Who::OpenCode] {
        let it = ChatRef { of, ..chat() };
        let said = t.resumes.wait_at(it, pick(), vec![], || NOW);
        assert_eq!(said, Err("noTime"));
    }
    assert!(t.seen().is_empty());
}

#[test]
fn not_back_yet_it_waits_for_the_new_time() {
    let t = Test::waiting();
    let later = NOW + 4 * HOUR;
    t.says(used(100.0, Some(later)));
    t.goes_by(NOW + 2 * HOUR, later);
    assert!(t.sends().is_empty());
    assert_eq!(t.seen()[0].at, Some(later));
    // Much later isn't what they asked for.
    t.says(used(100.0, Some(later + 48 * HOUR)));
    t.goes_by(later, later + MINUTE);
    assert_eq!(t.stands(), Some(Standing::Failed));
}

#[test]
fn it_goes_on_three_times_at_most_until_the_person_writes() {
    let t = Test::waiting();
    let mut now = NOW + 2 * HOUR;
    for time in 1..=3 {
        t.says(used(1.0, None));
        t.goes_by(now, now + MINUTE);
        let sent = t.sends();
        assert_eq!(sent.len(), 1, "{time}");
        t.family.take(&chat(), Some(&sent[0]), false).unwrap();
        t.goes_by(now, now + HOUR);
        now += 2 * HOUR;
        t.says(used(100.0, Some(now)));
        t.ends(over("failed", Some("spent"), true));
        t.goes_by(now - HOUR, now);
    }
    assert!(t.seen().is_empty());
    // Ticked again, it is asked for again.
    t.tick_wait().unwrap();
    assert_eq!(t.stands(), Some(Standing::Waiting));
}

#[test]
fn only_a_plan_that_ran_out_again_makes_it_wait_again() {
    for how in [
        over("failed", Some("exited"), true),
        over("cancelled", None, true),
    ] {
        let t = Test::waiting();
        t.says(used(1.0, None));
        t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + MINUTE);
        t.family.take(&chat(), Some(&t.sends()[0]), false).unwrap();
        t.ends(how);
        assert!(t.seen().is_empty() && t.sends().is_empty());
    }
}

#[test]
fn it_is_called_off() {
    let t = Test::waiting();
    t.family.person_wrote(&chat());
    assert!(t.seen().is_empty());
    let t = Test::waiting();
    t.resumes.stop(&chat());
    assert!(t.seen().is_empty());
    let t = Test::waiting();
    *t.plan.gone.lock().unwrap() = true;
    t.family.gone(&chat());
    assert!(t.seen().is_empty());
    // It has answered: there is plan.
    let t = Test::waiting();
    t.family.take(&chat(), None, false).unwrap();
    t.ends(over("ok", None, true));
    assert!(t.seen().is_empty());
}

#[test]
fn called_off_while_the_agent_answers() {
    for ticked in [false, true] {
        let t = if ticked { Test::waiting() } else { Test::new() };
        let family = t.family.clone();
        let wrote = move || family.person_wrote(&chat());
        *t.plan.meanwhile.lock().unwrap() = Some(Box::new(wrote));
        if ticked {
            t.says(used(1.0, None));
            t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + MINUTE);
        } else {
            t.says(used(100.0, Some(NOW + HOUR)));
            t.tick_wait().unwrap();
        }
        assert!(t.seen().is_empty() && t.sends().is_empty(), "{ticked}");
    }
}

#[test]
fn what_was_sent_and_never_read_is_for_nobody_later() {
    let t = Test::waiting();
    t.says(used(1.0, None));
    t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + MINUTE);
    let sent = t.sends();
    // The person was first.
    t.family.person_wrote(&chat());
    let taken = t.family.take(&chat(), None, false).unwrap();
    assert!(taken.before.is_none());
    t.ends(over("ok", None, true));
    let late = t.family.take(&chat(), Some(&sent[0]), false);
    assert_eq!(late.unwrap_err(), "stale");
    // It couldn't begin, or its agent never got it.
    for unread in [true, false] {
        t.family.go_on(&chat(), pick(), GoOn::Plan).unwrap();
        let sent = t.sends();
        let taken = t.family.take(&chat(), Some(&sent[0]), false).unwrap();
        if unread {
            t.ends(over("failed", Some("startFailed"), false));
        } else {
            t.family.back(&chat(), taken);
        }
        let next = t.family.take(&chat(), None, false).unwrap();
        assert!(next.before.is_none());
        t.ends(over("ok", None, true));
    }
}

#[test]
fn asleep_or_closed_at_that_time_it_asks_first() {
    let t = Test::waiting();
    t.says(used(1.0, None));
    t.resumes.tick(NOW + 5 * HOUR);
    assert_eq!(t.stands(), Some(Standing::Late));
    let t = t.again(NOW + 6 * HOUR);
    assert_eq!(t.stands(), Some(Standing::Late));
    t.goes_by(NOW + 6 * HOUR, NOW + 7 * HOUR);
    assert!(t.sends().is_empty());
    t.resumes.now(chat(), pick(), vec![]).unwrap();
    assert_eq!(t.sends().len(), 1);
    assert!(t.seen().is_empty());

    let t = Test::waiting().again(NOW + 3 * HOUR);
    t.says(used(1.0, None));
    t.goes_by(NOW + 3 * HOUR, NOW + 4 * HOUR);
    assert_eq!(t.stands(), Some(Standing::Closed));
    assert!(t.sends().is_empty());
}

#[test]
fn closed_and_open_again_before_its_time_it_still_waits() {
    let t = Test::new();
    t.says(used(100.0, Some(NOW + 2 * HOUR)));
    t.tick_wait().unwrap();
    let t = t.again(NOW + HOUR);
    assert_eq!(t.stands(), Some(Standing::Waiting));
    t.says(used(1.0, None));
    t.goes_by(NOW + HOUR, NOW + 2 * HOUR + MINUTE);
    assert_eq!(t.sends().len(), 1);
}

#[test]
fn without_figures_it_tries_for_an_hour() {
    let t = Test::waiting();
    t.says(Err("offline"));
    t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + 30 * MINUTE);
    assert_eq!(t.stands(), Some(Standing::Waiting));
    t.goes_by(NOW + 2 * HOUR + 31 * MINUTE, NOW + 4 * HOUR);
    assert_eq!(t.stands(), Some(Standing::Failed));
    assert!(t.sends().is_empty());
}

#[test]
fn a_chat_at_work_is_let_be() {
    let t = Test::waiting();
    t.says(used(1.0, None));
    t.family.take(&chat(), None, false).unwrap();
    assert_eq!(t.tick_wait(), Err("busy"));
    t.goes_by(NOW + 2 * HOUR, NOW + 2 * HOUR + MINUTE);
    assert!(t.sends().is_empty());
    assert_eq!(t.stands(), Some(Standing::Waiting));
}
