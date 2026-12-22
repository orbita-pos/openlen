//! Len, OpenLen's own agent, works on OpenLen's server. This process carries the window's requests there with the
//! person's key: the window never sees it, and names a path of OpenLen's, never an address.

use crate::{acp::Code, links};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::Read,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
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
        let locale = if locale == "es" { "es" } else { "en" };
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
        // The key itself is only this process's business.
        if !url.path().starts_with("/api/") || url.path().starts_with("/api/movil/llave") {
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
