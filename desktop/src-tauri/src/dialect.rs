//! What each adapter calls the same things. The rest of the app speaks as Claude Code's does.

use crate::doorway::SERVER;
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Claude,
    Codex,
    Gemini,
    OpenCode,
    Len,
}

/// Codex's ways of asking by the names of `models::MODES`. Planning is something else there: with the one that asks.
const CODEX: [(&str, &str); 3] = [
    ("default", "read-only"),
    ("acceptEdits", "workspace-write"),
    ("auto", "agent"),
];
const PLAN: &str = "collaboration_mode";
/// The only one that Gemini's calls by another name.
const ACCEPT: (&str, &str) = ("acceptEdits", "accept-edits");

impl Dialect {
    /// Its option for how hard the model thinks.
    pub fn effort(self) -> &'static str {
        match self {
            Dialect::Claude | Dialect::OpenCode | Dialect::Len => "effort",
            Dialect::Codex => "reasoning_effort",
            Dialect::Gemini => "thought_level",
        }
    }

    /// The requests that leave the session in that mode, in order.
    pub fn set_mode(self, session: &str, mode: &str) -> Vec<(&'static str, Value)> {
        let set = |id: &str| {
            (
                "session/set_mode",
                json!({"sessionId": session, "modeId": id}),
            )
        };
        match self {
            // Len is ours: it speaks as Claude Code does.
            Dialect::Claude | Dialect::Len => return vec![set(mode)],
            Dialect::Gemini if mode == ACCEPT.0 => return vec![set(ACCEPT.1)],
            Dialect::Gemini => return vec![set(mode)],
            // It has two: planning, and doing things as its rules say. Here they say that it asks.
            Dialect::OpenCode if mode == "plan" => return vec![set("plan")],
            Dialect::OpenCode => return vec![set("build")],
            Dialect::Codex => {}
        }
        let known = CODEX.iter().find(|(ours, _)| *ours == mode);
        let plan = if mode == "plan" { "plan" } else { "default" };
        vec![
            set(known.unwrap_or(&CODEX[0]).1),
            (
                "session/set_config_option",
                json!({"sessionId": session, "configId": PLAN, "value": plan}),
            ),
        ]
    }

    /// The mode the agent says it is in now, when the update tells. `was`: the one it was in.
    pub fn mode_of(self, update: &Value, was: &str) -> Option<String> {
        if self == Dialect::OpenCode {
            let mode = update["currentModeId"].as_str()?;
            // Out of the plan by itself, it asks for everything; any other time nothing changes.
            let now = match mode {
                "plan" => "plan",
                _ if was == "plan" => "default",
                _ => return None,
            };
            return Some(now.to_owned());
        }
        if self != Dialect::Codex {
            let mode = update["currentModeId"].as_str()?;
            let ours = self == Dialect::Gemini && mode == ACCEPT.1;
            return Some(if ours { ACCEPT.0 } else { mode }.to_owned());
        }
        let options = update["configOptions"].as_array()?;
        let now = |id: &str| {
            let option = options.iter().find(|o| o["id"] == id)?;
            option["currentValue"].as_str()
        };
        let mode = now("mode")?;
        if now(PLAN) == Some("plan") {
            return Some("plan".into());
        }
        let known = CODEX.iter().find(|(_, theirs)| *theirs == mode);
        Some(known.map_or(mode, |(ours, _)| ours).to_owned())
    }

    /// What a session that only reads is opened with. Claude's own rules may already let it edit without asking: there
    /// it has nothing to edit with. The others are held by their Plan mode.
    pub fn reads_only(self) -> Option<Value> {
        let tools = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
        (self == Dialect::Claude)
            .then(|| json!({"claudeCode": {"options": {"disallowedTools": tools}}}))
    }

    /// What a session that is only opened to be asked is opened with: nothing of the person's runs, and nothing is kept.
    pub fn only_asks(self) -> Option<Value> {
        let options = json!({
            "persistSession": false,
            "strictMcpConfig": true,
            "settings": {"disableAllHooks": true},
        });
        (self == Dialect::Claude).then(|| json!({"claudeCode": {"options": options}}))
    }

    /// Whether it is given OpenLen. The others have no way to sign in to it from another window.
    pub fn has_openlen(self) -> bool {
        matches!(self, Dialect::Claude | Dialect::Codex)
    }

    /// Takes out of a permission what can't be offered here.
    pub fn offers(self, options: &mut Value) {
        // OpenCode would keep a "always" where the person can neither see it nor take it back.
        if let (Dialect::OpenCode, Some(options)) = (self, options.as_array_mut()) {
            options.retain(|o| o["kind"] != "allow_always");
        }
    }

    /// A step, told as Claude Code tells it.
    pub fn plain(self, update: &mut Value) {
        if self == Dialect::Gemini {
            return of_gemini(update);
        }
        if self == Dialect::OpenCode {
            return of_opencode(update);
        }
        let input = &update["rawInput"];
        let server = input["server"].as_str().unwrap_or_default();
        if matches!(self, Dialect::Claude | Dialect::Len)
            || ![crate::openlen::SERVER, SERVER].contains(&server)
        {
            return;
        }
        let server = server.to_owned();
        let Some(tool) = input["tool"].as_str() else {
            return;
        };
        let name = format!("mcp__{server}__{tool}");
        let output = update["rawOutput"].take();
        let told = output["result"]["content"].as_array();
        let mut content: Vec<_> = told.into_iter().flatten().cloned().collect();
        if let Some(error) = output["error"]["message"].as_str() {
            content.push(json!({"type": "text", "text": error}));
        }
        update["rawInput"] = update["rawInput"]["arguments"].take();
        update["_meta"] = json!({"claudeCode": {"toolName": name}});
        if !content.is_empty() {
            let content = content.into_iter();
            update["content"] = content
                .map(|c| json!({"type": "content", "content": c}))
                .collect();
        }
    }
}

