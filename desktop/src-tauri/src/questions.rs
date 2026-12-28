//! The questions Claude asks with answers to choose from (its `AskUserQuestion`). Its adapter sends them as a form only to
//! who says it can show one. Any other form, like one of an MCP server's, isn't shown: it is told so, as before.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Answer {
    /// What is given back when it is chosen, too.
    pub label: String,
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

/// None when it isn't the form of Claude's questions, whole.
pub fn read(params: &Value) -> Option<Vec<Question>> {
    if params["mode"] != "form" || !params["toolCallId"].is_string() {
        return None;
    }
    let fields = params["requestedSchema"]["properties"].as_object()?;
    let text = |v: &Value| {
        v.as_str()
            .filter(|t| !t.trim().is_empty())
            .map(str::to_owned)
    };
    // A question, and beside it the field for an answer of the person's own.
    let many = fields.len() / 2;
    let mut all = Vec::with_capacity(many);
    for n in 0..many {
        let id = format!("question_{n}");
        let field = fields.get(&id)?;
        fields.get(&format!("{id}_custom"))?;
        let multi_select = field["type"] == "array";
        let options = match multi_select {
            true => &field["items"]["anyOf"],
            false => &field["oneOf"],
        };
        let options = options.as_array()?.iter().map(|o| {
            let label = text(&o["const"])?;
            let description = text(&o["description"]);
            Some(Answer { label, description })
        });
        all.push(Question {
            // With only one, it is what the form itself says.
            question: text(&field["description"])
                .or_else(|| text(&params["message"]).filter(|_| many == 1))?,
            header: text(&field["title"]),
            options: options.collect::<Option<_>>()?,
            multi_select,
            id,
        });
    }
    (many > 0 && fields.len() == many * 2).then_some(all)
}

/// The form filled in. None when that isn't an answer to these questions.
pub fn fill(asked: &[Question], said: &[Said]) -> Option<Value> {
    let mut content = serde_json::Map::new();
    for one in said {
        let question = asked.iter().find(|q| q.id == one.id)?;
        let offered = |label: &String| question.options.iter().any(|o| o.label == *label);
        if !one.selected.iter().all(offered) || (!question.multi_select && one.selected.len() > 1) {
            return None;
        }
        if question.multi_select && !one.selected.is_empty() {
            content.insert(one.id.clone(), json!(one.selected));
        } else if let Some(label) = one.selected.first() {
            content.insert(one.id.clone(), json!(label));
        }
        if let Some(own) = one
            .custom
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
        {
            content.insert(format!("{}_custom", one.id), json!(own));
        }
    }
    (!content.is_empty()).then(|| json!({"action": "accept", "content": content}))
}

/// The person would rather not answer: Claude hears it and goes on.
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
        let all = read(&two()).unwrap();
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
        assert_eq!(read(&one).unwrap()[0].question, "Which colour?");
    }

    #[test]
    fn no_other_form_is_shown() {
        // A server's, that may ask for a password; one with a field more; one without a step; a page to open.
        assert!(read(&form(json!({"password": {"type": "string"}}))).is_none());
        assert!(read(&form(
            json!({"question_0": {"type": "string"}, "question_0_custom": {}})
        ))
        .is_none());
        let mut more = two();
        more["requestedSchema"]["properties"]["token"] = json!({"type": "string"});
        assert!(read(&more).is_none());
        let mut loose = two();
        loose["toolCallId"] = Value::Null;
        assert!(read(&loose).is_none());
        let mut url = two();
        url["mode"] = json!("url");
        assert!(read(&url).is_none());
        assert!(read(&form(json!({}))).is_none());
    }

    #[test]
    fn fills_the_form_only_with_what_was_offered() {
        let asked = read(&two()).unwrap();
        let both = [
            said("question_0", &["Red (Recommended)"], None),
            said("question_1", &["Home", "Menu"], Some(" Blog ")),
        ];
        assert_eq!(
            fill(&asked, &both).unwrap(),
            json!({"action": "accept", "content": {"question_0": "Red (Recommended)", "question_1": ["Home", "Menu"], "question_1_custom": "Blog"}})
        );
        assert_eq!(
            fill(&asked, &[said("question_0", &[], Some("Green"))]).unwrap()["content"],
            json!({"question_0_custom": "Green"})
        );
        assert!(fill(&asked, &[said("question_0", &["Green"], None)]).is_none());
        assert!(fill(
            &asked,
            &[said("question_0", &["Red (Recommended)", "Blue"], None)]
        )
        .is_none());
        assert!(fill(&asked, &[said("question_9", &["Blue"], None)]).is_none());
        assert!(fill(&asked, &[]).is_none());
        assert!(fill(&asked, &[said("question_0", &[], Some("  "))]).is_none());
    }
}
