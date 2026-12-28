use len_desktop::{
    accounts::Accounts,
    acp::{Check, Launch, Ready},
    branch,
    branches::{can_choose, go, left, list, original, remove, undo, Copy, Desk, Place},
    dialect::Dialect,
    history::{Folders, History, Origin, Review},
    runs::{Event, Key, Message, Runs},
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::channel,
        Arc,
    },
    time::Duration,
};

/// A repository of its own for each test: `main`, with `other` changing `a.txt`, and `plain` leaving it as it is.
struct Repo(PathBuf);
impl Repo {
    fn empty() -> Repo {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-git-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("repo")).unwrap();
        let repo = Repo(dir);
        repo.git(&["init", "-q", "-b", "main"]);
        repo.git(&["config", "user.name", "Test"]);
        repo.git(&["config", "user.email", "test@example.com"]);
        repo.git(&["config", "core.autocrlf", "false"]);
        repo
    }
    fn new() -> Repo {
        let repo = Repo::empty();
        repo.write("a.txt", "one");
        repo.write("sub/b.txt", "b");
        repo.write(".gitignore", "secret.txt\nbig/\n");
        repo.save("first");
        repo.git(&["branch", "plain"]);
        repo.git(&["switch", "-q", "-c", "other"]);
        repo.write("a.txt", "two");
        repo.save("second");
        repo.git(&["switch", "-q", "main"]);
        repo
    }
    fn at(&self) -> PathBuf {
        self.0.join("repo")
    }
    fn git(&self, args: &[&str]) -> String {
        git(&self.at(), args)
    }
    fn write(&self, name: &str, said: &str) {
        let file = self.at().join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, said).unwrap();
    }
    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.at().join(name)).unwrap()
    }
    fn save(&self, why: &str) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", why]);
    }
    fn on(&self) -> String {
        branch::of(&self.at()).unwrap()
    }
    fn go(&self, place: Place) -> Result<Option<(Copy, PathBuf)>, &'static str> {
        self.go_from(&self.at(), place)
    }
    fn go_from(
        &self,
        folder: &Path,
        place: Place,
    ) -> Result<Option<(Copy, PathBuf)>, &'static str> {
        let desk = Desk::default();
        let turn = desk.wait(folder);
        go(&desk, "x", folder, &place, &turn).map_err(|(code, _)| code)
    }
    fn copy(&self) -> Copy {
        self.go(apart(None)).unwrap().unwrap().0
    }
}
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn git(at: &Path, args: &[&str]) -> String {
    let said = Command::new("git").current_dir(at).args(args).output();
    let said = said.unwrap();
    let error = String::from_utf8_lossy(&said.stderr).into_owned();
    assert!(said.status.success(), "git {args:?}: {error}");
    String::from_utf8(said.stdout).unwrap().trim().to_owned()
}
fn to(name: &str) -> Place {
    Place {
        branch: Some(name.into()),
        copy: false,
    }
}
fn apart(name: Option<&str>) -> Place {
    Place {
        branch: name.map(Into::into),
        copy: true,
    }
}
#[cfg(windows)]
fn link(at: &Path, to: &Path) {
    let mut made = Command::new("cmd");
    made.args(["/c", "mklink", "/J"]).arg(at).arg(to);
    assert!(made.output().unwrap().status.success());
}
#[cfg(not(windows))]
fn link(at: &Path, to: &Path) {
    std::os::unix::fs::symlink(to, at).unwrap();
}

#[test]
fn says_which_branches_there_are() {
    let repo = Repo::new();
    repo.git(&["worktree", "add", "-q", "../w", "plain"]);
    let all = list(&repo.at().join("sub"));
    let all: Vec<_> = all.iter().map(|b| (&*b.name, b.elsewhere)).collect();
    assert_eq!(all.len(), 3);
    for one in [("main", false), ("other", false), ("plain", true)] {
        assert!(all.contains(&one), "{all:?}");
    }
}

#[test]
fn where_there_is_nothing_to_choose() {
    let repo = Repo::empty();
    assert!(!can_choose(&repo.0), "outside a repository");
    assert!(!can_choose(&repo.at()), "with no commits");
    assert!(list(&repo.at()).is_empty());
    assert_eq!(repo.go(apart(None)), Err("notChosen"));
}

