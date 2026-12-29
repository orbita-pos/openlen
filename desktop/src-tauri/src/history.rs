//! The conversations kept on this computer: one file each, in the app's private folder. What the person wrote, what the
//! agent answered, the names of its steps and what they changed in files; never what those steps read, nor a permission.

use crate::{
    accounts::Home,
    acp::Code,
    branches::{original, Copy},
    openlen::Project,
    review,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

fn is_zero(n: &u64) -> bool {
    *n == 0
}
#[allow(clippy::trivially_copy_pass_by_ref)] // So asks serde.
fn is_false(b: &bool) -> bool {
    !b
}

const VERSION: u32 = 1;
const TITLE: usize = 60;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Step {
    pub id: String,
    pub label: String,
    pub state: String,
    /// What it left written, for the person to read: what a command said, or why it failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    /// It launched a subagent, whose steps say so.
    #[serde(default, skip_serializing_if = "is_false")]
    pub helper: bool,
    /// A subagent's own: the step that launched it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<String>,
}

/// A file the agent gave the person, still where it left it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Delivered {
    /// What the window knows it by.
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// One place of a file that a step changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Edit {
    pub path: String,
    /// Where it starts now, when the agent says it.
    pub line: Option<u64>,
    /// Absent: the file is new.
    pub old: Option<String>,
    pub new: String,
    /// Too long to keep: only that it changed.
    #[serde(default)]
    pub long: bool,
    /// It was, or came with, a file of keys that has another name now.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub secret: bool,
}

/// What one step of the agent changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
    pub id: String,
    pub edits: Vec<Edit>,
}

/// One of the things the agent says it will do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    pub content: String,
    /// `pending`, `in_progress` or `completed`.
    pub status: String,
}

/// A file that went with a message: what it was called, not what it held.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sent {
    pub name: String,
    pub size: u64,
}

/// Where a conversation works. Claude finds it again by the first one, so that one never changes once it has begun.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folders {
    /// Absent: the app's own.
    pub cwd: Option<PathBuf>,
    pub more: Vec<PathBuf>,
    /// The first one is in a copy that the app made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy: Option<Copy>,
}

impl Folders {
    /// It works somewhere inside that one.
    pub fn uses(&self, folder: &Path) -> bool {
        let mut all = self.cwd.iter().chain(&self.more);
        all.any(|f| f.starts_with(folder))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ending {
    pub reason: String,
    pub code: Option<String>,
    pub detail: Option<String>,
}

/// How much of what the model can keep in mind a conversation takes, in tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Context {
    pub used: u64,
    pub size: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Turn {
    pub id: String,
    /// What the person wrote. Empty when only other chats did.
    pub text: String,
    /// What other chats of its family said to it, before that.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from: Vec<Peer>,
    /// What the person added while it worked. Its files are with the others.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added: Vec<String>,
    #[serde(default)]
    pub files: Vec<Sent>,
    pub answer: String,
    pub tools: Vec<Step>,
    #[serde(default)]
    pub changes: Vec<Change>,
    /// Its list of things to do, as it last was.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tasks: Vec<Task>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub delivered: Vec<Delivered>,
    #[serde(default)]
    pub context: Option<Context>,
    /// In hundredths of a credit, of what is paid with them.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub spent: u64,
    pub started: u64,
    pub ended: Option<u64>,
    /// Absent: still going, or the app died with it.
    pub end: Option<Ending>,
    /// Where it ends in what its agent keeps. Absent: that agent doesn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<Mark>,
}

/// A place in a session of an agent's, by the name the agent gave it: a copy can be made as far as there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mark {
    pub session: String,
    pub cursor: String,
}

impl Turn {
    /// All that was said in it to the agent, by the person or by another chat.
    pub fn asked(&self) -> String {
        let peers = self.from.iter();
        let peers = peers.map(|p| format!("(From the chat «{}»)\n{}", p.title, p.text));
        let said = [&self.text].into_iter().chain(&self.added);
        let said = said.filter(|t| !t.is_empty()).cloned();
        peers.chain(said).collect::<Vec<_>>().join("\n\n")
    }

