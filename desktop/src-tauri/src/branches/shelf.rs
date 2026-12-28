//! The copies that are still there, also those that no chat works in any more: what each holds, and what deleting it would
//! lose. Only the ones the app made, in the repositories it knows of.

use super::{
    fs, is_held, is_link, is_ours, main_of, original, take_away, Code, Copy, Desk, Git, COPIES,
    NAMES,
};
use crate::{branch, family::ChatRef, history::Folders};
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, UNIX_EPOCH},
};

/// How long it is counted what they take, all of them.
const COUNT: Duration = Duration::from_secs(4);
/// How many are looked at together.
const TOGETHER: usize = 6;
/// What `take_away` calls one while it goes.
const GOING: &str = ".gone";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Old {
    /// What the page calls it.
    pub id: String,
    pub name: String,
    /// The person's folder that it is a copy of.
    pub of: PathBuf,
    pub folder: PathBuf,
    pub branch: String,
    /// The chats that work in it.
    pub chats: Vec<ChatRef>,
    /// When it was last used, in milliseconds since 1970.
    pub active: u64,
    pub size: u64,
    /// All of it was counted.
    pub whole: bool,
    /// Why it can't go: `working`, `loose` or `locked`.
    pub stays: Option<Code>,
    /// It has something that isn't committed: the first names, and how many there are.
    pub unsaved: bool,
    pub changes: Vec<String>,
    pub changed: usize,
    /// What git doesn't keep.
    pub ignored: Vec<String>,
    pub all: usize,
    /// How many commits are on its branch and nowhere else. They stay there.
    pub commits: usize,
    /// What it was read from: it goes only if it is still so.
    pub seen: String,
}

/// A conversation, where it works and when it was last active.
pub struct Used {
    pub chat: ChatRef,
    pub folders: Folders,
    pub active: u64,
}

/// The repositories that have, or had, copies.
#[derive(Default)]
pub struct Shelf {
    file: OnceLock<PathBuf>,
    repos: Mutex<Vec<PathBuf>>,
    learned: OnceLock<()>,
}

impl Shelf {
    /// From now on they are remembered there.
    pub fn keep_in(&self, file: PathBuf) {
        let kept = fs::read(&file).ok();
        let kept: Option<Vec<PathBuf>> = kept.and_then(|b| serde_json::from_slice(&b).ok());
        self.repos.lock().unwrap().extend(kept.unwrap_or_default());
        let _ = self.file.set(file);
    }

