use len_desktop::billing::{changers, set_by, way, Billing};
use serde_json::{json, Value};

fn plan() -> Value {
    json!({"loggedIn": true, "authMethod": "claude.ai", "subscriptionType": "max", "apiProvider": "firstParty",
        "orgId": "o1", "email": "me@example.com"})
}
fn with(mut status: Value, changes: Value) -> Value {
    for (k, v) in changes.as_object().unwrap() {
        status[k] = v.clone();
    }
    status
}
fn names(all: &[&str]) -> Vec<String> {
    changers(all.iter().map(|n| n.to_string()))
}

#[test]
fn only_the_plan_goes_without_asking() {
    assert_eq!(way(&plan(), &[]), Ok(None));
    // What `claude auth status --json` says in each case (2.1.354).
    let others = [
        with(plan(), json!({"apiKeySource": "ANTHROPIC_API_KEY"})),
        with(plan(), json!({"subscriptionType": null})),
        with(plan(), json!({"subscriptionType": "enterprise"})),
        json!({"loggedIn": true, "authMethod": "api_key", "apiProvider": "firstParty", "apiKeySource": "ANTHROPIC_API_KEY"}),
        json!({"loggedIn": true, "authMethod": "none", "apiProvider": "firstParty", "apiKeySource": "apiKeyHelper"}),
        json!({"loggedIn": true, "authMethod": "oauth_token", "apiProvider": "firstParty"}),
        json!({"loggedIn": true, "authMethod": "third_party", "apiProvider": "bedrock"}),
    ];
    let mut seen = vec![];
    for status in &others {
        let name = way(status, &[]).unwrap().expect("asks first");
        assert!(!seen.contains(&name), "each one is asked about: {status}");
        seen.push(name);
    }
}

#[test]
fn what_the_status_keeps_quiet_is_asked_too() {
    for name in [
        "ANTHROPIC_AUTH_TOKEN",
        "anthropic_base_url",
        "CLAUDE_CODE_USE_BEDROCK",
    ] {
        assert!(way(&plan(), &names(&[name])).unwrap().is_some(), "{name}");
    }
    assert!(names(&["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "PATH"]).is_empty());
}

#[test]
fn signed_out() {
    let out = json!({"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"});
    assert_eq!(way(&out, &[]), Err("signedOut"));
    assert_eq!(way(&out, &names(&["ANTHROPIC_BASE_URL"])), Err("signedOut"));
    assert!(way(&out, &names(&["ANTHROPIC_AUTH_TOKEN"]))
        .unwrap()
        .is_some());
}

#[test]
fn one_yes_for_each_way_and_it_is_kept() {
    let folder = std::env::temp_dir().join(format!("len-billing-{}", std::process::id()));
    let file = folder.join("billing.json");
    let key = || Some("key".to_string());
    let billing = Billing::new(file.clone());
    assert_eq!(billing.accept(None), Err("stale"));
    assert_eq!(billing.allow(None, None), Ok(()));
    assert_eq!(billing.allow(None, key()), Err("paidApart"));
    assert!(!billing.is_apart(None));
    assert_eq!(billing.accept(None), Ok(()));
    assert_eq!(billing.allow(None, key()), Ok(()));
    assert!(billing.is_apart(None));
    assert_eq!(billing.allow(None, Some("cloud".into())), Err("paidApart"));
    assert_eq!(billing.allow(None, None), Ok(()));
    // Back on the plan: there is nothing left to say yes to.
    assert_eq!(billing.accept(None), Err("stale"));
    let again = Billing::new(file);
    assert_eq!(again.allow(None, key()), Ok(()));
    assert_eq!(again.allow(None, Some("cloud".into())), Err("paidApart"));
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn what_the_settings_files_set() {
    let folder = std::env::temp_dir().join(format!("len-settings-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let file = |name: &str, text: &str| {
        let path = folder.join(name);
        std::fs::write(&path, text).unwrap();
        path
    };
    let files = [
        file("a.json", "\u{feff}{\"env\": {\"ANTHROPIC_AUTH_TOKEN\": \"hush\", \"ANTHROPIC_API_KEY\": \"\", \"FOO\": \"1\"}}"),
        file("b.json", r#"{"apiKeyHelper": "get-key", "env": {"CLAUDE_CODE_USE_VERTEX": 1}}"#),
        file("c.json", "{ not json"),
        file("d.json", r#"{"model": "opus", "env": {"ANTHROPIC_MODEL": "x"}}"#),
        folder.join("none.json"),
    ];
    let found = changers(set_by(files).into_iter());
    std::fs::remove_dir_all(folder).unwrap();
    assert_eq!(
        found,
        [
            "ANTHROPIC_AUTH_TOKEN",
            "APIKEYHELPER",
            "CLAUDE_CODE_USE_VERTEX"
        ]
    );
}

#[test]
fn a_yes_is_for_the_account_that_was_shown() {
    let file = std::env::temp_dir().join(format!("len-billing-each-{}", std::process::id()));
    let (billing, work) = (Billing::new(file.clone()), std::path::Path::new("w"));
    let way = |of: &str| Some(of.to_owned());
    assert_eq!(billing.allow(None, way("mine")), Err("paidApart"));
    // Looking at the others in between changes nothing of this one.
    assert_eq!(billing.allow(Some(work), way("theirs")), Err("paidApart"));
    assert_eq!(billing.accept(None), Ok(()));
    assert_eq!(billing.allow(None, way("mine")), Ok(()));
    assert_eq!(billing.allow(Some(work), way("theirs")), Err("paidApart"));
    assert!(billing.is_apart(None) && !billing.is_apart(Some(work)));
    let _ = std::fs::remove_file(file);
}
