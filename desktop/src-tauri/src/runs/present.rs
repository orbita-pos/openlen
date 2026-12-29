//! The files an agent gives the person: a card under its answer. They stay where the agent left them, inside the chat's
//! folders, and it is looked at again each time one is opened.

use super::{Event, Runs};
use crate::{acp::Code, claude::plain, history::Delivered, review};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub const PRESENT: &str = "present";
const MOST: usize = 4;
const DESCRIPTION: usize = 200;

/// That file, if it is one in there that can be shown.
fn inside(folders: &[PathBuf], file: &Path) -> Result<PathBuf, &'static str> {
    let at = fs::canonicalize(file).map_err(|_| "fileGone")?;
    let its = folders.iter().filter_map(|f| fs::canonicalize(f).ok());
    if !its.into_iter().any(|f| at.starts_with(f)) {
        return Err("fileOutside");
    }
    if !at.is_file() {
        return Err("fileGone");
    }
    let named = [file, &at];
    if named
        .iter()
        .any(|p| review::is_secret(&p.to_string_lossy()))
    {
        return Err("fileSecret");
    }
    Ok(plain(at))
}

impl Runs {
    fn rooms(&self, id: &str) -> Vec<PathBuf> {
        let its = self.folders(id);
        [its.folder].into_iter().chain(its.more).collect()
    }

    /// The agent of that chat calls `present`. What it is answered with is for the agent.
    pub fn present(&self, id: &str, given: &Value) -> Result<String, String> {
        let thread = self.0.threads.lock().unwrap().get(id).cloned();
        let run = thread.and_then(|t| t.current.lock().unwrap().clone());
        let run = run.ok_or("You aren't answering your user now.")?;
        let asked = given["files"].as_array().filter(|f| !f.is_empty());
        let asked = asked.ok_or("Missing: files.")?;
        if asked.len() > MOST {
            return Err(format!(
                "Too many: {MOST} files at most, the most important."
            ));
        }
        let folders = self.rooms(id);
        let mut found = vec![];
        for one in asked {
            let said = one["path"].as_str().unwrap_or_default().trim();
            if said.is_empty() {
                return Err("Missing: path.".into());
            }
            let path = inside(&folders, &folders[0].join(said)).map_err(|why| match why {
                "fileOutside" => format!("{said} isn't inside the folder this chat works in. Tell your user where it is, or make it there."),
                "fileSecret" => format!("{said} is a file of keys: it isn't shown."),
                _ => format!("{said} isn't a file that is there now."),
            })?;
            let description = one["description"].as_str().unwrap_or_default();
            let description: String = description.trim().chars().take(DESCRIPTION).collect();
            let name = path.file_name().unwrap_or_default();
            found.push(Delivered {
                id: String::new(),
                name: name.to_string_lossy().into_owned(),
                size: fs::metadata(&path).map_or(0, |m| m.len()),
                description: Some(description).filter(|d| !d.is_empty()),
                path,
            });
        }
        let mut state = run.state.lock().unwrap();
        if state.over || state.stopping {
            return Err("You aren't answering your user now.".into());
        }
        let mut files = state.kept.delivered.clone();
        for mut one in found {
            // The same one again is the same card.
            let old = files.iter_mut().find(|f| f.path == one.path);
            if let Some(old) = old {
                one.id.clone_from(&old.id);
                *old = one;
            } else {
                one.id = format!("{}-{}", run.key.run_id, files.len());
                files.push(one);
            }
        }
        run.emit(&mut state, Event::Delivered { files });
        Ok("Your user has a card under your answer for each file. It opens the file where it is: leave it there. Don't repeat its content.".into())
    }

    /// Where a file that was given in that chat is now.
    pub fn delivered(&self, id: &str, file: &str) -> Result<PathBuf, Code> {
        let thread = self.0.threads.lock().unwrap().get(id).cloned();
        let run = thread.and_then(|t| t.current.lock().unwrap().clone());
        let find = |all: &[Delivered]| all.iter().find(|f| f.id == file).map(|f| f.path.clone());
        let now = run.and_then(|r| find(&r.state.lock().unwrap().kept.delivered));
        let path = now.or_else(|| {
            let turns = self.history().read(&self.whose(id).ok()?, id)?;
            turns.iter().find_map(|t| find(&t.delivered))
        });
        inside(&self.rooms(id), &path.ok_or("stale")?)
    }
}

pub fn tool() -> Value {
    json!({
        "name": PRESENT,
        "description": "Gives your user finished files of this computer: each gets a card under your answer that opens it. A path or a link to a file in your answer opens nothing here. Use it when they need a separate file, especially a PDF, an image, an Office document, a spreadsheet or a slide deck; prefer your final response when that suffices. Not for the code you changed: your user already sees every change. The files must exist inside the folder this chat works in. Call it once they are final.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "files": {
                    "type": "array",
                    "description": format!("Usually the 1-2 most important; at most {MOST} per call."),
                    "items": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "Path of an existing file. Relative ones start where this chat works."},
                            "description": {"type": "string", "description": "Brief description for your user, in their language."},
                        },
                        "required": ["path"],
                    },
                },
            },
            "required": ["files"],
        },
    })
}
