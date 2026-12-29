//! The questions an agent asks with answers to choose from. They come as a form only to who says it can show one, and each
//! agent fills the form in its own way. Any other form, like one of an MCP server's, isn't shown: it is told so.

use crate::dialect::Dialect;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Answer {
    pub label: String,
    /// What its agent calls it.
    #[serde(skip)]
    value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    pub question: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    pub options: Vec<Answer>,
    pub multi_select: bool,
    /// The field for an answer of the person's own. Without it, it goes in the question's.
    #[serde(skip)]
    own: Option<String>,
}

/// What the person said to one of them: what they chose, what they wrote, or both.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Said {
    pub id: String,
    #[serde(default)]
    pub selected: Vec<String>,
    #[serde(default)]
    pub custom: Option<String>,
}

/// How Codex says that it is the person's own answer.
const NONE_OF_THESE: &str = "None of the above";

/// The questions of a form: the field of each one, and the one for an answer of the person's own.
fn asked_in(dialect: Dialect, params: &Value) -> Option<Vec<(String, String)>> {
    let schema = &params["requestedSchema"];
    let fields = schema["properties"].as_object()?;
    let numbered = |start: &str, end: &str| {
        let number = |id: &String| id.strip_prefix(start)?.parse::<usize>().ok();
        let mut all: Vec<_> = fields.keys().filter_map(number).collect();
        all.sort_unstable();
        let both = |n| (format!("{start}{n}"), format!("{start}{n}{end}"));
        all.into_iter().map(both).collect::<Vec<_>>()
    };
    match dialect {
        Dialect::Claude => params["toolCallId"]
            .as_str()
            .map(|_| numbered("question_", "_custom")),
        Dialect::OpenCode => Some(numbered("q", "_custom")),
        Dialect::Gemini => Some(numbered("q", "_other")),
        // Of a step, its names are the model's and their order is only in what is required. While it goes on working it
        // asks without a step, and numbers them.
        Dialect::Codex => {
            let ids: Vec<String> = if params["toolCallId"].is_string() {
                let ids = schema["required"].as_array()?.iter();
                ids.map(|id| id.as_str().map(str::to_owned))
                    .collect::<Option<_>>()?
            } else if params["_meta"]["codex"]["delivery"] == "async" {
                numbered("question_", "").into_iter().map(|q| q.0).collect()
            } else {
                return None;
            };
            let both = |id: &String| {
                let codex = &fields.get(id)?["_meta"]["codex"];
                // What is a secret isn't written in a chat.
                (codex["isSecret"] == false).then_some(())?;
                let note = fields.iter().find(|(_, f)| {
                    let codex = &f["_meta"]["codex"];
                    codex["role"] == "user_note" && codex["questionId"] == *id
                });
                Some((id.clone(), note.map(|(n, _)| n.clone()).unwrap_or_default()))
            };
            ids.iter().map(both).collect()
        }
        Dialect::Len => None,
    }
}

/// None when it isn't the form of that agent's questions, whole.
pub fn read(dialect: Dialect, params: &Value) -> Option<Vec<Question>> {
    if params["mode"] != "form" {
        return None;
    }
    let fields = params["requestedSchema"]["properties"].as_object()?;
    let asked = asked_in(dialect, params)?;
    let many = asked.len();
    let text = |v: &Value| {
        v.as_str()
            .filter(|t| !t.trim().is_empty())
            .map(str::to_owned)
    };
    // These two say the question where the others say what it is about.
    let titled = matches!(dialect, Dialect::Codex | Dialect::Gemini);
    let mut all = Vec::with_capacity(many);
    let mut seen = 0;
    for (id, own) in asked {
        let field = fields.get(&id)?;
        let own = fields.contains_key(&own).then_some(own);
        seen += 1 + usize::from(own.is_some());
        let multi_select = field["type"] == "array";
        let options = match multi_select {
            true => &field["items"]["anyOf"],
            false => &field["oneOf"],
        };
        let mut read = vec![];
        for o in options.as_array().into_iter().flatten() {
            let value = text(&o["const"])?;
            if dialect == Dialect::Codex && own.is_some() && value == NONE_OF_THESE {
                continue;
            }
            // Claude's says there which one it recommends.
            let named = (dialect != Dialect::Claude).then(|| text(&o["title"]));
            read.push(Answer {
                label: named.flatten().unwrap_or_else(|| value.clone()),
                description: text(&o["description"]),
                value,
            });
        }
        // The card lets the person write their own: there has to be where. And two that read the same can't be told apart.
        let mut labels: Vec<_> = read.iter().map(|o| &o.label).collect();
        labels.sort_unstable();
        labels.dedup();
        let bare = read.is_empty() && !multi_select && titled;
        if labels.len() != read.len() || !(bare || own.is_some() && !read.is_empty()) {
            return None;
        }
        let (title, description) = (text(&field["title"]), text(&field["description"]));
        let (question, header) = match titled {
            true => (title, description),
            false => (description, title),
        };
        all.push(Question {
            // With only one, it is what the form itself says.
            question: question.or_else(|| text(&params["message"]).filter(|_| many == 1))?,
            header,
            options: read,
            multi_select,
            own,
            id,
        });
    }
    (many > 0 && fields.len() == seen).then_some(all)
}