/// Gemini's names for what a step does, and its paths, which come as `/C:/…` once it is done.
fn of_gemini(step: &mut Value) {
    for list in ["content", "locations"] {
        for one in step[list].as_array_mut().into_iter().flatten() {
            let path = one["path"].as_str().and_then(|p| p.strip_prefix('/'));
            if let Some(path) = path.filter(|p| p.as_bytes().get(1) == Some(&b':')) {
                one["path"] = json!(path.replace('/', "\\"));
            }
        }
    }
    let input = step["rawInput"].take();
    let server = input["ServerName"].as_str().unwrap_or_default();
    if let (Some("call_mcp_tool"), true, Some(tool)) = (
        step["name"].as_str(),
        [crate::openlen::SERVER, SERVER].contains(&server),
        input["ToolName"].as_str(),
    ) {
        let name = format!("mcp__{server}__{tool}");
        step["title"] = json!(name);
        step["_meta"] = json!({"claudeCode": {"toolName": name}});
        step["rawInput"] = input["Arguments"].clone();
        return;
    }
    step["rawInput"] = match step["name"].as_str() {
        Some("run_command") => json!({"command": input["CommandLine"]}),
        Some("write_file") if input["Content"].is_string() => {
            if !step["content"].is_array() {
                let (path, text) = (&input["Path"], &input["Content"]);
                step["content"] = json!([{"type": "diff", "path": path, "newText": text}]);
            }
            Value::Null
        }
        _ => input,
    };
}