#[test]
fn goes_to_a_branch_and_takes_what_is_not_in_the_way() {
    let repo = Repo::new();
    repo.write("sub/b.txt", "mine");
    repo.write("new.txt", "mine too");
    assert_eq!(repo.go(to("other")), Ok(None));
    assert_eq!((&*repo.on(), &*repo.read("a.txt")), ("other", "two"));
    assert_eq!(repo.read("sub/b.txt"), "mine");
    assert_eq!(repo.read("new.txt"), "mine too");
    // The one it is on already.
    assert_eq!(repo.go(to("other")), Ok(None));
}

#[test]
fn changes_in_the_way_stay_as_they_were() {
    let repo = Repo::new();
    repo.write("a.txt", "mine");
    assert_eq!(repo.go(to("other")), Err("changesInTheWay"));
    assert_eq!((&*repo.on(), &*repo.read("a.txt")), ("main", "mine"));
    assert!(repo.git(&["stash", "list"]).is_empty());
}

#[test]
fn what_git_ignores_is_not_written_over() {
    let repo = Repo::new();
    repo.git(&["switch", "-q", "plain"]);
    repo.write("secret.txt", "theirs");
    repo.git(&["add", "-f", "secret.txt"]);
    repo.git(&["commit", "-q", "-m", "it was added"]);
    repo.git(&["switch", "-q", "main"]);
    repo.write("secret.txt", "mine");
    assert_eq!(repo.go(to("plain")), Err("changesInTheWay"));
    assert_eq!((&*repo.on(), &*repo.read("secret.txt")), ("main", "mine"));
}

