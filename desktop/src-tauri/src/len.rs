//! Len, OpenLen's own agent, works on OpenLen's server. This process carries the window's requests there with the
//! person's key: the window never sees it, and names a path of OpenLen's, never an address.

use crate::{acp::Code, links};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::RecvTimeoutError,
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Url;
use ureq::{
    http::{Method, Request, Response},
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent, Body,
};

const HOME: &str = "https://openlen.com";
/// What the window may say of its requests; the rest is this process's.
const SAID: [&str; 3] = ["content-type", "accept", "if-none-match"];
/// What the window hears of an answer.
const HEARD: [&str; 4] = ["content-type", "etag", "retry-after", "content-disposition"];

/// Where the key is kept: the person's own Credential Manager.
pub trait Vault: Send + Sync {
    fn read(&self) -> Option<String>;
    fn write(&self, key: &str) -> bool;
    fn clear(&self);
}

/// What a request comes to, in order: one head, its bytes, and one end.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Piece {
    Head {
        status: u16,
        headers: Vec<(String, String)>,
    },
    #[serde(skip)]
    Bytes(Vec<u8>),
    /// `ok` is false when it was cut short.
    End { ok: bool },
}

pub struct Ask {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

enum Part {
    Head(u16),
    Line(Vec<u8>),
    End,
}

/// What OpenLen answered. 0: it couldn't be reached, or it was cut short.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Said {
    pub status: u16,
    pub body: Value,
}

/// Where Len's calls from this computer go: these, whatever asks for them.
const LOCAL: &str = "/api/agent/local";
/// Where a folder of the person's goes up.
const FOLDER: &str = "/api/projects/from-folder";
/// OpenLen's, the same as the window's.
const LOCALES: [&str; 10] = ["en", "es", "pt", "fr", "de", "it", "ja", "ko", "zh", "nl"];
const LOCAL_WEB: &str = "/api/agent/local/web";
/// The server says something every ten seconds, even if it is nothing.
const SILENCE: Duration = Duration::from_secs(45);
/// For the first word: a long conversation takes its time to go up.
const FIRST: Duration = Duration::from_secs(150);
/// For a whole site, on a slow line.
const GOES_UP: Duration = Duration::from_secs(20 * 60);
const JSON: &str = "application/json";

/// The path as the server will read it: written another way, it is the same one.
fn read_as(path: &str) -> String {
    let (mut out, mut rest) = (Vec::new(), path.as_bytes());
    while let [b, after @ ..] = rest {
        let hex = after.get(..2).filter(|_| *b == b'%');
        let code = hex.and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
        rest = if code.is_some() { &after[2..] } else { after };
        out.push(code.unwrap_or(*b).to_ascii_lowercase());
    }
    let text = String::from_utf8_lossy(&out).replace('\\', "/");
    let parts: Vec<&str> = text.split('/').filter(|p| !p.is_empty()).collect();
    format!("/{}", parts.join("/"))
}

