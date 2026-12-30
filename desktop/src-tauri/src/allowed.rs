//! The sites the person lets every agent's browser be at without asking, and whether their sessions there are kept from
//! one time to the next.

use crate::acp::Code;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs, io,
    path::PathBuf,
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};

/// How long the engine of the time before may take to let go of its files.
const GOES: Duration = Duration::from_secs(5);

/// How long the person's yes lasts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Until {
    /// In that chat, until the app closes.
    Chat,
    /// In every chat, until the app closes.
    App,
    Always,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    always: BTreeSet<String>,
    fresh: bool,
}

pub struct Allowed {
    file: PathBuf,
    kept: Mutex<Kept>,
    app: Mutex<BTreeSet<String>>,
    /// What sites kept, that has to go before a page is opened.
    old: Mutex<Option<PathBuf>>,
}

impl Allowed {
    /// `data`: where the engine keeps what sites leave, and nothing else.
    pub fn new(file: PathBuf, data: PathBuf) -> Allowed {
        let kept = fs::read(&file).ok();
        let kept: Kept = kept
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Allowed {
            file,
            app: Mutex::default(),
            old: Mutex::new(kept.fresh.then_some(data)),
            kept: Mutex::new(kept),
        }
    }

    /// Before any page is opened: without the sessions of the time before, if the person wants it so.
    pub fn begin(&self) -> Result<(), Code> {
        let mut old = self.old.lock().unwrap();
        let Some(data) = old.as_ref() else {
            return Ok(());
        };
        let until = Instant::now() + GOES;
        loop {
            match fs::remove_dir_all(data) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    if Instant::now() > until {
                        return Err("browserFailed");
                    }
                    sleep(Duration::from_millis(100));
                }
                _ => break,
            }
        }
        *old = None;
        Ok(())
    }

    pub fn has(&self, host: &str) -> bool {
        self.app.lock().unwrap().contains(host) || self.kept.lock().unwrap().always.contains(host)
    }
    /// For every chat. What can't be written down lasts until the app closes.
    pub fn allow(&self, host: &str, always: bool) {
        let host = host.to_owned();
        let written = always
            && self
                .change(|k| {
                    k.always.insert(host.clone());
                })
                .is_ok();
        if !written {
            self.app.lock().unwrap().insert(host);
        }
    }
    pub fn forbid(&self, host: &str) -> Result<(), Code> {
        self.app.lock().unwrap().remove(host);
        if !self.kept.lock().unwrap().always.contains(host) {
            return Ok(());
        }
        self.change(|k| {
            k.always.remove(host);
        })
    }
    /// The ones that aren't for always.
    pub fn clear(&self) {
        self.app.lock().unwrap().clear();
    }
    pub fn all(&self) -> Vec<(String, Until)> {
        let app = self.app.lock().unwrap().clone();
        let always = self.kept.lock().unwrap().always.clone();
        let app = app.into_iter().map(|h| (h, Until::App));
        app.chain(always.into_iter().map(|h| (h, Until::Always)))
            .collect()
    }

    pub fn fresh(&self) -> bool {
        self.kept.lock().unwrap().fresh
    }
    /// From the next time the app opens.
    pub fn start_fresh(&self, on: bool) -> Result<(), Code> {
        self.change(|k| k.fresh = on)
    }

    /// As it was, if it can't be written.
    fn change(&self, how: impl FnOnce(&mut Kept)) -> Result<(), Code> {
        let mut kept = self.kept.lock().unwrap();
        let mut next = kept.clone();
        how(&mut next);
        if let Some(folder) = self.file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let new = self.file.with_extension("new");
        let bytes = serde_json::to_vec(&next).expect("words");
        fs::write(&new, bytes)
            .and_then(|()| fs::rename(new, &self.file))
            .map_err(|_| "notKept")?;
        *kept = next;
        Ok(())
    }
}
