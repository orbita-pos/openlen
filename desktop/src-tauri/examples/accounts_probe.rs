//! That an account in a folder of its own doesn't touch the usual one, with the person's Claude Code and no message:
//! `accounts_probe <empty folder>`. It says nothing of whose they are.

use len_desktop::{claude, models};
use std::{env, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let empty = PathBuf::from(env::args_os().nth(1).ok_or("an empty folder")?);
    let usual = || models::limits(claude::command(None)?).map(|l| l.limits.len());
    println!("usual: {:?} limits", usual());
    println!("empty: {:?}", claude::whose(&empty).map(|_| "somebody"));
    let theirs = models::limits(claude::command(Some(&empty))?);
    println!("empty: {:?} limits", theirs.map(|l| l.limits.len()));
    println!("signed out: {:?}", claude::sign_out(&empty));
    println!("usual, after: {:?} limits", usual());
    Ok(())
}
