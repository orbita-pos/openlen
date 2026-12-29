//! What a step left written: what a command said, or why it failed. Each agent tells it in its own way.
use crate::review;
use serde_json::Value;

/// Of a long one, how much stays of its beginning and of its end, where what failed usually is.
const HEAD: usize = 1_000;
const TAIL: usize = 3_000;
/// Past this, the middle of what is still arriving is let go.
const HELD: usize = 200_000;

/// What has been heard of one step.
#[derive(Debug, Default)]
pub struct Output {
    /// It came in pieces, while it ran.
    streamed: String,
    /// It came whole, with its end.
    whole: String,
    exit: Option<i64>,
    failed: bool,
    over: bool,
    kind: String,
    /// It has to do with a file of keys: what it said isn't kept.
    secret: bool,
}

impl Output {
    pub fn hear(&mut self, update: &Value) {
        self.secret = self.secret || names_keys(update);
        if let Some(kind) = update["kind"].as_str() {
            kind.clone_into(&mut self.kind);
        }
        match update["status"].as_str() {
            Some("completed") => (self.over, self.failed) = (true, false),
            Some("failed") => (self.over, self.failed) = (true, true),
            _ => {}
        }
        let (meta, raw) = (&update["_meta"], &update["rawOutput"]);
        if let Some(piece) = meta["terminal_output_delta"]["data"].as_str() {
            self.streamed.push_str(piece);
            if self.streamed.len() > HELD {
                self.streamed = clipped(&self.streamed);
            }
        }
        let exit = [&meta["terminal_exit"]["exit_code"], &raw["exit_code"]];
        self.exit = exit.into_iter().find_map(Value::as_i64).or(self.exit);
        // Before its end, what comes is what it is about to do.
        if !self.over {
            return;
        }
        let parts = update["content"].as_array().into_iter().flatten();
        let parts = parts.filter_map(|c| c["content"]["text"].as_str());
        let told = parts.map(plain).collect::<Vec<_>>().join("\n");
        let whole = [
            Some(told.as_str()),
            raw.as_str(),
            raw["output"].as_str(),
            raw["error"].as_str(),
        ];
        let whole = whole.into_iter().flatten().find(|t| !t.trim().is_empty());
        if let Some(whole) = whole {
            whole.clone_into(&mut self.whole);
        }
    }

    /// For the person to read. None while it runs, when it said nothing, and when it is only a file it read or changed.
    pub fn told(&self) -> Option<String> {
        let quiet = ["read", "edit", "delete", "move", "switch_mode"];
        if !self.over || self.secret || (!self.failed && quiet.contains(&self.kind.as_str())) {
            return None;
        }
        let said = if self.whole.is_empty() {
            &self.streamed
        } else {
            &self.whole
        };
        let said = clean(said);
        let said = said.trim_matches(['\n', '\r']).trim_end();
        let exit = self.exit.filter(|n| *n != 0);
        let exit = exit.map(|n| format!("Exit code {n}"));
        // Claude's already begins with it.
        let exit = exit.filter(|_| !said.starts_with("Exit code "));
        let lines = [exit.as_deref().unwrap_or_default(), said];
        let lines = lines.into_iter().filter(|t| !t.trim().is_empty());
        let all = lines.collect::<Vec<_>>().join("\n");
        (!all.is_empty()).then(|| clipped(&all))
    }
}

/// The last words of a subagent, as they are kept.
pub fn report(said: &str) -> String {
    clipped(clean(said).trim())
}

/// It reads, writes or names a file of keys.
fn names_keys(update: &Value) -> bool {
    let input = &update["rawInput"];
    let places = update["locations"].as_array().into_iter().flatten();
    let places = places.filter_map(|p| p["path"].as_str());
    let paths = ["file_path", "filePath", "path", "AbsolutePath"];
    let paths = paths.iter().filter_map(|k| input[k].as_str());
    let apart = |c: char| c.is_whitespace() || "\"'`=;|&<>(){}[],:@".contains(c);
    let commands = ["command", "CommandLine", "pattern", "glob"].iter();
    let commands = commands.flat_map(|k| match &input[k] {
        Value::String(one) => vec![one.as_str()],
        Value::Array(words) => words.iter().filter_map(Value::as_str).collect(),
        _ => vec![],
    });
    // Its title is its command, for some.
    let commands = commands.chain(update["title"].as_str());
    places.chain(paths).any(review::is_secret)
        || commands
            .flat_map(|c| c.split(apart))
            .any(|word| !word.is_empty() && review::is_secret(word))
}

