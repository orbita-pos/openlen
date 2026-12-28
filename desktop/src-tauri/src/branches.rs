//! The branches of the person's repository: which there are, going to one, and a copy apart of the folder (a git
//! worktree) for a conversation of its own. The only place that runs git. It never stashes, forces, nor deletes a branch
//! that had anything in it, and nothing here asks the person for a password nor runs what a repository brings as hooks.

use crate::{
    acp::{hidden, say_all, say_to, Code},
    branch,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    env,
    ffi::OsStr,
    fs::{self, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    process::{Command, Output},
    sync::{Condvar, Mutex},
    time::Duration,
};

mod joins;
mod shelf;
pub use joins::{closing, join, Closing};
pub use shelf::{Old, Shelf, Used};

/// To look at something.
const LOOK: Duration = Duration::from_secs(20);
/// To write a whole folder: cut short, it would be left half done.
const WRITE: Duration = Duration::from_secs(600);
/// Where the copies are, in the repository.
const COPIES: [&str; 2] = [".len", "worktrees"];
const EXCLUDED: &str = "/.len/worktrees/";
const MOST: &str = "--count=500";
/// How many names are said in the question before deleting.
const NAMES: usize = 6;

/// What the person chose for a conversation that hasn't begun. The page says a name, never a path.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Place {
    /// Absent: the one the folder is on.
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub copy: bool,
}

impl Place {
    fn is_as_it_was(&self) -> bool {
        self.branch.is_none() && !self.copy
    }
}

/// A copy that the app made for a conversation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Copy {
    /// The folder the person chose, which it is a copy of.
    pub of: PathBuf,
    pub repo: PathBuf,
    pub folder: PathBuf,
    pub branch: String,
    /// The branch it came from. Absent: none, or it was made before this was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Named {
    pub name: String,
    /// Another folder has it open: git doesn't open it twice.
    pub elsewhere: bool,
}

/// What deleting a copy would come to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Left {
    pub folder: PathBuf,
    pub branch: String,
    /// Why it stays: `changes`, `used` or `locked`. Absent: it can go.
    pub stays: Option<&'static str>,
    /// What git doesn't keep and would go with it: the first ones, and how many there are.
    pub ignored: Vec<String>,
    pub all: usize,
}

type Fail = (Code, Option<String>);

/// The person's git, by its whole path: a repository can bring a `git.exe` of its own.
fn program() -> Option<PathBuf> {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    let path = env::var_os("PATH").unwrap_or_default();
    let on_path = env::split_paths(&path).filter(|d| d.is_absolute());
    let under = |var, rest| env::var_os(var).map(|d| PathBuf::from(d).join(rest));
    let usual = [
        under("ProgramFiles", "Git/cmd"),
        under("LOCALAPPDATA", "Programs/Git/cmd"),
    ];
    on_path
        .chain(usual.into_iter().flatten())
        .map(|d| d.join(name))
        .find(|p| p.is_file())
}

struct Git(PathBuf);

impl Git {
    fn find() -> Result<Git, Fail> {
        program().map(Git).ok_or(("noGit", None))
    }

    fn ask<S: AsRef<OsStr>>(&self, at: &Path, args: &[S], limit: Duration) -> Option<Output> {
        say_all(&mut self.command(at, args), limit).ok()
    }

