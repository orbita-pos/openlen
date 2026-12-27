//! How a folder was before and after each turn, whoever changed it: a step of the agent's or a command it ran. Git only
//! says which files there are and which are as it has them; nothing is written in its folder. What git doesn't have as it
//! is gets copied here, in the app's private folder, and of each turn only what changed is kept.

mod returns;
pub use returns::{Item, Plan, Returned, Stay};

use crate::{
    branch,
    branches::{blobs, listing},
    history::{is_name, Change, Edit, Turn},
    opencode_setup::free,
    review::{is_example, is_secret},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc, Condvar, Mutex, RwLock,
    },
    time::{Duration, Instant, UNIX_EPOCH},
};

/// Of one file: over it, only that it changed.
pub const BIG: u64 = 10 * 1024 * 1024;
/// New files that git doesn't have yet.
const NEW: usize = 20_000;
/// The message waits for it.
const LOOK: Duration = Duration::from_secs(10);
/// Of all that is kept.
const MOST: u64 = 1024 * 1024 * 1024;
/// Of that, one part of these is for what can't be read as text: a folder may have thousands of pictures.
const MEDIA: u64 = 10;
/// What the disk has to have left.
const LEFT: u64 = 2 * MOST;
/// A folder that can't be looked at in time isn't tried forever.
const TRIES: u32 = 3;
const HANDS: usize = 8;
/// How many of git's files are asked for at once.
const BATCH: usize = 64;
/// What the window is given: of one place, and of all.
const SHOWN: usize = 400_000;
const SHOWN_ALL: usize = 4_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    Secret,
    Big,
    /// It isn't text.
    Binary,
    /// Only how its lines end.
    Ends,
    /// It couldn't be read, or is no longer kept.
    Lost,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum From {
    Git(String),
    Own(String),
    Hidden(Why),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Seen {
    size: u64,
    time: u64,
    from: From,
}
type Photo = BTreeMap<String, Seen>;

/// How a file was: the name of its bytes here, or why they aren't.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct State {
    pub size: u64,
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<Why>,
    /// Of one without its bytes, to tell it from another.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<u64>,
}

/// A file that isn't as it was. Absent: there was none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Moved {
    pub path: String,
    pub before: Option<State>,
    pub after: Option<State>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub folder: PathBuf,
    pub moved: Vec<Moved>,
    /// The one it was on all along.
    #[serde(default)]
    pub branch: Option<String>,
}

/// The files of a folder that were copied, so that they aren't read again.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Known {
    folder: PathBuf,
    files: BTreeMap<String, (u64, u64, String)>,
}

struct Open {
    turn: String,
    folder: PathBuf,
    before: Arc<Photo>,
    branch: Option<String>,
    closing: bool,
}

#[derive(Default)]
struct Now {
    open: HashMap<String, Open>,
    known: HashMap<PathBuf, Arc<Known>>,
    failed: HashMap<PathBuf, u32>,
}

/// One place of a file, as the window shows it.
#[derive(Debug, Clone, Serialize)]
pub struct Shown {
    #[serde(flatten)]
    pub edit: Edit,
    /// The file is no longer there.
    pub gone: bool,
    pub why: Option<Why>,
}

#[derive(Debug, Default, Serialize)]
pub struct Changes {
    pub whole: Vec<Shown>,
    /// Those of the last turn.
    pub last: Vec<Shown>,
    /// Of some turn only what the agent said it edited is known.
    pub partial: bool,
}

pub struct Snapshots {
    dir: PathBuf,
    most: u64,
    now: Mutex<Now>,
    closed: Condvar,
    /// Held to read while something is copied, and to write while what nobody needs goes.
    store: RwLock<()>,
    used: AtomicU64,
}