/// OpenCode's steps carry only their tool's name, or only what it is for.
fn of_opencode(step: &mut Value) {
    // Its list of things to do comes as one more step; the others tell theirs apart.
    if step["sessionUpdate"].is_string() && step["title"] == "todowrite" {
        *step = match step["rawInput"]["todos"].take() {
            Value::Array(entries) => json!({"sessionUpdate": "plan", "entries": entries}),
            _ => Value::Null,
        };
        return;
    }
    let Some(name) = step["name"].as_str().or(step["title"].as_str()) else {
        return;
    };
    if let Some(tool) = name.strip_prefix(SERVER).and_then(|t| t.strip_prefix('_')) {
        let name = format!("mcp__{SERVER}__{tool}");
        if !step["title"].is_null() {
            step["title"] = json!(name);
        }
        step["_meta"] = json!({"claudeCode": {"toolName": name}});
        return;
    }
    if step["title"].is_null() {
        return;
    }
    let input = &step["rawInput"];
    let asked = |key: &str| input[key].as_str();
    let place = step["locations"][0]["path"].as_str();
    let title = match asked("command") {
        Some(command) => command.to_owned(),
        None => place
            .or_else(|| asked("pattern"))
            .or_else(|| asked("url"))
            .or_else(|| asked("query"))
            .map_or(name.to_owned(), |what| format!("{name} {what}")),
    };
    step["title"] = json!(title);
    // The change itself says it better, once there is one.
    let told = step["sessionUpdate"].is_string() || step["content"][0]["type"] == "diff";
    if step["kind"] == "edit" && told {
        step["rawInput"] = Value::Null;
    }
}

