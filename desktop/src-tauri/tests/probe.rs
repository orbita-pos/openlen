use len_desktop::{eligible, option};
use serde_json::json;

#[test]
fn billing() {
    let mut account = json!({"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","apiProvider":"firstParty"});
    assert!(eligible(&account, false));
    assert!(!eligible(&account, true));
    for field in ["loggedIn", "authMethod", "subscriptionType", "apiProvider"] {
        let old = account[field].take();
        assert!(!eligible(&account, false));
        account[field] = old;
    }
}

#[test]
fn only_list_projects() {
    let mut p = json!({"toolCall":{"_meta":{"claudeCode":{"toolName":"mcp__openlen__list_projects"}}},"options":[{"kind":"allow_once","optionId":"yes"},{"kind":"reject_once","optionId":"no"}]});
    assert_eq!(option(&p), Some("yes"));
    p["toolCall"]["_meta"]["claudeCode"]["toolName"] = json!("mcp__openlen__publish");
    assert_eq!(option(&p), Some("no"));
    assert_eq!(option(&json!({})), None);
}