/// By its name, one that can't be read as text.
fn is_media(name: &str) -> bool {
    let kinds = [
        "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "tif", "tiff", "heic", "psd",
        "mp4", "mov", "webm", "mkv", "avi", "mp3", "wav", "ogg", "m4a", "flac", "zip", "gz", "tgz",
        "7z", "rar", "tar", "pdf", "exe", "dll", "wasm", "woff", "woff2", "ttf", "otf", "glb",
        "blend", "sqlite", "db",
    ];
    let end = Path::new(name).extension().and_then(|e| e.to_str());
    end.is_some_and(|e| kinds.contains(&&*e.to_lowercase()))
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn name_of(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}
fn files_of(dir: &Path) -> impl Iterator<Item = fs::DirEntry> {
    fs::read_dir(dir).into_iter().flatten().flatten()
}
fn read<T: for<'a> Deserialize<'a>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}
/// Whole or not at all.
fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    fs::create_dir_all(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let draft = path.with_extension(format!("{n}.tmp"));
    fs::write(&draft, bytes)?;
    fs::rename(&draft, path).inspect_err(|_| drop(fs::remove_file(&draft)))
}
fn time_of(about: &fs::Metadata) -> u64 {
    let time = about.modified().ok();
    let since = time.and_then(|t| t.duration_since(UNIX_EPOCH).ok());
    since.map_or(0, |t| t.as_nanos() as u64)
}

impl Snapshots {
    pub fn new(dir: PathBuf) -> Snapshots {
        Snapshots::holding(dir, MOST)
    }

    /// `most`: how much it may keep.
    pub fn holding(dir: PathBuf, most: u64) -> Snapshots {
        let used = files_of(&dir.join("files")).filter_map(|f| Some(f.metadata().ok()?.len()));
        Snapshots {
            used: AtomicU64::new(used.sum()),
            dir,
            most,
            now: Mutex::default(),
            closed: Condvar::new(),
            store: RwLock::default(),
        }
    }

    fn blob(&self, id: &str) -> PathBuf {
        self.dir.join("files").join(id)
    }
    fn record(&self, thread: &str, turn: &str) -> PathBuf {
        let turns = self.dir.join("turns").join(thread);
        turns.join(format!("{turn}.json"))
    }
    fn known_file(&self, folder: &Path) -> PathBuf {
        let name = name_of(folder.to_string_lossy().as_bytes());
        self.dir.join("folders").join(format!("{name}.json"))
    }

    fn put(&self, bytes: &[u8]) -> Option<String> {
        let id = name_of(bytes);
        let place = self.blob(&id);
        if place.exists() {
            return Some(id);
        }
        let size = bytes.len() as u64;
        if self.used.fetch_add(size, Ordering::Relaxed) + size > self.most
            || write(&place, bytes).is_err()
        {
            self.used.fetch_sub(size, Ordering::Relaxed);
            return None;
        }
        Some(id)
    }

    fn known(&self, folder: &Path) -> Arc<Known> {
        let mut now = self.now.lock().unwrap();
        let known = now.known.entry(folder.to_path_buf()).or_insert_with(|| {
            let kept = read::<Known>(&self.known_file(folder));
            let kept = kept.filter(|k| k.folder == folder);
            Arc::new(kept.unwrap_or_default())
        });
        known.clone()
    }