/// Without the block of code or the marks an agent wraps it in.
fn plain(text: &str) -> &str {
    let text = text.trim_matches('\n');
    let ticks = text.len() - text.trim_start_matches('`').len();
    let inner = text.split_once('\n').filter(|_| ticks >= 3);
    let inner = inner.and_then(|(_, rest)| rest.strip_suffix(&text[..ticks]));
    let text = inner.unwrap_or(text).trim_end_matches('\n');
    let open = text.strip_prefix("<tool_use_error>");
    open.and_then(|t| t.strip_suffix("</tool_use_error>"))
        .unwrap_or(text)
}

/// Without a terminal's colours and moves. Of a line written over itself, how it was left.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.next() {
                Some('[') => while chars.next().is_some_and(|c| !('@'..='~').contains(&c)) {},
                Some(']') => {
                    while let Some(c) = chars.next() {
                        if c == '\u{7}' || (c == '\u{1b}' && chars.next_if_eq(&'\\').is_some()) {
                            break;
                        }
                    }
                }
                _ => {}
            },
            '\r' if chars.peek().is_some_and(|c| !['\n', '\r'].contains(c)) => {
                out.truncate(out.rfind('\n').map_or(0, |i| i + 1));
            }
            c if c.is_control() && !['\n', '\t'].contains(&c) => {}
            c => out.push(c),
        }
    }
    out
}

fn clipped(text: &str) -> String {
    let count = text.chars().count();
    if count <= HEAD + TAIL {
        return text.to_owned();
    }
    let at = |n: usize| text.char_indices().nth(n).map_or(text.len(), |(i, _)| i);
    format!("{}\n…\n{}", &text[..at(HEAD)], &text[at(count - TAIL)..])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn told(updates: &[Value]) -> Option<String> {
        let mut output = Output::default();
        updates.iter().for_each(|u| output.hear(u));
        output.told()
    }
    fn text(status: &str, text: &str) -> Value {
        json!({"kind": "execute", "status": status, "content": [{"type": "content", "content": {"type": "text", "text": text}}]})
    }

    #[test]
    fn each_agent_in_its_way() {
        // Claude: what it is for first, then a block of code.
        let claude = [
            text("pending", "Runs the tests"),
            text("failed", "```console\nExit code 2\nno such file\n```"),
        ];
        assert_eq!(told(&claude).unwrap(), "Exit code 2\nno such file");
        assert_eq!(told(&claude[..1]), None);
        let refused = text(
            "failed",
            "```\n<tool_use_error>Not read yet</tool_use_error>\n```",
        );
        assert_eq!(told(&[refused]).unwrap(), "Not read yet");
        // Codex: in pieces, and its exit apart.
        let piece = |t: &str| json!({"_meta": {"terminal_output_delta": {"data": t}}});
        let codex = [
            json!({"kind": "execute", "status": "in_progress"}),
            piece("one\n"),
            piece("two\n"),
            json!({"status": "failed", "content": null, "_meta": {"terminal_exit": {"exit_code": 1}}}),
        ];
        assert_eq!(told(&codex).unwrap(), "Exit code 1\none\ntwo");
        // OpenCode: raw too.
        let raw = json!({"kind": "execute", "status": "failed", "rawOutput": {"error": "denied"}});
        assert_eq!(told(&[raw]).unwrap(), "denied");
    }

    #[test]
    fn what_it_read_is_said_only_if_it_failed() {
        let read = |status| json!({"kind": "read", "status": status, "content": [{"type": "content", "content": {"type": "text", "text": "hello"}}]});
        assert_eq!(told(&[read("completed")]), None);
        assert_eq!(told(&[read("failed")]).unwrap(), "hello");
    }

    #[test]
    fn nothing_of_a_file_of_keys() {
        let all = [
            json!({"rawInput": {"command": "cat app/.env.local | sort"}}),
            json!({"rawInput": {"command": ["bash", "-c", "type \"C:\\w\\.env\""]}}),
            json!({"rawInput": {"file_path": "C:/w/id_rsa"}}),
            json!({"locations": [{"path": "/w/.npmrc"}]}),
            json!({"title": "Get-Content .env"}),
        ];
        for first in all {
            assert_eq!(
                told(&[first.clone(), text("failed", "KEY=1")]),
                None,
                "{first}"
            );
        }
        let fine = json!({"rawInput": {"command": "npm test -- environment"}});
        assert_eq!(told(&[fine, text("completed", "ok")]).unwrap(), "ok");
    }

    #[test]
    fn without_colours_and_not_too_long() {
        let colours = "\u{1b}[31mred\u{1b}[0m\r\n10%\r100%\u{1b}]0;title\u{7}\n";
        assert_eq!(told(&[text("completed", colours)]).unwrap(), "red\n100%");
        let long = format!("start{}end", "ñ".repeat(9_000));
        let said = told(&[text("completed", &long)]).unwrap();
        assert!(said.starts_with("start") && said.ends_with("end"));
        assert_eq!(said.chars().count(), HEAD + TAIL + 3);
        assert_eq!(told(&[text("completed", "\n")]), None);
    }
}