    fn command<S: AsRef<OsStr>>(&self, at: &Path, args: &[S]) -> Command {
        let mut git = hidden(&self.0);
        for inherited in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_COMMON_DIR",
        ] {
            git.env_remove(inherited);
        }
        let nowhere = if cfg!(windows) {
            r"core.hooksPath=\\.\NUL"
        } else {
            "core.hooksPath=/dev/null"
        };
        git.env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GCM_INTERACTIVE", "never")
            .env("LC_ALL", "C");
        git.args(["-c", nowhere, "-c", "core.fsmonitor=", "-c"])
            .args(["core.longpaths=true", "-c", "submodule.recurse=false", "-C"])
            .arg(at)
            .args(args);
        git
    }

    /// What it says, when it goes well.
    fn look(&self, at: &Path, args: &[&str]) -> Option<String> {
        let said = self.ask(at, args, LOOK)?;
        let text = || String::from_utf8(said.stdout).ok();
        said.status.success().then(text)?
    }

    fn line(&self, at: &Path, args: &[&str]) -> Option<String> {
        let said = self.look(at, args)?;
        Some(said.trim_end_matches(['\r', '\n']).to_owned())
    }

    /// None when it went well; if not, what it complained of.
    fn write<S: AsRef<OsStr>>(&self, at: &Path, args: &[S]) -> Option<String> {
        match self.ask(at, args, WRITE) {
            Some(said) if said.status.success() => None,
            Some(said) => Some(String::from_utf8_lossy(&said.stderr).trim().to_owned()),
            None => Some(String::new()),
        }
    }

    /// The commit something is at.
    fn commit(&self, at: &Path, of: &str) -> Option<String> {
        let of = format!("{of}^{{commit}}");
        self.line(at, &["rev-parse", "--verify", "--quiet", &of])
            .filter(|c| !c.is_empty())
    }

    /// It is on no branch, and on none, nor a tag, is what was done there.
    fn is_stranded(&self, at: &Path) -> bool {
        if self
            .look(at, &["symbolic-ref", "--quiet", "HEAD"])
            .is_some()
        {
            return false;
        }
        let refs = ["for-each-ref", "--contains", "HEAD", "--count=1"];
        let kept = [&refs[..], &["refs/heads", "refs/remotes", "refs/tags"]].concat();
        self.look(at, &kept).is_none_or(|r| r.trim().is_empty())
    }

    /// The names it gives apart with a zero, whatever they have in them.
    fn names(&self, at: &Path, args: &[&str]) -> Option<Vec<String>> {
        let said = self.ask(at, args, LOOK)?;
        let names = said.stdout.split(|b| *b == 0).filter(|n| !n.is_empty());
        let names = names.map(|n| String::from_utf8_lossy(n).into_owned());
        said.status.success().then(|| names.collect())
    }
}

/// The files of a folder of a repository, as git knows them: the ones it keeps and the new ones it doesn't ignore, from
/// that folder. None: it is of no repository, or git can't say.
pub(crate) fn files_in(folder: &Path) -> Option<Vec<String>> {
    root(folder)?;
    let git = Git::find().ok()?;
    let top = fs::canonicalize(folder).ok()?;
    let inside = |at: &Path| fs::canonicalize(at).is_ok_and(|r| r.starts_with(&top));
    let gone = git.names(folder, &["ls-files", "-z", "--deleted"])?;
    let gone: HashSet<_> = gone.into_iter().collect();
    let kept = git.names(folder, &["ls-files", "-z", "--stage"])?;
    let kept = kept.iter().filter_map(|row| {
        let (about, name) = row.split_once('\t')?;
        // A link, by its mode there.
        let good = !about.starts_with("120000") || inside(&folder.join(name));
        (good && !gone.contains(name)).then(|| name.to_owned())
    });
    let new = ["ls-files", "-z", "--others", "--exclude-standard"];
    let new = git.names(folder, &new)?;
    let mut above = HashMap::new();
    let new = new.into_iter().filter(|name| {
        let path = folder.join(name);
        let parent = path.parent().unwrap_or(folder).to_owned();
        let link = fs::symlink_metadata(&path).is_ok_and(|m| m.is_symlink());
        *above.entry(parent).or_insert_with_key(|p| inside(p)) && (!link || inside(&path))
    });
    Some(kept.chain(new).collect())
}

/// What git knows of a folder's files, by their names in it.
pub(crate) struct Listing {
    /// The ones it keeps, and which of its objects each one is.
    pub kept: Vec<(String, String)>,
    /// Of those, the ones that aren't as it has them, or may not be.
    pub dirty: HashSet<String>,
    /// The ones it neither keeps nor ignores.
    pub new: Vec<String>,
}