    /// How the folder is. With `store` held.
    fn look(&self, folder: &Path, until: Instant) -> Option<Photo> {
        let left = |until: Instant| until.saturating_duration_since(Instant::now());
        let all = listing(folder, left(until))?;
        if all.new.len() > NEW {
            return None;
        }
        let top = fs::canonicalize(folder).ok()?;
        let known = self.known(folder);
        let kept = all.kept.iter().map(|(name, id)| {
            let clean = !all.dirty.contains(name);
            (name, clean.then_some(id))
        });
        let names: Vec<_> = kept.chain(all.new.iter().map(|n| (n, None))).collect();
        let copied = known.files.iter().filter(|(name, _)| is_media(name));
        let media = AtomicU64::new(copied.map(|(_, (size, ..))| size).sum());
        let too_many = |name: &str, size: u64| {
            is_media(name)
                && media.fetch_add(size, Ordering::Relaxed) + size > self.most / MEDIA
                && {
                    media.fetch_sub(size, Ordering::Relaxed);
                    true
                }
        };
        let (next, cut) = (AtomicUsize::new(0), AtomicBool::new(false));
        // A folder in it may lead out of it.
        let within = Mutex::new(HashMap::<PathBuf, bool>::new());
        let inside = |path: &Path| {
            let above = path.parent().unwrap_or(folder);
            if let Some(good) = within.lock().unwrap().get(above) {
                return *good;
            }
            let good = fs::canonicalize(above).is_ok_and(|r| r.starts_with(&top));
            within.lock().unwrap().insert(above.to_path_buf(), good);
            good
        };
        let one = |name: &str, git: Option<&String>| -> Option<Seen> {
            let path = folder.join(name);
            let about = fs::symlink_metadata(&path).ok().filter(|m| m.is_file())?;
            let (size, time) = (about.len(), time_of(&about));
            let from = if is_secret(name) && !is_example(name) {
                From::Hidden(Why::Secret)
            } else if size > BIG {
                From::Hidden(Why::Big)
            } else if let Some(id) = git {
                From::Git(id.clone())
            } else if !inside(&path) {
                return None;
            } else if let Some((.., id)) = known
                .files
                .get(name)
                .filter(|(s, t, id)| (*s, *t) == (size, time) && self.blob(id).exists())
            {
                From::Own(id.clone())
            } else if too_many(name, size) {
                From::Hidden(Why::Binary)
            } else {
                match fs::read(&path) {
                    Ok(bytes) => match self.put(&bytes) {
                        Some(id) => {
                            let size = bytes.len() as u64;
                            return Some(Seen {
                                size,
                                time,
                                from: From::Own(id),
                            });
                        }
                        None => {
                            cut.store(true, Ordering::Relaxed);
                            return None;
                        }
                    },
                    // Something has it to itself.
                    Err(_) => From::Hidden(Why::Lost),
                }
            };
            Some(Seen { size, time, from })
        };
        let photo: Photo = std::thread::scope(|all| {
            let hands: Vec<_> = (0..HANDS)
                .map(|_| {
                    all.spawn(|| {
                        let mut mine = vec![];
                        while let Some((name, git)) =
                            names.get(next.fetch_add(1, Ordering::Relaxed))
                        {
                            if cut.load(Ordering::Relaxed) || Instant::now() >= until {
                                cut.store(true, Ordering::Relaxed);
                                break;
                            }
                            mine.extend(one(name, *git).map(|s| ((*name).clone(), s)));
                        }
                        mine
                    })
                })
                .collect();
            let hands = hands.into_iter().flat_map(|h| h.join().unwrap_or_default());
            hands.collect()
        });
        let cut = cut.into_inner();
        // Cut short, what it had already read isn't read again.
        let mut files = if cut {
            known.files.clone()
        } else {
            BTreeMap::new()
        };
        files.extend(photo.iter().filter_map(|(name, s)| match &s.from {
            From::Own(id) => Some((name.clone(), (s.size, s.time, id.clone()))),
            _ => None,
        }));
        if files != known.files {
            let known = Known {
                folder: folder.to_path_buf(),
                files,
            };
            if let Ok(said) = serde_json::to_vec(&known) {
                let _ = write(&self.known_file(folder), &said);
            }
            let mut now = self.now.lock().unwrap();
            now.known.insert(folder.to_path_buf(), Arc::new(known));
        }
        (!cut).then_some(photo)
    }

    /// Before a turn. False when the folder can't be looked at: the turn goes on all the same.
    pub fn begin(&self, thread: &str, turn: &str, folder: &Path) -> bool {
        let tries = self.now.lock().unwrap().failed.get(folder).copied();
        if !is_name(thread) || !is_name(turn) || tries.is_some_and(|n| n >= TRIES) {
            return false;
        }
        if free(&self.dir)
            .or_else(|| free(folder))
            .is_some_and(|f| f < LEFT)
        {
            return false;
        }
        self.make_room();
        let _held = self.store.read().unwrap();
        let start = Instant::now();
        let photo = self.look(folder, start + LOOK);
        let mut now = self.now.lock().unwrap();
        let Some(photo) = photo else {
            // One without git is quick to say so, and may have it later.
            if start.elapsed() > LOOK / 2 {
                *now.failed.entry(folder.to_path_buf()).or_default() += 1;
            }
            return false;
        };
        now.failed.remove(folder);
        let open = Open {
            turn: turn.to_owned(),
            folder: folder.to_path_buf(),
            before: Arc::new(photo),
            branch: branch::of(folder),
            closing: false,
        };
        now.open.insert(thread.to_owned(), open);
        true
    }

    /// The turn is over and what it changed isn't written down yet: who asks for it waits.
    pub fn closing(&self, thread: &str) {
        if let Some(open) = self.now.lock().unwrap().open.get_mut(thread) {
            open.closing = true;
        }
    }

