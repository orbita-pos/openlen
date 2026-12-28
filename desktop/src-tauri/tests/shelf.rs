use len_desktop::{
    branches::{go, Copy, Desk, Old, Place, Used},
    commands::Who,
    family::ChatRef,
    history::Folders,
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU32, Ordering},
};

/// A repository of its own for each test, on `main`.
struct Repo {
    dir: PathBuf,
    desk: Desk,
}
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}
impl Repo {
    fn new() -> Repo {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-shelf-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("repo")).unwrap();
        let desk = Desk::default();
        let repo = Repo { dir, desk };
        git(&repo.at(), &["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.com"),
            ("core.autocrlf", "false"),
        ] {
            git(&repo.at(), &["config", key, value]);
        }
        fs::write(repo.at().join("a.txt"), "one").unwrap();
        fs::write(repo.at().join(".gitignore"), "secret.txt\n").unwrap();
        save(&repo.at(), "first");
        repo
    }
    fn at(&self) -> PathBuf {
        self.dir.join("repo")
    }
    fn copy(&self) -> Copy {
        let place = Place {
            branch: None,
            copy: true,
        };
        let turn = self.desk.wait(&self.at());
        let made = go(&self.desk, "x", &self.at(), &place, &turn);
        made.unwrap().unwrap().0
    }
    fn list(&self, chats: &[Used]) -> Vec<Old> {
        self.desk.shelf.list(&self.desk, chats)
    }
    fn only(&self) -> Old {
        let mut all = self.list(&[]);
        assert_eq!(all.len(), 1, "{all:?}");
        all.remove(0)
    }
    fn clear(&self, old: &Old, lose: bool) -> Result<(), &'static str> {
        let which = (&*old.id, &*old.seen, lose);
        self.desk.shelf.clear(&self.desk, &[], which, |_| Ok(()))
    }
}
fn git(at: &Path, args: &[&str]) -> String {
    let said = Command::new("git").current_dir(at).args(args).output();
    let said = said.unwrap();
    let error = String::from_utf8_lossy(&said.stderr).into_owned();
    assert!(said.status.success(), "git {args:?}: {error}");
    String::from_utf8(said.stdout).unwrap().trim().to_owned()
}
fn save(at: &Path, why: &str) {
    git(at, &["add", "-A"]);
    git(at, &["commit", "-q", "-m", why]);
}
fn used(id: &str, folder: &Path, active: u64) -> Used {
    let folders = Folders {
        cwd: Some(folder.to_owned()),
        ..Folders::default()
    };
    let of = Who::Codex;
    let chat = ChatRef { of, id: id.into() };
    Used {
        chat,
        folders,
        active,
    }
}

#[test]
fn says_what_each_holds_and_deletes_only_the_folder() {
    let repo = Repo::new();
    assert!(!repo.desk.shelf.any());
    let copy = repo.copy();
    assert!(repo.desk.shelf.any());
    fs::write(copy.folder.join("done.txt"), "d").unwrap();
    save(&copy.folder, "done");
    fs::write(copy.folder.join("secret.txt"), "key").unwrap();
    let old = repo.only();
    assert_eq!((old.stays, old.unsaved, old.commits), (None, false, 1));
    assert_eq!((&old.branch, &old.of), (&copy.branch, &repo.at()));
    assert_eq!(old.ignored, ["secret.txt"]);
    assert!(old.whole && old.size > 0 && old.active > 0 && old.chats.is_empty());
    assert_eq!(repo.clear(&old, false), Ok(()));
    assert!(!copy.folder.exists() && !repo.desk.shelf.any());
    assert_eq!(git(&repo.at(), &["worktree", "list"]).lines().count(), 1);
    let said = git(&repo.at(), &["log", "--format=%s", &copy.branch]);
    assert!(said.starts_with("done"), "{said}");
    // Pressed twice.
    assert_eq!(repo.clear(&old, false), Ok(()));
}

#[test]
fn commits_that_are_also_elsewhere_are_not_only_there() {
    let repo = Repo::new();
    let copy = repo.copy();
    fs::write(copy.folder.join("done.txt"), "d").unwrap();
    save(&copy.folder, "done");
    git(&repo.at(), &["merge", "-q", &copy.branch]);
    assert_eq!(repo.only().commits, 0);
}

#[test]
fn what_is_not_committed_goes_only_when_it_is_said() {
    let repo = Repo::new();
    let copy = repo.copy();
    fs::write(copy.folder.join("a.txt"), "two").unwrap();
    fs::write(copy.folder.join("new one ñ.txt"), "n").unwrap();
    let old = repo.only();
    assert_eq!((old.stays, old.unsaved, old.changed), (None, true, 2));
    assert_eq!(old.changes, ["a.txt", "new one ñ.txt"]);
    assert_eq!(repo.clear(&old, false), Err("copyStays"));
    assert!(copy.folder.join("a.txt").exists());
    assert_eq!(repo.clear(&old, true), Ok(()));
    assert!(!copy.folder.exists());
}