    /// The person wrote something in it.
    pub fn by_person(&self) -> bool {
        !(self.text.is_empty() && self.files.is_empty() && self.added.is_empty())
    }
}

/// The conversation whose changes this one reviews.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Review {
    /// Whose it is, by the name the window calls that agent.
    pub of: String,
    pub id: String,
    /// What this one is called.
    pub title: String,
}

/// The conversation this one goes on from, and how far. Its messages stay there: deleting it deletes them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Earlier {
    /// Whose it is, by the name the window calls that agent.
    pub of: String,
    pub id: String,
    /// The last message that was passed on.
    pub until: String,
    /// What it was called.
    pub title: String,
    /// The files that held keys by then, whatever they are called: that conversation may be deleted.
    #[serde(default)]
    pub secret: Vec<String>,
    /// The person went back there, and that conversation went on from it another way.
    #[serde(default, skip_serializing_if = "is_false")]
    pub back: bool,
    /// The same agent begins with a copy of what it kept until then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork: Option<Mark>,
}

/// The conversation that opened this one with an assignment. It may be gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Parent {
    /// Whose it is, by the name the window calls that agent.
    pub of: String,
    pub id: String,
    /// What it was called.
    pub title: String,
    /// What this one is called.
    pub child: String,
}

/// How what a conversation was given to do goes. Absent: the person has seen it, or nobody opened it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChildState {
    Working,
    Done,
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PeerKind {
    /// What it was opened for.
    Brief,
    /// What came of it.
    Report,
    Message,
    /// This app's own: what came of something the person asked it for.
    App,
}

/// What another chat of the same family said, as the person reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Peer {
    pub of: String,
    pub id: String,
    pub title: String,
    pub kind: PeerKind,
    pub text: String,
}

/// Where a conversation comes from, if it wasn't from nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Origin {
    pub review: Option<Review>,
    pub earlier: Option<Earlier>,
    pub parent: Option<Parent>,
}
impl Origin {
    /// What it is called while the person says nothing else.
    fn title(&self) -> Option<&str> {
        let review = self.review.as_ref().map(|r| r.title.as_str());
        // Both are in the list: the one that goes back is called by what is said in it.
        let earlier = self.earlier.as_ref().filter(|e| !e.back);
        let earlier = earlier.map(|e| e.title.as_str());
        let given = self.parent.as_ref().map(|p| p.child.as_str());
        given.or(review).or(earlier)
    }
}

#[derive(Serialize, Deserialize)]
struct Thread {
    version: u32,
    id: String,
    account: String,
    /// In which of the person's accounts it goes on. Absent, the usual one.
    #[serde(default)]
    home: Home,
    title: String,
    /// The agent's own name for the conversation, to go on with it.
    session: Option<String>,
    active: u64,
    /// The OpenLen project it is about.
    #[serde(default)]
    project: Option<Project>,
    #[serde(default)]
    folders: Folders,
    /// It only reads, from its first message on.
    #[serde(default)]
    review: Option<Review>,
    #[serde(default)]
    earlier: Option<Earlier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent: Option<Parent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    child: Option<ChildState>,
    /// The agent's session, out of this app, that this one is a copy of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    brought: Option<String>,
    turns: Vec<Turn>,
}

impl Thread {
    fn until(self, of: &str, last: String) -> Earlier {
        let mut secret = review::secret(&self.turns);
        secret.extend(self.earlier.into_iter().flat_map(|e| e.secret));
        secret.sort();
        secret.dedup();
        Earlier {
            of: of.into(),
            id: self.id,
            until: last,
            title: self.title,
            secret,
            ..Earlier::default()
        }
    }