    /// After the turn, however it ended.
    pub fn finish(&self, thread: &str) {
        let (turn, folder, before, on) = {
            let mut now = self.now.lock().unwrap();
            let Some(open) = now.open.get_mut(thread) else {
                return;
            };
            open.closing = true;
            (
                open.turn.clone(),
                open.folder.clone(),
                open.before.clone(),
                open.branch.clone(),
            )
        };
        let held = self.store.read().unwrap();
        let until = Instant::now() + LOOK;
        if let Some(after) = self.look(&folder, until) {
            let moved = self.moved_between(&folder, &before, &after, until);
            let ends = branch::of(&folder);
            let branch = match (on, ends) {
                (on, ends) if on == ends => on,
                // On two: no branch is called like this.
                (on, ends) => on.zip(ends).map(|(a, b)| format!("{a} > {b}")),
            };
            let record = Record {
                folder,
                moved,
                branch,
            };
            if let Ok(said) = serde_json::to_vec(&record) {
                let _ = write(&self.record(thread, &turn), &said);
            }
        }
        drop(held);
        self.now.lock().unwrap().open.remove(thread);
        self.closed.notify_all();
    }

    fn moved_between(&self, folder: &Path, a: &Photo, b: &Photo, until: Instant) -> Vec<Moved> {
        let names: HashSet<&String> = a.keys().chain(b.keys()).collect();
        let mut names: Vec<_> = names.into_iter().collect();
        names.sort();
        let same = |x: &Seen, y: &Seen| {
            (x.size, x.time) == (y.size, y.time)
                || x.from == y.from && !matches!(x.from, From::Hidden(_))
        };
        let pairs = names.into_iter().map(|n| (n, a.get(n), b.get(n)));
        let pairs: Vec<_> = pairs
            .filter(|(_, x, y)| !matches!((x, y), (Some(x), Some(y)) if same(x, y)))
            .collect();
        let of_git: Vec<(&String, u64)> = pairs
            .iter()
            .flat_map(|(_, x, y)| [*x, *y])
            .flatten()
            .filter_map(|s| match &s.from {
                From::Git(id) => Some((id, s.size)),
                _ => None,
            })
            .collect();
        let mut own: HashMap<(&String, u64), String> = HashMap::new();
        for some in of_git.chunks(BATCH) {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            let ids: Vec<&str> = some.iter().map(|(id, _)| id.as_str()).collect();
            for (key, blob) in some.iter().zip(blobs(folder, &ids, left)) {
                let raw = blob.and_then(|b| as_written(b, key.1));
                own.extend(raw.and_then(|r| self.put(&r)).map(|id| (*key, id)));
            }
        }
        let state = |s: &Seen| {
            let (id, why) = match &s.from {
                From::Own(id) => (Some(id.clone()), None),
                From::Hidden(why) => (None, Some(*why)),
                From::Git(id) => match own.get(&(id, s.size)) {
                    Some(id) => (Some(id.clone()), None),
                    None => (None, Some(Why::Lost)),
                },
            };
            State {
                size: s.size,
                time: id.is_none().then_some(s.time),
                id,
                why,
            }
        };
        let moved = pairs.into_iter().map(|(name, x, y)| Moved {
            path: name.clone(),
            before: x.map(state),
            after: y.map(state),
        });
        // Written again as it was.
        moved.filter(|m| m.before != m.after).collect()
    }

    /// What that turn changed. None: the folder wasn't looked at, or it still is at work.
    pub fn of(&self, thread: &str, turn: &str) -> Option<Record> {
        if !is_name(thread) || !is_name(turn) {
            return None;
        }
        let now = self.now.lock().unwrap();
        let wait = |now: &mut Now| now.open.get(thread).is_some_and(|o| o.closing);
        drop(self.closed.wait_timeout_while(now, 2 * LOOK, wait).unwrap());
        read(&self.record(thread, turn))
    }

    pub fn bytes(&self, state: &State) -> Option<Vec<u8>> {
        let id = state.id.as_deref().filter(|id| is_name(id))?;
        fs::read(self.blob(id)).ok()
    }

    /// What it said, with its lines ended one way; none if there was no file.
    fn text(&self, state: Option<&State>) -> Result<Option<String>, Why> {
        let Some(state) = state else {
            return Ok(None);
        };
        let bytes = self.bytes(state).ok_or(state.why.unwrap_or(Why::Lost))?;
        if bytes.contains(&0) {
            return Err(Why::Binary);
        }
        let text = String::from_utf8(bytes).map_err(|_| Why::Binary)?;
        Ok(Some(text.replace("\r\n", "\n")))
    }

