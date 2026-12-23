use len_desktop::{
    accounts::Accounts,
    billing::Billing,
    claude::Parts,
    codex::{self, Codex},
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
};

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-codex-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Place(dir)
    }
    /// An empty folder for an account.
    fn home(&self, name: &str) -> PathBuf {
        let home = self.0.join(name);
        fs::create_dir(&home).unwrap();
        home
    }
    /// One that is ready and with somebody in it.
    fn of(&self, name: &str) -> PathBuf {
        let home = self.home(name);
        sign_in(&home, "chatgpt", name);
        fs::write(home.join("config.toml"), "[windows]\nsandbox = \"mxc\"\n").unwrap();
        home
    }
    fn codex(&self) -> Codex {
        let fake = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fake-codex.mjs");
        Codex::of(self.0.clone(), "node".into(), vec![fake.into()])
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn sign_in(home: &Path, kind: &str, name: &str) {
    let who = format!(r#"{{"type":"{kind}","email":"{name}@example.com"}}"#);
    fs::write(home.join("auth.json"), who).unwrap();
}
fn asked(home: &Path) -> usize {
    fs::read(home.join("asked")).map_or(0, |b| b.len())
}

#[test]
fn each_account_is_asked_in_its_folder() {
    let place = Place::new();
    let (a, b) = (place.of("a"), place.of("b"));
    let codex = place.codex();
    let who = |home: Option<&Path>| codex.known(home).unwrap().1.account;
    let (usual, one, two) = std::thread::scope(|s| {
        let usual = s.spawn(|| who(None));
        let one = s.spawn(|| who(Some(&a)));
        let two = s.spawn(|| who(Some(&b)));
        (usual.join(), one.join(), two.join())
    });
    let (usual, one, two) = (usual.unwrap(), one.unwrap(), two.unwrap());
    assert!(usual != one && one != two && two != usual);
    assert_eq!(who(Some(&a)), one);
    assert_eq!(codex.whose(&b), Ok(two));
    let plan = |home: Option<&Path>| codex.limits(home).unwrap().plan.unwrap();
    assert_eq!(plan(Some(&b)), "b@example.com");
    assert_eq!(plan(None), "usual@example.com");
}

#[test]
fn one_that_changes_isnt_asked_of_the_others() {
    let place = Place::new();
    let (a, b) = (place.of("a"), place.of("b"));
    let codex = place.codex();
    for _ in 0..2 {
        codex.known(Some(&a)).unwrap();
        codex.known(Some(&b)).unwrap();
    }
    assert_eq!((asked(&a), asked(&b)), (1, 1));
    std::thread::sleep(std::time::Duration::from_millis(30));
    sign_in(&a, "chatgpt", "another");
    let now = codex.known(Some(&a)).unwrap().1.account;
    codex.known(Some(&b)).unwrap();
    assert_eq!((asked(&a), asked(&b)), (2, 1));
    assert_eq!(codex.whose(&a), Ok(now));
}

#[test]
fn a_new_folder_is_isolated_before_anybody_signs_in() {
    let place = Place::new();
    let codex = place.codex();
    let config = |home: &Path| fs::read_to_string(home.join("config.toml")).unwrap();
    let best = place.home("best");
    codex.prepare(&best).unwrap();
    assert_eq!(
        config(&best),
        "cli_auth_credentials_store = \"file\"\nmcp_oauth_credentials_store = \"file\"\n\n[windows]\nsandbox = \"mxc\"\n"
    );
    // One that can't, and an older one that doesn't even know it.
    for why in ["cant", "unknown"] {
        let home = place.home(why);
        fs::write(home.join(why), "mxc").unwrap();
        codex.prepare(&home).unwrap();
        assert!(config(&home).contains("sandbox = \"unelevated\""), "{why}");
    }
    let none = place.home("none");
    fs::write(none.join("cant"), "mxc unelevated").unwrap();
    assert_eq!(codex.prepare(&none), Err("noSandbox"));
}

#[test]
fn without_isolation_nothing_begins() {
    let place = Place::new();
    let home = place.of("a");
    let parts = Parts {
        node: "node".into(),
        adapter: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fake-agent.mjs"),
        cwd: place.0.clone(),
    };
    let billing = Arc::new(Billing::new(place.0.join("billing.json")));
    let launch = codex::launch(parts, Arc::new(place.codex()), billing);
    let check = || (launch.check)(&place.0, Some(&home)).unwrap();
    fs::write(home.join("status"), "notConfigured").unwrap();
    // Whose it is is told all the same: what it said can be read.
    let held = check();
    assert!(held.cant == Some("noSandbox") && held.account.len() == 32);
    // Not remembered: whoever sets it up may do it without touching what is looked at.
    fs::write(home.join("status"), "updateRequired").unwrap();
    assert_eq!(check().cant, None);
    let env = check().env;
    assert!(env.contains(&("CODEX_HOME".into(), home.clone().into())));
    // One that is too old to say it isn't trusted.
    let old = place.of("old");
    fs::write(old.join("old"), "yes").unwrap();
    let old = (launch.check)(&place.0, Some(&old)).unwrap();
    assert_eq!(old.cant, Some("noSandbox"));
    let usual = (launch.check)(&place.0, None).unwrap().env;
    assert!(!usual.iter().any(|(name, _)| name == "CODEX_HOME"));
}

#[test]
fn only_a_chatgpt_account_can_be_added() {
    let place = Place::new();
    let home = place.of("a");
    let codex = place.codex();
    sign_in(&home, "apiKey", "a");
    assert_eq!(codex.whose(&home), Err("apiAccount"));
    fs::remove_file(home.join("auth.json")).unwrap();
    assert_eq!(codex.whose(&home), Err("signedOut"));
}

#[test]
fn signing_out_is_codexs_to_do() {
    let place = Place::new();
    let home = place.of("a");
    let codex = place.codex();
    fs::write(home.join("stuck"), "").unwrap();
    assert_eq!(codex.sign_out(&home), Err("signOutFailed"));
    fs::remove_file(home.join("stuck")).unwrap();
    assert_eq!(codex.sign_out(&home), Ok(()));
    assert_eq!(codex.whose(&home), Err("signedOut"));
}

#[test]
fn one_that_loses_its_isolation_gets_it_again() {
    let place = Place::new();
    let codex = place.codex();
    let home = place.of("a");
    let config = home.join("config.toml");
    let codexs =
        "model = \"x\"\n\n[windows]\n# kept\nsandbox = \"mxc\"\n\n[mcp_servers.one]\nurl = \"y\"\n";
    // One that still runs without it, and another Codex that doesn't run with what is written there.
    for why in ["cant", "unknown"] {
        fs::write(&config, codexs).unwrap();
        fs::write(home.join(why), "mxc").unwrap();
        assert!(codex.whose(&home).is_ok(), "{why}");
        let now = fs::read_to_string(&config).unwrap();
        assert_eq!(now, codexs.replace("mxc", "unelevated"), "{why}");
        fs::remove_file(home.join(why)).unwrap();
    }
    // Nor does it get in the way of signing out.
    fs::write(&config, codexs).unwrap();
    fs::write(home.join("unknown"), "mxc").unwrap();
    assert_eq!(codex.sign_out(&home), Ok(()));
    assert!(!home.join("auth.json").exists());
}

#[test]
fn a_folder_that_cant_be_isolated_isnt_added() {
    let place = Place::new();
    let codex = place.codex();
    let root = place.0.join("all");
    let accounts = Accounts::new(place.0.join("list.json"), root.clone());
    let refused = |own: &Path| {
        fs::write(own.join("cant"), "mxc unelevated").unwrap();
        codex.sign_in(Some(own)).map(|_| ())
    };
    let added = accounts.add("Work", refused, |_| panic!("nobody signed in"));
    assert_eq!(added, Err("noSandbox"));
    assert!(accounts.list().len() == 1 && fs::read_dir(&root).unwrap().next().is_none());
    // Nor if it is lost while the person signs in.
    let lost = |own: &Path| {
        let login = codex.sign_in(Some(own))?;
        assert_eq!(login.get_args().last(), Some("login".as_ref()));
        sign_in(own, "chatgpt", "w");
        fs::write(own.join("cant"), "mxc unelevated").unwrap();
        Ok(())
    };
    let added = accounts.add("Work", lost, |own| codex.whose(own));
    assert_eq!(added, Err("noSandbox"));
}
