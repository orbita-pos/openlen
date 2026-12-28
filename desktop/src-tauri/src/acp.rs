//! One ACP agent process: JSON-RPC over its stdio, and the certainty that it dies with us.

use crate::dialect::Dialect;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::OsString,
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, ExitStatus, Output, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

/// Why a turn could not start or end well. The interface puts the words.
pub type Code = &'static str;

pub struct Launch {
    pub program: OsString,
    pub args: Vec<OsString>,
    /// Where a conversation works when nobody chooses another folder.
    pub cwd: PathBuf,
    pub dialect: Dialect,
    /// Runs before every process: nothing starts when the account isn't the one the person agreed to.
    pub check: Check,
    /// Says yes for the person to what they have already allowed, when the agent itself can't be told.
    pub lets: Option<Lets>,
    /// Which variables of this app's environment the agent doesn't get, by their name in capitals.
    pub clears: Option<fn(&str) -> bool>,
    /// The model a message goes with, or why it can't go. Absent, the agent decides.
    pub serves: Option<Serves>,
    /// What the agent may ask of this app besides the protocol's: only Len, of OpenLen.
    pub calls: Option<Calls>,
}
/// Whether it was one of those. It is heard on the reader's thread: it mustn't wait there.
pub type Calls = Arc<dyn Fn(&Arc<Conn>, &Value) -> bool + Send + Sync>;
pub type Serves = Arc<dyn Fn(Option<&str>) -> Result<String, Code> + Send + Sync>;
/// How much it asks now, what it asks for, the conversation's folders and its account's.
pub type Lets = Arc<dyn Fn(&str, &Value, &[PathBuf], Option<&Path>) -> bool + Send + Sync>;
/// For the folder it will work in: a folder can bring its own settings, and with them another way of paying. And in
/// which account's: absent, the usual one.
pub type Check = Box<dyn Fn(&Path, Option<&Path>) -> Result<Ready, Code> + Send + Sync>;

pub struct Ready {
    /// The agent's own program, when it moves: in the place of the launch's.
    pub program: Option<OsString>,
    /// After the launch's.
    pub args: Vec<OsString>,
    /// Whose account it is, so that nobody reads another's conversations. Never their address.
    pub account: String,
    /// What pays, when it isn't the person's own plan: a process is only good for the one it began with.
    pub way: Option<String>,
    pub env: Vec<(OsString, OsString)>,
    /// Why nothing can be sent with it all the same. Whose it is is known, and what it said can be read.
    pub cant: Option<Code>,
}

#[derive(Debug, Clone)]
pub enum Fail {
    Exited,
    Timeout,
    Rpc { code: i64, message: String },
}
type Answer = Box<dyn FnOnce(Result<Value, Fail>) + Send>;