type Told = Box<dyn Fn(&'static str) + Send>;

pub struct Len {
    home: Url,
    http: Agent,
    vault: Box<dyn Vault>,
    key: Mutex<Option<String>>,
    /// The sign-in under way: only the answer that brings this back is ours.
    asked: Mutex<Option<String>>,
    told: Mutex<Option<Told>>,
    running: Mutex<HashMap<u32, Arc<AtomicBool>>>,
}

/// OpenLen's address. In development it can be the tests' own; the installed app always talks to OpenLen.
pub fn home() -> Url {
    let other = cfg!(debug_assertions)
        .then(|| std::env::var("LEN_HOME_URL").ok())
        .flatten();
    other
        .and_then(|u| Url::parse(&u).ok())
        .unwrap_or_else(|| Url::parse(HOME).expect("its own address"))
}

/// The address the browser gave back to the app, among what it was opened with.
pub fn way_back(args: &[String]) -> Option<Url> {
    args.iter()
        .filter_map(|a| Url::parse(a).ok())
        .find(|u| u.scheme() == "openlen")
}

/// Whether that request is the person writing to Len.
pub fn writes_to_len(method: &str, path: &str) -> bool {
    method.eq_ignore_ascii_case("POST") && path.split('?').next() == Some("/api/agent")
}

impl Len {
    pub fn new(home: Url, vault: Box<dyn Vault>) -> Self {
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let http = Agent::config_builder()
            .tls_config(tls)
            .http_status_as_error(false)
            // The key goes to OpenLen and nowhere it sends to.
            .max_redirects(0)
            .max_redirects_will_error(false)
            .timeout_connect(Some(Duration::from_secs(20)))
            .build()
            .new_agent();
        Self {
            home,
            http,
            key: Mutex::new(vault.read()),
            vault,
            asked: Mutex::default(),
            told: Mutex::default(),
            running: Mutex::default(),
        }
    }

    fn state(&self) -> &'static str {
        if self.key.lock().unwrap().is_some() {
            "in"
        } else if self.asked.lock().unwrap().is_some() {
            "waiting"
        } else {
            "out"
        }
    }

    /// Hears `in`, `out`, `waiting` or `failed`, from now on.
    pub fn watch(&self, told: impl Fn(&'static str) + Send + 'static) {
        told(self.state());
        *self.told.lock().unwrap() = Some(Box::new(told));
    }

    fn tell(&self, state: &'static str) {
        if let Some(told) = &*self.told.lock().unwrap() {
            told(state);
        }
    }

    /// The page where the person lets this app in, with their own browser's session.
    pub fn sign_in(&self, locale: &str) -> Result<Url, Code> {
        let mut random = [0u8; 32];
        getrandom::fill(&mut random).map_err(|_| "unknown")?;
        let state = URL_SAFE_NO_PAD.encode(random);
        let locale = if LOCALES.contains(&locale) {
            locale
        } else {
            "en"
        };
        let mut url = self.home.clone();
        url.set_path(&format!("/{locale}/movil/entrar"));
        url.query_pairs_mut()
            .append_pair("estado", &state)
            .append_pair("retorno", "app");
        *self.asked.lock().unwrap() = Some(state);
        self.tell("waiting");
        Ok(url)
    }

    pub fn cancel(&self) {
        *self.asked.lock().unwrap() = None;
        self.tell(self.state());
    }

    /// Any page can open an `openlen:` address: without the word this app gave out, nothing happens.
    pub fn back(&self, url: &Url) {
        let said = |name: &str| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        };
        let (Some(code), Some(state)) = (said("codigo"), said("estado")) else {
            return;
        };
        {
            let mut asked = self.asked.lock().unwrap();
            if url.host_str() != Some("entrar") || asked.as_deref() != Some(state.as_str()) {
                return;
            }
            *asked = None;
        }
        let body = json!({"codigo": code, "estado": state, "nombre": "Len Desktop (Windows)"});
        let key = self
            .send(
                Method::POST,
                "/api/movil/llave",
                &[],
                body.to_string().into(),
            )
            .filter(|r| r.status() == 200)
            .and_then(|mut r| r.body_mut().read_to_string().ok())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|v| Some(v["llave"].as_str()?.to_owned()));
        // Kept only for now if Windows wouldn't keep it: the next time it is asked for again.
        if let Some(key) = &key {
            self.vault.write(key);
        }
        let state = if key.is_some() { "in" } else { "failed" };
        if key.is_some() {
            *self.key.lock().unwrap() = key;
        }
        self.tell(state);
    }

    /// OpenLen forgets the key too, when it can be reached.
    pub fn sign_out(&self) {
        if self.key.lock().unwrap().is_some() {
            let _ = self.send(Method::DELETE, "/api/movil/llave", &[], Vec::new());
        }
        self.forget();
    }

    /// The key is no longer good.
    pub fn forget(&self) {
        *self.key.lock().unwrap() = None;
        self.vault.clear();
        self.tell("out");
    }

    /// A page of OpenLen's in the person's browser.
    pub fn open(&self, path: &str) {
        if let Some(url) = self.place(path) {
            links::open(&url);
        }
    }

    /// `path` in OpenLen, or nothing if it leads anywhere else.
    fn place(&self, path: &str) -> Option<Url> {
        let url = self.home.join(path).ok()?;
        (path.starts_with('/') && url.origin() == self.home.origin()).then_some(url)
    }

    fn send(
        &self,
        method: Method,
        path: &str,
        headers: &[(String, String)],
        body: Vec<u8>,
    ) -> Option<Response<Body>> {
        let url = self.place(path)?;
        let mut request = Request::builder().method(method).uri(url.as_str());
        if headers.is_empty() && !body.is_empty() {
            request = request.header("content-type", "application/json");
        }
        for (name, value) in headers {
            if SAID.contains(&name.to_ascii_lowercase().as_str()) {
                request = request.header(name, value);
            }
        }
        if let Some(key) = &*self.key.lock().unwrap() {
            request = request.header("authorization", format!("Bearer {key}"));
        }
        if body.is_empty() {
            self.http.run(request.body(()).ok()?).ok()
        } else {
            self.http.run(request.body(body).ok()?).ok()
        }
    }

    /// Which key it has now, without telling it.
    pub fn mark(&self) -> Option<String> {
        let key = self.key.lock().unwrap();
        key.as_ref()
            .map(|key| crate::billing::digest(&["key", key]))
    }

    /// What there is for Len in this computer: its modes, and the person's credits.
    pub fn offer(&self) -> Said {
        self.local(
            Method::GET,
            LOCAL,
            (JSON, vec![]),
            &AtomicBool::new(false),
            |_| {},
        )
    }

    /// Something of the web for it: the server is who goes.
    pub fn web(&self, body: Vec<u8>) -> Said {
        let on = AtomicBool::new(false);
        self.local(Method::POST, LOCAL_WEB, (JSON, body), &on, |_| {})
    }

    /// One call to the model: `line` hears its lines as they come.
    pub fn step(&self, body: Vec<u8>, stopped: &AtomicBool, line: impl Fn(Value)) -> Said {
        self.local(Method::POST, LOCAL, (JSON, body), stopped, line)
    }

    /// What sending a folder would change.
    pub fn folder(&self, body: &Value) -> Said {
        let (on, body) = (AtomicBool::new(false), body.to_string().into());
        self.local(Method::PUT, FOLDER, (JSON, body), &on, |_| {})
    }

    /// A folder of the person's, who has just pressed for it.
    pub fn upload(&self, zip: &[u8], fields: &[(&str, &str)]) -> Said {
        let edge = format!("len-{}", crate::team::uuid());
        let mut body = vec![];
        for (name, value) in fields {
            let head = format!("--{edge}\r\ncontent-disposition: form-data; name=\"{name}\"");
            body.extend(format!("{head}\r\n\r\n{value}\r\n").bytes());
        }
        let head = "content-disposition: form-data; name=\"file\"; filename=\"folder.zip\"";
        body.extend(format!("--{edge}\r\n{head}\r\ncontent-type: application/zip\r\n\r\n").bytes());
        body.extend(zip);
        body.extend(format!("\r\n--{edge}--\r\n").bytes());
        let kind = format!("multipart/form-data; boundary={edge}");
        let on = AtomicBool::new(false);
        self.local(Method::POST, FOLDER, (&kind, body), &on, |_| {})
    }

    /// The person stopped it: OpenLen needn't go on.
    pub fn stop_step(&self, id: &str) {
        if !id.is_empty()
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        {
            self.send(Method::DELETE, &format!("{LOCAL}?id={id}"), &[], vec![]);
        }
    }

    fn local(
        &self,
        method: Method,
        path: &str,
        (kind, body): (&str, Vec<u8>),
        stopped: &AtomicBool,
        line: impl Fn(Value),
    ) -> Said {
        let with = self.key.lock().unwrap().clone();
        let Some(key) = with else {
            return Said {
                status: 401,
                body: json!({"code": "unauthorized"}),
            };
        };
        let (Some(url), http) = (self.place(path), self.http.clone()) else {
            return Said::default();
        };
        let (tx, rx) = std::sync::mpsc::channel::<Part>();
        // Apart: a line that has gone quiet can't be told from one that thinks, and a stop doesn't wait for it.
        let (auth, kind) = (format!("Bearer {key}"), kind.to_owned());
        let first = if path == FOLDER { GOES_UP } else { FIRST };
        std::thread::spawn(move || {
            let request = Request::builder()
                .method(method)
                .uri(url.as_str())
                .header("content-type", kind)
                .header("authorization", auth);
            let answer = if body.is_empty() {
                request.body(()).ok().and_then(|r| http.run(r).ok())
            } else {
                request.body(body).ok().and_then(|r| http.run(r).ok())
            };
            let Some(answer) = answer else { return };
            if tx.send(Part::Head(answer.status().as_u16())).is_err() {
                return;
            }
            let mut lines = BufReader::new(answer.into_body().into_reader()).split(b'\n');
            loop {
                let part = match lines.next() {
                    Some(Ok(text)) => Part::Line(text),
                    Some(Err(_)) => return,
                    None => Part::End,
                };
                let over = matches!(part, Part::End);
                if tx.send(part).is_err() || over {
                    return;
                }
            }
        });
        let (mut status, mut said) = (0, Vec::new());
        let mut heard = Instant::now();
        loop {
            if stopped.load(Ordering::Relaxed) {
                return Said::default();
            }
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Part::Head(code)) => status = code,
                Ok(Part::Line(text)) if status == 200 && path == LOCAL => {
                    match serde_json::from_slice::<Value>(&text) {
                        // The offer comes in one.
                        Ok(all) if all["modes"].is_array() => said = text,
                        Ok(one) => line(one),
                        Err(_) => {}
                    }
                }
                Ok(Part::Line(text)) if said.len() < 4 << 20 => said.extend(text),
                Ok(Part::Line(_)) => {}
                Ok(Part::End) => break,
                Err(RecvTimeoutError::Timeout) => {
                    let most = if status == 0 { first } else { SILENCE };
                    if heard.elapsed() > most {
                        return Said::default();
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => return Said::default(),
            }
            heard = Instant::now();
        }
        if status == 401 && self.key.lock().unwrap().as_ref() == Some(&key) {
            self.forget();
        }
        Said {
            status,
            body: serde_json::from_slice(&said).unwrap_or_default(),
        }
    }

    /// One request of the window's. Returns when it is over.
    pub fn ask(&self, id: u32, ask: Ask, piece: impl Fn(Piece)) {
        let stopped = Arc::new(AtomicBool::new(false));
        self.running.lock().unwrap().insert(id, stopped.clone());
        let ok = self.carry(ask, &stopped, &piece).is_some();
        self.running.lock().unwrap().remove(&id);
        piece(Piece::End { ok });
    }

    fn carry(&self, ask: Ask, stopped: &AtomicBool, piece: &impl Fn(Piece)) -> Option<()> {
        let method = Method::from_bytes(ask.method.as_bytes()).ok()?;
        let url = self.place(&ask.path)?;
        // The key itself is only this process's business, and Len's calls from here, its agent's; a folder goes up
        // from its card.
        let real = read_as(url.path());
        let ours = ["/api/movil/llave", LOCAL, FOLDER];
        if !url.path().starts_with("/api/") || ours.iter().any(|o| real.starts_with(o)) {
            return None;
        }
        let response = self.send(method, &ask.path, &ask.headers, ask.body)?;
        let headers = HEARD
            .iter()
            .filter_map(|name| {
                let value = response.headers().get(*name)?.to_str().ok()?;
                Some(((*name).to_owned(), value.to_owned()))
            })
            .collect();
        piece(Piece::Head {
            status: response.status().as_u16(),
            headers,
        });
        let mut body = response.into_body().into_reader();
        let mut buffer = vec![0; 32 * 1024];
        while !stopped.load(Ordering::Relaxed) {
            match body.read(&mut buffer).ok()? {
                0 => return Some(()),
                n => piece(Piece::Bytes(buffer[..n].to_vec())),
            }
        }
        None
    }

    pub fn stop(&self, id: u32) {
        if let Some(stopped) = self.running.lock().unwrap().get(&id) {
            stopped.store(true, Ordering::Relaxed);
        }
    }

    /// Nobody is left to hear them.
    pub fn stop_all(&self) {
        *self.told.lock().unwrap() = None;
        for stopped in self.running.lock().unwrap().values() {
            stopped.store(true, Ordering::Relaxed);
        }
    }
}

