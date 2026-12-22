//! What the window knows of an OpenLen project, from the shapes Claude Code's adapter 0.119 sends for OpenLen's tools.

use len_desktop::openlen::{Draft, Tracker};
use serde_json::{json, Value};

fn name(tool: &str) -> String {
    format!("mcp__openlen__{tool}")
}
fn call(id: &str, tool: &str, input: Value) -> Value {
    json!({"_meta": {"claudeCode": {"toolName": name(tool)}}, "toolCallId": id, "sessionUpdate": "tool_call_update", "rawInput": input})
}
fn result(id: &str, tool: &str, status: &str, content: Value) -> Value {
    json!({"_meta": {"claudeCode": {"toolName": name(tool)}}, "toolCallId": id, "sessionUpdate": "tool_call_update",
        "status": status, "content": content})
}
fn text(text: &str) -> Value {
    json!({"type": "content", "content": {"type": "text", "text": text}})
}
fn run(t: &mut Tracker, tool: &str, input: Value, status: &str, content: Value) -> Option<Draft> {
    t.seen(&call("c", tool, input));
    t.seen(&result("c", tool, status, content))
}
fn error(code: &str) -> Value {
    json!([text(&format!("Error ({code}): what to do"))])
}
const EDITED: &str = "Edited /index.html (1 replacement) — version b4acee296b33. This changes the draft, not the published site.\nOpen in OpenLen: https://openlen.com/new?project=p1";
fn edit(project: &str) -> Value {
    json!({"project_id": project, "path": "/index.html", "old_string": "<title>Old</title>", "new_string": "<title>New</title>", "expected_version": "641b"})
}
/// Two projects listed, and the first one open.
fn open() -> Tracker {
    let mut t = Tracker::default();
    let list = json!({"projects": [
        {"id": "p1", "title": "Bakery", "editor_url": "https://openlen.com/new?project=p1"},
        {"id": "p2", "title": "Other", "editor_url": "https://openlen.com/new?project=p2"}], "next_cursor": null});
    assert!(run(
        &mut t,
        "list_projects",
        json!({}),
        "completed",
        json!([text(&list.to_string())])
    )
    .is_none());
    let one =
        json!({"id": "p1", "title": "Bakery", "editor_url": "https://openlen.com/new?project=p1"});
    let draft = run(
        &mut t,
        "get_project",
        json!({"project_id": "p1"}),
        "completed",
        json!([text(&one.to_string())]),
    )
    .unwrap();
    assert_eq!(
        (
            draft.state,
            draft.project.id.as_str(),
            draft.project.title.as_deref()
        ),
        ("open", "p1", Some("Bakery"))
    );
    t
}
fn asked(t: &mut Tracker, tool: &str, input: Value) -> len_desktop::openlen::About {
    t.asked(&json!({"toolCallId": "c", "rawInput": input, "_meta": {"claudeCode": {"toolName": name(tool)}}})).unwrap()
}

#[test]
fn wrong_project() {
    let mut t = open();
    let about = asked(&mut t, "edit_file", edit("p2"));
    assert_eq!(
        (about.title.as_deref(), about.path.as_deref(), about.other),
        (Some("Other"), Some("/index.html"), true)
    );
    assert!(!asked(&mut t, "edit_file", edit("p1")).other);
    t.finish();
    // Looking for something in another project doesn't move the window there; writing in it does.
    assert!(run(
        &mut t,
        "read_file",
        json!({"project_id": "p2", "path": "/index.html"}),
        "completed",
        json!([text("x")])
    )
    .is_none());
    let moved = run(
        &mut t,
        "edit_file",
        edit("p2"),
        "completed",
        json!([text(EDITED)]),
    )
    .unwrap();
    assert_eq!((moved.project.id.as_str(), moved.state), ("p2", "saved"));
}

#[test]
fn read_only() {
    let mut t = open();
    let draft = run(
        &mut t,
        "edit_file",
        edit("p1"),
        "failed",
        error("read_only"),
    )
    .unwrap();
    assert_eq!(draft.state, "readOnly");
}

#[test]
fn version_conflict() {
    let mut t = open();
    let draft = run(
        &mut t,
        "edit_file",
        edit("p1"),
        "failed",
        error("version_conflict"),
    )
    .unwrap();
    assert_eq!(draft.state, "conflict");
    // Read again and done again, on what the web left.
    let draft = run(
        &mut t,
        "edit_file",
        edit("p1"),
        "completed",
        json!([text(EDITED)]),
    )
    .unwrap();
    assert_eq!(draft.state, "saved");
}

#[test]
fn an_edit_that_didnt_match_changed_nothing() {
    let mut t = open();
    asked(&mut t, "edit_file", edit("p1"));
    assert_eq!(t.answered("c", true).unwrap().state, "saving");
    let draft = t
        .seen(&result("c", "edit_file", "failed", error("no_match")))
        .unwrap();
    assert_eq!(draft.state, "open");
}

#[test]
fn cancel_after_write() {
    // Allowed, and cut before its answer: it may have been written.
    let mut t = open();
    asked(&mut t, "edit_file", edit("p1"));
    t.answered("c", true);
    assert_eq!(t.finish().unwrap().state, "unknown");
    assert!(t.finish().is_none());
    // The adapter says itself that it was interrupted.
    let mut t = open();
    t.seen(&call("c", "edit_file", edit("p1")));
    let mut cut = result("c", "edit_file", "failed", json!([text("Interrupted")]));
    cut["_meta"]["claudeCode"]["nonExecutionKind"] = json!("interrupted");
    assert_eq!(t.seen(&cut).unwrap().state, "unknown");
    // An answer that isn't OpenLen's own: the connection may have failed after the write.
    let mut t = open();
    let draft = run(
        &mut t,
        "edit_file",
        edit("p1"),
        "failed",
        json!([text("MCP error -32001: Request timed out")]),
    );
    assert_eq!(draft.unwrap().state, "unknown");
}

