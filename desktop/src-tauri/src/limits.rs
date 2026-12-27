//! How much of the person's plan is used, as each agent itself says it. Nothing here is worth stopping for: an agent
//! that answers in another way just has no limits to show.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Limit {
    /// How long it lasts.
    pub minutes: u64,
    /// Only for these models; absent, for all.
    pub of: Option<String>,
    /// Out of a hundred.
    pub used: f64,
    /// When it begins again, as the agent writes it: a date, or seconds since 1970.
    pub resets: Value,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Limits {
    pub plan: Option<String>,
    pub limits: Vec<Limit>,
    /// Of what is paid with them, as Len.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credits: Option<Credits>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Credits {
    pub balance: f64,
    /// What the plan gives each month.
    pub allotment: f64,
}

const HOURS: u64 = 5 * 60;
const WEEK: u64 = 7 * 24 * 60;

fn text(v: &Value) -> Option<String> {
    v.as_str().map(str::to_owned)
}
fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

/// Claude Code's `get_usage`. Without a plan there are none.
pub fn of_claude(said: &Value) -> Limits {
    let all = &said["rate_limits"];
    let one = |v: &Value, minutes, of| {
        let used = v["utilization_precise"].as_f64();
        Some(Limit {
            minutes,
            of,
            used: used.or_else(|| v["utilization"].as_f64())?,
            resets: v["resets_at"].clone(),
        })
    };
    let own = |name: &str| Some(name.to_owned());
    let mut limits = vec![
        one(&all["five_hour"], HOURS, None),
        one(&all["seven_day"], WEEK, None),
        one(&all["seven_day_opus"], WEEK, own("Opus")),
        one(&all["seven_day_sonnet"], WEEK, own("Sonnet")),
    ];
    limits.extend(list(&all["model_scoped"]).map(|m| one(m, WEEK, text(&m["display_name"]))));
    Limits {
        plan: text(&said["subscription_type"]),
        limits: limits.into_iter().flatten().collect(),
        credits: None,
    }
}

/// Codex's `account/rateLimits/read`.
pub fn of_codex(said: &Value) -> Limits {
    let main = &said["rateLimits"];
    let two = |set: &Value, of: Option<String>| {
        ["primary", "secondary"].map(|which| {
            let v = &set[which];
            Some(Limit {
                minutes: v["windowDurationMins"].as_u64()?,
                of: of.clone(),
                used: v["usedPercent"].as_f64()?,
                resets: v["resetsAt"].clone(),
            })
        })
    };
    let more = said["rateLimitsByLimitId"].as_object();
    let more = more.into_iter().flat_map(|m| m.values());
    let more = more.filter(|m| m["limitId"] != main["limitId"] && m["limitName"].is_string());
    let more = more.flat_map(|m| two(m, text(&m["limitName"])));
    Limits {
        plan: text(&main["planType"]),
        limits: two(main, None).into_iter().chain(more).flatten().collect(),
        credits: None,
    }
}

/// Antigravity's `usage --json`. It says what is left, by groups of models: the first is Google's own.
pub fn of_gemini(said: &Value) -> Limits {
    let groups = list(&said["command"]["data"]["groups"]).enumerate();
    let limits = groups.flat_map(|(i, group)| {
        let of = (i > 0).then(|| text(&group["name"])).flatten();
        let mut its: Vec<_> = list(&group["buckets"])
            .filter_map(|b| {
                // It leaves out what is zero: with a time to come back and no figure, nothing is left.
                let left = b["remaining_fraction"].as_f64();
                let left = left.or_else(|| b["reset_time"].is_string().then_some(0.0))?;
                Some(Limit {
                    minutes: match b["window"].as_str()? {
                        "5h" => HOURS,
                        "weekly" => WEEK,
                        _ => return None,
                    },
                    of: of.clone(),
                    used: (1.0 - left) * 100.0,
                    resets: b["reset_time"].clone(),
                })
            })
            .collect();
        its.sort_by_key(|l| l.minutes);
        its
    });
    Limits {
        plan: None,
        limits: limits.collect(),
        credits: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn seen(limits: &Limits) -> Vec<(u64, Option<&str>, i64)> {
        let all = limits.limits.iter();
        all.map(|l| (l.minutes, l.of.as_deref(), l.used.round() as i64))
            .collect()
    }

    #[test]
    fn claudes() {
        let of = of_claude(&json!({"subscription_type": "pro", "rate_limits": {
            "five_hour": {"utilization": 38, "utilization_precise": 37.6, "resets_at": "2026-12-22T22:50:00+00:00"},
            "seven_day": {"utilization": 42, "resets_at": null}, "seven_day_opus": null,
            "model_scoped": [{"display_name": "Fable", "utilization": 7, "resets_at": null}, {"display_name": "Other", "utilization": null}],
        }}));
        assert_eq!(of.plan.as_deref(), Some("pro"));
        assert_eq!(
            seen(&of),
            [
                (300, None, 38),
                (10080, None, 42),
                (10080, Some("Fable"), 7)
            ]
        );
        assert!(of_claude(&json!({"rate_limits": null})).limits.is_empty());
    }

    #[test]
    fn codexs() {
        let set = |id: &str, name: Value, used: u64| {
            json!({"limitId": id, "limitName": name, "planType": "plus", "secondary": null,
                "primary": {"usedPercent": used, "windowDurationMins": 300, "resetsAt": 1797983986}})
        };
        let main = set("codex", Value::Null, 3);
        let of = of_codex(&json!({"rateLimits": main, "rateLimitsByLimitId": {
            "codex": main, "x": set("x", json!("Astra"), 9)}}));
        assert_eq!(of.plan.as_deref(), Some("plus"));
        assert_eq!(seen(&of), [(300, None, 3), (300, Some("Astra"), 9)]);
        assert_eq!(of_codex(&Value::Null), Limits::default());
    }

    #[test]
    fn geminis() {
        let bucket = |window: &str, left: f64| json!({"window": window, "remaining_fraction": left, "reset_time": "2026-12-25T20:02:24Z"});
        let group = |name: &str| json!({"name": name, "buckets": [bucket("weekly", 0.1), bucket("5h", 1.0)]});
        let of = of_gemini(
            &json!({"command": {"data": {"groups": [group("Gemini Models"), group("Claude and GPT models")]}}}),
        );
        let theirs = Some("Claude and GPT models");
        assert_eq!(
            seen(&of),
            [
                (300, None, 0),
                (10080, None, 90),
                (300, theirs, 0),
                (10080, theirs, 90)
            ]
        );
        let bare = json!({"window": "5h"});
        let spent = json!({"window": "weekly", "reset_time": "2026-12-25T20:02:24Z"});
        let of = of_gemini(
            &json!({"command": {"data": {"groups": [{"name": "Gemini Models", "buckets": [bare, spent]}]}}}),
        );
        assert_eq!(seen(&of), [(10080, None, 100)]);
    }
}
