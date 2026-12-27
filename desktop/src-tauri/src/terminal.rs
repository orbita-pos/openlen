//! The person's own terminals, in the folder a conversation works in. Each is named `<conversation>/<number>`. What they type goes to their shell
//! and nowhere else: Claude neither sees it nor writes in it.

use crate::acp::Code;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    ffi::OsString,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
};

/// What may be on its way to the window. Beyond it the program waits, as it would with any slow terminal.
const AHEAD: usize = 1_000_000;

struct Way {
    /// Sent, and not painted yet.
    ahead: usize,
    closed: bool,
}

struct Terminal {
    keys: Mutex<Box<dyn Write + Send>>,
    /// Gone once the shell is: that ends what it left running.
    screen: Mutex<Option<Box<dyn MasterPty + Send>>>,
    shell: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    way: Mutex<Way>,
    moved: Condvar,
}

impl Terminal {
    fn close(&self) {
        self.way.lock().unwrap().closed = true;
        self.moved.notify_all();
        let _ = self.shell.lock().unwrap().kill();
    }
}

type All = Arc<Mutex<HashMap<String, Arc<Terminal>>>>;

pub struct Terminals {
    shell: PathBuf,
    args: Vec<OsString>,
    all: All,
}

impl Terminals {
    pub fn new(shell: PathBuf, args: Vec<OsString>) -> Terminals {
        // Who opened the app may have it ignoring Ctrl+C, and the shell and all it starts would inherit that.
        #[cfg(windows)]
        // SAFETY: with no handler, it only sets that for this process.
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, 0)
        };
        Terminals {
            shell,
            args,
            all: All::default(),
        }
    }

    /// `sink` receives what the shell prints as it comes, and nothing at all, once, when it is over. Whatever
    /// had that name is closed.
    pub fn open(
        &self,
        id: &str,
        folder: &Path,
        size: (u16, u16),
        sink: impl Fn(Vec<u8>) + Send + 'static,
    ) -> Result<(), Code> {
        self.close(id);
        if !folder.is_dir() {
            return Err("folderGone");
        }
        let failed = |_| "noTerminal";
        let pty = native_pty_system().openpty(shape(size)).map_err(failed)?;
        let mut command = CommandBuilder::new(&self.shell);
        command.args(&self.args);
        command.cwd(folder);
        let mut child = pty.slave.spawn_command(command).map_err(failed)?;
        drop(pty.slave);
        let mut output = pty.master.try_clone_reader().map_err(failed)?;
        let terminal = Arc::new(Terminal {
            keys: Mutex::new(pty.master.take_writer().map_err(failed)?),
            screen: Mutex::new(Some(pty.master)),
            shell: Mutex::new(child.clone_killer()),
            way: Mutex::new(Way {
                ahead: 0,
                closed: false,
            }),
            moved: Condvar::new(),
        });
        let mut all = self.all.lock().unwrap();
        all.insert(id.to_owned(), terminal.clone());
        drop(all);

        let ends = terminal.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
            // Windows keeps the output open until the screen goes.
            let screen = ends.screen.lock().unwrap().take();
            drop(screen);
        });
        let (id, all) = (id.to_owned(), self.all.clone());
        std::thread::spawn(move || {
            let mut bytes = [0; 32 * 1024];
            while let Ok(n @ 1..) = output.read(&mut bytes) {
                let way = terminal.way.lock().unwrap();
                let wait = |w: &mut Way| w.ahead > AHEAD && !w.closed;
                let mut way = terminal.moved.wait_while(way, wait).unwrap();
                // Closed, it is still read to the end: Windows waits for it.
                if !way.closed {
                    way.ahead += n;
                    drop(way);
                    sink(bytes[..n].to_vec());
                }
            }
            let mut all = all.lock().unwrap();
            if all.get(&id).is_some_and(|t| Arc::ptr_eq(t, &terminal)) {
                all.remove(&id);
            }
            drop(all);
            sink(vec![]);
        });
        Ok(())
    }

    fn find(&self, id: &str) -> Option<Arc<Terminal>> {
        self.all.lock().unwrap().get(id).cloned()
    }

    pub fn write(&self, id: &str, text: &str) {
        if let Some(terminal) = self.find(id) {
            let mut keys = terminal.keys.lock().unwrap();
            let _ = keys.write_all(text.as_bytes()).and_then(|()| keys.flush());
        }
    }

    pub fn resize(&self, id: &str, size: (u16, u16)) {
        if let Some(terminal) = self.find(id) {
            if let Some(screen) = &*terminal.screen.lock().unwrap() {
                let _ = screen.resize(shape(size));
            }
        }
    }

    /// The window has painted that much.
    pub fn painted(&self, id: &str, bytes: usize) {
        if let Some(terminal) = self.find(id) {
            let mut way = terminal.way.lock().unwrap();
            way.ahead = way.ahead.saturating_sub(bytes);
            terminal.moved.notify_all();
        }
    }

    pub fn close(&self, id: &str) {
        let terminal = self.all.lock().unwrap().remove(id);
        if let Some(terminal) = terminal {
            terminal.close();
        }
    }

    /// Those of one conversation.
    pub fn close_of(&self, chat: &str) {
        let mut all = self.all.lock().unwrap();
        let mine = |id: &String| id.split_once('/').is_some_and(|(c, _)| c == chat);
        let gone: Vec<_> = all.extract_if(|id, _| mine(id)).collect();
        drop(all);
        for (_, terminal) in gone {
            terminal.close();
        }
    }

    pub fn any(&self) -> bool {
        !self.all.lock().unwrap().is_empty()
    }

    pub fn close_all(&self) {
        let all = std::mem::take(&mut *self.all.lock().unwrap());
        for terminal in all.values() {
            terminal.close();
        }
    }
}

fn shape((cols, rows): (u16, u16)) -> PtySize {
    PtySize {
        cols: cols.max(2),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// The newest PowerShell there is, or the one every Windows has.
pub fn shell() -> (PathBuf, Vec<OsString>) {
    if cfg!(not(windows)) {
        let own = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into());
        return (own.into(), vec![]);
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let newest = std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("pwsh.exe"))
        .find(|at| at.exists());
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let every = Path::new(&windows).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    (newest.unwrap_or(every), vec!["-NoLogo".into()])
}