    fn shown(
        &self,
        path: &Path,
        before: Option<&State>,
        after: Option<&State>,
        room: &mut usize,
    ) -> Shown {
        let texts = self.text(before).and_then(|b| Ok((b, self.text(after)?)));
        let mut why = texts.as_ref().err().copied();
        let (old, new) = texts.unwrap_or_else(|_| (before.map(|_| String::new()), None));
        let mut long = why.is_some();
        if why.is_none() && old.is_some() && old == new {
            (long, why) = (true, Some(Why::Ends));
        }
        let new = new.unwrap_or_default();
        let size = old.as_ref().map_or(0, String::len) + new.len();
        long |= size > SHOWN.min(*room);
        if !long {
            *room -= size;
        }
        let empty = |t: String| if long { String::new() } else { t };
        Shown {
            edit: Edit {
                path: path.to_string_lossy().into_owned(),
                line: Some(1),
                old: old.map(empty),
                new: empty(new),
                long,
                secret: why == Some(Why::Secret),
            },
            gone: after.is_none(),
            why,
        }
    }

    /// What those turns changed, the oldest first, each with the conversation it is of. A file that one turn found as
    /// the one before left it is one place; what the person did between the two isn't theirs.
    pub fn changes(&self, turns: &[(String, Turn)]) -> Changes {
        let records: Vec<_> = turns.iter().map(|(of, t)| self.of(of, &t.id)).collect();
        let from = turns.len().saturating_sub(1);
        Changes {
            partial: turns
                .iter()
                .zip(&records)
                // Without a step it can't have changed anything.
                .any(|((_, turn), record)| record.is_none() && !turn.tools.is_empty()),
            last: self.join(&turns[from..], &records[from..]),
            whole: self.join(turns, &records),
        }
    }

    fn join(&self, turns: &[(String, Turn)], records: &[Option<Record>]) -> Vec<Shown> {
        enum Place {
            Told(Edit),
            Seen(PathBuf, Option<State>, Option<State>),
        }
        let mut places: Vec<Option<Place>> = vec![];
        let mut last: HashMap<PathBuf, usize> = HashMap::new();
        for ((_, turn), record) in turns.iter().zip(records) {
            let Some(record) = record else {
                let edits = turn.changes.iter().flat_map(|c| c.edits.clone());
                places.extend(edits.map(|e| Some(Place::Told(e))));
                continue;
            };
            for m in &record.moved {
                let path = record.folder.join(&m.path);
                let mut before = m.before.clone();
                if let Some(at) = last.get(&path) {
                    if matches!(&places[*at], Some(Place::Seen(_, _, after)) if *after == m.before)
                    {
                        if let Some(Place::Seen(_, first, _)) = places[*at].take() {
                            before = first;
                        }
                    }
                }
                last.insert(path.clone(), places.len());
                places.push(Some(Place::Seen(path, before, m.after.clone())));
            }
        }
        let mut room = SHOWN_ALL;
        let places = places.into_iter().flatten().filter_map(|p| match p {
            Place::Seen(_, before, after) if before == after => None,
            Place::Seen(path, a, b) => Some(self.shown(&path, a.as_ref(), b.as_ref(), &mut room)),
            Place::Told(edit) => Some(Shown {
                why: edit.secret.then_some(Why::Secret),
                gone: false,
                edit,
            }),
        });
        places.collect()
    }

    /// For who reviews it: to what the agent said it edited in that turn, the files that a command changed.
    pub fn complete(&self, thread: &str, turn: &mut Turn) {
        let Some(record) = self.of(thread, &turn.id) else {
            return;
        };
        let plain = |p: &str| p.replace('\\', "/").trim_start_matches('/').to_lowercase();
        let told = turn.changes.iter().flat_map(|c| &c.edits);
        let told: HashSet<_> = told.map(|e| plain(&e.path)).collect();
        let mut room = SHOWN_ALL;
        let edits = record.moved.iter().filter_map(|m| {
            let path = record.folder.join(&m.path);
            let new = !told.contains(&plain(&path.to_string_lossy()));
            let shown = || self.shown(&path, m.before.as_ref(), m.after.as_ref(), &mut room);
            new.then(shown).map(|s| close_up(s.edit))
        });
        let edits: Vec<_> = edits.collect();
        if !edits.is_empty() {
            let id = "snapshot".into();
            turn.changes.push(Change { id, edits });
        }
    }

    /// Its conversation is gone, and with it what nobody else needs.
    pub fn forget(&self, thread: &str) {
        if is_name(thread) {
            let _ = fs::remove_dir_all(self.dir.join("turns").join(thread));
            self.sweep();
        }
    }