/// It only looks: nothing that the repository brings is run, and nothing is written. None: it is of no repository, or
/// git can't say in time.
pub(crate) fn listing(folder: &Path, limit: Duration) -> Option<Listing> {
    root(folder)?;
    let git = Git::find().ok()?;
    let split = |said: Output| {
        let names = said.stdout.split(|b| *b == 0).filter(|n| !n.is_empty());
        // One that isn't text couldn't be found again by its name.
        let names = names.filter_map(|n| String::from_utf8(n.to_vec()).ok());
        said.status.success().then(|| names.collect::<Vec<_>>())
    };
    let names = |args: &[&str]| split(git.ask(folder, args, limit)?);
    let changed = || {
        let filters = ["config", "--name-only", "-z", "--get-regexp", r"^filter\."];
        // It fails when there are none.
        let filters = git.ask(folder, &filters, limit)?.stdout;
        let filters = String::from_utf8_lossy(&filters);
        let filters: HashSet<_> = filters
            .split('\0')
            .filter_map(|f| Some(f.rsplit_once('.')?.0))
            .collect();
        let args = ["diff-files", "--name-only", "--relative", "-z"];
        let mut diff = git.command(folder, &args);
        let off = [("clean", ""), ("process", ""), ("required", "false")];
        let off = filters.iter().flat_map(|f| off.map(|(k, v)| (f, k, v)));
        let mut count = 0;
        for (filter, key, value) in off {
            diff.env(format!("GIT_CONFIG_KEY_{count}"), format!("{filter}.{key}"));
            diff.env(format!("GIT_CONFIG_VALUE_{count}"), value);
            count += 1;
        }
        diff.env("GIT_CONFIG_COUNT", count.to_string());
        split(say_all(&mut diff, limit).ok()?)
    };
    let (kept, new, dirty) = std::thread::scope(|all| {
        let new = all.spawn(|| names(&["ls-files", "-z", "--others", "--exclude-standard"]));
        let dirty = all.spawn(changed);
        let kept = names(&["ls-files", "-z", "--stage"]);
        (kept, new.join().ok().flatten(), dirty.join().ok().flatten())
    });
    let mut dirty: HashSet<_> = dirty?.into_iter().collect();
    let mut seen = HashSet::new();
    let kept = kept?.into_iter().filter_map(|row| {
        let (about, name) = row.split_once('\t')?;
        let mut about = about.split(' ').skip(1);
        let (id, stage) = (about.next()?, about.next()?);
        if stage != "0" {
            dirty.insert(name.to_owned());
        }
        // One in the middle of a merge comes up to three times.
        let first = seen.insert(name.to_owned());
        first.then(|| (name.to_owned(), id.to_owned()))
    });
    let kept = kept.collect();
    // Another repository in it ends in a bar.
    let new = new?.into_iter().filter(|n| !n.ends_with('/')).collect();
    Some(Listing { kept, dirty, new })
}

/// Those objects of git's, in their order; none for the ones it doesn't have.
pub(crate) fn blobs(folder: &Path, ids: &[&str], limit: Duration) -> Vec<Option<Vec<u8>>> {
    let ask = || {
        let mut git = Git::find().ok()?.command(folder, &["cat-file", "--batch"]);
        // It isn't fetched from anywhere.
        git.env("GIT_NO_LAZY_FETCH", "1");
        let told = ids.iter().map(|id| format!("{id}\n")).collect::<String>();
        Some(say_to(&mut git, told.into_bytes(), limit).ok()?.stdout)
    };
    let said = ask().unwrap_or_default();
    let mut rest = &said[..];
    let mut next = || {
        let end = rest.iter().position(|b| *b == b'\n')?;
        let head = std::str::from_utf8(&rest[..end]).ok()?;
        let size = head.split_once(" blob ").map(|(_, n)| n.parse::<usize>());
        rest = &rest[end + 1..];
        let size = size?.ok()?;
        let blob = rest.get(..size)?.to_vec();
        rest = rest.get(size + 1..)?;
        Some(blob)
    };
    ids.iter().map(|_| next()).collect()
}

/// The top of the repository a folder is in. Read from its files: no program is run.
fn root(folder: &Path) -> Option<PathBuf> {
    let top = folder.ancestors().find(|f| f.join(".git").exists())?;
    fs::canonicalize(top).ok()
}

