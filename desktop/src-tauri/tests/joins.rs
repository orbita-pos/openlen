use len_desktop::{
    branch,
    branches::{closing, go, join, remove, Closing, Copy, Desk, Place},
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU32, Ordering},
};

/// A repository of its own for each test, on `main`, and a copy of it.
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
        let dir = std::env::temp_dir().join(format!("len-join-{}-{n}", std::process::id()));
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
        write(&repo.at(), "a.txt", "one\n");
        write(&repo.at(), "sub/b.txt", "b\n");
        write(&repo.at(), ".gitignore", "notes.txt\nout/\n");
        save(&repo.at(), "first");
        repo
    }
    fn at(&self) -> PathBuf {
        self.dir.join("repo")
    }
    fn copy_from(&self, folder: &Path, branch: Option<&str>) -> Copy {
        let place = Place {
            branch: branch.map(Into::into),
            copy: true,
        };
        let turn = self.desk.wait(folder);
        go(&self.desk, "x", folder, &place, &turn)
            .unwrap()
            .unwrap()
            .0
    }
    fn copy(&self) -> Copy {
        self.copy_from(&self.at(), None)
    }
    /// A copy with that file committed in it.
    fn copy_with(&self, name: &str, said: &str) -> Copy {
        let copy = self.copy();
        write(&copy.folder, name, said);
        save(&copy.folder, "work");
        copy
    }
    fn see(&self, copy: &Copy) -> Closing {
        closing(copy, "x", &self.desk, false)
    }
    fn bring(&self, copy: &Copy) -> Result<(), &'static str> {
        let seen = self.see(copy).seen;
        join(copy, "x", &self.desk, false, &seen).map_err(|(code, _)| code)
    }
    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.at().join(name)).unwrap()
    }
}
fn git(at: &Path, args: &[&str]) -> String {
    let said = Command::new("git").current_dir(at).args(args).output();
    let said = said.unwrap();
    let error = String::from_utf8_lossy(&said.stderr).into_owned();
    assert!(said.status.success(), "git {args:?}: {error}");
    String::from_utf8(said.stdout).unwrap().trim().to_owned()
}
fn write(at: &Path, name: &str, said: &str) {
    let file = at.join(name);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, said).unwrap();
}
fn save(at: &Path, why: &str) {
    git(at, &["add", "-A"]);
    git(at, &["commit", "-q", "-m", why]);
}

#[test]
fn its_commits_go_to_the_branch_it_came_from() {
    let repo = Repo::new();
    let copy = repo.copy();
    assert_eq!(copy.from.as_deref(), Some("main"));
    assert_eq!(repo.see(&copy).state, "nothing");
    write(&copy.folder, "a.txt", "two\n");
    save(&copy.folder, "one more");
    write(&copy.folder, "ñu 1.txt", "new\n");
    save(&copy.folder, "and another");
    // Of the person's, and in nobody's way.
    write(&repo.at(), "mine.txt", "mine");
    let now = repo.see(&copy);
    assert_eq!((now.state, now.commits, now.files), ("ready", 2, 2));
    assert_eq!((now.onto.as_deref(), now.remote), (Some("main"), false));
    // Looking touches nothing.
    assert_eq!(repo.read("a.txt"), "one\n");
    assert_eq!(repo.bring(&copy), Ok(()));
    assert_eq!(repo.read("a.txt"), "two\n");
    assert_eq!(repo.read("ñu 1.txt"), "new\n");
    assert_eq!(repo.read("mine.txt"), "mine");
    assert_eq!(repo.see(&copy).state, "nothing");
    // The copy goes, and what it brought stays.
    assert_eq!(remove(&copy, false), Ok(()));
    let now = repo.see(&copy);
    assert_eq!((now.state, now.branch), ("gone", copy.branch));
    assert_eq!(repo.read("a.txt"), "two\n");
}

#[test]
fn both_went_on_and_what_each_did_is_there() {
    let repo = Repo::new();
    let copy = repo.copy_with("new.txt", "new\n");
    write(&repo.at(), "a.txt", "mine\n");
    save(&repo.at(), "meanwhile");
    // What the person has set doesn't change how it is done.
    git(&repo.at(), &["config", "merge.ff", "only"]);
    git(
        &repo.at(),
        &["config", "branch.main.mergeOptions", "--no-commit"],
    );
    let now = repo.see(&copy);
    assert_eq!((now.state, now.commits, now.files), ("ready", 1, 1));
    assert_eq!(repo.bring(&copy), Ok(()));
    assert_eq!(repo.read("a.txt"), "mine\n");
    assert_eq!(repo.read("new.txt"), "new\n");
    let said = git(&repo.at(), &["log", "-1", "--format=%s"]);
    assert_eq!(said, format!("Merge branch '{}'", copy.branch));
    assert_eq!(git(&repo.at(), &["status", "--porcelain"]), "");
}

#[test]
fn what_clashes_is_named_and_nothing_changes() {
    let repo = Repo::new();
    let copy = repo.copy_with("a.txt", "theirs\n");
    write(&repo.at(), "a.txt", "mine\n");
    save(&repo.at(), "meanwhile");
    let was = git(&repo.at(), &["rev-parse", "HEAD"]);
    let now = repo.see(&copy);
    assert_eq!(
        (now.state, now.names, now.all),
        ("clash", vec!["a.txt".into()], 1)
    );
    assert_eq!(repo.bring(&copy), Err("moved"));
    assert_eq!(git(&repo.at(), &["rev-parse", "HEAD"]), was);
    assert_eq!(git(&repo.at(), &["status", "--porcelain"]), "");
}

