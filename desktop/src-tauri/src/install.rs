//! Installs the person's own agent with its makers' own installer, because they asked: the program comes from their house,
//! as it is, and stays theirs. Nothing is updated nor installed over what there is.

use crate::{
    acp::{hidden, say, Code, Tree},
    claude, codex,
    commands::Who,
    gemini,
    opencode_setup::free,
};
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

/// The biggest is there twice for a moment.
const ROOM: u64 = 1_000_000_000;
const LIMIT: Duration = Duration::from_secs(30 * 60);
/// The first time, the antivirus reads it whole.
const ANSWERS: Duration = Duration::from_secs(90);

pub struct Recipe {
    pub command: Command,
    /// Where the program is, once it is.
    pub program: fn() -> Option<PathBuf>,
    /// Where it leaves what it was bringing if it is cut short.
    pub leaves: Option<PathBuf>,
}

/// The ones their makers give in their own instructions.
fn source(who: Who) -> Option<&'static str> {
    match who {
        Who::Claude => Some("https://claude.ai/install.ps1"),
        Who::Codex => Some("https://chatgpt.com/codex/install.ps1"),
        Who::Gemini => Some("https://antigravity.google/cli/install.ps1"),
        Who::OpenCode | Who::Len => None,
    }
}

impl Recipe {
    pub fn of(who: Who) -> Option<Recipe> {
        let under = |var, rest| env::var_os(var).map(|d| PathBuf::from(d).join(rest));
        let (program, leaves): (fn() -> _, _) = match who {
            Who::Claude => (claude::program, under("USERPROFILE", ".claude/downloads")),
            Who::Codex => (codex::program, None),
            Who::Gemini => (
                gemini::program,
                under("LOCALAPPDATA", "antigravity/staging"),
            ),
            Who::OpenCode | Who::Len => return None,
        };
        Some(Recipe {
            command: powershell(source(who)?),
            program,
            leaves,
        })
    }
}

/// As their instructions say to run it, with nobody to answer questions.
fn powershell(url: &str) -> Command {
    let system = env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let own = r"System32\WindowsPowerShell\v1.0\powershell.exe";
    let mut command = hidden(Path::new(&system).join(own));
    command
        .args(["-NoLogo", "-NoProfile", "-NonInteractive"])
        .args(["-ExecutionPolicy", "Bypass", "-Command"])
        .arg(format!(
            "$ErrorActionPreference = 'Stop'; \
             [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             irm '{url}' | iex"
        ))
        // Another PowerShell's modules don't load in this one.
        .env_remove("PSModulePath")
        .env("CODEX_NON_INTERACTIVE", "1");
    command
}

/// What there is in that folder.
fn within(folder: Option<&PathBuf>) -> HashSet<PathBuf> {
    let files = folder.and_then(|f| fs::read_dir(f).ok());
    files
        .into_iter()
        .flatten()
        .flatten()
        .map(|f| f.path())
        .collect()
}

fn answers(program: &Path) -> bool {
    say(hidden(program).arg("--version"), ANSWERS).is_ok()
}

/// One at a time.
pub struct Installer {
    /// Where the installer works, and is thrown away after.
    scratch: PathBuf,
    room: u64,
    working: Mutex<()>,
    cancelled: AtomicBool,
}

struct Scratch<'a>(&'a Path);
impl Drop for Scratch<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0);
    }
}

impl Installer {
    pub fn new(scratch: PathBuf) -> Installer {
        Installer::with_room(scratch, ROOM)
    }

    pub fn with_room(scratch: PathBuf, room: u64) -> Installer {
        Installer {
            scratch,
            room,
            working: Mutex::default(),
            cancelled: AtomicBool::new(false),
        }
    }

    pub fn is_working(&self) -> bool {
        self.working.try_lock().is_err()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    /// Waits until it is there and answers.
    pub fn run(&self, mut recipe: Recipe) -> Result<(), Code> {
        let _one = self.working.try_lock().map_err(|_| "busy" as Code)?;
        self.cancelled.store(false, Ordering::SeqCst);
        if (recipe.program)().is_some() {
            return Ok(());
        }
        let _ = fs::remove_dir_all(&self.scratch);
        fs::create_dir_all(&self.scratch).map_err(|_| "noSpace" as Code)?;
        let scratch = Scratch(&self.scratch);
        if free(scratch.0).is_some_and(|free| free < self.room) {
            return Err("noSpace");
        }
        let there = within(recipe.leaves.as_ref());
        recipe
            .command
            .current_dir(scratch.0)
            .env("TEMP", scratch.0)
            .env("TMP", scratch.0);
        let done = self.wait(&mut recipe.command).and_then(|()| {
            let program = (recipe.program)().filter(|p| answers(p));
            program.map(drop).ok_or("installFailed")
        });
        if done.is_err() {
            for left in within(recipe.leaves.as_ref()).difference(&there) {
                let _ = fs::remove_file(left);
            }
            // Cut short while it was being put in its place: found the next time, it would be taken for a good one.
            if let Some(half) = (recipe.program)().filter(|p| !answers(p)) {
                let _ = fs::remove_file(half);
            }
        }
        done
    }

    fn wait(&self, command: &mut Command) -> Result<(), Code> {
        let child = command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "installFailed" as Code)?;
        let tree = Tree::hold(child, true).map_err(|_| "installFailed" as Code)?;
        let until = Instant::now() + LIMIT;
        loop {
            if self.cancelled.load(Ordering::SeqCst) {
                return Err("cancelled");
            }
            match tree.ended() {
                Ok(Some(status)) => return status.success().then_some(()).ok_or("installFailed"),
                Ok(None) if Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(150));
                }
                _ => return Err("installFailed"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_from_its_own_makers_and_the_others_from_nobody() {
        for (who, house) in [
            (Who::Claude, "https://claude.ai/"),
            (Who::Codex, "https://chatgpt.com/"),
            (Who::Gemini, "https://antigravity.google/"),
        ] {
            let recipe = Recipe::of(who).unwrap();
            let said: Vec<_> = recipe.command.get_args().collect();
            let last = said.last().unwrap().to_string_lossy().into_owned();
            assert!(last.contains(&format!("irm '{house}")), "{last}");
        }
        assert!(Recipe::of(Who::OpenCode).is_none());
        assert!(Recipe::of(Who::Len).is_none());
    }
}