/// All the person has would be in it: going to another branch there is nothing to offer from a chat.
fn is_home(top: &Path) -> bool {
    let home = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let home = home.and_then(|h| fs::canonicalize(h).ok());
    home.is_some_and(|h| h.starts_with(top))
}

/// Whether its branch can be chosen: a repository, with something in it and git to go from one to another.
pub fn can_choose(folder: &Path) -> bool {
    // Its own files come first: one that leads to another computer isn't followed.
    if branch::of(folder).is_none() || root(folder).is_none_or(|r| is_home(&r)) {
        return false;
    }
    Git::find().is_ok_and(|git| git.commit(folder, "HEAD").is_some())
}

/// The latest first.
pub fn list(folder: &Path) -> Vec<Named> {
    if !can_choose(folder) {
        return vec![];
    }
    let now = branch::of(folder);
    let format = "--format=%(refname)%00%(worktreepath)";
    let refs = ["for-each-ref", format, "--sort=-committerdate", MOST];
    let args = [&refs[..], &["refs/heads"]].concat();
    let said = Git::find().ok().and_then(|git| git.look(folder, &args));
    let named = said.iter().flat_map(|s| s.lines()).filter_map(|l| {
        let (name, at) = l.split_once('\0')?;
        let name = name.strip_prefix("refs/heads/")?.to_owned();
        let elsewhere = !at.is_empty() && now.as_ref() != Some(&name);
        Some(Named { name, elsewhere })
    });
    named.collect()
}

/// Where those who are at work are, of every agent: nobody changes the branch under another.
#[derive(Default)]
pub struct Desk {
    at: Mutex<HashMap<String, Vec<PathBuf>>>,
    /// The folders of git that somebody is about to begin in, or is changing.
    held: Mutex<HashSet<PathBuf>>,
    free: Condvar,
    /// The copies that are made, to find them later.
    pub shelf: Shelf,
}

/// While it lasts, nobody else goes to a branch, makes a copy nor begins in that folder of git.
pub struct Turn<'a>(&'a Desk, Option<PathBuf>);

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        if let Some(root) = &self.1 {
            self.0.held.lock().unwrap().remove(root);
            self.0.free.notify_all();
        }
    }
}

/// While it lasts, that conversation is at work there.
pub struct Seat<'a>(&'a Desk, String);

impl Drop for Seat<'_> {
    fn drop(&mut self) {
        self.0.at.lock().unwrap().remove(&self.1);
    }
}

impl Desk {
    pub fn wait(&self, folder: &Path) -> Turn<'_> {
        let root = root(folder);
        if let Some(root) = &root {
            let held = self.held.lock().unwrap();
            let mut held = self.free.wait_while(held, |h| h.contains(root)).unwrap();
            held.insert(root.clone());
        }
        Turn(self, root)
    }

    /// `_turn`: nobody is changing anything meanwhile.
    pub fn sit(&self, id: &str, folders: &[&Path], _turn: &Turn) -> Seat<'_> {
        let at = folders.iter().filter_map(|f| root(f)).collect();
        self.at.lock().unwrap().insert(id.to_owned(), at);
        Seat(self, id.to_owned())
    }

    /// Another conversation is at work in that same folder of git.
    pub fn is_taken(&self, folder: &Path, by_other_than: &str) -> bool {
        let Some(root) = root(folder) else {
            return false;
        };
        let at = self.at.lock().unwrap();
        at.iter()
            .any(|(id, at)| id != by_other_than && at.contains(&root))
    }
}

