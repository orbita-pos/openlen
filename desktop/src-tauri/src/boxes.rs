//! What is written, attached or noted in a chat and hasn't been sent, so that it is back in its box when the app opens
//! again. It is only kept: nothing here sends it. The page names the files as it knows them; their places stay here.

use crate::{
    accounts::Home,
    acp::Code,
    family::ChatRef,
    files::{Attached, Files, Shown},
    history::{now, Review},
    runs::{Runs, Unbegun},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, path::PathBuf, sync::Mutex};

#[derive(Clone, Serialize, Deserialize)]
struct Kept {
    chat: ChatRef,
    text: String,
    files: Vec<Attached>,
    /// The page's own, as it gave it.
    more: Value,
    active: u64,
    /// Of one that hasn't begun, all there is: nothing of it is written down anywhere else.
    unbegun: Option<Unbegun>,
}

/// A box, as the page fills it in again.
#[derive(Debug, Serialize)]
pub struct Left {
    pub id: String,
    pub text: String,
    /// Those that are still where they were.
    pub files: Vec<Shown>,
    pub more: Value,
    pub active: u64,
    pub begun: bool,
    pub review: Option<Review>,
    /// The account it was given.
    pub home: Option<(Home,)>,
    /// The one the person chose for it.
    pub folder: Option<PathBuf>,
}

pub struct Boxes {
    file: PathBuf,
    all: Mutex<Vec<Kept>>,
}

impl Boxes {
    /// `runs`: whose each chat is. Those that hadn't begun are again as they were.
    pub fn new<'a>(file: PathBuf, runs: impl Fn(&ChatRef) -> &'a Runs) -> Boxes {
        let kept = fs::read(&file).ok();
        let kept: Option<Vec<Kept>> = kept.and_then(|b| serde_json::from_slice(&b).ok());
        let mut all = kept.unwrap_or_default();
        // Written before it began, it was what began it. And one that had begun and isn't there was deleted.
        all.retain(|k| runs(&k.chat).history().has(&k.chat.id) == k.unbegun.is_none());
        for kept in &all {
            if let Some(unbegun) = &kept.unbegun {
                runs(&kept.chat).put_back(&kept.chat.id, unbegun.clone());
            }
        }
        Boxes {
            file,
            all: Mutex::new(all),
        }
    }

    /// What it holds now, in the place of what it held.
    pub fn keep(
        &self,
        runs: &Runs,
        held: &Files,
        chat: ChatRef,
        text: String,
        files: &[String],
        more: Value,
    ) -> Result<(), Code> {
        let files = held.find(files)?;
        if text.trim().is_empty() && files.is_empty() && more.is_null() {
            return self.forget(&chat);
        }
        let kept = Kept {
            unbegun: runs.unbegun(&chat.id)?,
            chat,
            text,
            files,
            more,
            active: now(),
        };
        let mut all = self.all.lock().unwrap();
        all.retain(|k| k.chat != kept.chat);
        all.push(kept);
        self.write(&all)
    }

    pub fn forget(&self, chat: &ChatRef) -> Result<(), Code> {
        let mut all = self.all.lock().unwrap();
        let had = all.len();
        all.retain(|k| k.chat != *chat);
        if all.len() == had {
            return Ok(());
        }
        self.write(&all)
    }

    /// Those of one agent's chats.
    pub fn read(&self, of: impl Fn(&ChatRef) -> bool, runs: &Runs, held: &Files) -> Vec<Left> {
        let all = self.all.lock().unwrap().clone();
        let its = all.into_iter().filter(|k| of(&k.chat));
        its.map(|k| {
            let at = runs.folders(&k.chat.id);
            Left {
                begun: at.begun,
                folder: (!at.own).then(|| at.copy.unwrap_or(at.folder)),
                home: k.unbegun.and_then(|u| u.home),
                review: runs.review_of(&k.chat.id),
                files: held.again(k.files),
                id: k.chat.id,
                text: k.text,
                more: k.more,
                active: k.active,
            }
        })
        .collect()
    }

    /// What was pasted in it is still needed.
    pub fn has(&self, id: &str) -> bool {
        self.all.lock().unwrap().iter().any(|k| k.chat.id == id)
    }

    fn write(&self, all: &[Kept]) -> Result<(), Code> {
        if let Some(folder) = self.file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let new = self.file.with_extension("new");
        let bytes = serde_json::to_vec(all).expect("words");
        fs::write(&new, bytes)
            .and_then(|()| fs::rename(new, &self.file))
            .map_err(|_| "notKept")
    }
}
