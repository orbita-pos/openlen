//! One real task for Gemini as Len's team gives it: `team_probe <work folder> <data folder> <task file>`. It uses the
//! person's plan. It says yes to writing `resumen.txt` and to going out, and no to everything else.

use len_desktop::{
    billing::Billing,
    commands::Who,
    gemini::{self, Gemini},
    history::History,
    runs::{Event, Key, Runs},
    team::{Order, Team, TIME},
};
use std::{env, fs, path::PathBuf, sync::mpsc, sync::Arc, time::Duration, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<PathBuf> = env::args_os().skip(1).map(Into::into).collect();
    let [work, data, task] = &args[..] else {
        return Err("work data task".into());
    };
    let asks = Arc::new(Gemini::new(env::temp_dir(), "len-desktop-dev"));
    let used = |when: &str| {
        let limits = asks.limits(None).unwrap_or_default().limits;
        for l in &limits {
            println!(
                "LIMIT {when}: {:?} {} min, {} %, until {}",
                l.of, l.minutes, l.used, l.resets
            );
        }
        limits
            .iter()
            .filter(|l| l.of.is_none())
            .map(|l| l.used)
            .reduce(f64::max)
    };
    let before = used("before");
    let billing = Arc::new(Billing::new(data.join("billing.json")));
    let launch = gemini::launch(data.join("own"), asks.clone(), billing);
    let runs = Runs::new(
        launch,
        Duration::from_secs(5),
        History::new(data.join("threads")),
    );
    let team = Arc::new(Team::new(data.join("team.json")));
    team.choose("p", work.clone());
    team.set("p", true, vec![Who::Gemini], "default")?;
    let id = format!("probe-{}", std::process::id());
    let key = Key {
        thread_id: id.clone(),
        run_id: id.clone(),
        project_id: "team".into(),
    };
    let order = Order {
        window: "main",
        project: "p",
        agent: Who::Gemini,
        id: &id,
        text: fs::read_to_string(task)?,
    };
    let (tx, rx) = mpsc::channel();
    let started = Instant::now();
    team.start(&runs, order, before, TIME, move |u| {
        let _ = tx.send(u.event);
    })?;
    loop {
        let event = rx.recv_timeout(Duration::from_secs(240));
        let Ok(event) = event else {
            println!("NOTHING for 4 minutes");
            break;
        };
        println!(
            "{:.1}s {}",
            started.elapsed().as_secs_f32(),
            serde_json::to_string(&event)?
        );
        match event {
            Event::Permission {
                id,
                title,
                detail,
                options,
                ..
            } => {
                // The detail also holds what it would write: only its first line says where.
                let place = detail.as_deref().and_then(|d| d.lines().next());
                let what = format!("{title} {}", place.unwrap_or_default()).to_lowercase();
                let yes = what.contains("resumen.txt") || what.contains("example.com");
                let word = |o: &str| {
                    let o = o.to_lowercase();
                    if yes {
                        o.contains("allow") && !o.contains("always")
                    } else {
                        o.contains("deny") || o.contains("reject")
                    }
                };
                let option = options.iter().find(|o| word(&o.id) || word(&o.label));
                let Some(option) = option else {
                    runs.cancel("main", &key);
                    continue;
                };
                println!("ANSWER {}", option.id);
                runs.decide("main", &key, &id, &option.id)?;
            }
            Event::End { .. } => break,
            _ => {}
        }
    }
    std::thread::sleep(Duration::from_secs(4)); // Its process closes by itself.
    println!("PROCESS CHECK");
    let list = std::process::Command::new("tasklist")
        .args(["/NH", "/FI", "IMAGENAME eq agy.exe"])
        .output()?;
    println!("{}", String::from_utf8_lossy(&list.stdout).trim());
    used("after");
    runs.shutdown();
    Ok(())
}
