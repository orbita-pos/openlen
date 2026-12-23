//! That an account in a folder of its own doesn't touch the usual one, with the person's own agent and no message:
//! `accounts_probe <empty folder> [codex]`. It says nothing of whose they are.

use len_desktop::{claude, codex::Codex, models};
use std::{
    env,
    path::{Path, PathBuf},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let empty = PathBuf::from(env::args_os().nth(1).ok_or("an empty folder")?);
    if env::args().nth(2).as_deref() == Some("codex") {
        of_codex(&empty);
        return Ok(());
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
