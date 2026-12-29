//! What the person attaches to a message. The page only knows each file by a name given here, never by its path.

use crate::{acp::Code, dialect::Dialect, history::is_name};
use base64::{prelude::BASE64_STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

/// What goes inside the message. Anything longer, Claude opens by itself from its place.
const IMAGE: u64 = 3_500_000;
const PDF: u64 = 10_000_000;
const TEXT: u64 = 200_000;
/// What is pasted has no place of its own, so a copy is kept.
const PASTED: usize = 30_000_000;
/// The most a file of a message to Len may take (`MAX_VIDEO_BYTES`).
const UPLOADED: u64 = 50 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attached {
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
}

/// A file, as the page shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Shown {
    pub id: String,
    pub name: String,
    pub size: u64,
    /// The picture itself, when it is one.
    pub image: Option<String>,
}

pub struct Files {
    pasted: PathBuf,
    held: Mutex<HashMap<String, Attached>>,
    next: AtomicU64,
}

impl Files {
    /// `pasted` is where the copies go, one folder for each conversation.
    pub fn new(pasted: PathBuf) -> Files {
        Files {
            pasted,
            held: Mutex::default(),
            next: AtomicU64::new(1),
        }
    }

    /// The person chose them. Folders and what can't be read are left out.
    pub fn admit(&self, paths: Vec<PathBuf>) -> Vec<Shown> {
        paths
            .into_iter()
            .filter_map(|p| self.hold(p, None))
            .collect()
    }

    /// Those that were held when the app closed, by the names they had. What isn't there any more is left out.
    pub fn again(&self, files: Vec<Attached>) -> Vec<Shown> {
        let files = files.into_iter();
        files
            .filter_map(|f| self.hold(f.path, Some(f.name)))
            .collect()
    }

    /// `name`: a copy's is not the one of its place.
    fn hold(&self, path: PathBuf, name: Option<String>) -> Option<Shown> {
        let about = fs::metadata(&path).ok().filter(fs::Metadata::is_file)?;
        let own = path.file_name()?.to_string_lossy().into_owned();
        let name = name.unwrap_or(own);
        let (id, size) = (self.next.fetch_add(1, Ordering::Relaxed), about.len());
        let bytes = (size <= IMAGE).then(|| fs::read(&path).ok()).flatten();
        let image = bytes.and_then(|bytes| {
            let mime = mime(&bytes).filter(|m| m.starts_with("image/"))?;
            Some(format!(
                "data:{mime};base64,{}",
                BASE64_STANDARD.encode(bytes)
            ))
        });
        let id = id.to_string();
        let held = Attached {
            name: name.clone(),
            path,
            size,
        };
        self.held.lock().unwrap().insert(id.clone(), held);
        Some(Shown {
            id,
            name,
            size,
            image,
        })
    }

    pub fn paste(&self, thread: &str, name: &str, base64: &str) -> Result<Shown, Code> {
        if base64.len() / 4 * 3 > PASTED {
            return Err("notAttached");
        }
        let bytes = BASE64_STANDARD.decode(base64).map_err(|_| "notAttached")?;
        // With its number: two of them may be called the same.
        self.hold(self.copy(thread, name, &bytes)?, None)
            .ok_or("notAttached")
    }

    /// One the app makes: it is kept with the conversation, like what is pasted.
    pub fn write(&self, thread: &str, name: &str, bytes: &[u8]) -> Result<Shown, Code> {
        // By its own name it is known later.
        self.hold(self.copy(thread, name, bytes)?, Some(name.to_owned()))
            .ok_or("notAttached")
    }

    fn copy(&self, thread: &str, name: &str, bytes: &[u8]) -> Result<PathBuf, Code> {
        if !is_name(thread) {
            return Err("notAttached");
        }
        let folder = self.pasted.join(thread);
        let name = plain(name);
        let path = (1..)
            .map(|n| folder.join(format!("{n}-{name}")))
            .find(|p| !p.exists())
            .expect("endless");
        fs::create_dir_all(&folder)
            .and_then(|()| fs::write(&path, bytes))
            .map_err(|_| "notAttached")?;
        Ok(path)
    }

    /// Only those the person attached or dropped. A longer one is not taken by OpenLen either.
    pub fn read(&self, id: &str) -> Result<Vec<u8>, Code> {
        let held = self.held.lock().unwrap().get(id).cloned();
        let path = held.ok_or("fileGone")?.path;
        let about = fs::metadata(&path).map_err(|_| "fileGone")?;
        if !about.is_file() || about.len() > UPLOADED {
            return Err("notAttached");
        }
        fs::read(&path).map_err(|_| "fileGone")
    }

