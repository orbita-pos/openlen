//! What a copy comes to when its chat is done: its commits, joined to the branch it came from, in the person's folder.
//! It is tried first where nothing is touched, and it is done only while all is as it was shown. Nothing is forced,
//! discarded, put aside nor sent anywhere.

use super::{Code, Copy, Desk, Fail, Git, LOOK, NAMES};
use crate::branch::{self, is_mid};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

/// How a copy stands before the branch it came from.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Closing {
    pub folder: PathBuf,
    pub branch: String,
    /// The one its commits would go to.
    pub onto: Option<String>,
    /// The one the person's folder is on, when it is another.
    pub on: Option<String>,
    /// The repository has somewhere to be sent to.
    pub remote: bool,
    /// `ready`, or why they can't be brought now.
    pub state: Code,
    pub commits: usize,
    pub files: usize,
    /// The files that clash or are in the way: the first ones, and how many there are.
    pub names: Vec<String>,
    pub all: usize,
    /// What it was read from: it is done only if it is still so.
    pub seen: String,
}

/// `busy`: that conversation is at work.
pub fn closing(copy: &Copy, id: &str, desk: &Desk, busy: bool) -> Closing {
    let mut now = Closing {
        folder: copy.of.clone(),
        // Of one that is gone, it would be that of the folder it was in.
        branch: Some(&copy.folder)
            .filter(|f| f.is_dir())
            .and_then(|f| branch::of(f))
            .unwrap_or_else(|| copy.branch.clone()),
        onto: copy.from.clone().or_else(|| branch::of(&copy.of)),
        ..Closing::default()
    };
    now.state = look(copy, id, desk, busy, &mut now).unwrap_or("unknown");
    now
}

/// None: git doesn't say.
fn look(copy: &Copy, id: &str, desk: &Desk, busy: bool, now: &mut Closing) -> Option<Code> {
    if !copy.folder.is_dir() {
        return Some("gone");
    }
    let git = Git::find().ok()?;
    now.remote = git
        .look(&copy.folder, &["remote"])
        .is_some_and(|r| !r.trim().is_empty());
    if busy || desk.is_taken(&copy.folder, id) {
        return Some("busy");
    }
    let changes = ["status", "--porcelain", "--untracked-files=normal"];
    if !git.look(&copy.folder, &changes)?.trim().is_empty() || is_mid(&copy.folder) {
        return Some("unsaved");
    }
    if !copy.of.is_dir() {
        return Some("noFolder");
    }
    let on = git.line(&copy.of, &["symbolic-ref", "--quiet", "--short", "HEAD"]);
    let Some(on) = on else {
        // What is brought would be on none.
        now.onto.clone_from(&copy.from);
        return Some("noBranch");
    };
    if now.onto.as_ref() != Some(&on) {
        now.on = Some(on);
        return Some("otherBranch");
    }
    let (ours, theirs) = (
        git.commit(&copy.of, "HEAD")?,
        git.commit(&copy.folder, "HEAD")?,
    );
    now.seen = format!("{ours} {theirs}");
    let ahead = format!("{ours}..{theirs}");
    let count = git.line(&copy.of, &["rev-list", "--count", &ahead])?;
    now.commits = count.parse().ok()?;
    if now.commits == 0 {
        return Some("nothing");
    }
    if desk.is_taken(&copy.of, id) {
        return Some("folderBusy");
    }
    // New files of the person's don't matter, if they aren't in the way.
    let changes = ["status", "--porcelain", "--untracked-files=no"];
    if !git.look(&copy.of, &changes)?.trim().is_empty() || is_mid(&copy.of) {
        return Some("folderMid");
    }
    let tried = ["merge-tree", "--write-tree", "--no-messages"];
    let tried = [&tried[..], &["--name-only", "-z", &ours, &theirs]].concat();
    let tried = git.ask(&copy.of, &tried, LOOK)?;
    let said = String::from_utf8_lossy(&tried.stdout).into_owned();
    let mut said = said
        .split('\0')
        .filter(|n| !n.is_empty())
        .map(str::to_owned);
    match tried.status.code() {
        Some(0) => {}
        Some(1) => {
            say(now, said.skip(1).collect());
            return Some("clash");
        }
        // It doesn't know how to try it.
        Some(129) => return Some("oldGit"),
        _ => return None,
    }
    let tree = said.next()?;
    let differs = |which: &str| {
        let args = ["diff-tree", "-r", "-z", "--name-only", "--no-renames"];
        git.names(&copy.of, &[&args[..], &[which, &ours, &tree]].concat())
    };
    now.files = differs("--diff-filter=ACDMT")?.len();
    let top = git.line(&copy.of, &["rev-parse", "--show-toplevel"])?;
    let gone = differs("--diff-filter=D")?;
    let gone: HashSet<_> = gone.iter().map(|n| n.to_lowercase()).collect();
    let mut there = differs("--diff-filter=A")?;
    there.retain(|n| is_in_the_way(Path::new(&top), n, &gone));
    if !there.is_empty() {
        say(now, there);
        return Some("inTheWay");
    }
    Some("ready")
}

fn say(now: &mut Closing, mut names: Vec<String>) {
    now.all = names.len();
    names.truncate(NAMES);
    now.names = names;
}

/// Joining writes over what git ignores without a word. `gone`: what goes with it, and leaves its place free.
fn is_in_the_way(top: &Path, name: &str, gone: &HashSet<String>) -> bool {
    let free = |n: &Path| {
        let n = n.to_string_lossy().replace('\\', "/").to_lowercase();
        gone.contains(&n)
    };
    let mut above = Path::new(name).ancestors().filter(|a| *a != Path::new(""));
    let itself = above
        .next()
        .is_some_and(|n| fs::symlink_metadata(top.join(n)).is_ok() && !free(n));
    // A file, or a link to who knows where, in the place of one of its folders.
    itself
        || above.any(|n| {
            let there = fs::symlink_metadata(top.join(n));
            there.is_ok_and(|m| !m.is_dir()) && !free(n)
        })
}

/// Brings them. `seen`: what the person was shown.
pub fn join(copy: &Copy, id: &str, desk: &Desk, busy: bool, seen: &str) -> Result<(), Fail> {
    let _turn = desk.wait(&copy.of);
    let now = closing(copy, id, desk, busy);
    if now.state != "ready" || now.seen != seen {
        return Err(("moved", None));
    }
    let git = Git::find()?;
    let (_, theirs) = seen.split_once(' ').ok_or(("moved", None))?;
    let title = format!("Merge branch '{}'", now.branch);
    let args = ["merge", "--quiet", "--ff", "--commit", "--no-squash"];
    let own = ["--no-autostash", "--no-edit", "-m", &title, theirs];
    let Some(why) = git.write(&copy.of, &[&args[..], &own].concat()) else {
        return Ok(());
    };
    // Nothing was half done before this: only its own is undone.
    if is_mid(&copy.of) {
        let _ = git.write(&copy.of, &["merge", "--abort"]);
    }
    Err(("notBrought", Some(why).filter(|w| !w.is_empty())))
}
