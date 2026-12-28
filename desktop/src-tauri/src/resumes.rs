//! Chats that a used-up plan stopped and that go on by themselves when it is back, because the person ticked it for that
//! one. The rules are Claude Code's, but for one: there it is on from the start. Never with another account. The window
//! says which chat; when, and whether it still can, is looked at here with that chat's own account.

use crate::{
    acp::Code,
    commands::Who,
    family::{ChatRef, Ears, Family, GoOn, Over},
    history::now,
    limits::stopping,
    models::Pick,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

const MINUTE: u64 = 60_000;
/// Further than this nobody remembers what they asked for.
const FAR: u64 = 24 * 60 * MINUTE;
/// Since the person last wrote in the chat, or pressed.
const TIMES: u32 = 3;
/// The computer was asleep for longer than this: if the time went by meanwhile, the person is asked first.
const ASLEEP: u64 = 30 * MINUTE;
/// After the time it says, so that the agent's figures are already the new ones.
const MARGIN: u64 = 15_000;
/// When the figures can't be read.
const AGAIN: u64 = 5 * MINUTE;
const TRIES: u32 = 12;
const LOOKS: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Standing {
    Waiting,
    /// The computer slept through it.
    Late,
    /// The app was closed at that time.
    Closed,
    /// It couldn't be known whether the plan was back, or it is back much later.
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Wait {
    chat: ChatRef,
    /// As the chat was when the person asked: it goes on like that.
    pick: Pick,
    /// What its model is called.
    names: Vec<String>,
    /// When the plan is back. Absent while it is being asked.
    at: Option<u64>,
    /// When it is looked at.
    next: u64,
    tries: u32,
    /// How many times it has gone on by itself.
    times: u32,
    state: Standing,
}

/// What the window hears of each.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shown {
    pub chat: ChatRef,
    pub title: String,
    pub at: Option<u64>,
    pub state: Standing,
    pub pick: Pick,
}

type Tell = Box<dyn Fn(Vec<Shown>) + Send>;

#[derive(Default)]
struct State {
    waits: Vec<Wait>,
    /// The chats in the turn that began by itself.
    going: HashMap<ChatRef, Wait>,
    /// Those whose figures are being read because the person asked.
    asking: HashSet<ChatRef>,
    last: u64,
    tell: Option<Tell>,
}

struct Inner {
    file: PathBuf,
    family: Arc<Family>,
    state: Mutex<State>,
}

#[derive(Clone)]
pub struct Resumes(Arc<Inner>);

impl Resumes {
    pub fn new(file: PathBuf, family: Arc<Family>) -> Resumes {
        Resumes::at(file, family, now())
    }

    /// The app opens at that time.
    pub fn at(file: PathBuf, family: Arc<Family>, now: u64) -> Resumes {
        let kept = fs::read(&file).ok();
        let kept: Option<Vec<Wait>> = kept.and_then(|b| serde_json::from_slice(&b).ok());
        let mut waits = kept.unwrap_or_default();
        waits.retain(|w| family.title(&w.chat).is_some());
        for wait in &mut waits {
            // Its time went by with nobody here. One that is still to come is waited for.
            if wait.state == Standing::Waiting && wait.at.is_none_or(|at| at <= now) {
                wait.state = Standing::Closed;
            }
        }
        let state = State {
            waits,
            last: now,
            ..State::default()
        };
        let resumes = Resumes(Arc::new(Inner {
            file,
            family,
            state: Mutex::new(state),
        }));
        resumes.said(&resumes.0.state.lock().unwrap());
        resumes
    }

    /// Looks at the clock from here on. A long sleep wouldn't do: it doesn't count while the computer sleeps.
    pub fn run(&self) {
        let own = self.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(LOOKS);
            own.tick(now());
        });
    }

    /// Writes it down and tells the window.
    fn said(&self, state: &State) {
        let Inner { file, family, .. } = &*self.0;
        if let Some(folder) = file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let new = file.with_extension("new");
        let bytes = serde_json::to_vec(&state.waits).expect("words");
        if fs::write(&new, bytes).is_ok() {
            let _ = fs::rename(new, file);
        }
        if let Some(tell) = &state.tell {
            let one = |w: &Wait| Shown {
                chat: w.chat.clone(),
                title: family.title(&w.chat).unwrap_or_default(),
                at: w.at,
                state: w.state,
                pick: w.pick.clone(),
            };
            tell(state.waits.iter().map(one).collect());
        }
    }

    pub fn watch(&self, tell: impl Fn(Vec<Shown>) + Send + 'static) {
        let mut state = self.0.state.lock().unwrap();
        state.tell = Some(Box::new(tell));
        self.said(&state);
    }

    /// The person ticks it. It takes the seconds that its agent takes to say when the plan is back.
    pub fn wait(&self, chat: ChatRef, pick: Pick, names: Vec<String>) -> Result<(), Code> {
        self.wait_at(chat, pick, names, now)
    }

    pub fn wait_at(
        &self,
        chat: ChatRef,
        pick: Pick,
        names: Vec<String>,
        now: impl Fn() -> u64,
    ) -> Result<(), Code> {
        // These two have no such time.
        if matches!(chat.of, Who::OpenCode | Who::Len) {
            return Err("noTime");
        }
        let family = &self.0.family;
        if family.is_working(&chat) {
            return Err("busy");
        }
        self.0.state.lock().unwrap().asking.insert(chat.clone());
        let limits = family.limits(&chat);
        let now = now();
        let at = limits.and_then(|l| match stopping(&l, chat.of, &names, now) {
            // Back already, if it has a plan at all.
            None if l.limits.is_empty() => Err("noTime"),
            None => Ok(now),
            Some(None) => Err("noTime"),
            Some(Some(at)) if at > now + FAR => Err("tooFar"),
            Some(Some(at)) => Ok(at),
        });
        let mut state = self.0.state.lock().unwrap();
        if !state.asking.remove(&chat) {
            // Meanwhile they wrote in it, deleted it or took it back.
            return Ok(());
        }
        let at = at?;
        state.waits.retain(|w| w.chat != chat);
        state.waits.push(Wait {
            chat,
            pick,
            names,
            at: Some(at),
            next: at + MARGIN,
            tries: 0,
            times: 0,
            state: Standing::Waiting,
        });
        self.said(&state);
        Ok(())
    }

    /// It doesn't wait any more, nor is there anything to say of it.
    pub fn stop(&self, chat: &ChatRef) {
        let mut state = self.0.state.lock().unwrap();
        state.asking.remove(chat);
        state.going.remove(chat);
        let before = state.waits.len();
        state.waits.retain(|w| w.chat != *chat);
        if state.waits.len() != before {
            self.said(&state);
        }
    }

    /// The person presses for it to go on.
    pub fn now(&self, chat: ChatRef, pick: Pick, names: Vec<String>) -> Result<(), Code> {
        if self.0.family.is_working(&chat) {
            return Err("busy");
        }
        let mut state = self.0.state.lock().unwrap();
        let at = state.waits.iter().position(|w| w.chat == chat);
        let mut wait = state.waits.remove(at.ok_or("stale")?);
        (wait.pick, wait.names, wait.times) = (pick, names, 0);
        self.said(&state);
        drop(state);
        self.go(wait)
    }

    fn go(&self, mut wait: Wait) -> Result<(), Code> {
        wait.times += 1;
        let (chat, pick) = (wait.chat.clone(), wait.pick.clone());
        // Before: its turn may be over at once.
        let mut state = self.0.state.lock().unwrap();
        state.going.insert(chat.clone(), wait);
        drop(state);
        self.0.family.go_on(&chat, pick, GoOn::Plan)
    }

    /// Looks at the clock, and at the plans of those whose time has come.
    pub fn tick(&self, now: u64) {
        let mut state = self.0.state.lock().unwrap();
        let slept = now.saturating_sub(state.last) > ASLEEP;
        state.last = now;
        let mut late = false;
        let mut due = vec![];
        for wait in &mut state.waits {
            if wait.state != Standing::Waiting || wait.next > now {
                continue;
            }
            if slept {
                (wait.state, late) = (Standing::Late, true);
            } else {
                due.push(wait.clone());
            }
        }
        if late {
            self.said(&state);
        }
        drop(state);
        for wait in due {
            // Something else made it go on: how that ends will say.
            if !self.0.family.is_working(&wait.chat) {
                self.look(wait, now);
            }
        }
    }

    fn look(&self, was: Wait, now: u64) {
        let limits = self.0.family.limits(&was.chat);
        let stopped = limits.map(|l| stopping(&l, was.chat.of, &was.names, now));
        let mut state = self.0.state.lock().unwrap();
        // It may have been taken back, or asked again, while the agent answered.
        let same = |w: &Wait| w.chat == was.chat && (w.at, w.next) == (was.at, was.next);
        let Some(i) = state.waits.iter().position(same) else {
            return;
        };
        match stopped {
            Ok(None) => {
                let wait = state.waits.remove(i);
                self.said(&state);
                drop(state);
                let _ = self.go(wait);
                return;
            }
            Ok(Some(Some(at))) => {
                let wait = &mut state.waits[i];
                (wait.at, wait.next, wait.tries) = (Some(at), at + MARGIN, 0);
                if at > now + FAR {
                    wait.state = Standing::Failed;
                }
            }
            Ok(Some(None)) | Err(_) => {
                let wait = &mut state.waits[i];
                wait.tries += 1;
                wait.next = now + AGAIN;
                if wait.tries >= TRIES {
                    wait.state = Standing::Failed;
                }
            }
        }
        self.said(&state);
    }
}

impl Ears for Resumes {
    fn wrote(&self, chat: &ChatRef) {
        self.stop(chat);
    }

    fn over(&self, chat: &ChatRef, over: &Over) {
        let mut state = self.0.state.lock().unwrap();
        let went = state.going.remove(chat);
        let had = state.waits.len();
        if over.reason == "ok" {
            // There is plan, and it has answered.
            state.waits.retain(|w| w.chat != *chat);
        }
        match went {
            // It ran out again: what they asked for isn't done. The next look finds out until when.
            Some(wait) if over.code == Some("spent") && wait.times < TIMES => {
                state.waits.retain(|w| w.chat != *chat);
                state.waits.push(Wait {
                    at: None,
                    next: 0,
                    tries: 0,
                    ..wait
                });
            }
            _ if state.waits.len() == had => return,
            _ => {}
        }
        self.said(&state);
    }

    fn gone(&self, chat: &ChatRef) {
        self.stop(chat);
    }
}
