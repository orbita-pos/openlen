//! The family's way to the chats of every agent and to what is left of each plan.

use crate::{
    accounts::Home,
    acp::Code,
    allowed::Until,
    branches,
    browser::{Chats, Now, SiteAsk},
    commands::Who,
    family::{About, ChatRef, House},
    history::{ChildState, Earlier, Entry, Parent, Turn},
    limits::Limits,
    others::{ChatsAsk, Here, Rooms},
    runs::Runs,
};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{mpsc::Receiver, Mutex},
    time::{Duration, Instant},
};

/// Of the plan, out of a hundred: from here on what is left is the person's.
const USED: f64 = 90.0;
/// How long what an agent said of itself serves.
const FRESH: Duration = Duration::from_secs(120);

/// How much of that account's plan is used, asked to its agent.
pub type Used = Box<dyn Fn(Who, &Home) -> Result<Limits, Code> + Send + Sync>;

type Last = HashMap<(Who, Home), (Instant, Result<(), Code>)>;

pub struct Homes {
    runs: Vec<(Who, Runs)>,
    used: Used,
    last: Mutex<Last>,
}

impl Homes {
    pub fn new(runs: Vec<(Who, Runs)>, used: Used) -> Homes {
        Homes {
            runs,
            used,
            last: Mutex::default(),
        }
    }

    fn of(&self, who: Who) -> Option<&Runs> {
        runs_of(&self.runs, who)
    }

    fn ask(&self, who: Who, runs: &Runs, home: &Home) -> Result<(), Code> {
        runs.last_account(home)?;
        // One that doesn't say how much is used isn't left out for it; Len always says, unless it can't work.
        let said = match (self.used)(who, home) {
            Err(code) if who == Who::Len => return Err(code),
            said => said.unwrap_or_default(),
        };
        let spent = said.credits.is_some_and(|c| c.balance <= 0.0)
            || (said.limits.iter()).any(|l| l.of.is_none() && l.used >= USED);
        (!spent).then_some(()).ok_or("planLimit")
    }
}

/// The browser's way to them.
impl Chats for Vec<(Who, Runs)> {
    fn now(&self, chat: &ChatRef) -> Option<Now> {
        runs_of(self, chat.of)?.now(&chat.id)
    }
    fn folders(&self, chat: &ChatRef) -> Vec<PathBuf> {
        let Some(at) = runs_of(self, chat.of).map(|r| r.folders(&chat.id)) else {
            return vec![];
        };
        [at.folder].into_iter().chain(at.more).collect()
    }
    fn ask(&self, chat: &ChatRef, ask: SiteAsk) -> Option<Receiver<Option<Until>>> {
        runs_of(self, chat.of)?.ask_site(&chat.id, ask)
    }
}

/// And that of whoever looks for another chat.
impl Rooms for Vec<(Who, Runs)> {
    fn here(&self, chat: &ChatRef) -> Option<Here> {
        let runs = runs_of(self, chat.of)?;
        let at = runs.folders(&chat.id);
        Some(Here {
            folder: (!at.own).then(|| at.copy.unwrap_or_else(|| branches::original(&at.folder))),
            home: runs.home_of(&chat.id),
            review: runs.review_of(&chat.id).is_some(),
        })
    }
    fn run(&self, chat: &ChatRef) -> Option<String> {
        Some(runs_of(self, chat.of)?.now(&chat.id)?.run)
    }
    fn list(&self, of: Who) -> Vec<Entry> {
        runs_of(self, of).map(Runs::list).unwrap_or_default()
    }
    fn told(&self, chat: &ChatRef) -> Option<(Vec<Turn>, Option<Earlier>)> {
        runs_of(self, chat.of)?.told(&chat.id)
    }
    fn ask(&self, chat: &ChatRef, ask: ChatsAsk) -> Option<Receiver<bool>> {
        runs_of(self, chat.of)?.ask_chats(&chat.id, ask)
    }
}
fn runs_of(all: &[(Who, Runs)], who: Who) -> Option<&Runs> {
    all.iter().find(|(w, _)| *w == who).map(|(_, runs)| runs)
}

impl House for Homes {
    fn about(&self, chat: &ChatRef) -> Option<About> {
        self.of(chat.of)?.about(&chat.id)
    }

    fn serves(&self, who: Who) -> Result<(), Code> {
        let runs = self.of(who).ok_or("notInstalled")?;
        // A chat that opens begins in the one the person has chosen, never in another.
        let home = runs.accounts().chosen();
        let place = (who, home.clone());
        let last = self.last.lock().unwrap().get(&place).copied();
        // What was wrong may already be right: only a yes serves again.
        if last.is_some_and(|(at, said)| said.is_ok() && at.elapsed() < FRESH) {
            return Ok(());
        }
        let said = self.ask(who, runs, &home);
        let mut last = self.last.lock().unwrap();
        last.insert(place, (Instant::now(), said));
        said
    }

    fn limits(&self, chat: &ChatRef) -> Result<Limits, Code> {
        let runs = self.of(chat.of).ok_or("notInstalled")?;
        // The one that chat is of, whichever is chosen now.
        let home = runs.home_of(&chat.id);
        runs.last_account(&home)?;
        (self.used)(chat.of, &home)
    }

    fn begin(&self, child: &ChatRef, from: &ChatRef, parent: Parent) -> Result<(), Code> {
        let (runs, theirs) = (self.of(child.of), self.of(from.of));
        let (runs, theirs) = runs.zip(theirs).ok_or("stale")?;
        runs.begin_child(&child.id, theirs, &from.id, parent)
    }

    fn leave(&self, child: &ChatRef) {
        if let Some(runs) = self.of(child.of) {
            runs.leave(&child.id);
        }
    }

    fn mark(&self, chat: &ChatRef, state: ChildState) {
        if let Some(runs) = self.of(chat.of) {
            let _ = runs.history().set_child(&chat.id, Some(state));
        }
    }

    fn cut_short(&self) -> Vec<(ChatRef, About)> {
        let one = |(of, runs): &(Who, Runs)| {
            let (of, runs) = (*of, runs.clone());
            let left = runs.history().cut_short().into_iter();
            left.filter_map(move |id| Some((runs.about(&id)?, ChatRef { of, id })))
                .map(|(about, chat)| (chat, about))
        };
        self.runs.iter().flat_map(one).collect()
    }
}
