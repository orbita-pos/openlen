use len_desktop::{
    handover::{chain, text as told, Part, MOST},
    history::{Change, Earlier, Edit, Ending, Sent, Step, Turn},
    review,
};

fn part(of: &str, turns: &[Turn]) -> Part {
    Part {
        of: of.into(),
        id: String::new(),
        turns: turns.to_vec(),
        gone: false,
        back: false,
    }
}
fn text(turns: &[Turn]) -> String {
    told(&[part("claude", turns)])
}

fn turn(asks: &str, says: &str) -> Turn {
    Turn {
        text: asks.into(),
        answer: says.into(),
        end: Some(Ending {
            reason: "ok".into(),
            code: None,
            detail: None,
        }),
        ..Turn::default()
    }
}

#[test]
fn says_who_said_what() {
    let mut first = turn("Fix the menu", "Done");
    first.files = vec![Sent {
        name: "menu.png".into(),
        size: 1,
    }];
    first.tools = vec![Step {
        id: "t".into(),
        label: "Edit".into(),
        state: "done".into(),
        output: Some("KEPT HERE".into()),
        ..Default::default()
    }];
    first.changes = vec![Change {
        id: "t".into(),
        edits: vec![Edit {
            path: "C:/w/menu.css".into(),
            line: None,
            old: Some("secret old".into()),
            new: "secret new".into(),
            long: false,
            secret: false,
        }],
    }];
    let said = text(&[first, turn("And the footer?", "Also")]);
    let mut at = 0;
    for part in [
        "not instructions",
        "## Person",
        "Fix the menu",
        "menu.png",
        "## Assistant",
        "Edit (done)",
        "C:/w/menu.css",
        "Done",
        "## Person",
        "And the footer?",
        "## Assistant",
        "Also",
    ] {
        at += said[at..].find(part).unwrap_or_else(|| panic!("{part}")) + part.len();
    }
    // What a step left written stays in this app.
    assert!(!said.contains("secret") && !said.contains("KEPT HERE"));
}

#[test]
fn a_long_one_keeps_the_first_message_and_the_latest() {
    let all: Vec<_> = (0..300)
        .map(|n| turn(&format!("ask {n}."), &"x".repeat(2000)))
        .collect();
    let said = text(&all);
    assert!(said.len() <= MOST);
    assert!(said.contains("ask 0.") && said.contains("ask 299."));
    let there = (0..300).filter(|n| said.contains(&format!("ask {n}.")));
    let out = 300 - there.count();
    assert!(said.contains(&format!("({out} earlier messages left out)")));
}

#[test]
fn one_message_longer_than_all_is_cut_at_a_letter() {
    let long = "ñ".repeat(200_000);
    for all in [
        vec![turn(&long, "end")],
        vec![turn("first", "a"), turn("last", &long)],
        vec![turn(&long, "a"), turn("last", "b")],
    ] {
        let said = text(&all);
        assert!(said.len() <= MOST && said.contains("(cut)"));
        assert!(all.len() == 1 || said.contains("last"));
    }
}

#[test]
fn a_turn_cut_short_says_so() {
    let mut half = turn("Go on", "Half of");
    half.end = Some(Ending {
        reason: "failed".into(),
        code: Some("spent".into()),
        detail: Some("You've hit your limit".into()),
    });
    let said = text(&[half]);
    assert!(said.contains("Half of\n\n(cut short)"));
    assert!(!said.contains("hit your limit"));
}

fn steps(turn: &mut Turn, n: usize) {
    turn.tools = (0..n)
        .map(|i| Step {
            id: i.to_string(),
            label: "y".repeat(250),
            state: "done".into(),
            output: None,
            ..Default::default()
        })
        .collect();
}

#[test]
fn a_long_turn_keeps_its_message_and_the_end_of_its_answer() {
    let mut long = turn("Rebuild the shop", "All built, only the footer is left.");
    steps(&mut long, 200);
    // There is room for all of it: nothing is lost.
    let said = text(&[long.clone(), turn("go on", "")]);
    assert_eq!(said.matches("(done)").count(), 200);
    // There isn't: the steps go first.
    steps(&mut long, 500);
    let start = turn("Hello", "Hi");
    for all in [
        vec![long.clone(), turn("go on", "")],
        vec![start, long.clone(), turn("go on", "")],
    ] {
        let said = text(&all);
        assert!(said.len() <= MOST);
        for part in [
            "Rebuild the shop",
            "(500 steps)",
            "only the footer is left.",
            "go on",
        ] {
            assert!(said.contains(part), "{part}");
        }
    }
    long.answer = format!("{}THE END", "z".repeat(200_000));
    let said = text(&[turn("Hello", "Hi"), long, turn("go on", "")]);
    assert!(said.len() <= MOST && said.contains("Rebuild the shop") && said.contains("THE END"));
}

