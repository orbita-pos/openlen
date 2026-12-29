//! OpenCode as the app has it, made ready and used in a folder apart: `opencode_probe <data folder> <work folder>`.
//! It sends nothing, and works also while it isn't offered. After them, `connect` signs in with the link that it writes,
//! `code` stops once it has one, `leave` signs out, and `talk` sends three messages, which spend the plan of whoever is
//! signed in: never their balance.

use len_desktop::{
    files::Attached,
    history::History,
    models::Pick,
    opencode::{self, OpenCode},
    opencode_setup::{Package, Setup},
    runs::{Event, Key, Message, Runs},
};
use std::{
    env, fs,
    path::PathBuf,
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<PathBuf> = env::args_os().skip(1).map(Into::into).collect();
    let [data, work, talk @ ..] = &args[..] else {
        return Err("data work [talk]".into());
    };
    let started = Instant::now();
    let took = || started.elapsed().as_secs_f32();
    let setup = Setup::new(data.join("opencode"), Package::pinned());
    let done = setup.run(|done, all| {
        if (done * 100 / all).is_multiple_of(20) {
            println!("{:.0}s {} %", took(), done * 100 / all);
        }
    });
    println!("ready: {done:?} in {:.1}s", took());
    let home = data.join("opencode");
    let program = Package::pinned().program(&home).ok_or("notInstalled")?;
    let asks = Arc::new(OpenCode::of(home, program, vec![]));
    let what = talk.first().and_then(|t| t.to_str()).unwrap_or_default();
    if matches!(what, "connect" | "code") {
        let hears = |code: &str| println!("{:.1}s code {code}", took());
        let said = asks.connect(asks.begins(), hears, |url| {
            println!("{url}");
            if what == "code" {
                asks.cancel();
            }
        });
        println!("connected: {said:?} at {:.1}s", took());
    }
    if what == "leave" {
        println!("left: {:?}", asks.disconnect());
    }
    let offer = asks.offer()?;
    println!("models at {:.1}s, first {:?}", took(), offer.model);
    for m in &offer.models {
        println!("  {} | {} | balance {}", m.id, m.name, m.credits);
    }
    if what != "talk" {
        return Ok(());
    }
    let runs = || {
        let launch = opencode::launch(data.join("own"), asks.clone());
        let history = History::new(data.join("threads"));
        Runs::new(launch, Duration::from_secs(5), history)
    };
    let (extra, id) = (data.join("extra"), format!("probe-{}", std::process::id()));
    fs::create_dir_all(&extra)?;
    fs::write(extra.join("dato.txt"), "melocoton")?;
    let first = runs();
    first.move_to(&id, work.clone());
    first.add_folder(&id, extra.clone());
    let there = extra.join("dato.txt");
    let ask = format!("Read {} and create nota.txt in the current folder with its word. Use your tools for files, not commands.", there.display());
    turn(&first, &id, "1", &ask, vec![], true);
    println!("nota.txt: {:?}", fs::read_to_string(work.join("nota.txt")));
    first.shutdown();
    // As after closing the app.
    let second = runs();
    let path = data.join("red.png");
    let size = fs::metadata(&path)?.len();
    let name = "red.png".into();
    let ask = "What word did you write before? And what colour is this picture?";
    turn(
        &second,
        &id,
        "2",
        ask,
        vec![Attached { name, path, size }],
        false,
    );
    let ask = "Run exactly this command: echo hola > orden.txt";
    turn(&second, &id, "3", ask, vec![], false);
    println!("orden.txt is there: {}", work.join("orden.txt").exists());
    second.shutdown();
    Ok(())
}

fn turn(runs: &Runs, id: &str, run: &str, text: &str, files: Vec<Attached>, yes: bool) {
    let key = Key {
        thread_id: id.into(),
        run_id: run.into(),
        project_id: "local".into(),
    };
    let message = Message {
        text: text.into(),
        pick: Pick {
            mode: Some("default".into()),
            ..Pick::default()
        },
        files,
        ..Message::default()
    };
    let (tx, rx) = mpsc::channel();
    let started = Instant::now();
    println!("--- {run}");
    let sink = move |u: len_desktop::runs::Update| drop(tx.send(u.event));
    if let Err(code) = runs.start("main", key.clone(), message, sink) {
        return println!("not started: {code}");
    }
    let mut answer = String::new();
    while let Ok(event) = rx.recv_timeout(Duration::from_secs(120)) {
        if let Event::Delta { text } = &event {
            answer.push_str(text);
            continue;
        }
        let said = serde_json::to_string(&event).unwrap_or_default();
        let said: String = said.chars().take(420).collect();
        println!("{:.1}s {said}", started.elapsed().as_secs_f32());
        match event {
            Event::Permission { id, options, .. } => {
                let option = options.iter().find(|o| o.label.contains("llow") == yes);
                let done = option.map(|o| runs.decide("main", &key, &id, &o.id));
                println!("     {} {done:?}", if yes { "yes" } else { "no" });
            }
            Event::End { .. } => break,
            _ => {}
        }
    }
    println!("ANSWER {answer}");
}
