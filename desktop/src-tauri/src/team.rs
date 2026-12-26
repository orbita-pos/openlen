//! Len's team on this computer: which of the person's agents he may give work to, in which folder and within which
//! limits, project by project. The window asks; what is kept here decides.

use crate::{
    acp::Code,
    commands::Who,
    models::Pick,
    runs::{Event, Key, Message, Runs, Update},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// For each message of the person's to Len.
const TASKS: u32 = 8;
/// Of the plan, out of a hundred: what is left is the person's.
const USED: f64 = 90.0;
/// How long one works. What waits for the person doesn't count.
pub const TIME: Duration = Duration::from_secs(30 * 60);
const MODES: [&str; 2] = ["default", "acceptEdits"];
/// The ones this version lets in.
const LETS: [Who; 1] = [Who::Gemini];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamOf {
    pub on: bool,
    pub agents: Vec<Who>,
    pub folder: Option<PathBuf>,
    /// `default` or `acceptEdits`.
    pub mode: String,
}
impl Default for TeamOf {
    fn default() -> Self {
        TeamOf {
            on: false,
            agents: vec![],
            folder: None,
            mode: MODES[0].into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TeamState {
    pub device: String,
    pub team: TeamOf,
}

#[derive(Default, Serialize, Deserialize)]
struct Kept {
    device: String,
    projects: HashMap<String, TeamOf>,
}

#[derive(Default)]
struct Now {
    running: Option<String>,
    /// Since the person last wrote to Len.
    begun: u32,
}

pub struct Team {
    file: PathBuf,
    kept: Mutex<Kept>,
    now: Mutex<Now>,
}

/// One task, as the window hands it over.
pub struct Order<'a> {
    pub window: &'a str,
    pub project: &'a str,
    pub agent: Who,
    pub id: &'a str,
    pub text: String,
}

pub fn uuid() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("the system's own randomness");
    b[6] = b[6] & 0x0f | 0x40;
    b[8] = b[8] & 0x3f | 0x80;
    let hex: String = b.iter().map(|b| format!("{b:02x}")).collect();
    [
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..],
    ]
    .join("-")
}

impl Team {
    pub fn new(file: PathBuf) -> Team {
        let kept = fs::read(&file).ok();
        let kept: Option<Kept> = kept.and_then(|b| serde_json::from_slice(&b).ok());
        let mut kept = kept.unwrap_or_default();
        let new = kept.device.is_empty();
        if new {
            kept.device = uuid();
        }
        let team = Team {
            file,
            kept: Mutex::new(kept),
            now: Mutex::default(),
        };
        if new {
            team.save(&team.kept.lock().unwrap());
        }
        team
    }

    /// Whole or not at all. Not kept, it is off the next time the app opens.
    fn save(&self, kept: &Kept) {
        if let Some(folder) = self.file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let new = self.file.with_extension("new");
        let bytes = serde_json::to_vec(kept).expect("names");
        if fs::write(&new, bytes).is_ok() {
            let _ = fs::rename(new, &self.file);
        }
    }

    pub fn of(&self, project: &str) -> TeamState {
        let kept = self.kept.lock().unwrap();
        TeamState {
            device: kept.device.clone(),
            team: kept.projects.get(project).cloned().unwrap_or_default(),
        }
    }

    pub fn set(
        &self,
        project: &str,
        on: bool,
        agents: Vec<Who>,
        mode: &str,
    ) -> Result<TeamState, Code> {
        if !MODES.contains(&mode) {
            return Err("badMode");
        }
        {
            let mut kept = self.kept.lock().unwrap();
            let team = kept.projects.entry(project.to_owned()).or_default();
            if on && team.folder.is_none() {
                return Err("noFolder");
            }
            team.on = on;
            team.agents = LETS.into_iter().filter(|a| agents.contains(a)).collect();
            mode.clone_into(&mut team.mode);
            self.save(&kept);
        }
        Ok(self.of(project))
    }

    /// The one the person chose in the system's own window.
    pub fn choose(&self, project: &str, folder: PathBuf) {
        let mut kept = self.kept.lock().unwrap();
        let team = kept.projects.entry(project.to_owned()).or_default();
        team.folder = Some(folder);
        self.save(&kept);
    }

    /// The person wrote to Len: the count begins again.
    pub fn asked(&self) {
        self.now.lock().unwrap().begun = 0;
    }

    /// Where it works, if it may start. From then on it is running, until `over`.
    pub fn admit(
        &self,
        project: &str,
        who: Who,
        id: &str,
        used: Option<f64>,
    ) -> Result<PathBuf, Code> {
        let team = self.of(project).team;
        if !team.on || !team.agents.contains(&who) {
            return Err("teamOff");
        }
        let folder = team.folder.filter(|f| f.is_dir()).ok_or("folderGone")?;
        let mut now = self.now.lock().unwrap();
        if now.running.is_some() {
            return Err("teamBusy");
        }
        if now.begun >= TASKS {
            return Err("teamLimit");
        }
        if used.is_some_and(|u| u > USED) {
            return Err("planLimit");
        }
        now.begun += 1;
        now.running = Some(id.to_owned());
        Ok(folder)
    }

    pub fn over(&self, id: &str) {
        let mut now = self.now.lock().unwrap();
        if now.running.as_deref() == Some(id) {
            now.running = None;
        }
    }

    pub fn is_running(&self, id: &str) -> bool {
        self.now.lock().unwrap().running.as_deref() == Some(id)
    }

    /// Starts it as one more of the agent's conversations, in the folder of the person's. `used`: of their plan.
    pub fn start(
        self: &Arc<Self>,
        runs: &Runs,
        order: Order,
        used: Option<f64>,
        limit: Duration,
        sink: impl Fn(Update) + Send + Sync + 'static,
    ) -> Result<(), Code> {
        let folder = self.admit(order.project, order.agent, order.id, used)?;
        let key = Key {
            thread_id: order.id.to_owned(),
            run_id: order.id.to_owned(),
            project_id: "team".into(),
        };
        runs.move_to(order.id, folder);
        // The account whose plan was looked at.
        runs.begin_in(order.id, None);
        let message = Message {
            text: order.text,
            pick: Pick {
                mode: Some(self.of(order.project).team.mode),
                ..Pick::default()
            },
            plan_only: true,
            ..Message::default()
        };
        let clock = Arc::new(Mutex::new(Clock::default()));
        let (team, watched) = (self.clone(), clock.clone());
        let started = runs.start(order.window, key.clone(), message, move |mut update| {
            let mut clock = watched.lock().unwrap();
            match &mut update.event {
                Event::Permission { .. } => clock.waits += 1,
                Event::Settled { .. } => clock.waits = clock.waits.saturating_sub(1),
                Event::End { reason, code, .. } => {
                    clock.over = true;
                    if clock.late && *reason == "cancelled" {
                        (*reason, *code) = ("limit", Some("tooLong"));
                    }
                    team.over(&update.key.run_id);
                }
                _ => {}
            }
            drop(clock);
            sink(update);
        });
        if let Err(code) = started {
            self.over(order.id);
            return Err(code);
        }
        let (runs, window) = (runs.clone(), order.window.to_owned());
        std::thread::spawn(move || {
            let every = (limit / 10).min(Duration::from_secs(1));
            let (mut worked, mut last) = (Duration::ZERO, Instant::now());
            loop {
                std::thread::sleep(every);
                let step = last.elapsed();
                last += step;
                let mut clock = clock.lock().unwrap();
                if clock.over {
                    drop(clock);
                    // Nobody goes on with it: its process would stay until the app closes.
                    return runs.close(&key.thread_id);
                }
                if clock.waits == 0 {
                    // A computer that slept wasn't working.
                    worked += step.min(every * 5);
                }
                if worked >= limit && !clock.late {
                    clock.late = true;
                    drop(clock);
                    runs.cancel(&window, &key);
                }
            }
        });
        Ok(())
    }
}

#[derive(Default)]
struct Clock {
    /// What the person has yet to answer.
    waits: u32,
    late: bool,
    over: bool,
}
