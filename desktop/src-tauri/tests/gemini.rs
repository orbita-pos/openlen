use len_desktop::{
    accounts::Accounts,
    acp::Launch,
    billing::Billing,
    gemini::{self, Gemini},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
};

const NAME: &str = "len-desktop";
const TOKEN: &str = "antigravity-cli/antigravity-oauth-token-unified";

struct Place(PathBuf);
impl Place {
    fn new() -> Place {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("len-agy-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Place(dir)
    }
    /// An empty folder for an account.
    fn home(&self, name: &str) -> PathBuf {
        let home = self.0.join(name);
        fs::create_dir(&home).unwrap();
        home
    }
    /// One with somebody in it.
    fn of(&self, name: &str) -> PathBuf {
        let home = self.home(name);
        fs::create_dir(home.join("antigravity-cli")).unwrap();
        fs::write(home.join(TOKEN), format!("{name}@example.com")).unwrap();
        home
    }
    fn gemini(&self) -> Gemini {
        let fake = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fake-agy.mjs");
        let usual = self.0.join("usual");
        Gemini::of(
            self.0.clone(),
            usual,
            NAME,
            "node".into(),
            vec![fake.into()],
        )
    }
    fn launch(&self) -> Launch {
        let billing = Arc::new(Billing::new(self.0.join("billing.json")));
        gemini::launch(self.0.clone(), Arc::new(self.gemini()), billing)
    }
    /// What the program was started with so far.
    fn calls(&self) -> Vec<Value> {
        let all = fs::read_to_string(self.0.join("calls")).unwrap_or_default();
        all.lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }
    fn set(&self, what: &str) {
        fs::write(self.0.join(what), "").unwrap();
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn is_there(call: &Value, what: &str) -> bool {
    call["args"].as_array().unwrap().iter().any(|a| a == what)
}

#[test]
fn each_account_is_asked_in_its_folder() {
    let place = Place::new();
    let (a, b) = (place.of("a10"), place.of("b20"));
    let launch = place.launch();
    let who = |home: Option<&Path>| (launch.check)(&place.0, home).unwrap().account;
    let (usual, one, two) = std::thread::scope(|s| {
        let usual = s.spawn(|| who(None));
        let one = s.spawn(|| who(Some(&a)));
        let two = s.spawn(|| who(Some(&b)));
        (usual.join(), one.join(), two.join())
    });
    let (usual, one, two) = (usual.unwrap(), one.unwrap(), two.unwrap());
    assert!(usual != one && one != two && two != usual);
    let gemini = place.gemini();
    assert_eq!(gemini.whose(&b), Ok(two));
    let used = |home: Option<&Path>| gemini.limits(home).unwrap().limits[0].used.round();
    assert_eq!(
        (used(None), used(Some(&a)), used(Some(&b))),
        (0.0, 90.0, 80.0)
    );
    let model = |home: Option<&Path>| gemini.offer(home).unwrap().model.unwrap();
    assert_eq!(model(None), "usual@example.com");
    assert_eq!(model(Some(&b)), "b20@example.com");
}

#[test]
fn the_folder_never_goes_without_its_file() {
    let place = Place::new();
    let (home, new) = (place.of("a"), place.home("new"));
    let (gemini, launch) = (place.gemini(), place.launch());
    for home in [None, Some(&*home)] {
        gemini.limits(home).unwrap();
        gemini.offer(home).unwrap();
        let ready = (launch.check)(&place.0, home).unwrap();
        let mut chat = std::process::Command::new(ready.program.unwrap());
        chat.args(&launch.args).args(&ready.args).envs(ready.env);
        chat.stdin(std::process::Stdio::null())
            .current_dir(&place.0);
        assert!(chat.status().unwrap().success());
    }
    let mut login = gemini.sign_in(Some(&new)).unwrap();
    assert!(login.status().unwrap().success());
    assert!(gemini.whose(&new).is_ok());
    let calls = place.calls();
    for call in &calls {
        let folder = is_there(call, "--gemini_dir");
        assert_eq!(call["file"], folder, "{call}");
        assert_eq!(call["key"], "", "{call}");
        assert!(!is_there(call, "logout"));
        // The usual one keeps this app's settings and chats apart from the person's.
        let apart = is_there(call, "--app-data-dir");
        assert_eq!(apart, is_there(call, "acp") && !folder, "{call}");
    }
    let chats = calls.iter().filter(|c| is_there(c, "acp")).count();
    assert_eq!(chats, 4);
}

#[test]
fn one_that_doesnt_keep_them_apart_isnt_signed_in() {
    let place = Place::new();
    let home = place.home("a");
    place.set("ignores");
    let gemini = place.gemini();
    assert_eq!(gemini.sign_in(Some(&home)).err(), Some("notApart"));
    // Nobody in the usual one: there is no sign-in to lose, but it isn't kept as an account either.
    place.set("nobody");
    let mut login = gemini.sign_in(Some(&home)).unwrap();
    assert!(login.status().unwrap().success());
    assert_eq!(gemini.whose(&home), Err("notApart"));
}

#[test]
fn without_its_own_sign_in_nothing_is_sent() {
    let place = Place::new();
    let (home, bare) = (place.of("a"), place.home("bare"));
    let launch = place.launch();
    let code = |home: &Path| (launch.check)(&place.0, Some(home)).err();
    assert_eq!(code(&bare), Some("signedOut"));
    assert!(
        place.calls().is_empty(),
        "it would answer for the usual one"
    );
    // An update of Antigravity's that stops keeping them apart.
    place.set("ignores");
    assert_eq!(code(&home), Some("notApart"));
    let gemini = place.gemini();
    assert_eq!(gemini.limits(Some(&home)).err(), Some("notApart"));
    assert_eq!(gemini.offer(Some(&home)).err(), Some("notApart"));
    assert!((launch.check)(&place.0, None).is_ok());
}

#[test]
fn another_way_of_paying_isnt_an_account_to_add() {
    let place = Place::new();
    let home = place.of("a");
    fs::write(place.0.join("how"), "Gemini API key").unwrap();
    assert_eq!(place.gemini().whose(&home), Err("apiAccount"));
}

#[test]
fn whoever_signs_in_next_is_seen_at_once() {
    let place = Place::new();
    let home = place.of("a");
    let gemini = place.gemini();
    let first = gemini.whose(&home).unwrap();
    fs::write(home.join(TOKEN), "another@example.com").unwrap();
    assert_ne!(gemini.whose(&home).unwrap(), first);
}

#[test]
fn its_settings_ask_too() {
    let place = Place::new();
    let home = place.of("a");
    let theirs = place.0.join("usual/antigravity-cli");
    fs::create_dir_all(&theirs).unwrap();
    let forbids =
        r#"{"permissions":{"deny":["command(rm)"],"allow":["command(git)"],"ask":["command(x)"]}}"#;
    fs::write(theirs.join("settings.json"), forbids).unwrap();
    let launch = place.launch();
    for (home, file) in [
        (None, place.0.join("usual/len-desktop/settings.json")),
        (Some(&*home), home.join("antigravity-cli/settings.json")),
    ] {
        (launch.check)(&place.0, home).unwrap();
        let own: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        let ask = json!(["command(x)", "write_file(*)"]);
        assert_eq!(own["permissions"]["ask"], ask);
        assert_eq!(own["permissions"]["deny"], json!(["command(rm)"]));
        assert_eq!(own["useG1Credits"], false);
        // What it lets pass goes with who said so: an added one begins clean.
        let allow = json!(home.map_or(vec!["command(git)"], |_| vec![]));
        assert_eq!(own["permissions"]["allow"], allow);
    }
    // The person's own stay as they were.
    assert_eq!(
        fs::read_to_string(theirs.join("settings.json")).unwrap(),
        forbids
    );
}

#[test]
fn its_plans_are_its_own() {
    let place = Place::new();
    let (a, b) = (place.of("a"), place.of("b"));
    let plans = |home: &Path| home.join("antigravity-cli/brain");
    let usual = place.0.join("usual/len-desktop/brain");
    for folder in [&plans(&a), &plans(&b), &usual] {
        fs::create_dir_all(folder).unwrap();
    }
    let launch = place.launch();
    let lets = |folder: &Path, home: Option<&Path>| {
        let call = json!({"kind": "edit", "locations": [{"path": folder.join("plan.md")}]});
        launch.lets.as_ref().unwrap()("default", &call, &[], home)
    };
    assert!(lets(&plans(&a), Some(&a)) && lets(&usual, None));
    assert!(!lets(&plans(&b), Some(&a)) && !lets(&usual, Some(&a)));
    assert!(!lets(&plans(&a), None));
}

#[test]
fn signing_out_removes_only_its_files() {
    let place = Place::new();
    let (a, b) = (place.of("a"), place.of("b"));
    let own = a.join("antigravity-cli");
    fs::write(own.join("antigravity-oauth-token-unified-session"), "").unwrap();
    fs::write(own.join("installation_id"), "x").unwrap();
    let gemini = place.gemini();
    gemini.sign_out(&a).unwrap();
    let left: Vec<_> = fs::read_dir(&own).unwrap().flatten().collect();
    assert_eq!(left.len(), 1);
    assert!(b.join(TOKEN).is_file());
    assert!(
        place.calls().is_empty(),
        "its own command could reach the usual one"
    );
    gemini.sign_out(&a).unwrap();
    // One that can't go.
    fs::create_dir_all(a.join(TOKEN).join("stuck")).unwrap();
    assert_eq!(gemini.sign_out(&a), Err("signOutFailed"));
}

#[test]
fn one_that_isnt_kept_apart_leaves_nothing() {
    let place = Place::new();
    place.set("ignores");
    let (gemini, root) = (place.gemini(), place.0.join("accounts"));
    let accounts = Accounts::new(place.0.join("accounts.json"), root.clone());
    let sign_in = |own: &Path| gemini.sign_in(Some(own)).map(|_| panic!("it opened"));
    let added = accounts.add("Work", sign_in, |own| gemini.whose(own));
    assert_eq!(added, Err("notApart"));
    assert_eq!(accounts.list().len(), 1);
    assert_eq!(fs::read_dir(root).unwrap().count(), 0);
}

#[test]
fn removing_one_leaves_the_others_and_the_usual_one() {
    let place = Place::new();
    let (gemini, root) = (place.gemini(), place.0.join("accounts"));
    let usual = place.0.join("usual/antigravity-cli");
    fs::create_dir_all(&usual).unwrap();
    fs::write(usual.join("antigravity-oauth-token"), "").unwrap();
    let accounts = Accounts::new(place.0.join("accounts.json"), root.clone());
    let add = |who: &str| {
        let sign_in = |own: &Path| {
            fs::create_dir(own.join("antigravity-cli")).unwrap();
            fs::write(own.join(TOKEN), who).unwrap();
            Ok(())
        };
        accounts.add(who, sign_in, |own| gemini.whose(own)).unwrap()
    };
    let (a, b) = (add("a@example.com").unwrap(), add("b@example.com").unwrap());
    accounts.remove(&a, |own| gemini.sign_out(own)).unwrap();
    assert!(!root.join(&a).exists());
    assert!(root.join(&b).join(TOKEN).is_file());
    assert!(usual.join("antigravity-oauth-token").is_file());
}

#[test]
fn a_question_that_fails_proves_nothing() {
    let place = Place::new();
    let home = place.of("a");
    place.set("fails");
    let gemini = place.gemini();
    // Taken for «there is nobody», it could write over the usual one or answer for it.
    assert_eq!(gemini.sign_in(Some(&home)).err(), Some("startFailed"));
    assert_eq!(gemini.whose(&home), Err("startFailed"));
    // And without figures it isn't said that there is plan left.
    assert_eq!(gemini.limits(None).err(), Some("startFailed"));
}