/// Windows' Credential Manager, under one name.
pub struct Credential(Vec<u16>);

impl Credential {
    pub fn new(name: &str) -> Self {
        Self(name.encode_utf16().chain([0]).collect())
    }
}

#[cfg(windows)]
impl Vault for Credential {
    fn read(&self) -> Option<String> {
        use windows_sys::Win32::Security::Credentials::{
            CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC,
        };
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: the name ends in zero; what is found is Windows' until `CredFree`, and is copied before.
        unsafe {
            if CredReadW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) == 0 {
                return None;
            }
            let (at, size) = (
                (*found).CredentialBlob,
                (*found).CredentialBlobSize as usize,
            );
            let key = (!at.is_null())
                .then(|| String::from_utf8(std::slice::from_raw_parts(at, size).to_vec()).ok())
                .flatten();
            CredFree(found.cast());
            key.filter(|k| !k.is_empty())
        }
    }

    fn write(&self, key: &str) -> bool {
        use windows_sys::Win32::Security::Credentials::{
            CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        };
        // SAFETY: zero is a valid value of every field; the name and the key live through the call, which only reads them.
        unsafe {
            let mut new: CREDENTIALW = std::mem::zeroed();
            new.Type = CRED_TYPE_GENERIC;
            new.TargetName = self.0.as_ptr().cast_mut();
            new.CredentialBlobSize = key.len() as u32;
            new.CredentialBlob = key.as_ptr().cast_mut();
            new.Persist = CRED_PERSIST_LOCAL_MACHINE;
            CredWriteW(&new, 0) != 0
        }
    }

    fn clear(&self) {
        use windows_sys::Win32::Security::Credentials::{CredDeleteW, CRED_TYPE_GENERIC};
        // SAFETY: the name ends in zero.
        unsafe { CredDeleteW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0) };
    }
}

#[cfg(not(windows))]
impl Vault for Credential {
    fn read(&self) -> Option<String> {
        None
    }
    fn write(&self, _: &str) -> bool {
        false
    }
    fn clear(&self) {}
}
