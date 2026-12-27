//! One real family: `family_probe <work folder> <data folder> <request file>`. A chat of Claude's is asked to have two
//! files written in other chats; every card it proposes is pressed, and it goes on by itself with what they brought. On
//! the person's plans and only on them. It says yes only to what names a file of the work folder's, and stops after six
//! turns whatever happens.

use len_desktop::{
    accounts::Accounts,
    billing::Billing,
    claude::{self, Parts},
    codex::Codex,
    commands::{self, Who},
    doorway::Doorway,
    family::{ChatRef, Family, News},
    gemini::{self, Gemini},
    history::History,
    homes::Homes,
    len::{self, Credential, Len},
    len_local::Local,
    models::Pick,
    runs::{Event, Key, Message, Runs},
};
use std::{
    env, fs,
    path::PathBuf,
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};

const TURNS: usize = 6;
const LONGEST: Duration = Duration::from_secs(180);
const QUIET: Duration = Duration::from_secs(10);
const ALL: Duration = Duration::from_secs(480);

enum Heard {
    Family(News),
    Turn(ChatRef, Key, Box<Event>),
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [work, data, request] = &args[..] else {
        return Err("work data request".into());
    };
    let (work, data) = (PathBuf::from(work), PathBuf::from(data));
    let desktop = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let grace = Duration::from_secs(5);
    let claude = {
        let parts = Parts {
            node: "node".into(),
            adapter: desktop
                .join("node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js"),
            cwd: work.clone(),
        };
        let billing = Arc::new(Billing::new(data.join("billing.json")));
        let history = History::new(data.join("threads"));
        let none = Arc::new(Accounts::none());
        Runs::with_accounts(claude::launch(parts, billing), grace, history, none)
    };
    let asks = Arc::new(Gemini::new(env::temp_dir(), "len-desktop-dev"));
    let gemini = {
        let billing = Arc::new(Billing::new(data.join("billing-gemini.json")));
        let launch = gemini::launch(work.clone(), asks.clone(), billing);
        let history = History::new(data.join("threads-gemini"));
        Runs::with_accounts(launch, grace, history, Arc::new(Accounts::none()))
    };
    let all = vec![(Who::Claude, claude.clone()), (Who::Gemini, gemini.clone())];
    let (codex, place) = (Codex::new(env::temp_dir()), work.clone());
    let nobody = Len::new(len::home(), Box::new(Credential::new("")));
    let local = Local::new(Arc::new(nobody), data.join("len"));
    let used = move |who, _: &_| {
        let limits = commands::limits_of((&codex, &asks, &local), who, None, &place);
        println!("PLAN {who:?} {:?}", limits.as_ref().map(|l| &l.limits));
        limits
    };
    let homes = Homes::new(all.clone(), Box::new(used));
    let family = Arc::new(Family::new(data.join("family.json"), homes));
    let answers = family.clone();
    let doorway = Doorway::new(Arc::new(move |chat, tool, given| {
        let said = answers.call(chat, tool, given);
        println!("TOOL {chat:?} {tool} {given}\n  -> {said:?}");
        said.map(|text| vec![serde_json::json!({"type": "text", "text": text})])
    }));
    for (who, runs) in all {
        runs.join(who, family.clone(), doorway.clone());
    }

    let (tx, rx) = mpsc::channel();
    let news = tx.clone();
    family.watch(move |one| drop(news.send(Heard::Family(one))));
    let of = |who: Who| if who == Who::Claude { &claude } else { &gemini };
    let mut turns = 0;
    let mut say = |chat: &ChatRef, text: String, sent: Option<&str>| {
        turns += 1;
        if turns > TURNS {
            return Err("too many turns");
        }
        println!("TURN {turns} {chat:?} {sent:?}");
        let key = Key {
            thread_id: chat.id.clone(),
            run_id: format!("r{turns}"),
            project_id: "local".into(),
        };
        let message = Message {
            text,
            plan_only: true,
            pick: Pick {
                mode: Some("acceptEdits".into()),
                ..Pick::default()
            },
            ..Message::default()
        };
        let (tx, whose) = (tx.clone(), chat.clone());
        of(chat.of).say("main", key, message, sent, move |u| {
            let _ = tx.send(Heard::Turn(whose.clone(), u.key, Box::new(u.event)));
        })
    };

    let top = ChatRef {
        of: Who::Claude,
        id: format!("probe-{}", std::process::id()),
    };
    claude.move_to(&top.id, work.clone());
    let started = Instant::now();
    say(&top, fs::read_to_string(request)?, None)?;
    let (mut working, mut waiting) = (1, vec![]);
    loop {
        // With nobody at work, a little more: nothing should come.
        let wait = if working == 0 { QUIET } else { LONGEST };
        let left = ALL.saturating_sub(started.elapsed());
        let Ok(heard) = rx.recv_timeout(wait.min(left)) else {
            println!("STILL AT WORK {working}");
            break;
        };
        let at = started.elapsed().as_secs_f32();
        match heard {
            Heard::Family(News::Card { card }) => {
                println!("{at:.1}s CARD {}", serde_json::to_string(&card)?);
                if card.child.is_none() && card.trouble.is_none() && !waiting.contains(&card.id) {
                    waiting.push(card.id.clone());
                }
            }
            Heard::Family(News::Send { id, chat }) => {
                println!("{at:.1}s GOES ON {chat:?}");
                working += 1;
                say(&chat, String::new(), Some(&id))?;
            }
            Heard::Turn(chat, key, event) => {
                let whole = serde_json::to_string(&event)?;
                println!("{at:.1}s {:?} {whole}", chat.of);
                match *event {
                    Event::Permission { id, options, .. } => {
                        let ours = ["precios.txt", "horario.txt"];
                        let yes = ours.iter().any(|f| whole.contains(f));
                        let word = if yes { "allow" } else { "reject" };
                        let known = |id: &str| id.to_lowercase().contains(word);
                        let option = options.iter().find(|o| known(&o.id)).or(options.last());
                        let option = option.ok_or("options")?;
                        println!("  ANSWERED {}", option.id);
                        of(chat.of).decide("main", &key, &id, &option.id)?;
                    }
                    Event::End { .. } => {
                        working -= 1;
                        // As the person does: once it has finished talking.
                        if chat == top {
                            for id in waiting.drain(..) {
                                let done = family.press(&id, true, None, false);
                                println!("PRESSED {done:?}");
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    claude.shutdown();
    gemini.shutdown();
    Ok(())
}
