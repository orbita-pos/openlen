use len_desktop::option;
use serde_json::json;

#[test]
fn only_list_projects() {
    let mut p = json!({"toolCall":{"_meta":{"claudeCode":{"toolName":"mcp__openlen__list_projects"}}},"options":[{"kind":"allow_once","optionId":"yes"},{"kind":"reject_once","optionId":"no"}]});
    assert_eq!(option(&p), Some("yes"));
    p["toolCall"]["_meta"]["claudeCode"]["toolName"] = json!("mcp__openlen__publish");
    assert_eq!(option(&p), Some("no"));
    assert_eq!(option(&json!({})), None);
}
