//! Signing in to Claude Code without a terminal: its own command opens the person's browser and keeps what it is given.
//! Nothing of the account passes through here.

use crate::acp::{hidden, Code, Tree};
use std::{
    ffi::OsStr,
    io,
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(10 * 60);

/// One at a time: a new one takes the place of the one before.
#[derive(Default)]
pub struct SignIn(Mutex<Option<Arc<Tree>>>);

impl SignIn {
    /// Waits until the person finishes in the browser, or somebody cancels.
    pub fn run(&self, program: &OsStr, args: &[&str]) -> Result<(), Code> {
        let child = hidden(program)
            .args(args)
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
        if let Some(before) = self.0.lock().unwrap().replace(mine.clone()) {
            before.kill();
        }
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
        let mut current = self.0.lock().unwrap();
        if !current.as_ref().is_some_and(|c| Arc::ptr_eq(c, &mine)) {
            return Err("cancelled");
        }
        *current = None;
        done.then_some(()).ok_or("signInFailed")
    }

    pub fn cancel(&self) {
        if let Some(current) = self.0.lock().unwrap().take() {
            current.kill();
        }
    }
}