    fn origin(&self) -> Origin {
        Origin {
            review: self.review.clone(),
            earlier: self.earlier.clone(),
            parent: self.parent.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub id: String,
    pub home: Home,
    pub title: String,
    pub active: u64,
    pub parent: Option<Parent>,
    pub state: Option<ChildState>,
    /// The one the person chose, also when it works in a copy of it. Absent: the app's own.
    pub folder: Option<PathBuf>,
}

/// What the others of its family need to know of a conversation.
#[derive(Debug, Clone)]
pub struct Known {
    pub title: String,
    pub origin: Origin,
    pub folders: Folders,
    /// The person has written in it.
    pub spoken: bool,
}

/// Milliseconds since 1970, as the page counts them.
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The page names the conversations, and each name is a file here.
pub fn is_name(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn short(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= TITLE {
        return line;
    }
    let cut: String = line.chars().take(TITLE - 1).collect();
    format!("{}…", cut.trim_end())
}

pub struct History {
    dir: PathBuf,
    /// One change at a time: each one reads the file and writes it whole.
    turn: Mutex<()>,
}

impl History {
    pub fn new(dir: PathBuf) -> History {
        History {
            dir,
            turn: Mutex::new(()),
        }
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    fn load(&self, path: &Path) -> Option<Thread> {
        let thread: Thread = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        (thread.version == VERSION).then_some(thread)
    }

    fn store(&self, thread: &Thread) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let path = self.file(&thread.id);
        let draft = path.with_extension("tmp");
        let file = fs::File::create(&draft)?;
        serde_json::to_writer(io::BufWriter::new(&file), thread)?;
        file.sync_all()?;
        // Swapped in whole: a power cut leaves the one before.
        fs::rename(draft, path)
    }

    fn own(&self, account: &str, id: &str) -> Option<Thread> {
        if !is_name(id) {
            return None;
        }
        self.load(&self.file(id)).filter(|t| t.account == account)
    }

    /// The agent's session to go on with. An error when the conversation isn't this account's, or can't be read.
    pub fn session(&self, account: &str, id: &str) -> Result<Option<String>, Code> {
        let _turn = self.turn.lock().unwrap();
        let path = self.file(id);
        if !path.exists() {
            return Ok(None);
        }
        let thread = self.load(&path).ok_or("unreadable")?;
        if thread.account != account {
            return Err("otherAccount");
        }
        Ok(thread.session)
    }

    /// Writes a turn down, in its place if it was already there.
    #[allow(clippy::too_many_arguments)]
    pub fn save(
        &self,
        account: &str,
        home: &Home,
        id: &str,
        session: Option<&str>,
        project: Option<&Project>,
        folders: &Folders,
        origin: &Origin,
        turn: &Turn,
    ) -> io::Result<()> {
        let _turn = self.turn.lock().unwrap();
        let path = self.file(id);
        let mut thread = match self.load(&path) {
            Some(t) if t.account == account => t,
            // Never over what belongs to somebody else or can't be understood.
            _ if path.exists() => return Err(io::ErrorKind::PermissionDenied.into()),
            _ => Thread {
                version: VERSION,
                id: id.to_owned(),
                account: account.to_owned(),
                home: home.clone(),
                title: short(origin.title().unwrap_or(&turn.text)),
                session: None,
                active: 0,
                project: None,
                folders: Folders::default(),
                review: origin.review.clone(),
                earlier: origin.earlier.clone(),
                parent: origin.parent.clone(),
                child: None,
                brought: None,
                turns: Vec::new(),
            },
        };
        thread.session = session.map(str::to_owned);
        if project.is_some() {
            thread.project = project.cloned();
        }
        thread.folders.clone_from(folders);
        thread.active = now();
        match thread.turns.iter_mut().find(|t| t.id == turn.id) {
            Some(old) => old.clone_from(turn),
            None => thread.turns.push(turn.clone()),
        }
        self.store(&thread)
    }

    /// Writes down one that was had out of this app. `of`: that session, and the copy this one goes on with.
    #[allow(clippy::too_many_arguments)]
    pub fn bring(
        &self,
        (account, home): (&str, &Home),
        id: &str,
        (source, copy): (&str, &str),
        title: &str,
        folders: Folders,
        active: u64,
        turns: Vec<Turn>,
    ) -> io::Result<()> {
        let _turn = self.turn.lock().unwrap();
        if !is_name(id) || self.file(id).exists() {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        let first = turns.first().map_or("", |t| &t.text);
        self.store(&Thread {
            version: VERSION,
            id: id.to_owned(),
            account: account.to_owned(),
            home: home.clone(),
            title: short(if title.is_empty() { first } else { title }),
            session: Some(copy.to_owned()),
            active,
            project: None,
            folders,
            review: None,
            earlier: None,
            parent: None,
            child: None,
            brought: Some(source.to_owned()),
            turns,
        })
    }

    /// The agent's sessions that are of this app, and those that it has a copy of.
    pub fn sessions(&self) -> (HashSet<String>, HashSet<String>) {
        let _turn = self.turn.lock().unwrap();
        let (mut own, mut brought) = (HashSet::new(), HashSet::new());
        for thread in self.all() {
            own.extend(thread.session);
            let marks = thread.turns.into_iter().filter_map(|t| t.mark);
            own.extend(marks.map(|m| m.session));
            brought.extend(thread.brought);
        }
        (own, brought)
    }

    /// Where that conversation works, once it has begun.
    pub fn folders(&self, id: &str) -> Option<Folders> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        self.load(&path).map(|t| t.folders)
    }

    /// Another conversation, whoever's it is, works somewhere inside that folder.
    pub fn uses(&self, folder: &Path, but: &str) -> bool {
        let _turn = self.turn.lock().unwrap();
        let mut all = self.all();
        all.any(|t| t.id != but && t.folders.uses(folder))
    }

    /// Where each one works, and when it was last active.
    pub fn places(&self) -> Vec<(String, Folders, u64)> {
        let _turn = self.turn.lock().unwrap();
        self.all().map(|t| (t.id, t.folders, t.active)).collect()
    }

    /// The copy that folder is in, if one of them began in it.
    pub fn copy_with(&self, folder: &Path) -> Option<Copy> {
        let _turn = self.turn.lock().unwrap();
        let mut copies = self.all().filter_map(|t| t.folders.copy);
        copies.find(|c| folder.starts_with(&c.folder))
    }

    /// Whose account it goes on in, once it has begun.
    pub fn home(&self, id: &str) -> Option<Home> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        self.load(&path).map(|t| t.home)
    }

    /// Absent: it hasn't begun.
    pub fn origin(&self, id: &str) -> Option<Origin> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        self.load(&path).map(|t| t.origin())
    }

    pub fn known(&self, id: &str) -> Option<Known> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        self.load(&path).map(|t| Known {
            origin: t.origin(),
            spoken: t.turns.iter().any(Turn::by_person),
            title: t.title,
            folders: t.folders,
        })
    }