#[test]
fn says_what_is_missing_before_it_can() {
    let repo = Repo::new();
    let copy = repo.copy_with("new.txt", "new\n");
    let state = || repo.see(&copy).state;
    assert_eq!(closing(&copy, "x", &repo.desk, true).state, "busy");
    write(&copy.folder, "more.txt", "not kept");
    assert_eq!(state(), "unsaved");
    fs::remove_file(copy.folder.join("more.txt")).unwrap();
    // The person's folder.
    write(&repo.at(), "a.txt", "half\n");
    assert_eq!(state(), "folderMid");
    git(&repo.at(), &["checkout", "-q", "a.txt"]);
    {
        let turn = repo.desk.wait(&repo.at());
        let _seat = repo.desk.sit("other", &[&repo.at()], &turn);
        assert_eq!(state(), "folderBusy");
    }
    git(&repo.at(), &["switch", "-q", "-c", "else"]);
    let now = repo.see(&copy);
    assert_eq!(
        (now.state, now.on.as_deref()),
        ("otherBranch", Some("else"))
    );
    assert_eq!(now.onto.as_deref(), Some("main"));
    git(&repo.at(), &["switch", "-q", "--detach"]);
    assert_eq!(state(), "noBranch");
    git(&repo.at(), &["switch", "-q", "main"]);
    assert_eq!(state(), "ready");
}

#[test]
fn what_git_ignores_is_not_written_over() {
    let repo = Repo::new();
    let copy = repo.copy();
    write(&copy.folder, "notes.txt", "theirs");
    write(&copy.folder, "out/c.txt", "theirs");
    git(&copy.folder, &["add", "-f", "notes.txt", "out/c.txt"]);
    git(&copy.folder, &["commit", "-q", "-m", "ignored"]);
    // So that it isn't a fast-forward, which would write over it.
    write(&repo.at(), "a.txt", "mine\n");
    save(&repo.at(), "meanwhile");
    write(&repo.at(), "notes.txt", "mine");
    write(&repo.at(), "out", "mine");
    let now = repo.see(&copy);
    assert_eq!((now.state, now.all), ("inTheWay", 2));
    assert_eq!(repo.bring(&copy), Err("moved"));
    assert_eq!(repo.read("notes.txt"), "mine");
}

#[test]
fn a_name_that_only_changes_its_letters_is_not_in_the_way() {
    let repo = Repo::new();
    let copy = repo.copy();
    git(&copy.folder, &["mv", "a.txt", "A.txt"]);
    git(&copy.folder, &["mv", "sub/b.txt", "b.txt"]);
    git(&copy.folder, &["mv", "b.txt", "sub"]);
    save(&copy.folder, "names");
    assert_eq!(repo.see(&copy).state, "ready");
    assert_eq!(repo.bring(&copy), Ok(()));
    assert_eq!(repo.read("A.txt"), "one\n");
}

#[test]
fn only_what_was_shown_is_done() {
    let repo = Repo::new();
    let copy = repo.copy_with("new.txt", "new\n");
    let seen = repo.see(&copy).seen;
    write(&copy.folder, "after.txt", "after\n");
    save(&copy.folder, "after");
    let done = join(&copy, "x", &repo.desk, false, &seen);
    assert_eq!(done, Err(("moved", None)));
    assert!(!repo.at().join("new.txt").exists());
}

#[test]
fn one_that_fails_leaves_the_folder_as_it_was() {
    let repo = Repo::new();
    let copy = repo.copy_with("new.txt", "new\n");
    write(&repo.at(), "a.txt", "mine\n");
    save(&repo.at(), "meanwhile");
    // Git can't write a commit without who makes it.
    git(&repo.at(), &["config", "user.name", ""]);
    let was = git(&repo.at(), &["rev-parse", "HEAD"]);
    assert_eq!(repo.see(&copy).state, "ready");
    assert_eq!(repo.bring(&copy), Err("notBrought"));
    assert!(!branch::is_mid(&repo.at()));
    assert_eq!(git(&repo.at(), &["rev-parse", "HEAD"]), was);
    assert_eq!(git(&repo.at(), &["status", "--porcelain"]), "");
}

#[test]
fn a_copy_of_another_branch_of_a_part_and_from_before() {
    let repo = Repo::new();
    git(&repo.at(), &["branch", "next"]);
    let copy = repo.copy_from(&repo.at().join("sub"), Some("next"));
    assert_eq!(copy.from.as_deref(), Some("next"));
    write(&copy.folder, "top.txt", "top\n");
    save(&copy.folder, "work");
    assert_eq!(repo.see(&copy).state, "otherBranch");
    git(&repo.at(), &["switch", "-q", "next"]);
    assert_eq!(repo.see(&copy).files, 1);
    assert_eq!(repo.bring(&copy), Ok(()));
    assert_eq!(repo.read("top.txt"), "top\n");
    // One from before doesn't say where it came from: it is the branch the folder is on.
    let old = serde_json::to_string(&copy).unwrap();
    let old: Copy = serde_json::from_str(&old.replace(r#","from":"next""#, "")).unwrap();
    assert_eq!(old.from, None);
    assert_eq!(repo.see(&old).onto.as_deref(), Some("next"));
}
