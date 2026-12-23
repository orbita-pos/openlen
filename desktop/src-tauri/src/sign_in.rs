//! Signing in to Claude Code without a terminal: its own command opens the person's browser and keeps what it is given.
//! Nothing of the account passes through here.

use crate::acp::{Code, Tree};
use std::{
    io,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(10 * 60);

/// One at a time: a new one takes the place of the one before.
#[derive(Default)]
pub struct SignIn(Mutex<Now>);

#[derive(Default)]
struct Now {
    /// Which one it is: cancelled or replaced, it is another.
    turn: u64,
    open: Option<Arc<Tree>>,
}
impl Now {
    fn next(&mut self) -> u64 {
        if let Some(open) = self.open.take() {
            open.kill();
        }
        self.turn += 1;
        self.turn
    }
}

impl SignIn {
    /// Waits until the person finishes in the browser, or somebody cancels.
    pub fn run(&self, command: Command) -> Result<(), Code> {
        self.run_once(|| Ok(command))
    }

    /// `ready` may take a few seconds: cancelled meanwhile, nothing opens.
    pub fn run_once(&self, ready: impl FnOnce() -> Result<Command, Code>) -> Result<(), Code> {
        let turn = self.0.lock().unwrap().next();
        let mut command = ready()?;
        let mut now = self.0.lock().unwrap();
        if now.turn != turn {
            return Err("cancelled");
        }
        let child = command
            .stdin(Stdio::null())
            // It holds the link of this one sign-in.
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| match e.kind() {
                io::ErrorKind::NotFound => "notInstalled",
                _ => "signInFailed",
            })?;
        // Only itself: the browser it opens is the person's.
        let mine = Arc::new(Tree::hold(child, false).map_err(|_| "signInFailed" as Code)?);
        now.open = Some(mine.clone());
        drop(now);
        let until = Instant::now() + LIMIT;
        let done = loop {
            match mine.ended() {
                Ok(Some(status)) => break status.success(),
                Ok(None) if Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(150))
                }
                _ => break false,
            }
        };
        mine.kill();
        let mut now = self.0.lock().unwrap();
        if now.turn != turn {
            return Err("cancelled");
        }
        now.open = None;
        done.then_some(()).ok_or("signInFailed")
    }

    pub fn cancel(&self) {
        self.0.lock().unwrap().next();
    }
}
