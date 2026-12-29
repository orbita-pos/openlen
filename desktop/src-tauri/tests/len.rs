//! The window's requests to OpenLen, against a server of the test's own.

use len_desktop::len::{way_back, Ask, Credential, Len, Piece, Vault};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{mpsc, Arc, Mutex},
};
use tauri::Url;

#[derive(Default, Clone)]
struct Memory(Arc<Mutex<Option<String>>>);
impl Vault for Memory {
    fn read(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn write(&self, key: &str) -> bool {
        *self.0.lock().unwrap() = Some(key.into());
        true
    }
    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

/// Answers each request with the next of `answers`; what was asked comes out of the receiver.
fn server(answers: Vec<&'static str>) -> (Url, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let home = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let (asked, hear) = mpsc::channel();
    std::thread::spawn(move || {
        for answer in answers {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let (mut head, mut size) = (String::new(), 0);
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    size = n.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
                head += &line;
            }
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            let _ = asked.send(head + "\n" + &String::from_utf8_lossy(&body));
            stream.write_all(answer.as_bytes()).unwrap();
        }
    });
    (home, hear)
}
fn ask(method: &str, path: &str, body: &str) -> Ask {
    let headers = [
        ("Content-Type", "text/x"),
        ("Authorization", "mine"),
        ("Cookie", "a=b"),
    ];
    Ask {
        method: method.into(),
        path: path.into(),
        headers: headers.map(|(k, v)| (k.into(), v.into())).into(),
        body: body.into(),
    }
}
fn pieces(len: &Len, ask: Ask) -> Vec<Piece> {
    let all = Mutex::new(Vec::new());
    len.ask(1, ask, |p| all.lock().unwrap().push(p));
    all.into_inner().unwrap()
}
const OK: &str = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nSet-Cookie: s=1\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello";
const KEY: &str =
    "HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"llave\":\"K-1\"}";
const NO: &str = "HTTP/1.1 401 No\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
const AWAY: &str = "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9/x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";

#[test]
fn the_key_goes_with_each_request_and_the_window_never_sees_it() {
    let (home, asked) = server(vec![OK, OK, AWAY]);
    let vault = Memory::default();
    vault.write("K-1");
    let len = Len::new(home, Box::new(vault));
    let got = pieces(&len, ask("POST", "/api/agent?x=1", "body"));
    let head = Piece::Head {
        status: 200,
        headers: vec![("content-type".into(), "text/event-stream".into())],
    };
    assert_eq!(got[0], head);
    assert_eq!(
        got[1..],
        [Piece::Bytes(b"hello".into()), Piece::End { ok: true }]
    );
    let said = asked.recv().unwrap().to_lowercase();
    assert!(said.starts_with("post /api/agent?x=1 "), "{said}");
    assert!(said.contains("authorization: bearer k-1") && said.contains("content-type: text/x"));
    assert!(!said.contains("cookie") && !said.contains("mine") && said.ends_with("body"));
    // The chat takes a vote back with a body.
    pieces(&len, ask("DELETE", "/api/projects/p/chat/feedback", "turn"));
    let said = asked.recv().unwrap();
    assert!(said.starts_with("DELETE") && said.ends_with("turn"));
    // Nor does the key follow OpenLen anywhere.
    let got = pieces(&len, ask("GET", "/api/x", ""));
    assert!(matches!(got[0], Piece::Head { status: 302, .. }), "{got:?}");
}

#[test]
fn only_openlens_own_requests_leave() {
    let (home, asked) = server(vec![OK]);
    let len = Len::new(home, Box::new(Memory::default()));
    for path in [
        "https://evil.test/api/x",
        "//evil.test/api/x",
        "/\\evil.test/api/x",
        "/api/../login",
        "/es/new",
        "api/x",
        "/api/movil/llave",
        "/api/./movil/llave",
    ] {
        assert_eq!(
            pieces(&len, ask("GET", path, "")),
            [Piece::End { ok: false }],
            "{path}"
        );
    }
    assert!(asked.try_recv().is_err());
}

#[test]
fn signs_in_in_the_windows_language_or_in_english() {
    let len = Len::new(server(vec![]).0, Box::new(Memory::default()));
    for (said, path) in [
        ("de", "/de/"),
        ("zh", "/zh/"),
        ("ru", "/en/"),
        ("../x", "/en/"),
    ] {
        let url = len.sign_in(said).unwrap();
        assert_eq!(url.path(), format!("{path}movil/entrar"));
    }
}

#[test]
fn a_sign_in_ends_only_with_the_word_this_app_gave_out() {
    let (home, asked) = server(vec![NO, KEY, OK]);
    let vault = Memory::default();
    let len = Len::new(home, Box::new(vault.clone()));
    let states = Arc::new(Mutex::new(Vec::new()));
    let told = states.clone();
    len.watch(move |s| told.lock().unwrap().push(s));
    let back =
        |state: &str| Url::parse(&format!("openlen://entrar?codigo=C&estado={state}")).unwrap();
    len.back(&back("unasked"));
    let start = || {
        let url = len.sign_in("es").unwrap();
        assert_eq!(url.path(), "/es/movil/entrar");
        let state = url
            .query_pairs()
            .find(|(k, _)| k == "estado")
            .unwrap()
            .1
            .into_owned();
        assert_eq!(state.len(), 43);
        state
    };
    let first = start();
    len.back(&back("another"));
    assert!(asked.try_recv().is_err());
    len.back(&back(&first));
    assert!(asked.recv().unwrap().contains(&first));
    // Used once.
    len.back(&back(&first));
    assert!(asked.try_recv().is_err());
    let second = start();
    assert_ne!(first, second);
    len.back(&back(&second));
    assert_eq!(vault.read().as_deref(), Some("K-1"));
    len.sign_out();
    assert_eq!(vault.read(), None);
    asked.recv().unwrap();
    let last = asked.recv().unwrap();
    assert!(last.starts_with("DELETE /api/movil/llave") && last.contains("Bearer K-1"));
    let states = states.lock().unwrap().clone();
    assert_eq!(states, ["out", "waiting", "failed", "waiting", "in", "out"]);
}

#[test]
fn the_way_back_is_found_among_the_arguments() {
    let args = [
        "C:\\Len\\len-desktop.exe",
        "openlen://entrar?codigo=C&estado=E",
    ]
    .map(String::from);
    assert_eq!(way_back(&args).unwrap().host_str(), Some("entrar"));
    assert!(way_back(&args[..1]).is_none());
}

#[cfg(windows)]
#[test]
fn windows_keeps_the_key() {
    let name = format!("OpenLen/test-{}", std::process::id());
    let vault = Credential::new(&name);
    assert_eq!(vault.read(), None);
    assert!(vault.write("K-ñ"));
    assert_eq!(Credential::new(&name).read().as_deref(), Some("K-ñ"));
    vault.clear();
    assert_eq!(vault.read(), None);
}