    pub fn remember(&self, repo: &Path) {
        let real = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_owned());
        let mut repos = self.repos.lock().unwrap();
        if repos.iter().any(|r| real(r) == real(repo)) {
            return;
        }
        repos.push(repo.to_owned());
        let Some(file) = self.file.get() else {
            return;
        };
        // Not kept, it is learned again from the chats there are.
        let new = file.with_extension("new");
        let bytes = serde_json::to_vec(&*repos).unwrap_or_default();
        let _ = fs::write(&new, bytes).and_then(|()| fs::rename(new, file));
    }

    /// Once: those of the chats there are, which may be from before this was kept.
    pub fn learn(&self, chats: impl FnOnce() -> Vec<Folders>) {
        self.learned.get_or_init(|| {
            let mut tops = vec![];
            for at in chats().iter().flat_map(|f| f.cwd.iter().chain(&f.more)) {
                let at = original(at);
                let top = at.ancestors().find(|f| f.join(".git").exists());
                if let Some(top) = top.filter(|t| !tops.iter().any(|k| k == t)) {
                    tops.push(top.to_owned());
                }
            }
            for repo in tops.iter().filter_map(|t| repo_of(t)) {
                if repo.join(COPIES[0]).join(COPIES[1]).is_dir() {
                    self.remember(&repo);
                }
            }
        });
    }

    fn copies(&self) -> Vec<Copy> {
        let repos = self.repos.lock().unwrap().clone();
        repos.iter().flat_map(|r| copies_of(r)).collect()
    }

    pub fn any(&self) -> bool {
        !self.copies().is_empty()
    }

    /// Those that nobody works in first, and of each kind the one that has been longest without use.
    pub fn list(&self, desk: &Desk, chats: &[Used]) -> Vec<Old> {
        let repos = self.repos.lock().unwrap().clone();
        repos.iter().for_each(|r| sweep(r));
        let until = Instant::now() + COUNT;
        let copies = self.copies();
        let mut all = vec![];
        for some in copies.chunks(TOGETHER) {
            std::thread::scope(|s| {
                let each = |copy| s.spawn(move || with_size(look(copy, desk, chats), until));
                let each: Vec<_> = some.iter().map(each).collect();
                all.extend(each.into_iter().filter_map(|t| t.join().ok()));
            });
        }
        all.sort_by_key(|o| (o.stays == Some("working"), !o.chats.is_empty(), o.active));
        all
    }

    /// Deletes that one, if it is as it was `seen`. `lose`: also with what isn't committed. `leave` closes the agents
    /// that have it open. Its branch stays.
    pub fn clear(
        &self,
        desk: &Desk,
        chats: &[Used],
        (id, seen, lose): (&str, &str, bool),
        leave: impl FnOnce(&Path) -> Result<(), Code>,
    ) -> Result<(), Code> {
        let Some(copy) = self.copies().into_iter().find(|c| id_of(c) == id) else {
            return Ok(());
        };
        let _turn = desk.wait(&copy.folder);
        let now = look(&copy, desk, chats);
        if now.stays.is_some() || now.seen != seen {
            return Err("moved");
        }
        if now.unsaved && !lose {
            return Err("copyStays");
        }
        leave(&copy.folder)?;
        take_away(&Git::find().map_err(|(code, _)| code)?, &copy)
    }
}

/// The repository's own folder. Only of one in a worktree is git asked.
fn repo_of(top: &Path) -> Option<PathBuf> {
    // One that leads to another computer isn't followed.
    branch::of(top)?;
    if top.join(".git").is_dir() {
        return Some(top.to_owned());
    }
    main_of(&Git::find().ok()?, top).map(|(repo, _)| repo)
}

fn inside(repo: &Path) -> Vec<PathBuf> {
    let first = repo.join(COPIES[0]);
    let all = first.join(COPIES[1]);
    if is_link(&first) || is_link(&all) {
        return vec![];
    }
    let there = fs::read_dir(all).into_iter().flatten().flatten();
    let folders = there.filter(|e| e.file_type().is_ok_and(|t| t.is_dir()));
    folders.map(|e| e.path()).collect()
}

fn is_going(folder: &Path) -> bool {
    folder.to_string_lossy().ends_with(GOING)
}

fn copies_of(repo: &Path) -> Vec<Copy> {
    let folders = inside(repo).into_iter().filter(|f| !is_going(f));
    let copy = |folder: PathBuf| Copy {
        of: repo.to_owned(),
        repo: repo.to_owned(),
        branch: String::new(),
        folder,
        from: None,
    };
    folders.map(copy).collect()
}

/// What was left of one that was deleted while something in it was open.
fn sweep(repo: &Path) {
    for left in inside(repo).iter().filter(|f| is_going(f)) {
        let _ = fs::remove_dir_all(left);
    }
}

fn name_of(copy: &Copy) -> String {
    let name = copy.folder.file_name().unwrap_or_default();
    name.to_string_lossy().into_owned()
}

/// Two repositories can have one of the same name.
fn id_of(copy: &Copy) -> String {
    let mut hash = DefaultHasher::new();
    copy.folder.hash(&mut hash);
    format!("{}-{:016x}", name_of(copy), hash.finish())
}

