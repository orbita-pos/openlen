//! Gives a folder's files back as they were before some turns of a conversation. One by one, and only those that are
//! still as its last turn left them: what anybody else did to a file is never lost.

use super::{hex, name_of, read, write, Record, Snapshots, State, Why};
use crate::{
    acp::Code,
    branch,
    branches::files_in,
    history::{is_name, Turn},
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs, io,
    path::{Component, Path},
    sync::atomic::{AtomicU64, Ordering},
};

/// Beside the turns of the conversation that went back: what it takes to undo it.
const RETURNED: &str = "returned";

/// Why a file isn't touched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stay {
    /// It isn't as this conversation left it, or somebody changed it between two of its turns.
    Changed,
    Secret,
    Big,
    /// It wasn't copied, or the copy is no longer kept.
    NoCopy,
    Ignored,
    Outside,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    pub path: String,
    /// There was none: it would be deleted.
    pub gone: bool,
    pub stays: Option<Stay>,
}

#[derive(Debug, Default, Serialize)]
pub struct Plan {
    pub files: Vec<Item>,
    /// None of them can be touched.
    pub cant: Option<Code>,
}

/// Which went back, and which couldn't.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Returned {
    pub done: Vec<String>,
    pub left: Vec<String>,
}

/// How a file was before all those turns and how the last one left it.
struct Net {
    path: String,
    before: Option<State>,
    after: Option<State>,
    /// Somebody else changed it meanwhile.
    broken: bool,
}

