//! The git branch a folder is on, read from git's own files: no program is run.

use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

/// None outside a repository. With no branch, the beginning of the commit.
pub fn of(folder: &Path) -> Option<String> {
    let place = folder.ancestors().find_map(git)?;
    let head = short(&place.join("HEAD"))?;
    let head = head.trim();
    if let Some(name) = head.strip_prefix("ref: refs/heads/") {
        // What git leaves there when it keeps its branches elsewhere.
        return (name != ".invalid").then(|| name.to_owned());
    }
    let commit = head.len() >= 40 && head.bytes().all(|b| b.is_ascii_hexdigit());
    commit.then(|| head[..7].to_owned())
}

/// It is in the middle of joining two branches, or of moving commits.
pub fn is_mid(folder: &Path) -> bool {
    let left = [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
    ];
    let place = folder.ancestors().find_map(git);
    place.is_some_and(|p| left.iter().any(|l| p.join(l).exists()))
}

fn git(folder: &Path) -> Option<PathBuf> {
    let place = folder.join(".git");
    let about = fs::metadata(&place).ok()?;
    if about.is_dir() {
        return Some(place);
    }
    // Of a worktree or a submodule: the file says where the rest is.
    let said = short(&place)?;
    let there = said.strip_prefix("gitdir:")?.trim();
    // Anybody can have written it. On another computer, only looking would show it who the person is.
    let far = there.starts_with(['/', '\\']) && !cfg!(unix);
    (!far).then(|| folder.join(there))
}

/// These files hold one line: of a longer one, only the beginning is read.
fn short(file: &Path) -> Option<String> {
    let mut said = String::new();
    File::open(file)
        .ok()?
        .take(4096)
        .read_to_string(&mut said)
        .ok()?;
    Some(said)
}
