use len_desktop::branch;
use std::{fs, path::PathBuf};

struct Place(PathBuf);
impl Place {
    fn new(name: &str) -> Place {
        let dir = std::env::temp_dir().join(format!("len-branch-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("repo/.git/worktrees/w")).unwrap();
        fs::create_dir_all(dir.join("repo/src/deep")).unwrap();
        fs::create_dir_all(dir.join("w")).unwrap();
        Place(dir)
    }
    fn write(&self, at: &str, said: &str) {
        fs::write(self.0.join(at), said).unwrap();
    }
    fn of(&self, at: &str) -> Option<String> {
        branch::of(&self.0.join(at))
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn says_the_branch_from_anywhere_inside() {
    let p = Place::new("inside");
    p.write("repo/.git/HEAD", "ref: refs/heads/feat/len-desktop\n");
    assert_eq!(p.of("repo").as_deref(), Some("feat/len-desktop"));
    assert_eq!(p.of("repo/src/deep").as_deref(), Some("feat/len-desktop"));
}

#[test]
fn a_worktree_has_its_own() {
    let p = Place::new("worktree");
    p.write("repo/.git/HEAD", "ref: refs/heads/master\n");
    p.write("repo/.git/worktrees/w/HEAD", "ref: refs/heads/other\n");
    let there = p.0.join("repo/.git/worktrees/w");
    p.write(
        "w/.git",
        &format!("gitdir: {}\n", there.display()).replace('\\', "/"),
    );
    assert_eq!(p.of("w").as_deref(), Some("other"));
    p.write("w/.git", "gitdir: ../repo/.git/worktrees/w\n");
    assert_eq!(p.of("w").as_deref(), Some("other"));
}

#[test]
fn with_no_branch_it_is_the_commit() {
    let p = Place::new("commit");
    p.write("repo/.git/HEAD", &format!("{}\n", "0123abcdef".repeat(4)));
    assert_eq!(p.of("repo").as_deref(), Some("0123abc"));
}

#[test]
fn what_cant_be_told_is_not_said() {
    let p = Place::new("none");
    assert_eq!(p.of("repo"), None);
    p.write("repo/.git/HEAD", "ref: refs/heads/.invalid\n");
    assert_eq!(p.of("repo"), None);
    p.write(
        "repo/.git/HEAD",
        "ñandú and something else that is not a commit at all",
    );
    assert_eq!(p.of("repo"), None);
}

#[cfg(windows)]
#[test]
fn another_computer_is_never_asked() {
    let p = Place::new("far");
    p.write("repo/.git/HEAD", "ref: refs/heads/here\n");
    let here = p.0.join("repo/.git").to_string_lossy().replace('\\', "/");
    let shared = here.replacen(':', "$", 1);
    for far in [
        format!("//localhost/{shared}"),
        format!(r"\\localhost\{shared}"),
        format!(r"/\localhost/{shared}"),
        format!(r"\\?\UNC\localhost\{shared}"),
    ] {
        p.write("w/.git", &format!("gitdir: {far}\n"));
        assert_eq!(p.of("w"), None, "{far}");
    }
}