/// Goes to that branch in the folder itself, or makes a copy of it. With a copy, comes back with it and the folder to
/// work in. `_turn`: one at a time.
pub fn go(
    desk: &Desk,
    id: &str,
    folder: &Path,
    place: &Place,
    _turn: &Turn,
) -> Result<Option<(Copy, PathBuf)>, Fail> {
    if place.is_as_it_was() {
        return Ok(None);
    }
    if !can_choose(folder) {
        return Err(("notChosen", None));
    }
    let git = Git::find()?;
    let known = list(folder);
    let chosen = match &place.branch {
        Some(name) => Some(
            known
                .iter()
                .find(|b| b.name == *name)
                .ok_or(("branchGone", None))?,
        ),
        None => None,
    };
    let from = chosen.map_or("HEAD".into(), |b| format!("refs/heads/{}", b.name));
    let start = git.commit(folder, &from).ok_or(("branchGone", None))?;
    // The same part of the repository, as it is there.
    let within = git
        .line(folder, &["rev-parse", "--show-prefix"])
        .ok_or(("notChosen", None))?;
    let within = within.trim_end_matches('/');
    let there = format!("{start}:{within}");
    if !within.is_empty()
        && git.line(folder, &["cat-file", "-t", &there]).as_deref() != Some("tree")
    {
        return Err(("folderNotThere", None));
    }
    if place.copy {
        let on = || git.line(folder, &["symbolic-ref", "--quiet", "--short", "HEAD"]);
        let of = chosen.map(|b| b.name.clone()).or_else(on);
        let made = copy(&git, folder, within, &start, of)?;
        desk.shelf.remember(&made.0.repo);
        return Ok(Some(made));
    }
    let Some(to) = chosen.filter(|b| branch::of(folder).as_ref() != Some(&b.name)) else {
        return Ok(None);
    };
    if to.elsewhere {
        return Err(("branchElsewhere", None));
    }
    if desk.is_taken(folder, id) {
        return Err(("branchBusy", None));
    }
    if git.is_stranded(folder) {
        return Err(("looseCommits", None));
    }
    let args = ["switch", "--quiet", "--no-guess", "--no-overwrite-ignore"];
    match git.write(folder, &[&args[..], &[&*to.name]].concat()) {
        None => Ok(None),
        Some(why) if why.contains("would be overwritten") || why.contains("would lose") => {
            Err(("changesInTheWay", None))
        }
        Some(why) => Err(("notSwitched", Some(why).filter(|w| !w.is_empty()))),
    }
}

/// The repository's own folder, also from one of its worktrees: a copy inside one would go with it.
fn main_of(git: &Git, folder: &Path) -> Option<(PathBuf, PathBuf)> {
    let args = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
    let common = PathBuf::from(git.line(folder, &args)?);
    if common.file_name() == Some(OsStr::new(".git")) {
        return Some((plain(common.parent()?), common));
    }
    let top = git.line(folder, &["rev-parse", "--show-toplevel"])?;
    Some((plain(Path::new(&top)), common))
}

/// Git writes `C:/one/two`: as the system does, for the person to read.
fn plain(path: &Path) -> PathBuf {
    path.components().collect()
}

/// The person's folder that one is in a copy of, also for a chat that was given the copy of another. If not, itself.
pub fn original(folder: &Path) -> PathBuf {
    let parts: Vec<_> = folder.components().collect();
    let is = |w: &[Component]| w[0].as_os_str() == COPIES[0] && w[1].as_os_str() == COPIES[1];
    match parts.windows(3).position(is) {
        Some(at) => parts[..at].iter().chain(&parts[at + 3..]).collect(),
        None => folder.to_path_buf(),
    }
}

/// Also a folder that Windows takes elsewhere.
fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

fn copy(
    git: &Git,
    folder: &Path,
    within: &str,
    start: &str,
    from: Option<String>,
) -> Result<(Copy, PathBuf), Fail> {
    let failed = |why: &str| ("notCopied", Some(why.to_owned()).filter(|w| !w.is_empty()));
    let (repo, common) = main_of(git, folder).ok_or_else(|| failed(""))?;
    let first = repo.join(COPIES[0]);
    let all = first.join(COPIES[1]);
    // It would be written wherever the link leads.
    if is_link(&first) || is_link(&all) {
        return Err(("copiesElsewhere", None));
    }
    exclude(&common).map_err(|e| failed(&e.to_string()))?;
    fs::create_dir_all(&all).map_err(|e| failed(&e.to_string()))?;
    let name = (0..20)
        .map(|_| name())
        .find(|n| {
            let taken = format!("refs/heads/len/{n}");
            fs::symlink_metadata(all.join(n)).is_err() && git.commit(folder, &taken).is_none()
        })
        .ok_or_else(|| failed(""))?;
    let (branch, to) = (format!("len/{name}"), all.join(&name));
    let args = ["worktree", "add", "--quiet", "--no-track", "-b", &branch];
    let mut args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    args.extend([to.as_os_str(), OsStr::new(start)]);
    let made = Copy {
        of: folder.to_owned(),
        repo,
        folder: to.clone(),
        branch: branch.clone(),
        from,
    };
    if let Some(why) = git.write(folder, &args) {
        undo(&made);
        return Err(failed(&why));
    }
    let work = plain(&to.join(within));
    if !work.is_dir() {
        undo(&made);
        return Err(("folderNotThere", None));
    }
    bring(git, folder, &to);
    Ok((made, work))
}

