//! The person's accounts of one agent: the one it uses by itself and those added here, each in a folder of its own
//! where the agent keeps its sign-in. Nothing here reads what is in them, and no address is written down.

use crate::{
    acp::Code,
    billing::digest,
    history::{is_name, now},
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// Which account. `None`: the usual one, in the folder the agent uses by itself.
pub type Home = Option<String>;

/// With the usual one.
pub const MOST: usize = 5;
const VERSION: u32 = 1;
const NAME: usize = 40;

/// As the window shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Account {
    pub id: Home,
    pub name: Option<String>,
    /// New conversations begin with it.
    pub chosen: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Usual {
    name: Option<String>,
    /// Whose it was the last time, as `Ready::account` says it.
    who: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Added {
    id: String,
    name: String,
    who: Option<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
struct Kept {
    version: u32,
    chosen: Home,
    usual: Usual,
    more: Vec<Added>,
    /// Folders of nobody's: half added, or that couldn't go with their account. Only these are ever thrown away: one
    /// that is just not listed may be of a list that was lost.
    #[serde(default)]
    spare: Vec<String>,
}
impl Kept {
    fn added(&mut self, id: &str) -> Result<&mut Added, Code> {
        self.more.iter_mut().find(|a| a.id == id).ok_or("stale")
    }
}

/// Where the list is kept, and the folder that holds theirs.
struct Place {
    file: PathBuf,
    root: PathBuf,
}

pub struct Accounts {
    /// Absent: this agent has only the usual one.
    place: Option<Place>,
    kept: Mutex<Kept>,
    /// Being removed: nothing begins in them any more.
    leaving: Mutex<Vec<String>>,
    /// There is a list that could be neither read nor put aside: nothing is written over it.
    locked: bool,
}

impl Accounts {
    pub fn none() -> Accounts {
        Accounts {
            place: None,
            kept: Mutex::default(),
            leaving: Mutex::default(),
            locked: false,
        }
    }

    /// Of an agent where nobody signs in: `who` is always the same, known before it is ever opened.
    pub fn only(who: String) -> Accounts {
        let accounts = Accounts::none();
        accounts.kept.lock().unwrap().usual.who = Some(who);
        accounts
    }

    pub fn new(file: PathBuf, root: PathBuf) -> Accounts {
        let place = Place { file, root };
        let read = place.read();
        let locked = read.is_err();
        let mut kept = read.unwrap_or_default();
        place.sweep(&mut kept);
        Accounts {
            place: Some(place),
            kept: Mutex::new(kept),
            leaving: Mutex::default(),
            locked,
        }
    }

    /// The usual one first.
    pub fn list(&self) -> Vec<Account> {
        let kept = self.kept.lock().unwrap();
        let usual = Account {
            id: None,
            name: kept.usual.name.clone(),
            chosen: kept.chosen.is_none(),
        };
        let more = kept.more.iter().map(|a| Account {
            id: Some(a.id.clone()),
            name: Some(a.name.clone()),
            chosen: kept.chosen.as_ref() == Some(&a.id),
        });
        [usual].into_iter().chain(more).collect()
    }

    pub fn chosen(&self) -> Home {
        self.kept.lock().unwrap().chosen.clone()
    }

    pub fn choose(&self, home: Home) -> Result<(), Code> {
        self.change(|kept| {
            if let Some(id) = &home {
                kept.added(id)?;
            }
            kept.chosen = home;
            Ok(())
        })
    }

    /// Its folder is there while the person signs in, and the account only once somebody has.
    pub fn add(
        &self,
        name: &str,
        sign_in: impl FnOnce(&Path) -> Result<(), Code>,
        who: impl FnOnce(&Path) -> Result<String, Code>,
    ) -> Result<Home, Code> {
        let name = named(name)?;
        let place = self.place.as_ref().ok_or("stale")?;
        let room = |kept: &Kept| (kept.more.len() + 1 < MOST).then_some(()).ok_or("tooMany");
        room(&self.kept.lock().unwrap())?;
        let id = digest(&[&name, &now().to_string()]);
        let folder = place.root.join(&id);
        // Written down first: closed half way, the app knows the next time that it is nobody's.
        self.change(|kept| {
            kept.spare.push(id.clone());
            Ok(())
        })?;
        fs::create_dir_all(&folder).map_err(|_| "notSaved")?;
        let done = sign_in(&folder)
            .and_then(|()| who(&folder))
            .and_then(|who| {
                self.change(|kept| {
                    room(kept)?;
                    let there = kept.more.iter().map(|a| &a.who).chain([&kept.usual.who]);
                    if there.flatten().any(|w| *w == who) {
                        return Err("sameAccount");
                    }
                    kept.spare.retain(|s| *s != id);
                    kept.more.push(Added {
                        id: id.clone(),
                        name,
                        who: Some(who),
                    });
                    kept.chosen = Some(id.clone());
                    Ok(())
                })
            });
        if done.is_err() {
            // What can't go now goes when the app opens.
            let _ = place.discard(&id);
        }
        done.map(|()| Some(id))
    }

    /// Signed out first: if that can't be, nothing of it goes.
    pub fn remove(
        &self,
        id: &str,
        sign_out: impl FnOnce(&Path) -> Result<(), Code>,
    ) -> Result<(), Code> {
        let folder = self.folder(&Some(id.to_owned()))?.ok_or("stale")?;
        self.leaving.lock().unwrap().push(id.to_owned());
        let done = sign_out(&folder).and_then(|()| self.drop_out(id));
        self.leaving.lock().unwrap().retain(|l| l != id);
        done
    }

    fn drop_out(&self, id: &str) -> Result<(), Code> {
        self.change(|kept| {
            kept.more.retain(|a| a.id != id);
            kept.spare.push(id.to_owned());
            kept.chosen = kept.chosen.take().filter(|c| c != id);
            Ok(())
        })?;
        if let Some(place) = &self.place {
            let _ = place.discard(id);
        }
        Ok(())
    }

    pub fn rename(&self, home: Home, name: &str) -> Result<(), Code> {
        let name = named(name)?;
        self.change(|kept| {
            match &home {
                Some(id) => kept.added(id)?.name = name,
                None => kept.usual.name = Some(name),
            }
            Ok(())
        })
    }

    /// `None` for the usual one: the agent is told of no folder.
    pub fn folder(&self, home: &Home) -> Result<Option<PathBuf>, Code> {
        let Some(id) = home else {
            return Ok(None);
        };
        if self.leaving.lock().unwrap().contains(id) {
            return Err("stale");
        }
        self.kept.lock().unwrap().added(id)?;
        let place = self.place.as_ref().ok_or("stale")?;
        Ok(Some(place.root.join(id)))
    }

    pub fn who(&self, home: &Home) -> Option<String> {
        let mut kept = self.kept.lock().unwrap();
        match home {
            Some(id) => kept.added(id).ok()?.who.clone(),
            None => kept.usual.who.clone(),
        }
    }

    /// Whether whoever has just signed in again there is who it was. Otherwise its chats would be left behind, or the
    /// same account would be there twice.
    pub fn still(&self, home: &Home, who: &str) -> Result<(), Code> {
        let mut others = self.list().into_iter().filter(|a| a.id != *home);
        if others.any(|a| self.who(&a.id).as_deref() == Some(who)) {
            return Err("sameAccount");
        }
        let same = self.who(home).is_none_or(|was| was == who);
        same.then_some(()).ok_or("anotherAccount")
    }

    /// Whose it is, as it was just seen. Signed out it is still theirs.
    pub fn seen(&self, home: &Home, who: &str) {
        if self.who(home).as_deref() == Some(who) {
            return;
        }
        let set = |kept: &mut Kept| -> Result<(), Code> {
            let last = match home {
                Some(id) => &mut kept.added(id)?.who,
                None => &mut kept.usual.who,
            };
            *last = Some(who.to_owned());
            Ok(())
        };
        // Not kept, it holds while the app is open.
        if self.change(set).is_err() {
            let _ = set(&mut self.kept.lock().unwrap());
        }
    }

    /// On disk first: what couldn't be kept hasn't happened.
    fn change(&self, how: impl FnOnce(&mut Kept) -> Result<(), Code>) -> Result<(), Code> {
        let mut kept = self.kept.lock().unwrap();
        let mut next = kept.clone();
        how(&mut next)?;
        next.version = VERSION;
        if self.locked {
            return Err("notSaved");
        }
        if let Some(place) = &self.place {
            place.write(&next).map_err(|_| "notSaved")?;
        }
        *kept = next;
        Ok(())
    }
}

fn named(name: &str) -> Result<String, Code> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let fits = (1..=NAME).contains(&name.chars().count());
    fits.then_some(name).ok_or("badName")
}

impl Place {
    /// What isn't a list is put aside. An error: there is one, and it can be neither read nor put aside.
    fn read(&self) -> io::Result<Kept> {
        let read = match fs::read(&self.file) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Kept::default()),
            read => read?,
        };
        let kept: Option<Kept> = serde_json::from_slice(&read).ok();
        let kept = kept.filter(|k| k.version == VERSION && k.more.iter().all(|a| is_name(&a.id)));
        if let Some(kept) = kept {
            return Ok(kept);
        }
        fs::rename(&self.file, self.file.with_extension("json.unreadable"))?;
        Ok(Kept::default())
    }

    fn write(&self, kept: &Kept) -> io::Result<()> {
        if let Some(folder) = self.file.parent() {
            fs::create_dir_all(folder)?;
        }
        let draft = self.file.with_extension("tmp");
        let file = fs::File::create(&draft)?;
        serde_json::to_writer(&file, kept)?;
        file.sync_all()?;
        // Swapped in whole: a power cut leaves the one before.
        fs::rename(draft, &self.file)
    }

    /// What was left of nobody's the last time.
    fn sweep(&self, kept: &mut Kept) {
        let more = &kept.more;
        kept.spare.retain(|id| {
            let theirs = more.iter().any(|a| a.id == *id);
            !theirs && self.discard(id).is_err() && self.root.join(id).exists()
        });
    }

    /// That folder and nothing else: a link isn't one of ours, and those inside go without what they lead to.
    fn discard(&self, id: &str) -> io::Result<()> {
        let folder: &Path = &self.root.join(id);
        if !is_name(id) || !fs::symlink_metadata(folder)?.is_dir() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        fs::remove_dir_all(folder)
    }
}
