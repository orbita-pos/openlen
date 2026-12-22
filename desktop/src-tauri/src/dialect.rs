//! What each adapter calls the same things. The rest of the app speaks as Claude Code's does.

use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Claude,
    Codex,
}

/// Codex's ways of asking by the names of `models::MODES`. Planning is something else there: with the one that asks.
const CODEX: [(&str, &str); 3] = [
    ("default", "read-only"),
    ("acceptEdits", "workspace-write"),
    ("auto", "agent"),
];
const PLAN: &str = "collaboration_mode";

impl Dialect {
    /// Its option for how hard the model thinks.
    pub fn effort(self) -> &'static str {
        match self {
            Dialect::Claude => "effort",
            Dialect::Codex => "reasoning_effort",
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
        if self == Dialect::Claude {
            return vec![set(mode)];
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

    /// The mode the agent says it is in now, when the update tells.
    pub fn mode_of(self, update: &Value) -> Option<String> {
        if self == Dialect::Claude {
            return update["currentModeId"].as_str().map(str::to_owned);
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

    /// A step on one of OpenLen's tools, told as Claude Code tells it.
    pub fn plain(self, update: &mut Value) {
        let input = &update["rawInput"];
        if self == Dialect::Claude || input["server"] != "openlen" {
            return;
        }
        let Some(tool) = input["tool"].as_str() else {
            return;
        };
        let name = format!("mcp__openlen__{tool}");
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
            assert_eq!(Dialect::Codex.mode_of(&said).as_deref(), Some(mode));
        }
        // Whatever isn't one of ours is never taken for one.
        let open = json!({"configOptions": [{"id": "mode", "currentValue": "agent-full-access"}]});
        assert_eq!(
            Dialect::Codex.mode_of(&open).as_deref(),
            Some("agent-full-access")
        );
        assert_eq!(Dialect::Codex.mode_of(&json!({"title": "x"})), None);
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
