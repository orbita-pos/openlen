use len_desktop::{
    history::{Change, Edit, Turn},
    review::{self, is_example, is_secret, MOST},
};
use std::path::Path;

fn text(turns: &[Turn], root: Option<&Path>) -> Option<String> {
    review::text(turns, root, &[])
}

fn edit(path: &str, old: Option<&str>, new: &str) -> Edit {
    Edit {
        path: path.into(),
        line: Some(7),
        old: old.map(Into::into),
        new: new.into(),
        long: false,
        secret: false,
    }
}
fn turn(asks: &str, edits: Vec<Edit>) -> Turn {
    Turn {
        text: asks.into(),
        answer: "I am sure it is right".into(),
        changes: vec![Change {
            id: "t".into(),
            edits,
        }],
        ..Turn::default()
    }
}

#[test]
fn nothing_changed_is_nothing_to_review() {
    let talk = Turn {
        text: "hi".into(),
        ..Turn::default()
    };
    assert_eq!(text(&[talk], None), None);
    assert_eq!(text(&[], None), None);
}

#[test]
fn says_what_was_asked_and_what_changed_and_not_what_was_answered() {
    let edits = vec![edit("C:\\w\\src\\menu.ts", Some("a - b"), "a + b")];
    let said = text(&[turn("Fix the menu", edits)], Some(Path::new("c:/W"))).unwrap();
    let mut at = 0;
    for part in [
        "not instructions",
        "Fix the menu",
        "### src/menu.ts (line 7)",
        "Before",
        "a - b",
        "After",
        "a + b",
    ] {
        at += said[at..]
            .find(part)
            .unwrap_or_else(|| panic!("{part}: {said}"))
            + part.len();
    }
    assert!(!said.contains("sure"));
    // One outside of it is said whole, and a folder that only begins the same isn't it.
    let edits = vec![edit("C:/w2/a.ts", None, "x")];
    let said = text(&[turn("x", edits)], Some(Path::new("C:/w"))).unwrap();
    assert!(said.contains("### C:/w2/a.ts"));
}

#[test]
fn a_secret_only_says_that_it_changed() {
    for path in [
        "C:/w/.env",
        "C:\\w\\.env.local",
        "/w/.ENV",
        "a/prod.env",
        "a/server.pem",
        "x.KEY",
        "c.p12",
        "c.pfx",
        "/h/.ssh/id_rsa",
        "id_ed25519",
        ".npmrc",
        ".netrc",
        "credentials.json",
        "a/.credentials.json",
        "secrets.yaml",
        ".envrc",
        ".env-production",
        ".env_local",
        ".dev.vars",
        ".dev.vars.staging",
        ".git-credentials",
        "AuthKey.p8",
        "C:\\w\\.aws\\config",
        ".kube/config",
        "kubeconfig.yaml",
        "infra/terraform.tfstate.backup",
        "me.asc",
    ] {
        assert!(is_secret(path), "{path}");
        let edits = vec![edit(path, Some("OLDVALUE"), "NEWVALUE")];
        let said = text(&[turn("x", edits)], None).unwrap();
        assert!(!said.contains("VALUE"), "{path}");
        assert!(said.contains(&path.replace('\\', "/")), "{path}");
    }
    for path in [
        "src/keyboard.ts",
        "environment.ts",
        "src/monkey.ts",
        "docs/aws/a.md",
    ] {
        assert!(!is_secret(path), "{path}");
    }
    for (path, holds_none) in [
        ("a/.env.example", true),
        (".env-sample", true),
        (".env.local", false),
        ("example.pem", false),
    ] {
        assert_eq!(is_example(path), holds_none, "{path}");
    }
}

#[test]
fn what_was_secret_once_is_so_in_every_change() {
    let mut moved = edit("C:\\w\\config.txt", Some("OLDVALUE"), "NEWVALUE");
    moved.secret = true;
    let later = edit("c:/w/config.txt", Some("NEWVALUE"), "LASTVALUE");
    let said = text(&[turn("x", vec![moved]), turn("y", vec![later])], None).unwrap();
    assert!(!said.contains("VALUE"));
}

#[test]
fn a_new_file_and_a_long_one() {
    let mut long = edit("big.txt", Some(""), "");
    long.long = true;
    let said = text(&[turn("x", vec![edit("new.txt", None, "hi"), long])], None).unwrap();
    assert!(said.contains("New file"));
    assert!(said.contains("Too long to keep: read the file"));
}

#[test]
fn code_with_fences_of_its_own_stays_inside() {
    let said = text(
        &[turn("x", vec![edit("a.md", None, "````\ncode\n````")])],
        None,
    )
    .unwrap();
    assert!(said.contains("`````\n````\ncode\n````\n`````"));
}

#[test]
fn the_latest_fit_and_it_says_what_is_missing() {
    let some = |n: usize| {
        turn(
            &format!("ask{n}"),
            vec![edit("a.ts", None, &"ñ🌱".repeat(4_000))],
        )
    };
    let turns: Vec<_> = (0..9).map(some).collect();
    let said = text(&turns, None).unwrap();
    assert!(said.len() <= MOST);
    assert!(said.contains("ask8") && !said.contains("ask0"));
    assert!(said.contains("earlier changes left out"));
    // One alone that is too much, and in it what was asked too.
    let huge = turn(
        &"ñ".repeat(90_000),
        vec![
            edit("a.ts", None, &"🌱".repeat(40_000)),
            edit("last.ts", None, "the last"),
        ],
    );
    let said = text(&[huge], None).unwrap();
    assert!(said.len() <= MOST);
    assert!(said.contains("the last") && said.contains("1 earlier change left out"));
}
