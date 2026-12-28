//! What the box offers with `/` and `@`: an agent's own commands, and the files of where a conversation works.

use len_desktop::{
    acp::{Launch, Ready},
    commands_of::{is_account, is_unseen, read},
    dialect::Dialect,
    history::History,
    mentions::{blocks, list},
    runs::{Event, Key, Message, Runs},
};
use serde_json::json;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::channel,
    },
    time::{Duration, Instant},
};

/// A place of its own for each test, gone with it.
struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-menus-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Place(dir)
    }
    fn at(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn write(&self, names: &[&str]) {
        for name in names {
            let file = self.at(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, name).unwrap();
        }
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn git(at: &Path, args: &[&str]) {
    let who = ["-c", "user.name=T", "-c", "user.email=t@example.com"];
    let mut git = Command::new("git");
    let done = git.arg("-C").arg(at).args(who).args(args).output().unwrap();
    assert!(done.status.success(), "{args:?}: {done:?}");
}
#[cfg(windows)]
fn link(at: &Path, to: &Path) {
    let (at, to) = (at.to_str().unwrap(), to.to_str().unwrap());
    let (at, to) = (at.replace('/', "\\"), to.replace('/', "\\"));
    let mut cmd = Command::new("cmd");
    let done = cmd.args(["/c", "mklink", "/J", &at, &to]).output().unwrap();
    assert!(done.status.success(), "{done:?}");
}
#[cfg(not(windows))]
fn link(at: &Path, to: &Path) {
    std::os::unix::fs::symlink(to, at).unwrap();
}

const SECRET: [&str; 4] = [".env.local", "keys/server.pem", "id_rsa", ".npmrc"];

#[test]
fn says_what_git_knows_and_what_is_new() {
    let place = Place::new();
    place.write(&[
        "repo/a.txt",
        "repo/src/mi carpeta/ñandú.ts",
        "repo/gone.txt",
    ]);
    place.write(&["repo/node_modules/x/index.js", "out/hidden.txt"]);
    place.write(&SECRET.map(|n| format!("repo/{n}")).each_ref().map(|n| &**n));
    let repo = place.at("repo");
    fs::write(repo.join(".gitignore"), "big/\n").unwrap();
    git(&repo, &["init", "-q"]);
    git(&repo, &["add", "-A", "-f"]);
    git(&repo, &["commit", "-q", "-m", "x"]);
    place.write(&["repo/new.txt", "repo/big/log.txt"]);
    fs::remove_file(repo.join("gone.txt")).unwrap();
    link(&repo.join("way"), &place.at("out"));
    let all = list(Some(&repo), &[]);
    let known = [
        ".gitignore",
        "a.txt",
        "new.txt",
        "src/",
        "src/mi carpeta/",
        "src/mi carpeta/ñandú.ts",
    ];
    assert_eq!(all, known);
    // From a folder of it, only what is in it.
    let part = list(Some(&repo.join("src")), &[]);
    assert_eq!(part, ["mi carpeta/", "mi carpeta/ñandú.ts"]);
    // One that its repository ignores is looked at by itself.
    assert_eq!(list(Some(&repo.join("big")), &[]), ["log.txt"]);
}

#[test]
fn without_git_it_looks_by_itself() {
    let place = Place::new();
    place.write(&[
        "w/a.txt",
        "w/b/c.txt",
        "w/node_modules/x.js",
        "out/hidden.txt",
    ]);
    place.write(&[
        "w/1/2/3/4/5/6/7/8/deep.txt",
        "w/1/2/3/4/5/6/7/8/9/deeper.txt",
    ]);
    place.write(&SECRET.map(|n| format!("w/{n}")).each_ref().map(|n| &**n));
    link(&place.at("w/way"), &place.at("out"));
    let all = list(Some(&place.at("w")), &[]);
    let files: Vec<_> = all.iter().filter(|n| !n.ends_with('/')).collect();
    assert_eq!(files, ["a.txt", "b/c.txt", "1/2/3/4/5/6/7/8/deep.txt"]);
    assert!(all.contains(&"b/".to_owned()));
    assert!(!all
        .iter()
        .any(|n| n.starts_with("way") || n.starts_with("keys")));
}

#[test]
fn an_added_folder_goes_by_its_name() {
    let place = Place::new();
    place.write(&[
        "w/a.txt",
        "w/docs/in.txt",
        "x/docs/out.txt",
        "y/docs/far.txt",
    ]);
    let (w, more) = (place.at("w"), [place.at("x/docs"), place.at("y/docs")]);
    let all = list(Some(&w), &more);
    for name in [
        "docs/in.txt",
        "docs (2)/",
        "docs (2)/out.txt",
        "docs (3)/far.txt",
    ] {
        assert!(all.contains(&name.to_owned()), "{name}: {all:?}");
    }
    let said = ["docs/in.txt", "docs (3)/far.txt", "docs (2)/"].map(str::to_owned);
    let sent = blocks(&said, Some(&w), &more);
    let ends = ["/w/docs/in.txt", "/y/docs/far.txt", "/x/docs"];
    assert_eq!(sent.len(), 3);
    for (block, end) in sent.iter().zip(ends) {
        assert_eq!(block["type"], "resource_link");
        let uri = block["uri"].as_str().unwrap();
        assert!(uri.starts_with("file:///") && uri.ends_with(end), "{uri}");
    }
    // Without a folder of its own there is nothing but the added ones.
    assert!(list(None, &[]).is_empty());
    assert_eq!(list(None, &more[..1]), ["docs/", "docs/out.txt"]);
}

#[test]
fn only_what_is_offered_goes() {
    let place = Place::new();
    place.write(&["w/a.txt", "w/.env", "out/hidden.txt"]);
    link(&place.at("w/way"), &place.at("out"));
    let w = place.at("w");
    let whole = place.at("out/hidden.txt").to_string_lossy().into_owned();
    let said = [
        "../out/hidden.txt",
        ".env",
        "way/hidden.txt",
        "no.txt",
        "",
        &whole,
        "./a.txt",
    ];
    assert!(blocks(&said.map(str::to_owned), Some(&w), &[]).is_empty());
    assert_eq!(blocks(&["a.txt".into()], Some(&w), &[]).len(), 1);
}

struct Test(Runs, #[allow(dead_code)] Place);
fn agent(dialect: Dialect, told: &str) -> Test {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let (place, told) = (Place::new(), told.to_owned());
    let launch = Launch {
        program: "node".into(),
        args: vec![here.join("tests/fake-agent.mjs").into()],
        cwd: place.0.clone(),
        dialect,
        lets: None,
        clears: None,
        serves: None,
        calls: None,
        check: Box::new(move |_, _| {
            Ok(Ready {
                cant: None,
                program: None,
                args: vec![],
                account: "me".into(),
                way: None,
                env: vec![("FAKE_COMMANDS".into(), told.clone().into())],
            })
        }),
    };
    let history = History::new(place.at("kept"));
    Test(
        Runs::new(launch, Duration::from_millis(400), history),
        place,
    )
}
fn key(run: &str) -> Key {
    Key {
        thread_id: "a".into(),
        run_id: run.into(),
        project_id: "local".into(),
    }
}
fn send(runs: &Runs, run: &str, message: Message) -> Result<String, &'static str> {
    let (tx, rx) = channel();
    runs.start("main", key(run), message, move |u| {
        let _ = tx.send(u);
    })?;
    let mut said = String::new();
    loop {
        match rx.recv_timeout(Duration::from_secs(20)).unwrap().event {
            Event::Delta { text } => said += &text,
            Event::End { .. } => return Ok(said),
            _ => {}
        }
    }
}
fn names(runs: &Runs) -> Vec<String> {
    let given = runs.commands("a").unwrap();
    given.into_iter().map(|g| g.name).collect()
}

#[test]
fn before_the_first_message_an_agent_is_opened_only_to_be_asked() {
    for told in ["after", "early"] {
        let Test(runs, _place) = agent(Dialect::Claude, told);
        let given = runs.commands("a").unwrap();
        let all: Vec<_> = given
            .iter()
            .map(|g| (&*g.name, g.insert.as_deref()))
            .collect();
        let known = [
            ("place", None),
            ("compact", None),
            ("super:do_It", None),
            ("skill", Some("$skill")),
            ("rename", Some("$rename")),
        ];
        assert_eq!(all, known);
        assert_eq!(given[1].description, "Makes it short");
        let about = &given[0].description;
        for part in [
            "\"servers\":0",
            "\"persistSession\":false",
            "\"disableAllHooks\":true",
        ] {
            assert!(about.contains(part), "{about}");
        }
        assert!(!runs.history().has("a"));
        // Known now: nobody is opened again.
        let start = Instant::now();
        assert_eq!(names(&runs).len(), 5);
        assert!(start.elapsed() < Duration::from_millis(50));
    }
}

#[test]
fn an_agent_at_work_says_what_it_has_now() {
    let Test(runs, _place) = agent(Dialect::Codex, "after");
    assert_eq!(names(&runs).len(), 5);
    let text = "commands".into();
    let message = Message {
        text,
        ..Message::default()
    };
    send(&runs, "1", message).unwrap();
    assert_eq!(names(&runs), ["new"]);
}

#[test]
fn one_that_gives_none_has_no_menu() {
    for told in ["", "helper"] {
        let Test(runs, _place) = agent(Dialect::Gemini, told);
        assert_eq!(runs.commands("a").unwrap_err(), "noCommands");
    }
}

#[test]
fn the_account_is_not_changed_with_a_command() {
    let Test(runs, _place) = agent(Dialect::Codex, "");
    for text in ["/logout", " /Login now", "/login"] {
        let message = Message {
            text: text.into(),
            ..Message::default()
        };
        assert_eq!(send(&runs, "1", message).unwrap_err(), "accountCommand");
    }
    assert!(!runs.history().has("a"));
    for text in ["/logs", "say /logout", "logout", "/login-page"] {
        assert!(!is_account(text), "{text}");
    }
}

#[test]
fn one_that_goes_on_unseen_is_not_sent() {
    let update = json!({"sessionUpdate": "available_commands_update",
        "availableCommands": [{"name": "goal"}, {"name": "init"}, {"name": "browser"}]});
    let names = |dialect| {
        let given = read(dialect, &update).unwrap();
        given.into_iter().map(|g| g.name).collect::<Vec<_>>()
    };
    assert_eq!(names(Dialect::OpenCode), ["browser"]);
    assert_eq!(names(Dialect::Claude), ["goal", "init", "browser"]);
    let Test(runs, _place) = agent(Dialect::OpenCode, "");
    let message = Message {
        text: "/goal all of it".into(),
        ..Message::default()
    };
    assert_eq!(send(&runs, "1", message).unwrap_err(), "unseenCommand");
    assert!(!runs.history().has("a"));
    assert!(!is_unseen(Dialect::OpenCode, "my /goal"));
    assert!(!is_unseen(Dialect::Claude, "/goal all of it"));
}

#[test]
fn what_the_text_points_at_goes_with_it() {
    let Test(runs, place) = agent(Dialect::Claude, "");
    let work = Place::new();
    work.write(&["src/a b.ts"]);
    assert!(runs.mentionable("a").is_empty());
    runs.move_to("a", work.0.clone());
    assert_eq!(runs.mentionable("a"), ["src/", "src/a b.ts"]);
    let message = Message {
        text: "prompt".into(),
        mentions: vec!["src/a b.ts".into(), "gone.ts".into()],
        ..Message::default()
    };
    let said = send(&runs, "1", message).unwrap();
    let sent: serde_json::Value = serde_json::from_str(&said).unwrap();
    assert_eq!(sent[0]["text"], "prompt");
    assert_eq!(sent.as_array().unwrap().len(), 2, "{sent}");
    assert_eq!(sent[1]["type"], "resource_link");
    assert_eq!(sent[1]["name"], "src/a b.ts");
    assert!(sent[1]["uri"].as_str().unwrap().ends_with("/src/a b.ts"));
    drop(place);
}