fn plain(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

/// It is in that folder, whatever links there are on the way.
fn is_within(folder: &Path, name: &str) -> bool {
    let name = Path::new(name);
    if !name.components().all(|c| matches!(c, Component::Normal(_))) {
        return false;
    }
    let path = folder.join(name);
    let above = path.ancestors().skip(1).find(|p| p.exists());
    let real = |p: &Path| fs::canonicalize(p).ok();
    above
        .and_then(real)
        .zip(real(folder))
        .is_some_and(|(a, top)| a.starts_with(top))
}

fn is_as(path: &Path, state: Option<&State>) -> bool {
    let about = fs::symlink_metadata(path);
    let Some(state) = state else {
        return about.is_err_and(|e| e.kind() == io::ErrorKind::NotFound);
    };
    about.is_ok_and(|a| a.is_file() && a.len() == state.size)
        && fs::read(path).is_ok_and(|b| Some(name_of(&b)) == state.id)
}

/// Whole or not at all, with the permissions of the one it takes the place of.
fn place(path: &Path, bytes: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let above = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(above)?;
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let salt = hex(&std::process::id().to_be_bytes());
    let draft = above.join(format!(".len-{salt}-{n}.tmp"));
    let put = || {
        let mut file = fs::File::create_new(&draft)?;
        io::Write::write_all(&mut file, bytes)?;
        drop(file);
        if let Ok(old) = fs::metadata(path) {
            fs::set_permissions(&draft, old.permissions())?;
        }
        fs::rename(&draft, path)
    };
    put().inspect_err(|e| {
        // One that was already there is somebody else's.
        if e.kind() != io::ErrorKind::AlreadyExists {
            let _ = fs::remove_file(&draft);
        }
    })
}

impl Snapshots {
    fn net(&self, turns: &[(String, Turn)], folder: &Path) -> Result<Vec<Net>, Code> {
        let on = branch::of(folder).ok_or("noPhoto")?;
        let mut nets = BTreeMap::<String, Net>::new();
        for (of, turn) in turns {
            let Some(record) = self.of(of, &turn.id) else {
                // Without a step it can't have changed anything.
                if turn.tools.is_empty() {
                    continue;
                }
                return Err("noPhoto");
            };
            if record.folder != folder {
                return Err("noPhoto");
            }
            if record.branch.ok_or("noPhoto")? != on {
                return Err("otherBranch");
            }
            for m in record.moved {
                if let Some(net) = nets.get_mut(&m.path) {
                    net.broken |= net.after != m.before;
                    net.after = m.after;
                } else {
                    let net = Net {
                        path: m.path.clone(),
                        before: m.before,
                        after: m.after,
                        broken: false,
                    };
                    nets.insert(m.path, net);
                }
            }
        }
        // For Windows two names that only differ in their capitals are one file.
        let mut same = HashMap::<String, u32>::new();
        for path in nets.keys() {
            *same.entry(plain(path)).or_default() += 1;
        }
        let nets = nets.into_values().filter(|n| n.before != n.after);
        let nets = nets.map(|n| Net {
            broken: n.broken || same[&plain(&n.path)] > 1,
            ..n
        });
        Ok(nets.collect())
    }

    fn stays(&self, folder: &Path, net: &Net) -> Option<Stay> {
        for state in [&net.before, &net.after].into_iter().flatten() {
            let kept = |id: &String| is_name(id) && self.blob(id).exists();
            match state.why {
                Some(Why::Secret) => return Some(Stay::Secret),
                Some(Why::Big) => return Some(Stay::Big),
                _ if !state.id.as_ref().is_some_and(kept) => return Some(Stay::NoCopy),
                _ => {}
            }
        }
        if !is_within(folder, &net.path) {
            return Some(Stay::Outside);
        }
        let same = !net.broken && is_as(&folder.join(&net.path), net.after.as_ref());
        (!same).then_some(Stay::Changed)
    }

    /// What giving the folder back as it was before those turns would do. Nothing is touched.
    pub fn plan(&self, turns: &[(String, Turn)], folder: &Path) -> Plan {
        let _held = self.store.read().unwrap();
        let nets = match self.net(turns, folder) {
            Ok(nets) => nets,
            Err(code) => {
                return Plan {
                    cant: Some(code),
                    ..Plan::default()
                }
            }
        };
        let item = |n: &Net| Item {
            path: n.path.clone(),
            gone: n.before.is_none(),
            stays: self.stays(folder, n),
        };
        let mut files: Vec<_> = nets.iter().map(item).collect();
        files.extend(self.unseen(turns, folder));
        Plan { files, cant: None }
    }

    /// Those the agent said it edited where nothing is looked at.
    fn unseen(&self, turns: &[(String, Turn)], folder: &Path) -> Vec<Item> {
        let records = turns.iter().filter_map(|(of, t)| self.of(of, &t.id));
        let seen: HashSet<_> = records
            .flat_map(|r| r.moved)
            .map(|m| plain(&m.path))
            .collect();
        let top = format!("{}/", plain(&folder.to_string_lossy()));
        let edits = turns.iter().flat_map(|(_, t)| &t.changes);
        let mut told: Vec<_> = edits.flat_map(|c| &c.edits).map(|e| &e.path).collect();
        told.sort();
        told.dedup();
        let mut known: Option<HashSet<String>> = None;
        let mut found = vec![];
        for path in told {
            let full = folder.join(path);
            let name = plain(&full.to_string_lossy());
            let (path, stays) = match name.strip_prefix(&top) {
                None => (path.clone(), Stay::Outside),
                Some(name) if seen.contains(name) || !full.is_file() => continue,
                Some(name) => {
                    let known = known.get_or_insert_with(|| {
                        let all = files_in(folder).into_iter().flatten();
                        all.map(|f| plain(&f)).collect()
                    });
                    if known.contains(name) {
                        continue;
                    }
                    let within = full.strip_prefix(folder).unwrap_or(&full);
                    let within = within.to_string_lossy().replace('\\', "/");
                    (within, Stay::Ignored)
                }
            };
            found.push(Item {
                path,
                gone: false,
                stays: Some(stays),
            });
        }
        found
    }

    /// Gives back those of `chosen` that still can be. What it takes to undo it is written down first, for `thread`: if
    /// that can't be, none is touched.
    pub fn put_back(
        &self,
        thread: &str,
        turns: &[(String, Turn)],
        folder: &Path,
        chosen: &[String],
    ) -> Result<Returned, Code> {
        let file = self.record(thread, RETURNED);
        if !is_name(thread) || file.exists() {
            return Err("stale");
        }
        let _held = self.store.read().unwrap();
        let nets = self.net(turns, folder)?;
        let good = nets
            .into_iter()
            .filter(|n| chosen.contains(&n.path) && self.stays(folder, n).is_none());
        let moved: Vec<_> = good
            .map(|n| super::Moved {
                path: n.path,
                before: n.after,
                after: n.before,
            })
            .collect();
        let record = Record {
            folder: folder.to_path_buf(),
            moved,
            branch: branch::of(folder),
        };
        let mut returned = Returned::default();
        if !record.moved.is_empty() {
            let said = serde_json::to_vec(&record).map_err(|_| "noUndo")?;
            write(&file, &said).map_err(|_| "noUndo")?;
            returned = self.swap(folder, &record.moved);
        }
        let missed = |c: &&String| !returned.done.contains(c);
        returned.left = chosen.iter().filter(missed).cloned().collect();
        Ok(returned)
    }

    /// Where the files that `thread` gave back are.
    pub fn returned_in(&self, thread: &str) -> Option<std::path::PathBuf> {
        let file = is_name(thread).then(|| self.record(thread, RETURNED))?;
        read::<Record>(&file).map(|r| r.folder)
    }

    /// As they were before `thread` gave them back, by the same rule. While any is left it can be asked for again.
    pub fn undo(&self, thread: &str) -> Result<Returned, Code> {
        let file = self.record(thread, RETURNED);
        let _held = self.store.read().unwrap();
        let record = is_name(thread).then(|| read::<Record>(&file)).flatten();
        let record = record.ok_or("noUndo")?;
        if branch::of(&record.folder) != record.branch {
            return Err("otherBranch");
        }
        let back: Vec<_> = record
            .moved
            .into_iter()
            .map(|m| super::Moved {
                path: m.path,
                before: m.after,
                after: m.before,
            })
            .collect();
        let returned = self.swap(&record.folder, &back);
        if returned.left.is_empty() {
            let _ = fs::remove_file(&file);
        }
        Ok(returned)
    }

    /// Each one from how it has to be now to how it will be. One that already is so is done.
    fn swap(&self, folder: &Path, moved: &[super::Moved]) -> Returned {
        let one = |m: &super::Moved| -> bool {
            let path = folder.join(&m.path);
            if !is_within(folder, &m.path) {
                return false;
            }
            if is_as(&path, m.after.as_ref()) {
                return true;
            }
            // Read before the last look at it.
            let bytes = m.after.as_ref().map(|s| self.bytes(s));
            if !is_as(&path, m.before.as_ref()) {
                return false;
            }
            match bytes {
                None => fs::remove_file(&path).is_ok(),
                Some(Some(bytes)) => place(&path, &bytes).is_ok(),
                Some(None) => false,
            }
        };
        let mut returned = Returned::default();
        // First those that go: one of them may be where a folder has to be.
        let (go, come): (Vec<_>, Vec<_>) = moved.iter().partition(|m| m.after.is_none());
        for m in go.into_iter().chain(come) {
            let list = if one(m) {
                &mut returned.done
            } else {
                &mut returned.left
            };
            list.push(m.path.clone());
        }
        returned
    }
}