    /// What was left by conversations that are no longer there.
    pub fn tidy(&self, is_kept: impl Fn(&str) -> bool) {
        for thread in files_of(&self.dir.join("turns")) {
            if !is_kept(&thread.file_name().to_string_lossy()) {
                let _ = fs::remove_dir_all(thread.path());
            }
        }
        self.sweep();
    }

    fn records(&self) -> Vec<(PathBuf, Record)> {
        let threads = files_of(&self.dir.join("turns"));
        let turns = threads.flat_map(|t| files_of(&t.path()));
        let mut turns: Vec<_> = turns
            .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path())))
            .collect();
        turns.sort();
        let turns = turns.into_iter();
        turns
            .filter_map(|(_, p)| Some((p.clone(), read(&p)?)))
            .collect()
    }

    /// The oldest go when there is no more room.
    fn make_room(&self) {
        if self.used.load(Ordering::Relaxed) < self.most / 5 * 4 {
            return;
        }
        let sizes = |r: &Record| -> u64 {
            let states = r.moved.iter().flat_map(|m| [&m.before, &m.after]);
            states
                .flatten()
                .filter(|s| s.id.is_some())
                .map(|s| s.size)
                .sum()
        };
        let all = self.records();
        let mut left: u64 = all.iter().map(|(_, r)| sizes(r)).sum();
        for (path, record) in &all {
            if left <= self.most / 2 {
                break;
            }
            left -= sizes(record);
            let _ = fs::remove_file(path);
        }
        self.sweep();
    }

    /// Takes away the bytes that no turn, nor any folder where a conversation is left, has.
    fn sweep(&self) {
        // While something is copied it isn't known who needs it: the next one does it.
        let Ok(_alone) = self.store.try_write() else {
            return;
        };
        let records = self.records();
        let mut now = self.now.lock().unwrap();
        let mut folders: HashSet<PathBuf> = now.open.values().map(|o| o.folder.clone()).collect();
        let mut needed = HashSet::new();
        for open in now.open.values() {
            needed.extend(open.before.values().filter_map(|s| match &s.from {
                From::Own(id) => Some(id.clone()),
                _ => None,
            }));
        }
        for (_, record) in records {
            let states = record.moved.into_iter().flat_map(|m| [m.before, m.after]);
            needed.extend(states.flatten().filter_map(|s| s.id));
            folders.insert(record.folder);
        }
        now.known.retain(|folder, _| folders.contains(folder));
        for file in files_of(&self.dir.join("folders")) {
            match read::<Known>(&file.path()).filter(|k| folders.contains(&k.folder)) {
                Some(known) => needed.extend(known.files.into_values().map(|(.., id)| id)),
                None => drop(fs::remove_file(file.path())),
            }
        }
        let mut used = 0;
        for file in files_of(&self.dir.join("files")) {
            let size = file.metadata().map_or(0, |m| m.len());
            let extra = !needed.contains(&*file.file_name().to_string_lossy());
            if !extra || fs::remove_file(file.path()).is_err() {
                used += size;
            }
        }
        self.used.store(used, Ordering::Relaxed);
    }
}

/// Git may keep a file with its lines ended another way: its size says how it was in the folder.
fn as_written(blob: Vec<u8>, size: u64) -> Option<Vec<u8>> {
    if blob.len() as u64 == size {
        return Some(blob);
    }
    let mut raw = Vec::with_capacity(size as usize);
    for byte in blob {
        if byte == b'\n' && raw.last() != Some(&b'\r') {
            raw.push(b'\r');
        }
        raw.push(byte);
    }
    (raw.len() as u64 == size).then_some(raw)
}

/// Only from the first line that changed to the last one.
fn close_up(mut edit: Edit) -> Edit {
    let Some(old) = &edit.old else {
        return edit;
    };
    let (a, b): (Vec<&str>, Vec<&str>) = (old.lines().collect(), edit.new.lines().collect());
    let top = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let ends = a[top..].iter().rev().zip(b[top..].iter().rev());
    let end = ends.take_while(|(x, y)| x == y).count();
    let (old, new) = (
        a[top..a.len() - end].join("\n"),
        b[top..b.len() - end].join("\n"),
    );
    (edit.line, edit.old, edit.new) = (Some(top as u64 + 1), Some(old), new);
    edit
}