#[test]
fn what_the_person_refused_never_ran() {
    let mut t = open();
    asked(&mut t, "edit_file", edit("p1"));
    assert!(t.finish().is_none(), "nobody answered");
    let mut t = open();
    asked(&mut t, "edit_file", edit("p1"));
    assert!(t.answered("c", false).is_none());
    let mut no = result(
        "c",
        "edit_file",
        "failed",
        json!([text("The user doesn't want to proceed")]),
    );
    no["_meta"]["claudeCode"]["nonExecutionKind"] = json!("user-rejected");
    assert!(t.seen(&no).is_none());
    assert!(t.finish().is_none());
}

#[test]
fn expired_capture() {
    let words = "Draft home page at desktop — this is the saved draft, not the published site.\nNo contrast problems.\nScreenshot URL (valid 10 minutes, for clients that cannot see the image): https://mcp.openlen.com/captures/x\nScreenshots are rate-limited: take one after a meaningful change, not after every edit.";
    let mut t = open();
    let image = json!({"type": "content", "content": {"type": "image", "data": "iVBORw0=", "mimeType": "image/png"}});
    let path = text("[Image: source: C:\\Users\\me\\.claude\\x.png]");
    let draft = run(
        &mut t,
        "view_page",
        json!({"project_id": "p1"}),
        "completed",
        json!([image, path, text(words)]),
    )
    .unwrap();
    // The picture itself, never the address that stops working; and no path of this computer.
    assert_eq!(
        draft.capture.as_deref(),
        Some("data:image/png;base64,iVBORw0=")
    );
    assert_eq!(draft.note.as_deref(), Some("No contrast problems."));
    // The draft changes: that picture is of before.
    let draft = run(
        &mut t,
        "edit_file",
        edit("p1"),
        "completed",
        json!([text(EDITED)]),
    )
    .unwrap();
    assert_eq!((draft.state, draft.capture), ("saved", None));
    // Without the picture there are the measurements, and no address either.
    let draft = run(
        &mut t,
        "view_page",
        json!({"project_id": "p1"}),
        "completed",
        json!([text(words)]),
    )
    .unwrap();
    assert_eq!(
        (draft.state, draft.capture, draft.note.as_deref()),
        ("seen", None, Some("No contrast problems."))
    );
    // What is kept for tomorrow has neither.
    let kept = serde_json::to_string(t.project().unwrap()).unwrap();
    assert!(!kept.contains("captures") && !kept.contains("base64"));
}

#[test]
fn a_picture_that_isnt_one_is_not_shown() {
    let mut t = open();
    let html = json!({"type": "content", "content": {"type": "image", "data": "PHN2Zz4=", "mimeType": "image/svg+xml"}});
    let draft = run(
        &mut t,
        "view_page",
        json!({"project_id": "p1"}),
        "completed",
        json!([html]),
    )
    .unwrap();
    assert_eq!(draft.capture, None);
}

#[test]
fn approval_is_not_publish() {
    let mut t = open();
    asked(
        &mut t,
        "publish",
        json!({"project_id": "p1", "subdomain": "bakery"}),
    );
    // The person said yes to Claude: OpenLen still has to hear it from them.
    let draft = t.answered("c", true);
    assert!(draft.is_none_or(|d| d.state != "published"));
    let waits = json!({"status": "approval_required", "approval_url": "https://openlen.com/approve/a1", "approval_id": "a1"});
    let draft = t
        .seen(&result(
            "c",
            "publish",
            "completed",
            json!([text(&waits.to_string())]),
        ))
        .unwrap();
    assert_eq!(
        (draft.state, draft.link.as_deref()),
        ("approval", Some("https://openlen.com/approve/a1"))
    );
    let done = json!({"status": "published", "published_url": "https://bakery.example/", "subdomain": "bakery"});
    let draft = run(
        &mut t,
        "publish",
        json!({"project_id": "p1", "approval_id": "a1"}),
        "completed",
        json!([text(&done.to_string())]),
    )
    .unwrap();
    assert_eq!(
        (draft.state, draft.link.as_deref()),
        ("published", Some("https://bakery.example/"))
    );
}

#[test]
fn only_openlens_own_tools_count() {
    let mut t = Tracker::default();
    let mut fake = result(
        "c",
        "get_project",
        "completed",
        json!([text(r#"{"id":"p1","editor_url":"https://evil.example"}"#)]),
    );
    fake["_meta"]["claudeCode"]["toolName"] = json!("mcp__openlen2__get_project");
    fake["title"] = json!("openlen: get_project");
    assert!(t.seen(&fake).is_none());
    // An address that isn't a web page is not one to open.
    let odd = json!({"id": "p1", "title": "x", "editor_url": "file:///c:/x.exe"});
    let draft = run(
        &mut t,
        "get_project",
        json!({"project_id": "p1"}),
        "completed",
        json!([text(&odd.to_string())]),
    )
    .unwrap();
    assert_eq!(draft.project.editor, None);
}
