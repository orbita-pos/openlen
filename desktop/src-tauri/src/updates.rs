//! New versions of the app, from where it is published. It looks for them and brings them by itself, and puts one in its
//! place only when the person says so. What comes is good only if it is signed with OpenLen's key, and for that version:
//! Tauri's own updater sees to it.

use crate::acp::Code;
use serde::Serialize;
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime},
};
use tauri::{async_runtime::block_on, AppHandle, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

/// By the computer's clock, which counts while it sleeps.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const LOOKS: Duration = Duration::from_secs(60);
/// To say whether there is one.
const ANSWERS: Duration = Duration::from_secs(30);
/// To bring it, with a slow line.
const BRINGS: Duration = Duration::from_secs(30 * 60);

/// One that is newer than this.
pub trait Next: Send + Sync {
    fn version(&self) -> String;
    /// Whole, and good.
    fn bring(&self) -> Result<Vec<u8>, Code>;
    /// Doesn't come back if it could: the app closes and opens again as that one.
    fn put(&self, bytes: &[u8]) -> Result<(), Code>;
}

/// Asks where they are published.
pub type Ask = Box<dyn Fn() -> Result<Option<Box<dyn Next>>, Code> + Send + Sync>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Standing {
    /// Nothing is being done: there is none, or nobody has looked.
    Still,
    Looking,
    Bringing,
    /// It is here, and waits for the person.
    Ready,
    Putting,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shown {
    /// Without a key there is nowhere to look: a development one, or one that is built apart.
    pub able: bool,
    /// This one.
    pub version: String,
    /// Looks by itself.
    pub on: bool,
    pub state: Standing,
    /// The one that comes.
    pub next: Option<String>,
    /// The last time it was looked for and it could be known.
    pub looked: bool,
    /// Why it couldn't, the last time that the person asked.
    pub trouble: Option<Code>,
}

type Tell = Box<dyn Fn(Shown) + Send>;
type Here = (Arc<dyn Next>, Arc<Vec<u8>>);

struct State {
    shown: Shown,
    here: Option<Here>,
    looking: bool,
    tell: Option<Tell>,
}

impl State {
    /// One that is here can be put whatever else is being done.
    fn stand(&mut self, now: Standing) {
        if self.shown.state != Standing::Putting {
            self.shown.state = self.here.as_ref().map_or(now, |_| Standing::Ready);
        }
    }
}

struct Inner {
    ask: Option<Ask>,
    /// There while it doesn't look by itself.
    off: PathBuf,
    state: Mutex<State>,
}

#[derive(Clone)]
pub struct Updates(Arc<Inner>);

impl Updates {
    pub fn new(version: String, off: PathBuf, ask: Option<Ask>) -> Updates {
        let shown = Shown {
            able: ask.is_some(),
            version,
            on: !off.exists(),
            state: Standing::Still,
            next: None,
            looked: false,
            trouble: None,
        };
        Updates(Arc::new(Inner {
            ask,
            off,
            state: Mutex::new(State {
                shown,
                here: None,
                looking: false,
                tell: None,
            }),
        }))
    }

    /// Now, and every few hours from here on.
    pub fn run(&self) {
        if self.0.ask.is_none() {
            return;
        }
        let own = self.clone();
        std::thread::spawn(move || {
            let mut last: Option<SystemTime> = None;
            loop {
                let due = last.is_none_or(|l| l.elapsed().is_ok_and(|e| e >= EVERY));
                if due && own.shown().on {
                    own.look(false);
                    last = Some(SystemTime::now());
                }
                std::thread::sleep(LOOKS);
            }
        });
    }

    pub fn shown(&self) -> Shown {
        self.0.state.lock().unwrap().shown.clone()
    }

    pub fn watch(&self, tell: impl Fn(Shown) + Send + 'static) {
        let mut state = self.0.state.lock().unwrap();
        tell(state.shown.clone());
        state.tell = Some(Box::new(tell));
    }

    fn change(&self, how: impl FnOnce(&mut State)) {
        let mut state = self.0.state.lock().unwrap();
        how(&mut state);
        if let Some(tell) = &state.tell {
            tell(state.shown.clone());
        }
    }

    pub fn turn(&self, on: bool) -> Result<(), Code> {
        let off = &self.0.off;
        let done = if on {
            fs::remove_file(off)
        } else {
            off.parent()
                .map_or(Ok(()), fs::create_dir_all)
                .and_then(|()| fs::write(off, b""))
        };
        if done.is_err() && off.exists() == on {
            return Err("notSaved");
        }
        self.change(|s| s.shown.on = on);
        Ok(())
    }

    /// Looks for one and brings it. The one that is here stays until a newer one is. `asked`: by the person, who is told
    /// why if it couldn't.
    pub fn look(&self, asked: bool) {
        let mut busy = false;
        self.change(|s| {
            busy = std::mem::replace(&mut s.looking, true);
            if !busy {
                s.shown.trouble = None;
                s.stand(Standing::Looking);
            }
        });
        if busy {
            return;
        }
        let done = self.find();
        self.change(|s| {
            s.looking = false;
            s.shown.looked |= done.is_ok();
            match done {
                Ok(Some(here)) => {
                    s.shown.next = Some(here.0.version());
                    s.here = Some(here);
                }
                Ok(None) => {}
                Err(why) => s.shown.trouble = asked.then_some(why),
            }
            if s.here.is_none() {
                s.shown.next = None;
            }
            s.stand(Standing::Still);
        });
    }

    fn find(&self) -> Result<Option<Here>, Code> {
        let ask = self.0.ask.as_ref().ok_or("stale")?;
        let Some(next) = ask()? else {
            return Ok(None);
        };
        let version = next.version();
        let mut had = false;
        self.change(|s| {
            had = s.here.as_ref().is_some_and(|(n, _)| n.version() == version);
            if s.here.is_none() {
                s.shown.next = Some(version);
                s.stand(Standing::Bringing);
            }
        });
        if had {
            return Ok(None);
        }
        let bytes = next.bring()?;
        Ok(Some((next.into(), Arc::new(bytes))))
    }

    /// The person says so. Only comes back if it couldn't.
    pub fn put(&self) -> Result<(), Code> {
        let mut here = None;
        self.change(|s| {
            if s.shown.state == Standing::Ready {
                here = s.here.clone();
                s.shown.state = Standing::Putting;
            }
        });
        let (next, bytes) = here.ok_or("stale")?;
        let done = next.put(&bytes);
        self.change(|s| s.shown.state = Standing::Ready);
        done
    }
}

struct Published<R: Runtime> {
    app: AppHandle<R>,
    update: Update,
    /// Whether everything was closed for it already.
    closed: Arc<AtomicBool>,
}

fn why(error: tauri_plugin_updater::Error) -> Code {
    use tauri_plugin_updater::Error as E;
    match error {
        E::Minisign(_)
        | E::Base64(_)
        | E::SignatureUtf8(_)
        | E::MissingSignedVersion
        | E::SignedVersionMismatch { .. } => "badUpdate",
        _ => "offline",
    }
}

/// Where `tauri.conf.json` says, with its key. `close` ends all that the app has going on before the installer starts:
/// Windows doesn't change a program that is in use.
pub fn published<R: Runtime>(
    app: AppHandle<R>,
    close: impl Fn() + Send + Sync + 'static,
) -> Option<Ask> {
    let plugins = &app.config().plugins.0;
    let key = plugins.get("updater").and_then(|u| u["pubkey"].as_str());
    key.filter(|k| !k.is_empty())?;
    let close = Arc::new(close);
    Some(Box::new(move || {
        let (closed, close) = (Arc::new(AtomicBool::new(false)), close.clone());
        let (now, own) = (closed.clone(), app.clone());
        let updater = app
            .updater_builder()
            .timeout(ANSWERS)
            .on_before_exit(move || {
                now.store(true, Ordering::SeqCst);
                close();
                own.cleanup_before_exit();
            })
            .build()
            .map_err(why)?;
        let found = block_on(updater.check()).map_err(why)?;
        Ok(found.map(|mut update| {
            update.timeout = Some(BRINGS);
            let app = app.clone();
            Box::new(Published {
                app,
                update,
                closed,
            }) as Box<dyn Next>
        }))
    }))
}

impl<R: Runtime> Next for Published<R> {
    fn version(&self) -> String {
        self.update.version.clone()
    }
    fn bring(&self) -> Result<Vec<u8>, Code> {
        block_on(self.update.download(|_, _| {}, || {})).map_err(why)
    }
    fn put(&self, bytes: &[u8]) -> Result<(), Code> {
        let done = self.update.install(bytes);
        if self.closed.load(Ordering::SeqCst) {
            // The installer didn't start and nothing works here any more: this same version, from the beginning.
            self.app.restart();
        }
        done.map_err(|e| match why(e) {
            "badUpdate" => "badUpdate",
            _ => "notPut",
        })
    }
}
