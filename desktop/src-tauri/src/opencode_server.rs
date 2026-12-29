//! An OpenCode opened only to ask it something: who is signed in and with which models, or to sign them in or out. It
//! listens on this computer alone, with a password of its own, and goes when this does. No message goes through it.

use crate::acp::{hidden, Code, Tree};
use serde_json::Value;
use std::{
    ffi::OsString,
    io::{BufRead, BufReader},
    path::Path,
    process::{ChildStdin, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};
use ureq::{http::Request, Agent};

/// The first time it takes long to open.
const LIMIT: Duration = Duration::from_secs(60);
/// It gives its own requests to the house five seconds.
const ANSWER: Duration = Duration::from_secs(20);
const PAUSE: Duration = Duration::from_millis(100);

pub struct Server {
    http: Agent,
    url: String,
    key: String,
    tree: Tree,
    /// It ends by itself once this is closed.
    _input: Option<ChildStdin>,
}

impl Server {
    /// Comes back once it knows its accounts and its models.
    pub fn open(
        program: &Path,
        args: &[OsString],
        env: Vec<(OsString, OsString)>,
        folder: &Path,
    ) -> Result<Server, Code> {
        let mut secret = [0u8; 32];
        getrandom::fill(&mut secret).map_err(|_| "startFailed" as Code)?;
        let secret: String = secret.iter().map(|b| format!("{b:02x}")).collect();
        let mut command = hidden(program);
        for (name, _) in std::env::vars_os() {
            if crate::opencode::clears(&name.to_string_lossy().to_uppercase()) {
                command.env_remove(name);
            }
        }
        let mut child = command
            .args(args)
            .args(["serve", "--stdio", "--port", "0"])
            .current_dir(folder)
            .envs(env)
            .env("OPENCODE_PASSWORD", &secret)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // It may name private paths and nobody reads it.
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "notInstalled" as Code)?;
        let input = child.stdin.take();
        let output = child.stdout.take().expect("piped");
        let tree = Tree::hold(child, true).map_err(|_| "startFailed" as Code)?;
        let (tell, told) = mpsc::channel();
        std::thread::spawn(move || {
            let mut lines = BufReader::new(output).lines().map_while(Result::ok);
            let _ = tell.send(lines.next());
            // Read to the end, or it would stop at a full pipe.
            lines.for_each(drop);
        });
        let until = Instant::now() + LIMIT;
        let first = told.recv_timeout(LIMIT).ok().flatten();
        let first: Option<Value> = first.and_then(|l| serde_json::from_str(&l).ok());
        let url = first.as_ref().and_then(|f| f["url"].as_str());
        let url = url.filter(|u| u.starts_with("http://127.0.0.1:"));
        let http = Agent::config_builder()
            .timeout_global(Some(ANSWER))
            // Straight to it: nothing of the person's in between.
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .build()
            .new_agent();
        use base64::{engine::general_purpose::STANDARD, Engine};
        let server = Server {
            http,
            url: url.ok_or("startFailed")?.to_owned(),
            key: format!("Basic {}", STANDARD.encode(format!("opencode:{secret}"))),
            tree,
            _input: input,
        };
        // Until its parts are there it says that it has neither accounts nor models.
        loop {
            let parts = server.call("GET", "/api/plugin", None)?;
            if parts["data"].as_array().is_some_and(|p| !p.is_empty()) {
                return Ok(server);
            }
            if Instant::now() > until {
                return Err("startFailed");
            }
            std::thread::sleep(PAUSE);
        }
    }

    pub fn call(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value, Code> {
        let failed = |_| "startFailed" as Code;
        let request = Request::builder()
            .method(method)
            .uri(format!("{}{path}", self.url))
            .header("authorization", &self.key)
            .header("content-type", "application/json");
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let request = request.body(body).map_err(|_| "startFailed" as Code)?;
        let mut answer = self.http.run(request).map_err(failed)?;
        if !answer.status().is_success() {
            return Err("startFailed");
        }
        let said = answer.body_mut().read_to_string().map_err(failed)?;
        if said.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&said).map_err(|_| "startFailed")
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.tree.kill();
    }
}