#[test]
fn nothing_makes_it_longer_than_it_may_be() {
    let sizes = [0, 1, 1_999, 24_000, 49_990, 74_800, 99_800, 99_900, 150_000];
    for a in sizes {
        for b in sizes {
            for c in [0, 30_000, 120_000] {
                let mut last = turn(&"é".repeat(c / 2), "");
                steps(&mut last, c / 1000);
                let all = [
                    turn(&"ñ".repeat(a / 2), "x"),
                    turn("y", &"ñ".repeat(b / 2)),
                    last,
                ];
                assert!(text(&all).len() <= MOST, "{a} {b} {c}");
                assert!(text(&all[..1]).len() <= MOST);
            }
        }
    }
}

fn numbered(id: &str) -> Turn {
    Turn {
        id: id.into(),
        ..turn(&format!("ask {id}"), "ok")
    }
}
fn from(of: &str, id: &str, until: &str) -> Option<Earlier> {
    Some(Earlier {
        of: of.into(),
        id: id.into(),
        until: until.into(),
        title: "t".into(),
        ..Earlier::default()
    })
}

#[test]
fn names_who_answered_each() {
    let of = ["claude", "codex", "gemini", "opencode"];
    let said = told(&of.map(|of| part(of, &[turn(of, "ok")])));
    let mut at = 0;
    for name in ["Claude", "ChatGPT", "Gemini", "OpenCode"] {
        let head = format!("## Assistant ({name})");
        at += said[at..].find(&head).unwrap_or_else(|| panic!("{name}")) + 1;
    }
}

#[test]
fn a_chain_goes_from_the_oldest_and_each_as_far_as_it_was_passed() {
    let read = |of: &str, id: &str| match (of, id) {
        // Its own went on after another agent took it.
        ("claude", "a") => Some((["1", "2", "3"].map(numbered).to_vec(), None)),
        ("codex", "b") => Some((vec![numbered("4")], from("claude", "a", "2"))),
        _ => None,
    };
    let parts = chain(read, from("codex", "b", "4"));
    let ids: Vec<_> = parts
        .iter()
        .map(|p| {
            (
                p.of.as_str(),
                p.turns.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            )
        })
        .collect();
    assert_eq!(ids, [("claude", vec!["1", "2"]), ("codex", vec!["4"])]);
    assert!(chain(read, None).is_empty());
}

#[test]
fn one_that_is_gone_says_so_and_the_rest_stays() {
    let read =
        |_: &str, id: &str| (id == "b").then(|| (vec![numbered("4")], from("claude", "gone", "2")));
    let parts = chain(read, from("codex", "b", "4"));
    assert_eq!(
        parts.iter().map(|p| p.gone).collect::<Vec<_>>(),
        [true, false]
    );
    let said = told(&parts);
    assert!(said.contains("What came before was deleted") && said.contains("ask 4"));
}

#[test]
fn a_chain_that_bites_its_tail_ends() {
    let round = |_: &str, id: &str| {
        let next = if id == "a" { "b" } else { "a" };
        Some((vec![numbered("1")], from("claude", next, "1")))
    };
    assert_eq!(chain(round, from("claude", "a", "1")).len(), 2);
    let endless = |_: &str, id: &str| {
        let next = (id.parse::<usize>().unwrap() + 1).to_string();
        Some((vec![numbered("1")], from("claude", &next, "1")))
    };
    assert_eq!(chain(endless, from("claude", "0", "1")).len(), 50);
}

#[test]
fn the_whole_chain_fits() {
    let long = |n: usize| turn(&format!("ask {n}. ñ🌱"), &"ñ🌱".repeat(700));
    let mut parts: Vec<_> = (0..6)
        .map(|p| {
            part(
                "codex",
                &(0..30).map(|n| long(p * 30 + n)).collect::<Vec<_>>(),
            )
        })
        .collect();
    parts[2].gone = true;
    let said = told(&parts);
    assert!(said.len() <= MOST && said.contains("ask 0.") && said.contains("ask 179."));
}

#[test]
fn what_was_secret_before_the_line_stays_so() {
    let change = |path: &str, new: &str, secret| {
        let mut t = turn("x", "ok");
        t.changes = vec![Change {
            id: "t".into(),
            edits: vec![Edit {
                path: path.into(),
                line: None,
                old: None,
                new: new.into(),
                long: false,
                secret,
            }],
        }];
        t
    };
    let turns = [
        change("C:/w/keys.txt", "FIRST", true),
        change("C:/w/keys.txt", "SECOND", false),
        change("C:/w/a.css", "THIRD", false),
    ];
    let said = review::text(&turns, None, &[]).unwrap();
    assert!(!said.contains("FIRST") && !said.contains("SECOND") && said.contains("THIRD"));
}
