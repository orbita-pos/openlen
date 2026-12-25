//! One real review: `review_probe <claude|codex> <work folder> <data folder> <request file>`. One message, on the
//! person's plan and only on it. The work folder has `menu.js`, which another conversation is said to have changed.
//! It says yes to commands that only look, and no to everything else.

use len_desktop::{
    billing::Billing,
    claude::{self, Parts},
    codex::{self, Codex},
    files::Files,
    history::{Change, Edit, Folders, History, Origin, Review, Turn},
    review,
    runs::{Event, Key, Message, Runs},
};
use std::{env, fs, path::PathBuf, sync::mpsc, sync::Arc, time::Duration, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [who, work, data, request] = &args[..] else {
        return Err("claude|codex work data request".into());
    };
    let (work, data) = (PathBuf::from(work), PathBuf::from(data));
    let desktop = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let adapter = |name: &str| Parts {
        node: "node".into(),
        adapter: desktop.join(format!(
            "node_modules/@agentclientprotocol/{name}/dist/index.js"
        )),
        cwd: work.clone(),
    };
    let billing = Arc::new(Billing::new(data.join("billing.json")));
    let launch = if who == "codex" {
        let asks = Arc::new(Codex::new(env::temp_dir()));
        codex::launch(adapter("codex-acp"), asks, billing)
    } else {
        claude::launch(adapter("claude-agent-acp"), billing)
    };
    let grace = Duration::from_secs(5);
    let from = {
        let nobody = Arc::new(Billing::new(data.join("nobody.json")));
        let launch = claude::launch(adapter("claude-agent-acp"), nobody);
        Runs::new(launch, grace, History::new(data.join("from")))
    };
    let edit = Edit {
        path: work.join("menu.js").to_string_lossy().into(),
        line: Some(1),
        old: Some(fs::read_to_string(data.join("before.js"))?),
        new: fs::read_to_string(work.join("menu.js"))?,
        long: false,
        secret: false,
    };
    let turn = Turn {
        id: "1".into(),
        text: "Haz que visibles() acepte un límite y que total() sume con el IVA del 21 %".into(),
        changes: vec![Change {
            id: "e".into(),
            edits: vec![edit],
        }],
        ..Turn::default()
    };
    let place = Folders {
        cwd: Some(work.clone()),
        more: vec![],
        ..Folders::default()
    };
    let history = from.history();
    history.save(
        "x",
        &None,
        "from",
        None,
        None,
        &place,
        &Origin::default(),
        &turn,
    )?;
    let runs = Runs::new(launch, grace, History::new(data.join("threads")));
    let id = format!("probe-{}", std::process::id());
    let review = Review {
        of: "claude".into(),
        id: "from".into(),
        title: "Revisión".into(),
    };
    runs.begin_review(&id, &from, review)?;
    let held = Files::new(data.join("files"));
    let said = review::text(&[turn], Some(&work), &[]).ok_or("nothing")?;
    let shown = held.write(&id, "changes.md", said.as_bytes())?;
    let shown = serde_json::to_value(shown)?;
    let file = shown["id"].as_str().ok_or("id")?.to_owned();
    let message = Message {
        text: fs::read_to_string(request)?,
        files: held.find(&[file])?,
        plan_only: true,
        ..Message::default()
    };
    let key = Key {
        thread_id: id.clone(),
        run_id: "1".into(),
        project_id: "local".into(),
    };
    let (tx, rx) = mpsc::channel();
    let started = Instant::now();
    runs.start("main", key.clone(), message, move |u| {
        let _ = tx.send(u.event);
    })?;
    let mut answer = String::new();
    while let Ok(event) = rx.recv_timeout(Duration::from_secs(240)) {
        if let Event::Delta { text } = &event {
            answer += text;
            continue;
        }
        let at = started.elapsed().as_secs_f32();
        println!("{at:.1}s {}", serde_json::to_string(&event)?);
        match event {
            Event::Permission {
                id, title, options, ..
            } => {
                let looks = ["git diff", "git status", "ls", "cat ", "Get-Content", "rg "];
                let yes = looks.iter().any(|l| title.starts_with(l)) && !title.contains(['>', ';']);
                let word = if yes { "allow" } else { "reject" };
                let known = |id: &str| id.to_lowercase().contains(word);
                let option = options.iter().find(|o| known(&o.id)).or(options.last());
                runs.decide("main", &key, &id, &option.ok_or("options")?.id)?;
            }
            Event::End { .. } => break,
            _ => {}
        }
    }
    println!("ANSWER\n{answer}");
    runs.shutdown();
    Ok(())
}