    pub fn find(&self, ids: &[String]) -> Result<Vec<Attached>, Code> {
        let held = self.held.lock().unwrap();
        ids.iter()
            .map(|id| held.get(id).cloned().ok_or("fileGone"))
            .collect()
    }

    /// The copies of a conversation that is no longer kept.
    pub fn forget(&self, thread: &str) {
        if is_name(thread) {
            let _ = fs::remove_dir_all(self.pasted.join(thread));
        }
    }

    /// And those of the ones that never were.
    pub fn sweep(&self, kept: impl Fn(&str) -> bool) {
        for folder in fs::read_dir(&self.pasted).into_iter().flatten().flatten() {
            if let Some(thread) = folder.file_name().to_str().filter(|t| !kept(t)) {
                self.forget(thread);
            }
        }
    }
}

/// A name for a copy: nothing that Windows reads as a place or a device.
fn plain(name: &str) -> String {
    let good = |c: char| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ');
    let clean: String = name
        .chars()
        .map(|c| if good(c) { c } else { '_' })
        .collect();
    let start = clean.chars().count().saturating_sub(80);
    let short: String = clean.chars().skip(start).collect();
    let short = short.trim_matches(['.', ' ']);
    short.to_owned()
}

fn mime(bytes: &[u8]) -> Option<&'static str> {
    let is = |start: &[u8]| bytes.starts_with(start);
    if is(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if is(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if is(b"GIF8") {
        Some("image/gif")
    } else if is(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if is(b"%PDF-") {
        Some("application/pdf")
    } else if !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok() {
        Some("text/plain")
    } else {
        None
    }
}

/// The file in the message: what it holds when the agent can read it there, and where it is.
pub fn block(file: &Attached, dialect: Dialect) -> io::Result<Value> {
    let uri = uri(&file.path);
    let size = fs::metadata(&file.path)?.len();
    if size <= PDF {
        let bytes = fs::read(&file.path)?;
        let mime = mime(&bytes).filter(|m| match *m {
            "application/pdf" => true,
            "text/plain" => size <= TEXT,
            _ => size <= IMAGE,
        });
        // Antigravity says nothing of a text that comes as bytes, and its model never hears of it.
        if let (Some("text/plain"), Dialect::Gemini) = (mime, dialect) {
            let text = String::from_utf8_lossy(&bytes);
            return Ok(
                json!({"type": "resource", "resource": {"uri": uri, "mimeType": "text/plain", "text": text}}),
            );
        }
        if let Some(mime) = mime {
            let blob = BASE64_STANDARD.encode(bytes);
            return Ok(
                json!({"type": "resource", "resource": {"uri": uri, "mimeType": mime, "blob": blob}}),
            );
        }
    }
    Ok(json!({"type": "resource_link", "uri": uri, "name": file.name}))
}

/// As it is written, spaces included: the agent opens it by what it reads here.
pub(crate) fn uri(path: &Path) -> String {
    format!("file:///{}", path.to_string_lossy().replace('\\', "/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_given_can_be_read() {
        let folder = std::env::temp_dir().join(format!("len-read-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("menu.pdf");
        fs::write(&path, b"%PDF-1.4").unwrap();
        let files = Files::new(folder.join("pasted"));
        let shown = files.admit(vec![path.clone()]).remove(0);
        assert_eq!(files.read(&shown.id).unwrap(), b"%PDF-1.4");
        assert_eq!(files.read(&path.to_string_lossy()), Err("fileGone"));
        fs::File::create(&path)
            .unwrap()
            .set_len(UPLOADED + 1)
            .unwrap();
        assert_eq!(files.read(&shown.id), Err("notAttached"));
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(files.read(&shown.id), Err("fileGone"));
    }

    #[test]
    fn a_text_goes_as_each_one_reads_it() {
        let path = std::env::temp_dir().join(format!("len-block-{}.md", std::process::id()));
        fs::write(&path, "La señal").unwrap();
        let file = Attached {
            name: "a.md".into(),
            path: path.clone(),
            size: 9,
        };
        let gemini = block(&file, Dialect::Gemini).unwrap();
        let claude = block(&file, Dialect::Claude).unwrap();
        fs::write(&path, b"%PDF-1.4").unwrap();
        let pdf = block(&file, Dialect::Gemini).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(gemini["resource"]["text"], "La señal");
        assert!(gemini["resource"]["blob"].is_null());
        assert_eq!(
            claude["resource"]["blob"],
            BASE64_STANDARD.encode("La señal")
        );
        assert!(pdf["resource"]["blob"].is_string());
    }
}