fn look(copy: &Copy, desk: &Desk, chats: &[Used]) -> Old {
    let using = chats.iter().filter(|u| u.folders.uses(&copy.folder));
    let using: Vec<_> = using.collect();
    let mut old = Old {
        id: id_of(copy),
        name: name_of(copy),
        of: copy.of.clone(),
        folder: copy.folder.clone(),
        branch: String::new(),
        chats: using.iter().map(|u| u.chat.clone()).collect(),
        active: using.iter().map(|u| u.active).max().unwrap_or(0),
        size: 0,
        whole: false,
        stays: Some("locked"),
        unsaved: false,
        changes: vec![],
        changed: 0,
        ignored: vec![],
        all: 0,
        commits: 0,
        seen: String::new(),
    };
    // Whatever git doesn't say stays as one that can't go.
    if read(copy, &mut old).is_some() {
        old.stays = old.stays.filter(|s| *s != "locked");
    }
    if desk.is_taken(&copy.folder, "") {
        old.stays = Some("working");
    }
    old
}

fn read(copy: &Copy, old: &mut Old) -> Option<()> {
    let git = Git::find().ok()?;
    let at = &copy.folder;
    // Without its own, it would be asked of the repository it is inside of.
    if !is_ours(copy) || !at.join(".git").is_file() {
        return None;
    }
    let own = PathBuf::from(git.line(at, &["rev-parse", "--absolute-git-dir"])?);
    let touched = ["HEAD", "index", "logs/HEAD"].map(|f| time_of(&own.join(f)));
    old.active = old.active.max(touched.into_iter().max().unwrap_or(0));
    old.branch = branch::of(at)?;
    if is_held(&git, copy) {
        return None;
    }
    let mut hash = DefaultHasher::new();
    (&old.branch, git.commit(at, "HEAD")?).hash(&mut hash);

    let status = ["status", "--porcelain", "--no-renames", "-z"];
    let ask = |which| git.names(at, &[&status[..], &[which]].concat());
    let named = |row: &String| row.get(3..).unwrap_or_default().to_owned();
    let mut changes: Vec<_> = ask("--untracked-files=normal")?.iter().map(named).collect();
    old.unsaved = !changes.is_empty() || branch::is_mid(at);
    if !changes.is_empty() {
        for row in ask("--untracked-files=all")? {
            let file = at.join(named(&row));
            let about = fs::symlink_metadata(&file).map(|m| (m.len(), m.modified().ok()));
            (row, about.ok()).hash(&mut hash);
        }
    }
    old.changed = changes.len();
    changes.truncate(NAMES);
    old.changes = changes;

    let ignored = ["ls-files", "--others", "--ignored", "--exclude-standard"];
    let mut ignored = git.names(at, &[&ignored[..], &["--directory", "-z"]].concat())?;
    (old.unsaved, &ignored).hash(&mut hash);
    old.all = ignored.len();
    ignored.truncate(NAMES);
    old.ignored = ignored;

    old.stays = git.is_stranded(at).then_some("loose");
    let but = format!("--exclude={}", old.branch);
    let alone = ["rev-list", "--count", "HEAD", "--not", &but, "--branches"];
    let alone = [&alone[..], &["--remotes", "--tags"]].concat();
    old.commits = git.line(at, &alone)?.parse().ok()?;
    old.seen = format!("{:016x}", hash.finish());
    Some(())
}

fn time_of(file: &Path) -> u64 {
    let when = fs::metadata(file).and_then(|m| m.modified()).ok();
    let since = when.and_then(|w| w.duration_since(UNIX_EPOCH).ok());
    since.map_or(0, |d| d.as_millis() as u64)
}

/// What is behind a link isn't of it.
fn with_size(mut old: Old, until: Instant) -> Old {
    let mut left = vec![old.folder.clone()];
    while let Some(folder) = left.pop() {
        if Instant::now() > until {
            return old;
        }
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            match entry.metadata() {
                Ok(about) if about.is_dir() => left.push(entry.path()),
                Ok(about) if about.is_file() => old.size += about.len(),
                _ => {}
            }
        }
    }
    old.whole = true;
    old
}