/// The copies are nobody's change: said in the repository's own notes, not in a file that is shared.
fn exclude(common: &Path) -> std::io::Result<()> {
    let info = common.join("info");
    let file = info.join("exclude");
    if is_link(&info) || is_link(&file) {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    let said = match fs::read(&file) {
        Ok(said) => said,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(e) => return Err(e),
    };
    let mut lines = said.split(|b| *b == b'\n');
    if lines.any(|l| l.trim_ascii() == EXCLUDED.as_bytes()) {
        return Ok(());
    }
    fs::create_dir_all(&info)?;
    let mut file = OpenOptions::new().create(true).append(true).open(file)?;
    let apart = if said.is_empty() || said.ends_with(b"\n") {
        ""
    } else {
        "\n"
    };
    file.write_all(format!("{apart}{EXCLUDED}\n").as_bytes())
}

/// Two words and a number: said aloud, one isn't taken for another.
fn name() -> String {
    const HOW: [&str; 16] = [
        "quiet", "brave", "bright", "calm", "clever", "early", "gentle", "golden", "green",
        "happy", "kind", "lucky", "merry", "swift", "warm", "wise",
    ];
    const WHAT: [&str; 16] = [
        "river", "otter", "maple", "stone", "cloud", "heron", "garden", "harbor", "island", "lark",
        "meadow", "moon", "pine", "robin", "valley", "wave",
    ];
    let mut some = [0u8; 4];
    getrandom::fill(&mut some).expect("the system's own");
    let [how, what, a, b] = some;
    let (how, what) = (HOW[how as usize % 16], WHAT[what as usize % 16]);
    format!("{how}-{what}-{a:02x}{b:02x}")
}

/// What git ignores and the repository says a copy needs (`.worktreeinclude`), as Claude Code does. What can't be brought
/// isn't: the copy serves without it.
fn bring(git: &Git, folder: &Path, to: &Path) {
    let Some(top) = git.line(folder, &["rev-parse", "--show-toplevel"]) else {
        return;
    };
    let top = PathBuf::from(top);
    let said = top.join(".worktreeinclude");
    if !fs::symlink_metadata(&said).is_ok_and(|m| m.is_file()) {
        return;
    }
    let ask = |which: &str| {
        let args = ["ls-files", "--others", "--ignored", "-z", which];
        git.names(&top, &args).unwrap_or_default()
    };
    let wanted = ask("--exclude-from=.worktreeinclude");
    if wanted.is_empty() {
        return;
    }
    let ignored: HashSet<String> = ask("--exclude-standard").into_iter().collect();
    let copies = COPIES.join("/") + "/";
    let wanted = wanted
        .iter()
        .filter(|n| ignored.contains(*n) && !n.starts_with(&copies));
    for name in wanted {
        let _ = bring_one(&top, to, Path::new(name));
    }
}

fn bring_one(top: &Path, to: &Path, name: &Path) -> Option<()> {
    if !name.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    // Neither what is behind a link here nor into one there.
    let mut at = PathBuf::new();
    for part in name {
        at.push(part);
        if is_link(&top.join(&at)) || is_link(&to.join(&at)) {
            return None;
        }
    }
    let (from, into) = (top.join(name), to.join(name));
    if !from.is_file() || into.exists() {
        return None;
    }
    fs::create_dir_all(into.parent()?).ok()?;
    fs::copy(from, into).ok().map(drop)
}

/// One that has just been made and nobody has worked in: as if it had never been.
pub fn undo(copy: &Copy) {
    if let Ok(git) = Git::find() {
        let _ = take_away(&git, copy);
        let own = format!("refs/heads/{}", copy.branch);
        let _ = git.write(&copy.repo, &["update-ref", "-d", &own]);
    }
}

/// It is one of ours, where we leave them, and not a link to somewhere else.
fn is_ours(copy: &Copy) -> bool {
    let first = copy.repo.join(COPIES[0]);
    let all = first.join(COPIES[1]);
    copy.folder.parent() == Some(&all)
        && copy.folder.file_name().is_some()
        && ![&first, &all, &copy.folder].iter().any(|p| is_link(p))
}

/// It can't go, whatever it has in it: it isn't one of ours, git was told to keep it, or it has other repositories inside,
/// whose commits would go with it.
fn is_held(git: &Git, copy: &Copy) -> bool {
    // It answers for itself, and not for the repository it is inside of.
    let top = git.line(&copy.folder, &["rev-parse", "--show-toplevel"]);
    let same = |a: &Path, b: &Path| fs::canonicalize(a).ok() == fs::canonicalize(b).ok();
    if !is_ours(copy) || !top.is_some_and(|t| same(Path::new(&t), &copy.folder)) {
        return true;
    }
    let own = git.line(&copy.folder, &["rev-parse", "--absolute-git-dir"]);
    own.is_none_or(|own| {
        ["locked", "modules"]
            .iter()
            .any(|n| Path::new(&own).join(n).exists())
    })
}

/// What deleting it would come to. None: it is no longer there. `used`: another conversation works in it.
pub fn left(copy: &Copy, used: bool) -> Option<Left> {
    if !copy.folder.is_dir() {
        return None;
    }
    let mut left = Left {
        folder: copy.folder.clone(),
        branch: branch::of(&copy.folder).unwrap_or_else(|| copy.branch.clone()),
        stays: Some("locked"),
        ignored: vec![],
        all: 0,
    };
    if used {
        left.stays = Some("used");
        return Some(left);
    }
    let Ok(git) = Git::find() else {
        return Some(left);
    };
    if is_held(&git, copy) {
        return Some(left);
    }
    let changes = ["status", "--porcelain", "--untracked-files=normal"];
    let changes = git.look(&copy.folder, &changes);
    if changes.is_none_or(|c| !c.trim().is_empty()) || git.is_stranded(&copy.folder) {
        left.stays = Some("changes");
        return Some(left);
    }
    let ignored = ["ls-files", "--others", "--ignored", "--exclude-standard"];
    let ignored = [&ignored[..], &["--directory", "-z"]].concat();
    let Some(mut ignored) = git.names(&copy.folder, &ignored) else {
        return Some(left);
    };
    left.all = ignored.len();
    ignored.truncate(NAMES);
    left.ignored = ignored;
    left.stays = None;
    Some(left)
}

/// Deletes it, if nothing would be lost but what `left` says. Its branch stays.
pub fn remove(copy: &Copy, used: bool) -> Result<(), Code> {
    match left(copy, used) {
        None => Ok(()),
        Some(left) if left.stays.is_some() => Err("copyStays"),
        Some(_) => {
            let git = Git::find().map_err(|(code, _)| code)?;
            take_away(&git, copy)
        }
    }
}

/// `git worktree remove` would follow the links there are inside and empty what they lead to: the folder goes here, and
/// git only forgets it.
fn take_away(git: &Git, copy: &Copy) -> Result<(), Code> {
    if !is_ours(copy) {
        return Err("copyStays");
    }
    if copy.folder.exists() {
        let name = copy.folder.file_name().ok_or("copyStays")?;
        let mut aside = name.to_owned();
        aside.push(".gone");
        let aside = copy.folder.with_file_name(aside);
        // Whole or not at all: while something has it open, it can't even be moved.
        fs::rename(&copy.folder, &aside).map_err(|_| "copyOpen" as Code)?;
        let _ = fs::remove_dir_all(&aside);
    }
    let args = [OsStr::new("worktree"), OsStr::new("remove")];
    let _ = git.write(
        &copy.repo,
        &[&args[..], &[copy.folder.as_os_str()]].concat(),
    );
    Ok(())
}
