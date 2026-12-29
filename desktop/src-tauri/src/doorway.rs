//! How the agents reach the family: a small MCP server of this app's, for this computer only, open while some
//! conversation is. Each one gets a key of its own, and the key says who calls: the agent can't say it is another.

use crate::{
    browser,
    family::{self, ChatRef},
    others, runs, uploads,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{self, Read, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

/// Its name among the agent's servers.
pub const SERVER: &str = "len_desktop";
/// What an agent reads of it before it looks for a tool.
const INSTRUCTIONS: &str = "The app where your user reads you. They can't open a path or a link to a file from your answer: when you finish a file for them, give it with the tool `present`. Their other chats, with you or with another agent, are seen only with the tools `list_chats` and `read_chat`, which ask them first when they have to: never look for them in the files where an agent keeps its chats, not even if they mention one. Without those tools, or if they say no, tell them you can't see them.";
const PATH: &str = "/mcp";
const HEAD: usize = 16 * 1024;
const BODY: usize = 256 * 1024;
/// For a request to arrive whole.
const ARRIVES: Duration = Duration::from_secs(10);
/// Requests at once: four agents don't need more.
const AT_ONCE: usize = 32;
/// The versions of the protocol in which this is said the same way, the latest first.
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

/// Answers what a chat asks for, in MCP's own pieces: they are for the agent, whether it went well or not.
pub type Answers = Arc<dyn Fn(&ChatRef, &str, &Value) -> browser::Told + Send + Sync>;

struct Open {
    port: u16,
    closing: Arc<AtomicBool>,
}

struct Shared {
    answers: Answers,
    keys: Mutex<HashMap<String, ChatRef>>,
    open: Mutex<Option<Open>>,
    busy: AtomicUsize,
}

#[derive(Clone)]
pub struct Doorway(Arc<Shared>);

/// One conversation's. It closes with it.
pub struct Door {
    doorway: Doorway,
    key: String,
    port: u16,
}

impl Door {
    /// As an agent is told of a server.
    pub fn server(&self) -> Value {
        json!({
            "type": "http",
            "name": SERVER,
            "url": format!("http://127.0.0.1:{}{PATH}", self.port),
            "headers": [{"name": "Authorization", "value": format!("Bearer {}", self.key)}],
        })
    }
}

impl Drop for Door {
    fn drop(&mut self) {
        let shared = &self.doorway.0;
        // As when it opens: one that opens meanwhile finds it open or opens another.
        let mut open = shared.open.lock().unwrap();
        let mut keys = shared.keys.lock().unwrap();
        keys.remove(&self.key);
        if !keys.is_empty() {
            return;
        }
        if let Some(Open { port, closing }) = open.take() {
            closing.store(true, Ordering::SeqCst);
            // It waits for somebody to call.
            let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, port));
        }
    }
}

impl Doorway {
    pub fn new(answers: Answers) -> Doorway {
        Doorway(Arc::new(Shared {
            answers,
            keys: Mutex::default(),
            open: Mutex::default(),
            busy: AtomicUsize::new(0),
        }))
    }

    pub fn door(&self, chat: &ChatRef) -> io::Result<Door> {
        let mut open = self.0.open.lock().unwrap();
        let port = match &*open {
            Some(open) => open.port,
            None => {
                let new = self.listen()?;
                open.insert(new).port
            }
        };
        let mut secret = [0u8; 32];
        getrandom::fill(&mut secret).map_err(|_| io::ErrorKind::Other)?;
        let key: String = secret.iter().map(|b| format!("{b:02x}")).collect();
        self.0
            .keys
            .lock()
            .unwrap()
            .insert(key.clone(), chat.clone());
        Ok(Door {
            doorway: self.clone(),
            key,
            port,
        })
    }

    /// Whether somebody could call now.
    pub fn is_open(&self) -> bool {
        self.0.open.lock().unwrap().is_some()
    }

