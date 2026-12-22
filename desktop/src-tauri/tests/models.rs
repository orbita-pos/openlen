use len_desktop::models::ask;
use serde_json::json;
use std::process::Command;

fn claude() -> Command {
    let mut node = Command::new("node");
    node.arg(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fake-claude.mjs"
    ));
    // What follows are Claude Code's flags, not Node's.
    node.arg("--");
    node
}

#[test]
fn offers_what_claude_code_lists() {
    let offer = serde_json::to_value(ask(claude()).unwrap()).unwrap();
    assert_eq!(
        offer,
        json!({
            "models": [
                {"id": "opus", "name": "Opus 9", "efforts": ["low", "high"], "more": false, "auto": true, "credits": false},
                {"id": "fable", "name": "Fable 9", "efforts": ["low"], "more": false, "auto": false, "credits": true},
                {"id": "claude-haiku-8", "name": "Haiku 8", "efforts": [], "more": true, "auto": false, "credits": false},
            ],
            "model": "opus",
            "effort": "high",
        })
    );
}

#[test]
fn one_that_dies_or_isnt_there_says_so() {
    let mut dies = claude();
    dies.env("FAKE_DIES", "1");
    assert_eq!(ask(dies), Err("startFailed"));
    assert_eq!(ask(Command::new("no-such-claude")), Err("notInstalled"));
}