/// Codex couldn't use OpenLen because nobody has signed in to it there.
pub fn wants_openlen(update: &Value) -> bool {
    let id = update["toolCallId"].as_str().unwrap_or_default();
    id.starts_with("mcp_startup.openlen.")
        && update["content"].to_string().contains("not logged in")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mode_comes_back_as_it_went() {
        for (mode, theirs, plan) in [
            ("default", "read-only", "default"),
            ("acceptEdits", "workspace-write", "default"),
            ("auto", "agent", "default"),
            ("plan", "read-only", "plan"),
        ] {
            let asked = Dialect::Codex.set_mode("s", mode);
            assert_eq!(asked[0].1["modeId"], theirs);
            assert_eq!(asked[1].1["value"], plan);
            let said = json!({"configOptions": [{"id": "mode", "currentValue": theirs}, {"id": PLAN, "currentValue": plan}]});
            assert_eq!(Dialect::Codex.mode_of(&said, "").as_deref(), Some(mode));
        }
        // Whatever isn't one of ours is never taken for one.
        let open = json!({"configOptions": [{"id": "mode", "currentValue": "agent-full-access"}]});
        assert_eq!(
            Dialect::Codex.mode_of(&open, "").as_deref(),
            Some("agent-full-access")
        );
        assert_eq!(Dialect::Codex.mode_of(&json!({"title": "x"}), ""), None);
    }

    #[test]
    fn geminis_steps_read_as_the_others() {
        let set = |mode| Dialect::Gemini.set_mode("s", mode)[0].1["modeId"].clone();
        assert_eq!(
            (set("acceptEdits"), set("plan")),
            (json!("accept-edits"), json!("plan"))
        );
        let said = json!({"sessionUpdate": "current_mode_update", "currentModeId": "accept-edits"});
        assert_eq!(
            Dialect::Gemini.mode_of(&said, "").as_deref(),
            Some("acceptEdits")
        );
        let input = json!({"Path": r"C:\w\a.txt", "Content": "x", "Overwrite": true});
        let mut asked = json!({"name": "write_file", "kind": "edit", "rawInput": input, "locations": [{"path": r"C:\w\a.txt"}]});
        Dialect::Gemini.plain(&mut asked);
        assert_eq!(asked["content"][0]["newText"], "x");
        assert!(asked["rawInput"].is_null());
        let mut done = json!({"name": "write_file", "rawInput": input, "locations": [{"path": "/C:/w/a.txt"}],
            "content": [{"type": "diff", "path": "/C:/w/a.txt", "oldText": "w", "newText": "x"}]});
        Dialect::Gemini.plain(&mut done);
        assert_eq!(done["content"][0]["path"], r"C:\w\a.txt");
        assert_eq!(done["content"][0]["oldText"], "w");
        assert_eq!(done["locations"][0]["path"], r"C:\w\a.txt");
        let mut run = json!({"name": "run_command", "rawInput": {"CommandLine": "dir", "WaitMsBeforeAsync": 5}});
        Dialect::Gemini.plain(&mut run);
        assert_eq!(run["rawInput"], json!({"command": "dir"}));
        let used = |server: &str| {
            let mut step = json!({"name": "call_mcp_tool", "kind": "execute", "title": "MCP Tool navigate",
                "rawInput": {"Arguments": {"url": "http://localhost:1/"}, "ServerName": server, "ToolName": "navigate"}});
            Dialect::Gemini.plain(&mut step);
            step
        };
        let ours = used("len_desktop");
        assert_eq!(ours["title"], "mcp__len_desktop__navigate");
        assert_eq!(
            ours["_meta"]["claudeCode"]["toolName"],
            "mcp__len_desktop__navigate"
        );
        assert_eq!(ours["rawInput"], json!({"url": "http://localhost:1/"}));
        // Anybody else's stays as it came, and is known for what it is.
        let theirs = used("mail");
        assert!(theirs["_meta"].is_null());
        assert_eq!(theirs["rawInput"]["ServerName"], "mail");
        let mut words = json!({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "x"}});
        Dialect::Gemini.plain(&mut words);
        assert_eq!(words["content"]["text"], "x");
    }

    #[test]
    fn opencodes_modes_and_steps() {
        let open = Dialect::OpenCode;
        let set = |mode| open.set_mode("s", mode)[0].1["modeId"].clone();
        assert_eq!(set("plan"), "plan");
        for asks in ["default", "acceptEdits", "auto"] {
            assert_eq!(set(asks), "build");
        }
        let said = |mode: &str| json!({"currentModeId": mode});
        assert_eq!(open.mode_of(&said("build"), "acceptEdits"), None);
        let out = open.mode_of(&said("build"), "plan");
        assert_eq!(out.as_deref(), Some("default"));
        assert!(!open.has_openlen());
        let place = json!([{"path": r"C:\w\a.txt"}]);
        for (mut step, title) in [
            (
                json!({"name": "edit", "title": "edit", "locations": place}),
                r"edit C:\w\a.txt",
            ),
            // What it asks with has the path alone.
            (
                json!({"name": "edit", "title": r"C:\w\a.txt", "locations": place}),
                r"edit C:\w\a.txt",
            ),
            (
                json!({"name": "glob", "title": "glob", "rawInput": {"pattern": "**/a"}}),
                "glob **/a",
            ),
            (
                json!({"name": "shell", "title": "shell", "rawInput": {"command": "dir"}}),
                "dir",
            ),
            (json!({"title": "read"}), "read"),
            (
                json!({"name": "len_desktop_navigate", "title": "len_desktop_navigate", "rawInput": {"url": "x"}}),
                "mcp__len_desktop__navigate",
            ),
        ] {
            open.plain(&mut step);
            assert_eq!(step["title"], title);
            let ours = title.starts_with("mcp__");
            assert_eq!(step["_meta"]["claudeCode"]["toolName"] == title, ours);
        }
        let mut words = json!({"content": {"type": "text", "text": "x"}});
        open.plain(&mut words);
        assert!(words.get("title").is_none());
    }

    #[test]
    fn openlens_tools_are_told_alike() {
        let mut step = json!({"toolCallId": "c", "title": "openlen: edit_file", "status": "failed",
            "rawInput": {"server": "openlen", "tool": "edit_file", "arguments": {"project_id": "p1"}},
            "rawOutput": {"result": null, "error": {"message": "Error (read_only): no"}}});
        Dialect::Codex.plain(&mut step);
        assert_eq!(
            step["_meta"]["claudeCode"]["toolName"],
            "mcp__openlen__edit_file"
        );
        assert_eq!(step["rawInput"], json!({"project_id": "p1"}));
        assert_eq!(
            step["content"][0]["content"]["text"],
            "Error (read_only): no"
        );
        let other = json!({"rawInput": {"server": "mail", "tool": "send", "arguments": {}}, "rawOutput": 1});
        let mut same = other.clone();
        Dialect::Codex.plain(&mut same);
        assert_eq!(same, other);
    }
}