    fn listen(&self) -> io::Result<Open> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let port = listener.local_addr()?.port();
        let closing = Arc::new(AtomicBool::new(false));
        let (shared, closed) = (self.0.clone(), closing.clone());
        std::thread::spawn(move || {
            for call in listener.incoming() {
                if closed.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(call) = call else {
                    // Out of sockets: they come back.
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                };
                if shared.busy.fetch_add(1, Ordering::SeqCst) >= AT_ONCE {
                    shared.busy.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let shared = shared.clone();
                std::thread::spawn(move || {
                    let _ = shared.serve(call, port);
                    shared.busy.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Ok(Open { port, closing })
    }
}

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}
impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        let mut its = self.headers.iter().filter(|(n, _)| n == name);
        let one = its.next()?;
        // Said twice, it can't be told which one counts.
        its.next().is_none().then_some(one.1.as_str())
    }
}

/// What to answer when it can't be read.
type Bad = u16;

fn read(call: &mut TcpStream) -> Result<Request, Bad> {
    let until = Instant::now() + ARRIVES;
    let mut some = |into: &mut Vec<u8>| {
        let left = until.saturating_duration_since(Instant::now());
        // Zero would be forever.
        let left = left.max(Duration::from_millis(1));
        let mut piece = [0u8; 8192];
        let read = call
            .set_read_timeout(Some(left))
            .and_then(|()| call.read(&mut piece));
        match read {
            Ok(n @ 1..) if Instant::now() < until => into.extend(&piece[..n]),
            _ => return Err(408u16),
        }
        Ok(())
    };
    let mut all = vec![];
    let end = loop {
        if let Some(at) = all.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if all.len() > HEAD {
            return Err(431);
        }
        some(&mut all)?;
    };
    let head = std::str::from_utf8(&all[..end]).map_err(|_| 400u16)?;
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split(' ');
    let (method, path) = (first.next(), first.next());
    let (method, path) = (method.ok_or(400u16)?, path.ok_or(400u16)?);
    let headers = lines.map(|line| {
        let (name, value) = line.split_once(':')?;
        Some((name.to_ascii_lowercase(), value.trim().to_owned()))
    });
    let headers: Option<Vec<_>> = headers.collect();
    let mut request = Request {
        method: method.into(),
        path: path.into(),
        headers: headers.ok_or(400u16)?,
        body: all.split_off(end + 4),
    };
    if request
        .headers
        .iter()
        .any(|(n, _)| n == "transfer-encoding")
    {
        return Err(411);
    }
    let long = match request.header("content-length") {
        Some(long) => long.parse::<usize>().map_err(|_| 400u16)?,
        None => 0,
    };
    if long > BODY {
        return Err(413);
    }
    while request.body.len() < long {
        some(&mut request.body)?;
    }
    request.body.truncate(long);
    Ok(request)
}

fn answer(call: &mut TcpStream, status: u16, body: Option<&Value>) -> io::Result<()> {
    let why = match status {
        200 => "OK",
        202 => "Accepted",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Bad Request",
    };
    let body = body.map(Value::to_string).unwrap_or_default();
    let long = body.len();
    write!(
        call,
        "HTTP/1.1 {status} {why}\r\nContent-Type: application/json\r\nContent-Length: {long}\r\nConnection: close\r\n\r\n{body}"
    )?;
    call.flush()?;
    call.shutdown(Shutdown::Write)
}

impl Shared {
    fn serve(&self, mut call: TcpStream, port: u16) -> io::Result<()> {
        call.set_write_timeout(Some(ARRIVES))?;
        let request = match read(&mut call) {
            Ok(request) => request,
            Err(status) => return answer(&mut call, status, None),
        };
        let (status, body) = self.handle(&request, port);
        answer(&mut call, status, body.as_ref())
    }

    /// Who calls. A page of the browser's could reach this address too: it always says where it is from, and what it
    /// called this computer.
    fn who(&self, request: &Request, port: u16) -> Option<ChatRef> {
        let from_page = request.headers.iter().any(|(n, _)| n == "origin");
        if from_page || request.header("host") != Some(&format!("127.0.0.1:{port}")) {
            return None;
        }
        let key = request.header("authorization")?.strip_prefix("Bearer ")?;
        self.keys.lock().unwrap().get(key).cloned()
    }

    fn handle(&self, request: &Request, port: u16) -> (u16, Option<Value>) {
        let Some(chat) = self.who(request, port) else {
            return (403, None);
        };
        if request.path != PATH {
            return (404, None);
        }
        if request.method != "POST" {
            return (405, None);
        }
        let Ok(said) = serde_json::from_slice::<Value>(&request.body) else {
            return (400, None);
        };
        let Some(method) = said["method"].as_str() else {
            return (400, None);
        };
        // It doesn't wait for an answer.
        let Some(id) = said.get("id") else {
            return (202, None);
        };
        let answer = match method {
            "initialize" => {
                let asked = said["params"]["protocolVersion"].as_str();
                let version = VERSIONS.into_iter().find(|v| Some(*v) == asked);
                Ok(json!({
                    "protocolVersion": version.unwrap_or(VERSIONS[0]),
                    "capabilities": {"tools": {}},
                    "instructions": INSTRUCTIONS,
                    "serverInfo": {"name": SERVER, "title": "Len Desktop", "version": env!("CARGO_PKG_VERSION")},
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => {
                let mut all = family::tools().as_array().cloned().unwrap_or_default();
                all.extend(others::tools().as_array().cloned().unwrap_or_default());
                all.push(uploads::tool());
                all.push(runs::present_tool());
                all.extend(browser::tools());
                Ok(json!({"tools": all}))
            }
            "tools/call" => {
                let params = &said["params"];
                let tool = params["name"].as_str().unwrap_or_default();
                let done = (self.answers)(&chat, tool, &params["arguments"]);
                let failed = done.is_err();
                let content = done.unwrap_or_else(|why| vec![json!({"type": "text", "text": why})]);
                Ok(json!({"content": content, "isError": failed}))
            }
            _ => Err(json!({"code": -32601, "message": "Method not found"})),
        };
        let body = match answer {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err(error) => json!({"jsonrpc": "2.0", "id": id, "error": error}),
        };
        (200, Some(body))
    }
}
