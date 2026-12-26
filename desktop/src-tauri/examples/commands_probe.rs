//! What the box would offer with a real agent: `commands_probe <claude|codex|gemini|opencode> <work folder> <data
//! folder> [opencode's own folder]`. No message is sent.

use len_desktop::{
    billing::{changers, Billing},
    claude::{self, Parts},
    codex::{self, Codex},
    gemini::{self, Gemini},
    history::History,
    opencode::{self, OpenCode},
    runs::Runs,
};
use std::{env, path::PathBuf, sync::Arc, time::Duration, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [who, work, data, rest @ ..] = &args[..] else {
        return Err("claude|codex|gemini|opencode work data [opencode]".into());
    };
    // Opened from an agent's terminal, it would answer with what that one runs on, not with the person's plan.
    for name in changers(env::vars_os().filter_map(|(n, _)| n.into_string().ok())) {
        env::remove_var(name);
    }
    let (work, data) = (PathBuf::from(work), PathBuf::from(data));
    let desktop = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let own = data.join("own");
    std::fs::create_dir_all(&own)?;
    let adapter = |name: &str| Parts {
        node: "node".into(),
        adapter: desktop.join(format!(
            "node_modules/@agentclientprotocol/{name}/dist/index.js"
        )),
        cwd: own.clone(),
    };
    let billing = Arc::new(Billing::new(data.join("billing.json")));
    let launch = match &**who {
        "claude" => claude::launch(adapter("claude-agent-acp"), billing),
        "codex" => {
            let asks = Arc::new(Codex::new(env::temp_dir()));
            codex::launch(adapter("codex-acp"), asks, billing)
        }
        "gemini" => {
            let asks = Arc::new(Gemini::new(env::temp_dir(), "len-desktop-dev"));
            gemini::launch(own.clone(), asks, billing)
        }
        _ => {
            let its = rest.first().ok_or("opencode's own folder")?;
            opencode::launch(own.clone(), Arc::new(OpenCode::new(its.into())))
        }
    };
    let history = History::new(data.join("threads"));
    let runs = Runs::new(launch, Duration::from_secs(5), history);
    runs.move_to("probe", work);
    let started = Instant::now();
    match runs.commands("probe") {
        Ok(all) => {
            for one in &all {
                let written = one.insert.as_deref().unwrap_or("");
                println!("/{} {written} | {}", one.name, one.description);
            }
            println!("{} commands", all.len());
        }
        Err(code) => println!("none: {code}"),
    }
    println!("{:.1}s", started.elapsed().as_secs_f32());
    let started = Instant::now();
    let all = runs.mentionable("probe");
    let some: Vec<_> = all.iter().take(8).collect();
    let took = started.elapsed().as_secs_f32();
    println!("{} files and folders in {took:.2}s: {some:?}", all.len());
    runs.shutdown();
    Ok(())
}