/// A command with no console window of its own: the app has no visible terminal.
pub fn hidden(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// What a short command says. One that takes longer than `limit` is closed, and says nothing.
pub fn say(command: &mut Command, limit: Duration) -> io::Result<Output> {
    ask(command.stderr(Stdio::null()), limit)
}

/// The same, once it has been told all of that.
pub fn say_to(command: &mut Command, told: Vec<u8>, limit: Duration) -> io::Result<Output> {
    ask_with(command.stderr(Stdio::null()), Some(told), limit)
}

/// Also what it complains of.
pub fn say_all(command: &mut Command, limit: Duration) -> io::Result<Output> {
    ask(command.stderr(Stdio::piped()), limit)
}

fn ask(command: &mut Command, limit: Duration) -> io::Result<Output> {
    ask_with(command, None, limit)
}

fn ask_with(command: &mut Command, told: Option<Vec<u8>>, limit: Duration) -> io::Result<Output> {
    let until = Instant::now() + limit;
    let command = command.stdin(match told {
        Some(_) => Stdio::piped(),
        None => Stdio::null(),
    });
    let mut child = command.stdout(Stdio::piped()).spawn()?;
    if let (Some(mut input), Some(told)) = (child.stdin.take(), told) {
        // It may answer before it has heard it all.
        std::thread::spawn(move || drop(input.write_all(&told)));
    }
    fn read(mut from: impl io::Read + Send + 'static) -> mpsc::Receiver<Vec<u8>> {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut said = vec![];
            let _ = from.read_to_end(&mut said);
            let _ = tx.send(said);
        });
        rx
    }
    let errors = child.stderr.take().map(read);
    let rx = read(child.stdout.take().expect("piped"));
    let stdout = rx.recv_timeout(limit);
    while let Ok(stdout) = &stdout {
        if let Some(status) = child.try_wait()? {
            let left = until.saturating_duration_since(Instant::now());
            let errors = errors.and_then(|e| e.recv_timeout(left).ok());
            let (stdout, stderr) = (stdout.clone(), errors.unwrap_or_default());
            return Ok(Output {
                status,
                stdout,
                stderr,
            });
        }
        if Instant::now() >= until {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err(io::ErrorKind::TimedOut.into())
}

pub struct Conn {
    input: Mutex<Option<ChildStdin>>,
    /// `None` once the process has closed its side.
    waiting: Mutex<Option<HashMap<u64, Answer>>>,
    next: AtomicU64,
    tree: Tree,
}

impl Conn {
    pub fn open(
        launch: &Launch,
        env: &[(OsString, OsString)],
        on_message: impl Fn(&Arc<Conn>, Value) + Send + 'static,
    ) -> io::Result<Arc<Conn>> {
        Conn::start(&launch.program, launch, (&[], env), on_message)
    }

    /// `on_message` gets the agent's notifications and requests, in order, on the reader's thread.
    pub fn start(
        program: &OsString,
        launch: &Launch,
        (more, env): (&[OsString], &[(OsString, OsString)]),
        on_message: impl Fn(&Arc<Conn>, Value) + Send + 'static,
    ) -> io::Result<Arc<Conn>> {
        let mut command = hidden(program);
        if let Some(clears) = launch.clears {
            for (name, _) in std::env::vars_os() {
                if clears(&name.to_string_lossy().to_uppercase()) {
                    command.env_remove(name);
                }
            }
        }
        let mut child = command
            .args(&launch.args)
            .args(more)
            .current_dir(&launch.cwd)
            .envs(env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // It may name private paths and nobody reads it.
            .stderr(Stdio::null())
            .spawn()?;
        let input = child.stdin.take();
        let output = child.stdout.take().expect("piped");
        let conn = Arc::new(Conn {
            input: Mutex::new(input),
            waiting: Mutex::new(Some(HashMap::new())),
            next: AtomicU64::new(1),
            tree: Tree::hold(child, true)?,
        });
        // Weak: a connection nobody uses is dropped, and its process with it.
        let weak = Arc::downgrade(&conn);
        std::thread::spawn(move || {
            let mut lines = BufReader::new(output).split(b'\n');
            while let Some(Ok(line)) = lines.next() {
                let Some(conn) = weak.upgrade() else { return };
                let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                if message.get("method").is_some() {
                    on_message(&conn, message);
                } else {
                    conn.answered(message);
                }
            }
            if let Some(conn) = weak.upgrade() {
                conn.closed();
            }
        });
        Ok(conn)
    }

    fn answered(&self, mut message: Value) {
        let Some(id) = message["id"].as_u64() else {
            return;
        };
        let answer = self
            .waiting
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|w| w.remove(&id));
        if let Some(answer) = answer {
            answer(match message.get("error") {
                Some(e) => Err(Fail::Rpc {
                    code: e["code"].as_i64().unwrap_or(0),
                    message: e["message"].as_str().unwrap_or("").to_owned(),
                }),
                None => Ok(message["result"].take()),
            });
        }
    }

    fn closed(&self) {
        let waiting = self.waiting.lock().unwrap().take();
        for (_, answer) in waiting.into_iter().flatten() {
            answer(Err(Fail::Exited));
        }
    }

    pub fn is_closed(&self) -> bool {
        self.waiting.lock().unwrap().is_none()
    }

    /// A failed write is not reported here: the process is gone, and the reader says so to whoever waits.
    pub fn send(&self, mut message: Value) {
        message["jsonrpc"] = json!("2.0");
        if let Some(input) = self.input.lock().unwrap().as_mut() {
            let _ = writeln!(input, "{message}").and_then(|()| input.flush());
        }
    }

    pub fn request(&self, method: &str, params: Value, answer: Answer) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut waiting = self.waiting.lock().unwrap();
        let Some(open) = waiting.as_mut() else {
            drop(waiting);
            return answer(Err(Fail::Exited));
        };
        open.insert(id, answer);
        drop(waiting);
        self.send(json!({"id": id, "method": method, "params": params}));
    }

    pub fn call(&self, method: &str, params: Value, limit: Duration) -> Result<Value, Fail> {
        let (tx, rx) = mpsc::channel();
        self.request(
            method,
            params,
            Box::new(move |r| {
                let _ = tx.send(r);
            }),
        );
        rx.recv_timeout(limit).unwrap_or(Err(Fail::Timeout))
    }

    pub fn kill(&self) {
        self.tree.kill();
    }

    /// Closing its input lets the agent finish writing its own history; whatever is left after `limit` is killed.
    pub fn close(&self, limit: Duration) {
        if let Ok(mut input) = self.input.try_lock() {
            input.take();
        }
        let until = Instant::now() + limit;
        while !self.is_closed() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        self.kill();
    }
}