    /// How what it was given goes. Only of one that another opened.
    pub fn set_child(&self, id: &str, state: Option<ChildState>) -> io::Result<()> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id));
        let thread = path.and_then(|p| self.load(&p));
        let Some(mut thread) = thread.filter(|t| t.parent.is_some() && t.child != state) else {
            return Ok(());
        };
        thread.child = state;
        self.store(&thread)
    }

    /// Those that the app left working when it closed: they stopped there.
    pub fn cut_short(&self) -> Vec<String> {
        let left: Vec<_> = {
            let _turn = self.turn.lock().unwrap();
            let left = self.all().filter(|t| t.child == Some(ChildState::Working));
            left.map(|t| t.id).collect()
        };
        for id in &left {
            let _ = self.set_child(id, Some(ChildState::Stopped));
        }
        left
    }

    /// For another one to go on from that conversation, which is `of` that agent, as it is now.
    pub fn leave_off(&self, of: &str, id: &str) -> Option<Earlier> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        let thread = self.load(&path)?;
        let last = thread.turns.last()?.id.clone();
        Some(thread.until(of, last))
    }

    /// For one to go on from what was said there before that message. Inside, none: nothing was.
    pub fn before(&self, of: &str, id: &str, turn: &str) -> Option<Option<Earlier>> {
        let _turn = self.turn.lock().unwrap();
        let path = is_name(id).then(|| self.file(id))?;
        let mut thread = self.load(&path)?;
        let at = thread.turns.iter().position(|t| t.id == turn)?;
        let Some(last) = at.checked_sub(1).map(|n| thread.turns.swap_remove(n)) else {
            return Some(thread.earlier);
        };
        Some(Some(Earlier {
            back: true,
            fork: last.mark,
            ..thread.until(of, last.id)
        }))
    }

    /// Its agent has said nothing in it yet, nor done anything.
    pub fn is_unanswered(&self, id: &str) -> bool {
        let _turn = self.turn.lock().unwrap();
        let thread = is_name(id).then(|| self.load(&self.file(id))).flatten();
        let mut turns = thread.into_iter().flat_map(|t| t.turns);
        turns.all(|t| t.answer.is_empty() && t.tools.is_empty() && t.mark.is_none())
    }

    /// Its last turn didn't get to its end, with something done, and its agent can take it up again.
    pub fn was_cut(&self, id: &str) -> bool {
        // What going on wouldn't change.
        const NOT: [&str; 3] = ["spent", "refused", "tooLong"];
        let _turn = self.turn.lock().unwrap();
        let thread = is_name(id).then(|| self.load(&self.file(id))).flatten();
        let Some(thread) = thread.filter(|t| t.session.is_some()) else {
            return false;
        };
        let cut = |t: &Turn| match &t.end {
            None => true,
            Some(e) => {
                !["ok", "cancelled"].contains(&&*e.reason)
                    && !e.code.as_deref().is_some_and(|c| NOT.contains(&c))
            }
        };
        let done = |t: &Turn| !t.answer.is_empty() || !t.tools.is_empty();
        // One that was told to go on and couldn't leaves things as they were.
        let told = |t: &Turn| {
            let by_app = t.from.iter().any(|p| p.kind == PeerKind::App);
            by_app && t.text.is_empty() && t.files.is_empty()
        };
        for turn in thread.turns.iter().rev() {
            if !cut(turn) {
                return false;
            }
            if done(turn) {
                return true;
            }
            if !told(turn) {
                return false;
            }
        }
        false
    }

    pub fn has(&self, id: &str) -> bool {
        is_name(id) && self.file(id).exists()
    }

    /// The conversations of those accounts, with whose each is now, the latest first.
    pub fn list(&self, whose: &[(Home, String)]) -> Vec<Entry> {
        self.entries(|t| whose.iter().any(|(h, w)| *h == t.home && *w == t.account))
    }

    /// All there are in that account's folder, whoever's they were.
    pub fn list_in(&self, home: &Home) -> Vec<Entry> {
        self.entries(|t| t.home == *home)
    }

    fn entries(&self, which: impl Fn(&Thread) -> bool) -> Vec<Entry> {
        let _turn = self.turn.lock().unwrap();
        let mut list: Vec<Entry> = self
            .all()
            .filter(which)
            .map(|t| Entry {
                id: t.id,
                home: t.home,
                title: t.title,
                active: t.active,
                parent: t.parent,
                state: t.child,
                folder: match t.folders.copy {
                    Some(copy) => Some(copy.of),
                    None => t.folders.cwd.map(|f| original(&f)),
                },
            })
            .collect();
        list.sort_by(|a, b| b.active.cmp(&a.active).then_with(|| a.id.cmp(&b.id)));
        list
    }

    fn all(&self) -> impl Iterator<Item = Thread> + '_ {
        let files = fs::read_dir(&self.dir).into_iter().flatten().flatten();
        files
            .map(|f| f.path())
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .filter_map(|p| self.load(&p))
    }

    pub fn read(&self, account: &str, id: &str) -> Option<Vec<Turn>> {
        let _turn = self.turn.lock().unwrap();
        self.own(account, id).map(|t| t.turns)
    }

    pub fn project(&self, account: &str, id: &str) -> Option<Project> {
        let _turn = self.turn.lock().unwrap();
        self.own(account, id)?.project
    }

    /// An empty title gives it back the first words of the conversation.
    pub fn rename(&self, account: &str, id: &str, title: &str) -> Result<(), Code> {
        let _turn = self.turn.lock().unwrap();
        let mut thread = self.own(account, id).ok_or("stale")?;
        thread.title = match short(title) {
            t if t.is_empty() => match thread.origin().title() {
                Some(title) => short(title),
                None => thread.turns.first().map_or(t, |f| short(&f.text)),
            },
            t => t,
        };
        self.store(&thread).map_err(|_| "notSaved")
    }

    /// Its account goes, and it with it.
    pub fn forget(&self, id: &str) {
        let _turn = self.turn.lock().unwrap();
        if is_name(id) {
            let _ = fs::remove_file(self.file(id));
        }
    }

    pub fn delete(&self, account: &str, id: &str) -> Result<(), Code> {
        let _turn = self.turn.lock().unwrap();
        self.own(account, id).ok_or("stale")?;
        fs::remove_file(self.file(id)).map_err(|_| "notSaved")
    }
}