#[test]
fn a_repository_inside_is_not_lost() {
    let repo = Repo::new();
    repo.git(&["switch", "-q", "plain"]);
    repo.write("inner", "a file there");
    repo.save("a file where the other has a folder");
    repo.git(&["switch", "-q", "main"]);
    let inner = repo.at().join("inner");
    fs::create_dir_all(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    fs::write(inner.join("work.txt"), "hours").unwrap();
    assert!(repo.go(to("plain")).is_err());
    assert_eq!(repo.on(), "main");
    assert_eq!(repo.read("inner/work.txt"), "hours");
}

#[test]
fn commits_on_no_branch_are_not_left_behind() {
    let repo = Repo::new();
    repo.git(&["switch", "-q", "--detach"]);
    // Nothing done there yet.
    assert_eq!(repo.go(to("plain")), Ok(None));
    repo.git(&["switch", "-q", "--detach"]);
    repo.write("c.txt", "c");
    repo.save("loose");
    let loose = repo.git(&["rev-parse", "HEAD"]);
    assert_eq!(repo.go(to("main")), Err("looseCommits"));
    assert_eq!(repo.git(&["rev-parse", "HEAD"]), loose);
    repo.git(&["tag", "kept"]);
    assert_eq!(repo.go(to("main")), Ok(None));
}

#[test]
fn only_a_branch_that_is_there_and_free() {
    let repo = Repo::new();
    repo.git(&["worktree", "add", "-q", "../w", "plain"]);
    for (name, why) in [
        ("plain", "branchElsewhere"),
        ("gone", "branchGone"),
        ("--detach", "branchGone"),
        ("-c", "branchGone"),
        ("HEAD~0", "branchGone"),
        ("../w", "branchGone"),
    ] {
        assert_eq!(repo.go(to(name)), Err(why), "{name}");
    }
    assert_eq!(repo.on(), "main");
}

#[test]
fn nobody_changes_it_under_another() {
    let repo = Repo::new();
    let desk = Desk::default();
    let (at, inside) = (repo.at(), repo.at().join("sub"));
    let turn = desk.wait(&at);
    let seat = desk.sit("busy", &[&inside], &turn);
    let busy = |id| go(&desk, id, &at, &to("other"), &turn).map_err(|(code, _)| code);
    assert_eq!(busy("x"), Err("branchBusy"));
    // A copy doesn't get in its way.
    let made = go(&desk, "x", &at, &apart(Some("other")), &turn).unwrap();
    assert!(!desk.is_taken(&made.unwrap().1, "x"));
    drop(seat);
    assert_eq!(busy("x"), Ok(None));
}

#[test]
fn what_a_repository_brings_is_not_run() {
    let repo = Repo::new();
    for hook in ["post-checkout", "reference-transaction"] {
        repo.write(
            &format!(".git/hooks/{hook}"),
            "#!/bin/sh\necho ran > \"$(git rev-parse --git-common-dir)/ran\"\n",
        );
    }
    let watch = "echo ran > .git/ran";
    repo.git(&["config", "core.fsmonitor", watch]);
    assert_eq!(repo.go(to("other")), Ok(None));
    let copy = repo.copy();
    assert_eq!(left(&copy, false).unwrap().stays, None);
    remove(&copy, false).unwrap();
    assert!(!repo.at().join(".git/ran").exists());
    // They do run for anybody else.
    git(&repo.at(), &["switch", "-q", "plain"]);
    assert!(repo.at().join(".git/ran").exists());
}

#[test]
fn a_copy_is_apart_and_begins_where_it_is_told() {
    let repo = Repo::new();
    repo.write("a.txt", "mine, not committed");
    let (copy, work) = repo.go(apart(Some("other"))).unwrap().unwrap();
    assert_eq!(work, copy.folder);
    assert_eq!(copy.of, repo.at());
    assert!(copy.branch.starts_with("len/"));
    assert_eq!(branch::of(&work).as_deref(), Some(&*copy.branch));
    assert_eq!(fs::read_to_string(work.join("a.txt")).unwrap(), "two");
    // The person's folder is as it was, and the copy isn't one of its changes.
    assert_eq!(repo.on(), "main");
    assert_eq!(repo.git(&["status", "--porcelain"]), "M a.txt");
    assert!(!repo.git(&["ls-files"]).contains(".len"));
    // Another one, also of a branch that is open somewhere.
    let (second, _) = repo.go(apart(Some(&copy.branch))).unwrap().unwrap();
    assert_ne!(second.folder, copy.folder);
    let notes = repo.read(".git/info/exclude");
    assert_eq!(notes.matches("/.len/worktrees/").count(), 1);
}

#[test]
fn a_copy_of_a_worktree_is_kept_with_the_repository() {
    let repo = Repo::new();
    repo.git(&["worktree", "add", "-q", "../w", "plain"]);
    let made = repo.go_from(&repo.0.join("w"), apart(None));
    let (copy, _) = made.unwrap().unwrap();
    let all = repo.at().join(".len").join("worktrees");
    let real = |p: &Path| fs::canonicalize(p).unwrap();
    assert_eq!(real(copy.folder.parent().unwrap()), real(&all));
}

#[test]
fn it_works_in_the_same_part_of_the_repository() {
    let repo = Repo::new();
    let (copy, work) = repo
        .go_from(&repo.at().join("sub"), apart(None))
        .unwrap()
        .unwrap();
    assert_eq!(work, copy.folder.join("sub"));
    repo.git(&["switch", "-q", "plain"]);
    repo.git(&["rm", "-q", "-r", "sub"]);
    repo.save("no sub");
    repo.git(&["switch", "-q", "main"]);
    for place in [to("plain"), apart(Some("plain"))] {
        let went = repo.go_from(&repo.at().join("sub"), place);
        assert_eq!(went, Err("folderNotThere"));
    }
    assert_eq!(repo.on(), "main");
    let branches = repo.git(&["branch", "--list", "len/*"]);
    assert_eq!(branches.lines().count(), 1, "{branches}");
}

#[test]
fn copies_are_not_written_behind_a_link() {
    let repo = Repo::new();
    let away = repo.0.join("away");
    fs::create_dir_all(&away).unwrap();
    link(&repo.at().join(".len"), &away);
    assert_eq!(repo.go(apart(None)), Err("copiesElsewhere"));
    assert_eq!(fs::read_dir(&away).unwrap().count(), 0);
}

#[test]
fn a_copy_that_fails_leaves_nothing() {
    let repo = Repo::new();
    // Then no `len/…` can be made.
    repo.git(&["branch", "len"]);
    assert_eq!(repo.go(apart(None)), Err("notCopied"));
    let all = repo.at().join(".len").join("worktrees");
    assert_eq!(fs::read_dir(all).unwrap().count(), 0);
    assert_eq!(repo.git(&["worktree", "list"]).lines().count(), 1);
}

#[test]
fn brings_only_what_is_ignored_and_asked_for() {
    let repo = Repo::new();
    repo.write(
        ".worktreeinclude",
        "secret.txt\nnotes.txt\nbig/keep.txt\nlinked/\n",
    );
    repo.save("what copies need");
    repo.write("secret.txt", "key");
    // Not ignored: it is a change of theirs.
    repo.write("notes.txt", "draft");
    repo.write("big/keep.txt", "k");
    repo.write("big/rest.txt", "r");
    let away = repo.0.join("away");
    fs::create_dir_all(&away).unwrap();
    fs::write(away.join("private.txt"), "p").unwrap();
    link(&repo.at().join("linked"), &away);
    fs::write(repo.at().join(".git/info/exclude"), "linked").unwrap();
    let copy = repo.copy();
    let has = |name: &str| copy.folder.join(name).exists();
    assert!(has("secret.txt") && has("big/keep.txt"));
    assert!(!has("notes.txt") && !has("big/rest.txt"));
    assert!(!has("linked"));
}

#[test]
fn deleting_a_copy_says_what_goes_and_keeps_its_branch() {
    let repo = Repo::new();
    let copy = repo.copy();
    let away = repo.0.join("away");
    fs::create_dir_all(&away).unwrap();
    fs::write(away.join("theirs.txt"), "t").unwrap();
    fs::write(copy.folder.join("done.txt"), "d").unwrap();
    assert_eq!(left(&copy, false).unwrap().stays, Some("changes"));
    assert_eq!(remove(&copy, false), Err("copyStays"));
    git(&copy.folder, &["add", "-A"]);
    git(&copy.folder, &["commit", "-q", "-m", "done"]);
    assert_eq!(left(&copy, true).unwrap().stays, Some("used"));
    assert_eq!(remove(&copy, true), Err("copyStays"));
    fs::write(copy.folder.join("secret.txt"), "key").unwrap();
    fs::create_dir_all(copy.folder.join("big")).unwrap();
    link(&copy.folder.join("big").join("shared"), &away);
    let said = left(&copy, false).unwrap();
    assert_eq!((said.stays, said.all), (None, 2), "{said:?}");
    assert!(said.ignored.contains(&"secret.txt".to_owned()));
    assert_eq!(said.branch, copy.branch);
    remove(&copy, false).unwrap();
    assert!(!copy.folder.exists());
    assert_eq!(repo.git(&["worktree", "list"]).lines().count(), 1);
    assert!(repo
        .git(&["branch", "--list", "len/*"])
        .contains(&copy.branch));
    // What a link inside led to is somebody else's.
    assert!(away.join("theirs.txt").exists());
    assert_eq!(left(&copy, false), None);
    assert_eq!(remove(&copy, false), Ok(()));
}

#[test]
fn a_copy_with_loose_commits_or_locked_stays() {
    let repo = Repo::new();
    let copy = repo.copy();
    repo.git(&["worktree", "lock", copy.folder.to_str().unwrap()]);
    assert_eq!(left(&copy, false).unwrap().stays, Some("locked"));
    repo.git(&["worktree", "unlock", copy.folder.to_str().unwrap()]);
    git(&copy.folder, &["switch", "-q", "--detach"]);
    git(&copy.folder, &["commit", "-q", "--allow-empty", "-m", "x"]);
    assert_eq!(left(&copy, false).unwrap().stays, Some("changes"));
}

#[test]
fn only_a_copy_of_ours_is_deleted() {
    let repo = Repo::new();
    let mut copy = repo.copy();
    let made = copy.folder.clone();
    for other in [repo.at(), repo.at().join("sub"), made.join("sub")] {
        copy.folder = other.clone();
        assert_eq!(remove(&copy, false), Err("copyStays"), "{other:?}");
        undo(&copy);
        assert!(other.join("b.txt").exists() || other.join("a.txt").exists());
    }
}

#[cfg(windows)]
#[test]
fn one_that_is_open_is_not_half_deleted() {
    let repo = Repo::new();
    let copy = repo.copy();
    let mut held = Command::new("ping");
    let held = held.args(["-n", "30", "127.0.0.1"]);
    let held = held.stdout(std::process::Stdio::null());
    let mut held = held.current_dir(copy.folder.join("sub")).spawn().unwrap();
    assert_eq!(remove(&copy, false), Err("copyOpen"));
    assert!(copy.folder.join("a.txt").exists());
    held.kill().unwrap();
    held.wait().unwrap();
    assert_eq!(remove(&copy, false), Ok(()));
}

// With an agent.

fn ready() -> Ready {
    Ready {
        cant: None,
        program: None,
        args: vec![],
        account: "me".into(),
        way: None,
        env: vec![],
    }
}
fn agent(desk: &Arc<Desk>, repo: &Repo, name: &str, check: Check) -> Runs {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let launch = Launch {
        program: "node".into(),
        args: vec![here.join("tests/fake-agent.mjs").into()],
        cwd: here,
        dialect: Dialect::Claude,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        check,
    };
    let history = History::new(repo.0.join(name));
    let grace = Duration::from_millis(400);
    Runs::beside(
        desk.clone(),
        launch,
        grace,
        history,
        Arc::new(Accounts::none()),
    )
}
/// How it ended, and all it said. `at`: what happens at the first words.
fn send(runs: &Runs, id: &str, text: &str, place: Place, at: impl FnOnce()) -> (String, String) {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let key = Key {
        thread_id: id.into(),
        run_id: NEXT.fetch_add(1, Ordering::Relaxed).to_string(),
        project_id: "local".into(),
    };
    let message = Message {
        text: text.into(),
        place,
        ..Message::default()
    };
    let (tx, rx) = channel();
    runs.start("main", key.clone(), message, move |u| {
        let _ = tx.send(u.event);
    })
    .unwrap();
    let (mut said, mut at) = (String::new(), Some(at));
    loop {
        match rx.recv_timeout(Duration::from_secs(20)).unwrap() {
            Event::Delta { text } => {
                said.push_str(&text);
                if let Some(at) = at.take() {
                    at();
                    runs.cancel("main", &key);
                }
            }
            Event::End { reason, code, .. } => return (code.unwrap_or(reason).into(), said),
            _ => {}
        }
    }
}

#[test]
fn the_first_message_goes_there_and_the_next_ones_stay() {
    let (repo, desk) = (Repo::new(), Arc::default());
    let runs = agent(&desk, &repo, "one", Box::new(|_, _| Ok(ready())));
    runs.move_to("a", repo.at());
    assert!(runs.folders("a").choosable);
    // Seen from another agent, while this one works.
    let other = agent(&desk, &repo, "two", Box::new(|_, _| Ok(ready())));
    other.move_to("b", repo.at());
    send(&runs, "a", "hang", to("other"), || {
        assert_eq!(repo.on(), "other");
        assert!(other.folders("b").shared);
        let (why, _) = send(&other, "b", "hello", to("main"), || {});
        assert_eq!(why, "branchBusy");
        assert!(!other.folders("b").begun, "nothing was sent");
    });
    let now = runs.folders("a");
    assert!(now.begun && !now.choosable && now.copy.is_none());
    assert_eq!(now.branch.as_deref(), Some("other"));
    // Once begun nothing moves it.
    send(&runs, "a", "hang", to("main"), || {});
    assert_eq!(repo.on(), "other");
}

#[test]
fn a_chat_in_a_copy_and_what_is_left_of_it() {
    let (repo, desk) = (Repo::new(), Arc::default());
    let runs = agent(&desk, &repo, "one", Box::new(|_, _| Ok(ready())));
    runs.move_to("a", repo.at());
    let (_, said) = send(&runs, "a", "place", apart(None), || {});
    let now = runs.folders("a");
    assert_eq!(now.copy, Some(repo.at()));
    assert_ne!(now.folder, repo.at());
    assert!(now.branch.unwrap().starts_with("len/"));
    let name = now.folder.file_name().unwrap().to_str().unwrap().to_owned();
    assert!(said.contains(&name), "{said}");
    // As it is when the app opens again.
    let again = agent(&desk, &repo, "one", Box::new(|_, _| Ok(ready())));
    assert_eq!(again.folders("a").folder, now.folder);
    // The list says the person's folder, not the copy.
    assert_eq!(runs.list()[0].folder, Some(repo.at()));
    assert_eq!(original(&now.folder.join("site")), repo.at().join("site"));
    assert_eq!(original(&repo.at()), repo.at());
    // One that goes on from it works there too.
    let other = agent(&desk, &repo, "two", Box::new(|_, _| Ok(ready())));
    other.go_on("b", &runs, "claude", "a").unwrap();
    let theirs = other.folders("b");
    assert_eq!((&theirs.folder, theirs.choosable), (&now.folder, false));
    // And can close it.
    let copy = runs.copy_with(&theirs.folder).unwrap();
    assert_eq!(copy.from.as_deref(), Some("main"));
    assert_eq!(other.closing("b", &copy).state, "nothing");
    assert_eq!(runs.copy_with(&repo.at()), None);
    let used = |f: &Path| other.uses(f, "a") || runs.uses(f, "a");
    assert_eq!(runs.copy_of("a", used).unwrap().stays, Some("used"));
    assert_eq!(runs.remove_copy("a", used), Err("copyStays"));
    other.leave("b");
    assert_eq!(runs.copy_of("a", used).unwrap().stays, None);
    // Its agent is there with its folder open.
    assert_eq!(runs.remove_copy("a", used), Ok(()));
    assert!(!now.folder.exists());
    assert_eq!(repo.on(), "main");
    // It says so, and isn't answered from anywhere else.
    assert_eq!(runs.closing("a", &copy).state, "gone");
    let (end, said) = send(&runs, "a", "place", Place::default(), || {});
    assert_eq!((&*end, &*said), ("copyGone", ""));
}

#[test]
fn nothing_is_left_when_it_cannot_begin() {
    let repo = Repo::new();
    let calls = AtomicU32::new(0);
    // That branch brings another account.
    let check: Check = Box::new(move |_, _| match calls.fetch_add(1, Ordering::SeqCst) {
        0 => Ok(ready()),
        _ => Err("signedOut"),
    });
    let runs = agent(&Arc::default(), &repo, "one", check);
    runs.move_to("a", repo.at());
    let (why, _) = send(&runs, "a", "hello", apart(None), || {});
    assert_eq!(why, "signedOut");
    let now = runs.folders("a");
    assert!(!now.begun && now.copy.is_none() && now.folder == repo.at());
    assert_eq!(repo.git(&["worktree", "list"]).lines().count(), 1);
    assert!(repo.git(&["branch", "--list", "len/*"]).is_empty());
}

#[test]
fn a_review_stays_where_the_other_works() {
    let (repo, desk) = (Repo::new(), Arc::default());
    let runs = agent(&desk, &repo, "one", Box::new(|_, _| Ok(ready())));
    runs.move_to("a", repo.at());
    send(&runs, "a", "hello", Place::default(), || {});
    let other = agent(&desk, &repo, "two", Box::new(|_, _| Ok(ready())));
    let review = Review {
        of: "claude".into(),
        id: "a".into(),
        title: "Review".into(),
    };
    other.begin_review("b", &runs, review).unwrap();
    assert!(!other.folders("b").choosable);
    let (why, _) = send(&other, "b", "hello", to("other"), || {});
    assert_eq!((&*why, &*repo.on()), ("notChosen", "main"));
}

#[test]
fn two_at_once_in_the_same_folder_take_turns() {
    let (repo, desk) = (Repo::new(), Arc::<Desk>::default());
    let at = repo.at();
    let turn = desk.wait(&at);
    let done = Arc::new(AtomicBool::new(false));
    let (theirs, over, inside) = (desk.clone(), done.clone(), at.join("sub"));
    let waits = std::thread::spawn(move || {
        let _turn = theirs.wait(&inside);
        assert!(over.load(Ordering::SeqCst));
    });
    // Elsewhere nobody waits.
    drop(desk.wait(&repo.0));
    std::thread::sleep(Duration::from_millis(100));
    done.store(true, Ordering::SeqCst);
    drop(turn);
    waits.join().unwrap();
}

#[test]
fn conversations_from_before_read_the_same() {
    let old: Folders = serde_json::from_str(r#"{"cwd":"C:\\x","more":[]}"#).unwrap();
    assert_eq!(old.copy, None);
    let said = serde_json::to_string(&old).unwrap();
    assert_eq!(said, r#"{"cwd":"C:\\x","more":[]}"#);
    assert_eq!(Origin::default().review, None);
}

#[test]
fn the_agents_in_a_copy_leave_it_before_it_goes() {
    let (repo, desk) = (Repo::new(), Arc::default());
    let runs = agent(&desk, &repo, "one", Box::new(|_, _| Ok(ready())));
    runs.move_to("a", repo.at());
    send(&runs, "a", "place", apart(None), || {});
    let folder = runs.folders("a").folder;
    let places = runs.places();
    assert_eq!((&*places[0].0, places[0].1.uses(&folder)), ("a", true));
    let old = desk.shelf.list(&desk, &[]).remove(0);
    let which = (&*old.id, &*old.seen, false);
    let done = desk.shelf.clear(&desk, &[], which, |f| runs.let_go(f));
    assert_eq!(done, Ok(()));
    assert!(!folder.exists());
    let (end, _) = send(&runs, "a", "place", Place::default(), || {});
    assert_eq!(end, "copyGone");
}