/// How long what an agent started has to end once it is killed.
#[cfg(windows)]
const GOING: Duration = Duration::from_secs(2);

/// The agent and everything it starts. On Windows a job object: the system ends all of it when our handle goes, even
/// if this app is killed.
pub struct Tree {
    child: Mutex<Child>,
    #[cfg(windows)]
    job: std::os::windows::io::OwnedHandle,
}

impl Tree {
    /// `whole`: with everything it starts. Otherwise only itself: what it opens for the person (their browser) stays.
    #[cfg(windows)]
    pub fn hold(mut child: Child, whole: bool) -> io::Result<Tree> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: the handles are valid for the calls, `job` owns the one it is given, and `limits` is the struct and
        // the size that this information class asks for.
        let job = unsafe {
            let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if raw.is_null() {
                Err(io::Error::last_os_error())
            } else {
                let job = OwnedHandle::from_raw_handle(raw);
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                    | if whole {
                        0
                    } else {
                        JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK
                    };
                let set = SetInformationJobObject(
                    raw,
                    JobObjectExtendedLimitInformation,
                    std::ptr::from_ref(&limits).cast(),
                    std::mem::size_of_val(&limits) as u32,
                ) != 0;
                if set && AssignProcessToJobObject(raw, child.as_raw_handle()) != 0 {
                    Ok(job)
                } else {
                    Err(io::Error::last_os_error())
                }
            }
        };
        match job {
            Ok(job) => Ok(Tree {
                child: Mutex::new(child),
                job,
            }),
            Err(e) => {
                let _ = child.kill();
                Err(e)
            }
        }
    }
    #[cfg(not(windows))]
    pub fn hold(child: Child, _whole: bool) -> io::Result<Tree> {
        Ok(Tree {
            child: Mutex::new(child),
        })
    }

    /// Whether it ended, and how.
    pub fn ended(&self) -> io::Result<Option<ExitStatus>> {
        self.child.lock().unwrap().try_wait()
    }

    pub fn kill(&self) {
        #[cfg(windows)]
        let started = self.running();
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            // SAFETY: the job's handle is ours and still open.
            unsafe {
                windows_sys::Win32::System::JobObjects::TerminateJobObject(
                    self.job.as_raw_handle(),
                    1,
                )
            };
        }
        {
            let mut child = self.child.lock().unwrap();
            let _ = child.kill();
            let _ = child.wait();
        }
        // The system ends what it started a little later, and until then that still holds its folder.
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            let until = Instant::now() + GOING;
            for one in started {
                let left = until.saturating_duration_since(Instant::now());
                // SAFETY: the handle is ours and still open.
                unsafe {
                    windows_sys::Win32::System::Threading::WaitForSingleObject(
                        one.as_raw_handle(),
                        left.as_millis() as u32,
                    )
                };
            }
        }
    }

    /// Everything of it that is running.
    #[cfg(windows)]
    fn running(&self) -> Vec<std::os::windows::io::OwnedHandle> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::{JobObjects::*, Threading::*};
        // Two numbers of four bytes, and then the processes: those that don't fit aren't waited for.
        let mut said = [0usize; 257];
        // SAFETY: the job's handle is ours and still open, and `said` is as long as it is told, and aligned for it.
        let read = unsafe {
            QueryInformationJobObject(
                self.job.as_raw_handle(),
                JobObjectBasicProcessIdList,
                said.as_mut_ptr().cast(),
                std::mem::size_of_val(&said) as u32,
                std::ptr::null_mut(),
            )
        };
        if read == 0 {
            return vec![];
        }
        let ids = said[1..].iter().take_while(|id| **id != 0);
        // SAFETY: the handle that is given, if any, is only ours.
        let open = |id: &usize| unsafe {
            let raw = OpenProcess(PROCESS_SYNCHRONIZE, 0, *id as u32);
            (!raw.is_null()).then(|| OwnedHandle::from_raw_handle(raw))
        };
        ids.filter_map(open).collect()
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        self.kill();
    }
}
