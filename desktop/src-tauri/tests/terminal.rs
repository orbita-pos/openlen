#![cfg(windows)]
use len_desktop::terminal::Terminals;
use std::{
    path::{Path, PathBuf},
    sync::{
        mpsc::{channel, Receiver},
        Arc,
    },
    time::{Duration, Instant},
};

const LONG: Duration = Duration::from_secs(20);

struct Shown(Receiver<Vec<u8>>, String);
impl Shown {
    fn until(&mut self, words: &str) {
        let start = Instant::now();
        while !self.1.contains(words) {
            let late = start.elapsed() > LONG;
            assert!(!late, "no {words:?} in {:?}", self.1);
            let more = self.0.recv_timeout(LONG).expect(&self.1);
            assert!(!more.is_empty(), "it ended: {:?}", self.1);
            self.1 += &String::from_utf8_lossy(&more);
        }
    }
    fn end(&self) {
        while !self
            .0
            .recv_timeout(LONG)
            .expect("it doesn't end")
            .is_empty()
        {}
    }
}

fn terminals() -> Arc<Terminals> {
    let cmd = std::env::var_os("ComSpec").unwrap();
    Arc::new(Terminals::new(cmd.into(), vec!["/d".into(), "/q".into()]))
}

/// `paints`: as the window does, it says what it has painted and answers where the cursor is.
fn open(t: &Arc<Terminals>, id: &str, folder: &Path, paints: bool) -> Shown {
    let (tx, rx) = channel();
    let (own, name) = (t.clone(), id.to_owned());
    t.open(id, folder, (100, 30), move |bytes| {
        if paints {
            own.painted(&name, bytes.len());
        }
        let _ = tx.send(bytes);
    })
    .unwrap();
    t.write(id, "\x1b[1;1R");
    Shown(rx, String::new())
}

fn folder(name: &str) -> PathBuf {
    let at = std::env::temp_dir().join(format!("len-terminal-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&at).unwrap();
    at
}

#[test]
fn each_conversation_has_its_own_in_its_folder() {
    let t = terminals();
    let (one, two) = (folder("one"), folder("two"));
    let mut a = open(&t, "a", &one, true);
    let mut b = open(&t, "b", &two, true);
    a.until("len-terminal-one");
    b.until("len-terminal-two");
    t.write("a", "echo caf\u{e9}-%RANDOM:~0,0%x\r");
    a.until("caf\u{e9}-x");
    t.resize("a", (60, 10));
    t.write("a", "mode con\r");
    a.until(" 60");
    t.write("a", "exit\r");
    a.end();
    // Over: what is typed goes nowhere, and the other one goes on.
    t.write("a", "echo lost\r");
    t.write("b", "echo still-%RANDOM:~0,0%here\r");
    b.until("still-here");
    // Opened again, the one before is closed.
    let mut again = open(&t, "b", &one, true);
    b.end();
    again.until("len-terminal-one");
    let mut other = open(&t, "bb/1", &two, true);
    let mut mine = open(&t, "b/7", &two, true);
    mine.until("len-terminal-two");
    t.close_of("b");
    mine.end();
    other.until("len-terminal-two");
    t.close_all();
    again.end();
    other.end();
    assert_eq!(
        t.open("c", &one.join("nowhere"), (80, 24), |_| {}),
        Err("folderGone")
    );
    let _ = std::fs::remove_dir_all(one);
    let _ = std::fs::remove_dir_all(two);
}

#[test]
fn what_prints_without_end_waits_for_the_window_and_can_be_closed() {
    let t = terminals();
    let here = folder("fast");
    let shown = open(&t, "a", &here, false);
    t.write("a", "for /l %i in (0,0,1) do @echo 0123456789012345678901234567890123456789012345678901234567890123456789\r");
    let mut got = 0;
    while let Ok(more) = shown.0.recv_timeout(Duration::from_secs(3)) {
        got += more.len();
        assert!(got < 1_200_000);
    }
    assert!(got > 900_000, "{got}");
    t.close("a");
    shown.end();
    let _ = std::fs::remove_dir_all(here);
}

#[test]
fn ctrl_c_stops_what_runs() {
    // As whoever opened the app may have left it: ignored, and so by all it starts.
    use windows_sys::Win32::System::Console::SetConsoleCtrlHandler;
    // SAFETY: with no handler, it only sets that for this process.
    unsafe { SetConsoleCtrlHandler(None, 1) };
    let t = terminals();
    let here = folder("stop");
    let mut shown = open(&t, "a", &here, true);
    t.write("a", "ping -t 127.0.0.1\r");
    shown.until("32 b");
    t.write("a", "\x03");
    t.write("a", "echo went-%RANDOM:~0,0%on\r");
    shown.until("went-on");
    t.close_all();
    shown.end();
    let _ = std::fs::remove_dir_all(here);
}