#[test]
fn one_that_changed_since_it_was_shown_stays() {
    let repo = Repo::new();
    let copy = repo.copy();
    let clean = repo.only();
    let file = copy.folder.join("new.txt");
    fs::write(&file, "n").unwrap();
    assert_eq!(repo.clear(&clean, true), Err("moved"));
    // The same names, with something else in them.
    let old = repo.only();
    fs::write(&file, "more than before").unwrap();
    assert_eq!(repo.clear(&old, true), Err("moved"));
    save(&copy.folder, "new");
    assert_eq!(repo.clear(&clean, true), Err("moved"));
    fs::write(copy.folder.join("secret.txt"), "key").unwrap();
    let old = repo.only();
    fs::remove_file(copy.folder.join("secret.txt")).unwrap();
    assert_eq!(repo.clear(&old, true), Err("moved"));
    assert!(file.exists());
}

#[test]
fn those_that_cannot_go() {
    let repo = Repo::new();
    let copy = repo.copy();
    let at = copy.folder.to_str().unwrap();
    let stays = |why| {
        let old = repo.only();
        assert_eq!(old.stays, Some(why));
        assert_eq!(repo.clear(&old, true), Err("moved"));
        assert!(copy.folder.join("a.txt").exists());
    };
    git(&repo.at(), &["worktree", "lock", at]);
    stays("locked");
    git(&repo.at(), &["worktree", "unlock", at]);
    // The commits of a repository inside would go with it.
    let own = git(&copy.folder, &["rev-parse", "--absolute-git-dir"]);
    let inside = Path::new(&own).join("modules");
    fs::create_dir(&inside).unwrap();
    stays("locked");
    fs::remove_dir(&inside).unwrap();
    let turn = repo.desk.wait(&copy.folder);
    let seat = repo.desk.sit("x", &[&copy.folder], &turn);
    drop(turn);
    stays("working");
    drop(seat);
    git(&copy.folder, &["switch", "-q", "--detach"]);
    git(
        &copy.folder,
        &["commit", "-q", "--allow-empty", "-m", "loose"],
    );
    stays("loose");
}

#[test]
fn an_agent_that_does_not_leave_keeps_it() {
    let repo = Repo::new();
    let copy = repo.copy();
    let old = repo.only();
    let which = (&*old.id, &*old.seen, false);
    let shelf = &repo.desk.shelf;
    let said = shelf.clear(&repo.desk, &[], which, |f| {
        assert_eq!(f, copy.folder);
        Err("busy")
    });
    assert_eq!(said, Err("busy"));
    assert!(copy.folder.exists());
}

#[test]
fn those_of_no_chat_come_first() {
    let repo = Repo::new();
    let [one, two, alone] = [repo.copy(), repo.copy(), repo.copy()];
    // Later than now: git's own files are of now.
    let later = 9_000_000_000_000;
    let chats = [
        used("new", &one.folder, later + 2),
        used("old", &two.folder.join("sub"), later + 1),
        used("elsewhere", &repo.at(), later),
    ];
    let all = repo.list(&chats);
    let folders: Vec<_> = all.iter().map(|o| &o.folder).collect();
    assert_eq!(folders, [&alone.folder, &two.folder, &one.folder]);
    assert_eq!(all[2].chats, [chats[0].chat.clone()]);
    assert_eq!(all[2].active, later + 2);
}

#[test]
fn they_are_found_again_without_their_chats() {
    let repo = Repo::new();
    let file = repo.dir.join("copies.json");
    repo.desk.shelf.keep_in(file.clone());
    let copy = repo.copy();
    let again = Desk::default();
    again.shelf.keep_in(file);
    let all = again.shelf.list(&again, &[]);
    assert_eq!(all[0].folder, copy.folder);
    // Made before they were kept: by the folder of any chat, also of one that worked in a copy.
    for folder in [repo.at().join("sub"), copy.folder.clone()] {
        let before = Desk::default();
        let chat = used("a", &folder, 1).folders;
        before.shelf.learn(|| vec![chat]);
        assert!(before.shelf.any(), "{folder:?}");
    }
    let nothing = Desk::default();
    nothing.shelf.learn(|| vec![Folders::default()]);
    assert!(!nothing.shelf.any());
}

#[test]
fn only_what_the_app_leaves_there() {
    let repo = Repo::new();
    let copy = repo.copy();
    let theirs = repo.dir.join("theirs");
    let at = theirs.to_str().unwrap();
    git(&repo.at(), &["worktree", "add", "-q", "-b", "theirs", at]);
    let all = copy.folder.parent().unwrap();
    // One that git knows nothing of.
    let stray = all.join("stray");
    fs::create_dir(&stray).unwrap();
    fs::write(stray.join("a.txt"), "a").unwrap();
    // What was left of one that was deleted.
    let left = all.join("calm-pine-0000.gone");
    fs::create_dir(&left).unwrap();
    let list = repo.list(&[]);
    assert_eq!(list.len(), 2, "{list:?}");
    let old = list.iter().find(|o| o.name == "stray").unwrap();
    assert_eq!(old.stays, Some("locked"));
    assert_eq!(repo.clear(old, true), Err("moved"));
    assert!(stray.join("a.txt").exists() && !left.exists() && theirs.exists());
}
