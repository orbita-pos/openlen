//! That an account in a folder of its own doesn't touch the usual one, with the person's own agent and no message:
//! `accounts_probe <empty folder> [codex|gemini]`. It says nothing of whose they are.

use len_desktop::{claude, codex::Codex, gemini::Gemini, models};
use std::{
    env,
    path::{Path, PathBuf},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let empty = PathBuf::from(env::args_os().nth(1).ok_or("an empty folder")?);
    match env::args().nth(2).as_deref() {
        Some("codex") => {
            of_codex(&empty);
            return Ok(());
        }
        Some("gemini") => return of_gemini(&empty),
        _ => {}
    }
    let usual = || models::limits(claude::command(None)?).map(|l| l.limits.len());
    println!("usual: {:?} limits", usual());
    println!("empty: {:?}", claude::whose(&empty).map(|_| "somebody"));
    let theirs = models::limits(claude::command(Some(&empty))?);
    println!("empty: {:?} limits", theirs.map(|l| l.limits.len()));
    println!("signed out: {:?}", claude::sign_out(&empty));
    println!("usual, after: {:?} limits", usual());
    Ok(())
}

fn of_gemini(empty: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let gemini = || Gemini::new(env::temp_dir(), "len-desktop-dev");
    let usual = || {
        let mut asked = gemini().status_of(None)?;
        Ok::<_, &str>(asked.output().map(|o| (o.status.success(), o.stdout)).ok())
    };
    let before = usual()?;
    let there = before.as_ref().is_some_and(|(there, _)| *there);
    println!("usual: signed in {there}");
    let status = gemini().status_of(Some(empty))?.output()?;
    println!("empty: signed in {}", status.status.success());
    println!("empty: {:?}", gemini().whose(empty).map(|_| "somebody"));
    let theirs = gemini().limits(Some(empty));
    println!("empty: {:?} limits", theirs.map(|l| l.limits.len()));
    // It isn't started: only whether it would be.
    println!(
        "may sign in: {:?}",
        gemini().sign_in(Some(empty)).map(|_| ())
    );
    println!("signed out: {:?}", gemini().sign_out(empty));
    println!("usual is the same: {}", usual()? == before);
    Ok(())
}

fn of_codex(empty: &Path) {
    // Another each time: nothing is answered from memory.
    let codex = || Codex::new(env::temp_dir());
    let usual = || codex().known(None).map(|(_, k)| (k.account, k.isolated));
    let before = usual();
    println!("usual: {:?}", before.as_ref().map(|(_, isolated)| isolated));
    println!("bare: {:?}", codex().whose(empty).map(|_| "somebody"));
    println!("prepared: {:?}", codex().prepare(empty));
    println!("empty: {:?}", codex().whose(empty).map(|_| "somebody"));
    let theirs = codex().limits(Some(empty));
    println!("empty: {:?} limits", theirs.map(|l| l.limits.len()));
    println!("signed out: {:?}", codex().sign_out(empty));
    println!("usual is the same: {}", usual() == before);
}