/// The form filled in. None when that isn't an answer to these questions.
pub fn fill(dialect: Dialect, asked: &[Question], said: &[Said]) -> Option<Value> {
    let mut content = serde_json::Map::new();
    for one in said {
        let question = asked.iter().find(|q| q.id == one.id)?;
        let value = |label: &String| {
            let chosen = question.options.iter().find(|o| o.label == *label)?;
            Some(chosen.value.clone())
        };
        let mut chosen: Vec<String> = one.selected.iter().map(value).collect::<Option<_>>()?;
        if !question.multi_select && chosen.len() > 1 {
            return None;
        }
        let own = one.custom.as_deref().map(str::trim);
        if let Some(own) = own.filter(|t| !t.is_empty()) {
            if dialect == Dialect::Codex && question.own.is_some() && chosen.is_empty() {
                chosen.push(NONE_OF_THESE.into());
            }
            let place = question.own.as_ref().unwrap_or(&one.id);
            content.insert(place.clone(), json!(own));
        }
        if question.multi_select && !chosen.is_empty() {
            content.insert(one.id.clone(), json!(chosen));
        } else if let Some(value) = chosen.first() {
            content.insert(one.id.clone(), json!(value));
        }
    }
    (!content.is_empty()).then(|| json!({"action": "accept", "content": content}))
}

/// What a form that nobody answers is told: it isn't shown, or its turn is over. Codex and Gemini hear any answer as the person's, and with an error
/// they do as if they hadn't asked, or ask by writing.
pub fn unseen(dialect: Dialect, id: &Value) -> Value {
    match dialect {
        Dialect::Codex | Dialect::Gemini => {
            json!({"id": id, "error": {"code": -32603, "message": "It can't be shown here"}})
        }
        _ => json!({"id": id, "result": gone()}),
    }
}

/// The person would rather not answer: the agent hears it and goes on.
pub fn skipped() -> Value {
    json!({"action": "decline"})
}

/// Nobody answered.
pub fn gone() -> Value {
    json!({"action": "cancel"})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form(fields: Value) -> Value {
        json!({"mode": "form", "sessionId": "s", "toolCallId": "t", "message": "Which colour?",
            "requestedSchema": {"type": "object", "properties": fields}})
    }
    fn two() -> Value {
        form(json!({
            "question_0": {"type": "string", "title": "Colour", "description": "Which colour?",
                "oneOf": [{"const": "Red (Recommended)", "title": "Red", "description": "Warm"}, {"const": "Blue", "title": "Blue"}]},
            "question_0_custom": {"type": "string", "title": "Other"},
            "question_1": {"type": "array", "description": "Which pages?", "items": {"anyOf": [{"const": "Home"}, {"const": "Menu"}]}},
            "question_1_custom": {"type": "string", "title": "Other"},
        }))
    }
    fn said(id: &str, selected: &[&str], custom: Option<&str>) -> Said {
        Said {
            id: id.into(),
            selected: selected.iter().map(|s| s.to_string()).collect(),
            custom: custom.map(Into::into),
        }
    }

    #[test]
    fn reads_claudes_questions_in_order() {
        let all = read(Dialect::Claude, &two()).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(
            (all[0].question.as_str(), all[0].header.as_deref()),
            ("Which colour?", Some("Colour"))
        );
        assert_eq!(all[0].options[0].description.as_deref(), Some("Warm"));
        assert_eq!((all[0].multi_select, all[1].multi_select), (false, true));
        // Only one: the form says what it is about.
        let one = form(
            json!({"question_0": {"type": "string", "oneOf": [{"const": "Red"}]}, "question_0_custom": {"type": "string"}}),
        );
        assert_eq!(
            read(Dialect::Claude, &one).unwrap()[0].question,
            "Which colour?"
        );
    }

    #[test]
    fn no_other_form_is_shown() {
        // A server's, that may ask for a password; one with a field more; one without a step; a page to open.
        assert!(read(
            Dialect::Claude,
            &form(json!({"password": {"type": "string"}}))
        )
        .is_none());
        assert!(read(
            Dialect::Claude,
            &form(json!({"question_0": {"type": "string"}, "question_0_custom": {}}))
        )
        .is_none());
        let mut more = two();
        more["requestedSchema"]["properties"]["token"] = json!({"type": "string"});
        assert!(read(Dialect::Claude, &more).is_none());
        let mut loose = two();
        loose["toolCallId"] = Value::Null;
        assert!(read(Dialect::Claude, &loose).is_none());
        let mut url = two();
        url["mode"] = json!("url");
        assert!(read(Dialect::Claude, &url).is_none());
        assert!(read(Dialect::Claude, &form(json!({}))).is_none());
    }

    #[test]
    fn fills_the_form_only_with_what_was_offered() {
        let asked = read(Dialect::Claude, &two()).unwrap();
        let both = [
            said("question_0", &["Red (Recommended)"], None),
            said("question_1", &["Home", "Menu"], Some(" Blog ")),
        ];
        assert_eq!(
            fill(Dialect::Claude, &asked, &both).unwrap(),
            json!({"action": "accept", "content": {"question_0": "Red (Recommended)", "question_1": ["Home", "Menu"], "question_1_custom": "Blog"}})
        );
        assert_eq!(
            fill(
                Dialect::Claude,
                &asked,
                &[said("question_0", &[], Some("Green"))]
            )
            .unwrap()["content"],
            json!({"question_0_custom": "Green"})
        );
        assert!(fill(
            Dialect::Claude,
            &asked,
            &[said("question_0", &["Green"], None)]
        )
        .is_none());
        assert!(fill(
            Dialect::Claude,
            &asked,
            &[said("question_0", &["Red (Recommended)", "Blue"], None)]
        )
        .is_none());
        assert!(fill(
            Dialect::Claude,
            &asked,
            &[said("question_9", &["Blue"], None)]
        )
        .is_none());
        assert!(fill(Dialect::Claude, &asked, &[]).is_none());
        assert!(fill(
            Dialect::Claude,
            &asked,
            &[said("question_0", &[], Some("  "))]
        )
        .is_none());
    }

    #[test]
    fn opencodes_come_back_as_it_wants_them() {
        let form = json!({"mode": "form", "sessionId": "s", "message": "Questions", "requestedSchema": {"type": "object", "properties": {
            "q0": {"type": "string", "title": "Colour", "description": "Which colour?", "oneOf": [{"const": "Red", "title": "Red"}, {"const": "Blue", "title": "Blue"}]},
            "q0_custom": {"type": "string", "title": "Colour (other)"},
            "q1": {"type": "array", "title": "Pages", "description": "Which pages?", "items": {"anyOf": [{"const": "Home", "title": "Home"}]}},
            "q1_custom": {"type": "string", "title": "Pages (other)"},
        }}});
        let asked = read(Dialect::OpenCode, &form).unwrap();
        assert_eq!(
            (asked[0].question.as_str(), asked[0].header.as_deref()),
            ("Which colour?", Some("Colour"))
        );
        let both = [
            said("q0", &[], Some("Green")),
            said("q1", &["Home"], Some("Blog")),
        ];
        assert_eq!(
            fill(Dialect::OpenCode, &asked, &both).unwrap()["content"],
            json!({"q0_custom": "Green", "q1": ["Home"], "q1_custom": "Blog"})
        );
        // Of another agent, they aren't its questions.
        assert!(read(Dialect::Claude, &form).is_none());
        assert!(read(Dialect::Gemini, &form).is_none());
    }

    #[test]
    fn geminis_answers_go_by_their_number() {
        let form = json!({"mode": "form", "sessionId": "s", "message": "The agent has a question.", "requestedSchema": {"type": "object", "properties": {
            "q1": {"type": "string", "title": "Which colour?", "oneOf": [{"const": "1", "title": "Red"}, {"const": "2", "title": "Blue"}]},
            "q1_other": {"type": "string", "title": "Other", "description": "Optional free-form answer to: Which colour?"},
        }}});
        let asked = read(Dialect::Gemini, &form).unwrap();
        assert_eq!(asked[0].question, "Which colour?");
        assert_eq!(asked[0].options[1].label, "Blue");
        let fill = |said: Said| fill(Dialect::Gemini, &asked, &[said]);
        assert_eq!(
            fill(said("q1", &["Blue"], None)).unwrap()["content"],
            json!({"q1": "2"})
        );
        assert_eq!(
            fill(said("q1", &[], Some("Green"))).unwrap()["content"],
            json!({"q1_other": "Green"})
        );
        assert!(fill(said("q1", &["2"], None)).is_none());
        let mut same = form.clone();
        same["requestedSchema"]["properties"]["q1"]["oneOf"][1]["title"] = json!("Red");
        assert!(read(Dialect::Gemini, &same).is_none());
    }

    #[test]
    fn codexs_keep_their_order_and_their_way_of_saying_another() {
        let meta = |secret: bool| json!({"codex": {"isOther": true, "isSecret": secret}});
        let form = json!({"mode": "form", "sessionId": "s", "toolCallId": "t", "message": "Codex needs your input to continue.",
        "requestedSchema": {"type": "object", "required": ["z", "a"], "properties": {
            "a": {"type": "string", "title": "What name?", "_meta": meta(false)},
            "z": {"type": "string", "title": "Which colour?", "description": "Colour", "_meta": meta(false),
                "oneOf": [{"const": "Red", "title": "Red"}, {"const": NONE_OF_THESE, "title": NONE_OF_THESE}]},
            "z_note": {"type": "string", "title": "Additional answer or note",
                "_meta": {"codex": {"questionId": "z", "role": "user_note", "isSecret": false}}},
        }}});
        let asked = read(Dialect::Codex, &form).unwrap();
        assert_eq!(
            (asked[0].question.as_str(), asked[0].header.as_deref()),
            ("Which colour?", Some("Colour"))
        );
        assert_eq!((asked[0].options.len(), asked[1].options.len()), (1, 0));
        let both = [said("z", &[], Some("Green")), said("a", &[], Some("Ana"))];
        assert_eq!(
            fill(Dialect::Codex, &asked, &both).unwrap()["content"],
            json!({"z": NONE_OF_THESE, "z_note": "Green", "a": "Ana"})
        );
        // A secret, and one of nobody knows what.
        let mut secret = form.clone();
        secret["requestedSchema"]["properties"]["a"]["_meta"] = meta(true);
        assert!(read(Dialect::Codex, &secret).is_none());
        let mut loose = form.clone();
        loose["toolCallId"] = Value::Null;
        assert!(read(Dialect::Codex, &loose).is_none());
        // While it goes on working: numbered, and nothing is required.
        let one = |name: &str| json!({"type": "string", "title": name, "_meta": meta(false), "oneOf": [{"const": "Red", "title": "Red"}]});
        let note = |id: &str| json!({"type": "string", "_meta": {"codex": {"questionId": id, "role": "user_note", "isSecret": false}}});
        let aside = json!({"mode": "form", "sessionId": "s", "_meta": {"codex": {"delivery": "async"}}, "requestedSchema": {"type": "object", "properties": {
            "question_10": one("Last?"), "question_10_note": note("question_10"),
            "question_2": one("First?"), "question_2_note": note("question_2"),
        }}});
        let asked = read(Dialect::Codex, &aside).unwrap();
        let names: Vec<_> = asked.iter().map(|q| q.question.as_str()).collect();
        assert_eq!(names, ["First?", "Last?"]);
        assert!(unseen(Dialect::Codex, &json!(1))["error"].is_object());
        assert!(unseen(Dialect::Claude, &json!(1))["result"].is_object());
    }
}
