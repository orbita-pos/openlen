//! What goes up of a folder to be a site in OpenLen, and what stays and why. The app decides it, not the agent nor the
//! page: keys, documents the site doesn't use and what leads out of the folder never go. What isn't sure stays, and the
//! person sees it named.

use crate::{acp::Code, branches, review::is_secret};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// OpenLen takes no more (`lib/projects/import-filter.ts`). Nothing is compressed, so what goes is what it weighs.
pub const MOST_BYTES: u64 = 48 * 1024 * 1024;
pub const MOST_FILES: usize = 5_000;
/// Looked at before giving up: somebody's whole disk isn't a site.
const LOOKED: usize = 60_000;
/// Read whole to know what a site names.
const TEXT: u64 = 4 * 1024 * 1024;
/// Files that aren't sure, looked for in the others.
const UNSURE: usize = 2_000;

/// Made again by a program, or of a program's own.
const SKIPPED: [&str; 14] = [
    "node_modules",
    "__pycache__",
    "__MACOSX",
    ".git",
    ".len",
    ".openlen",
    ".artifacts",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".astro",
    ".vite",
    ".cache",
    ".venv",
];
/// The same, but the site may have one of its own with that name: it is said.
const MADE: [&str; 3] = ["target", "venv", "coverage"];
const SKIPPED_FILES: [&str; 5] = [
    "Thumbs.db",
    "desktop.ini",
    ".DS_Store",
    "AGENTS.md",
    "LEN.md",
];
/// What a page is made of. Anything else goes only if some page or script names it.
const WEB: &str = " html htm css js mjs xml svg png jpg jpeg gif webp avif ico bmp woff woff2 ttf otf eot mp4 webm mov \
                   mp3 wav ogg m4a wasm map glb gltf ktx2 hdr vtt srt webmanifest ";
/// The ones made to be found.
const FOUND: [&str; 6] = [
    "robots.txt",
    "humans.txt",
    "llms.txt",
    "ads.txt",
    "security.txt",
    "manifest.json",
];
/// Somebody's papers: among the sources of a site too, they go only if it names them.
const PAPERS: &str = " xls xlsx xlsm xlsb ods doc docx odt rtf ppt pptx odp csv tsv pdf sqlite sqlite3 db mdb accdb dump \
                      sql zip rar 7z gz tar bak old log eml msg pst ics vcf ";
const TEXTS: &str = " html htm css js mjs cjs jsx ts tsx vue svelte astro json xml svg webmanifest scss less md mdx yml yaml toml ";
/// The first folder of an address that OpenLen answers by itself (`RESERVED_ROOTS`, `CADDY_PROXIED_ROOTS`).
const TAKEN: [&str; 11] = [
    "api",
    "c",
    "uploads",
    "rest",
    "auth",
    "storage",
    "functions",
    "realtime",
    "ai",
    "email",
    "openlen",
];
const TAKEN_IN_PAGES: [&str; 9] = [
    "assets", "memoria", "ajustes", "tmp", "bin", "usr", "dev", "proc", "home",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// It holds keys.
    Secret,
    /// Nothing in the site names it.
    Unused,
    /// A link: it may lead anywhere.
    Link,
    /// Its repository ignores it.
    Ignored,
    /// A folder that programs make again.
    Made,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Left {
    pub path: String,
    pub why: Why,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub hash: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packed {
    /// Where what's compiled is; empty when there is nothing to compile first.
    pub out: String,
    pub items: BTreeMap<String, Item>,
    pub left: Vec<Left>,
    /// Papers that the site names: anybody will be able to download them.
    pub open: Vec<String>,
    pub bytes: u64,
}

impl Packed {
    /// The same one is the same files with the same in them.
    pub fn mark(&self) -> String {
        let mut all = Sha256::new();
        all.update(&self.out);
        for (path, item) in &self.items {
            all.update(format!("\0{path}\0{}", item.hash));
        }
        hex(&all.finalize())
    }
}

/// Why it can't go, and which files of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cant {
    pub code: Code,
    pub files: Vec<String>,
}
fn cant(code: Code) -> Cant {
    let files = vec![];
    Cant { code, files }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

struct Seen {
    size: u64,
    touched: Option<SystemTime>,
}

fn is_one_of(list: &str, path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let end = name.rsplit_once('.').map(|(_, e)| e.to_lowercase());
    end.is_some_and(|e| !e.contains(' ') && list.contains(&format!(" {e} ")))
}

/// Everything there is, without following a link.
fn walk(top: &Path, left: &mut Vec<Left>) -> Result<BTreeMap<String, Seen>, Cant> {
    let mut found = BTreeMap::new();
    let mut looked = 0;
    let mut open = vec![(top.to_owned(), String::new())];
    while let Some((at, start)) = open.pop() {
        for entry in fs::read_dir(at).map_err(|_| cant("unreadable"))? {
            looked += 1;
            if looked > LOOKED {
                return Err(cant("tooMany"));
            }
            let entry = entry.map_err(|_| cant("unreadable"))?;
            let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string()) else {
                continue;
            };
            let path = format!("{start}{name}");
            if SKIPPED.contains(&name.as_str()) || SKIPPED_FILES.contains(&name.as_str()) {
                continue;
            }
            if kind.is_dir() && MADE.contains(&name.as_str()) {
                left.push(Left {
                    path: path + "/",
                    why: Why::Made,
                });
            } else if kind.is_symlink() {
                left.push(Left {
                    path,
                    why: Why::Link,
                });
            } else if is_secret(&path) {
                left.push(Left {
                    path,
                    why: Why::Secret,
                });
            } else if name.starts_with('.') && name != ".well-known" {
                // A program's own settings, or somebody's.
                continue;
            } else if kind.is_dir() {
                open.push((entry.path(), path + "/"));
            } else if kind.is_file() {
                let about = entry.metadata().map_err(|_| cant("unreadable"))?;
                let touched = about.modified().ok();
                let size = about.len();
                found.insert(path, Seen { size, touched });
            }
        }
    }
    Ok(found)
}

/// What the page's scripts are, without a page of a page: only their addresses.
fn scripts(html: &str) -> Vec<String> {
    let mut all = vec![];
    for tag in html.to_lowercase().split("<script").skip(1) {
        let tag = tag.split('>').next().unwrap_or_default();
        let Some((_, after)) = tag.split_once("src") else {
            continue;
        };
        let after = after.trim_start().trim_start_matches('=').trim_start();
        let quote = after.chars().next().filter(|c| "\"'".contains(*c));
        let src = match quote {
            Some(q) => after[1..].split(q).next(),
            None => after.split_whitespace().next(),
        };
        all.extend(src.map(|s| s.split('?').next().unwrap_or(s).to_owned()));
    }
    all
}

/// A page whose scripts no browser reads as they are.
fn is_source(html: &str) -> bool {
    let raw = [".ts", ".tsx", ".jsx", ".vue", ".svelte"];
    let is = |s: &String| {
        raw.iter().any(|e| s.ends_with(e))
            || s.trim_start_matches(['.', '/']).starts_with("src/main.")
    };
    scripts(html).iter().any(is)
}

/// The words with which a site would name that file.
fn names_of(path: &str) -> Vec<String> {
    let name = path.rsplit('/').next().unwrap_or(path);
    let mut coded = String::new();
    for b in name.bytes() {
        match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                coded.push(b as char)
            }
            _ => coded.push_str(&format!("%{b:02X}")),
        }
    }
    let mut all = vec![name.to_owned()];
    // `encodeURI` leaves some as they are.
    let spaces = name.replace(' ', "%20");
    for other in [coded, spaces] {
        if !all.contains(&other) {
            all.push(other);
        }
    }
    all
}

/// `%20` and the like, as they are.
fn decoded(text: &str) -> String {
    let (mut all, mut rest) = (vec![], text.as_bytes());
    while let Some((first, more)) = rest.split_first() {
        let code = more.get(..2).filter(|_| *first == b'%');
        let code = code.and_then(|c| std::str::from_utf8(c).ok());
        match code.and_then(|c| u8::from_str_radix(c, 16).ok()) {
            Some(byte) => {
                all.push(byte);
                rest = &more[2..];
            }
            None => {
                all.push(*first);
                rest = more;
            }
        }
    }
    String::from_utf8_lossy(&all).into_owned()
}

/// Where an address said in `from` leads, inside the site.
fn leads(from: &str, said: &str) -> Option<String> {
    let folder = from.rsplit_once('/').map_or("", |(folder, _)| folder);
    let folder = folder.split('/').filter(|p| !p.is_empty());
    let mut at: Vec<&str> = folder.collect();
    if said.starts_with('/') {
        at.clear();
    }
    for part in said.split('/') {
        match part {
            "" | "." => {}
            ".." => drop(at.pop()?),
            part => at.push(part),
        }
    }
    Some(at.join("/"))
}

/// Whether `text`, of the file `from`, names that one. Said whole: `a.csv` isn't said by `data.csv`; and with its
/// folders: `docs/a.csv` isn't `clients/a.csv`. When another has the same name, only its exact address will do.
fn says(text: &str, name: &str, file: &str, from: &str, out: &str, alone: bool) -> bool {
    text.match_indices(name).any(|(at, _)| {
        let part = |c: char| c.is_alphanumeric() || "-_%".contains(c);
        let (before, after) = (&text[..at], text[at + name.len()..].chars().next());
        if before.chars().next_back().is_some_and(part) || after.is_some_and(part) {
            return false;
        }
        let stops = |c: char| c.is_whitespace() || "\"'`()<>=,;:{}[]|\\".contains(c);
        let start = before
            .char_indices()
            .rev()
            .find(|(_, c)| stops(*c))
            .map_or(0, |(i, c)| i + c.len_utf8());
        let said = decoded(&text[start..at + name.len()]);
        // A page's are from where it is; a script's, from where the page that runs it is, most often the top.
        let page = is_one_of(" html htm css ", from) && !said.starts_with('/');
        let top = leads("", &said).filter(|_| !page);
        if leads(from, &said).as_deref() == Some(file)
            || top.is_some_and(|top| format!("{out}{top}") == file)
        {
            return true;
        }
        if !alone {
            return false;
        }
        let folders = said.split('/').filter(|p| !matches!(*p, "" | "." | ".."));
        let said = folders.collect::<Vec<_>>().join("/");
        let ends = |long: &str, short: &str| {
            long.strip_suffix(short)
                .is_some_and(|b| b.is_empty() || b.ends_with('/'))
        };
        // A folder with a space in its name, said as it is: only its end was read.
        let cut = before[..start].ends_with(' ') && said.contains('/') && file.ends_with(&said);
        ends(file, &said) || ends(&said, file) || cut
    })
}

fn read(top: &Path, path: &str) -> Result<Vec<u8>, Cant> {
    let full = top.join(path);
    let real = fs::canonicalize(&full).map_err(|_| cant("changed"))?;
    // A link put there after looking.
    if !real.starts_with(top) {
        return Err(cant("changed"));
    }
    let file = fs::File::open(real).map_err(|_| cant("unreadable"))?;
    let mut all = vec![];
    let read = file.take(MOST_BYTES + 1).read_to_end(&mut all);
    read.map_err(|_| cant("unreadable"))?;
    Ok(all)
}

pub fn look(folder: &Path) -> Result<Packed, Cant> {
    let top = fs::canonicalize(folder).map_err(|_| cant("notFolder"))?;
    if !top.is_dir() {
        return Err(cant("notFolder"));
    }
    let mut left = vec![];
    let mut all = walk(&top, &mut left)?;
    let text = |path: &str| -> Option<String> {
        all.get(path).filter(|s| s.size <= TEXT)?;
        Some(String::from_utf8_lossy(&read(&top, path).ok()?).into_owned())
    };
    let home = text("index.html");
    let package: serde_json::Value = text("package.json")
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let builds = package["scripts"]["build"].is_string();
    let mut outs = ["dist", "build", "out"].into_iter();
    let out = outs.find(|o| all.contains_key(&format!("{o}/index.html")));
    let source = home.as_deref().is_some_and(is_source);
    let plain = home.is_some() && !source;
    let out = match out {
        _ if plain => String::new(),
        Some(out) => out.to_owned(),
        None if builds => return Err(cant("notBuilt")),
        None if source => String::new(),
        None => return Err(cant("noIndex")),
    };
    let under = format!("{out}/");
    let is_out = |path: &str| !out.is_empty() && path.starts_with(&under);

    // What its repository ignores, unless that is the site itself.
    let known: Option<HashSet<String>> =
        branches::files_in(&top).map(|names| names.into_iter().collect());
    let first = if home.is_some() {
        "index.html"
    } else {
        "package.json"
    };
    if let Some(known) = known.filter(|k| k.contains(first)) {
        all.retain(|path, _| {
            let good = is_out(path) || known.contains(path);
            if !good {
                left.push(Left {
                    path: path.clone(),
                    why: Why::Ignored,
                });
            }
            good
        });
    }

    let newest = |good: &dyn Fn(&str) -> bool| {
        let its = all.iter().filter(|(path, _)| good(path));
        its.filter_map(|(_, s)| s.touched).max()
    };
    if !out.is_empty() {
        let written =
            |p: &str| !is_out(p) && is_one_of(TEXTS, p) && !is_one_of(" md json yml yaml toml ", p);
        let stale = newest(&written)
            .zip(newest(&is_out))
            .is_some_and(|(s, b)| s > b + Duration::from_secs(2));
        if stale {
            return Err(cant("stale"));
        }
    }

    // First the ones there is no doubt about; then, those they name.
    let sure = |path: &String| {
        let name = path.rsplit('/').next().unwrap_or(path);
        if is_one_of(PAPERS, path) {
            // A database's own history isn't somebody's papers.
            return path.starts_with("supabase/") && path.ends_with(".sql");
        }
        if !out.is_empty() || (source && (path.starts_with("src/") || path == "package.json")) {
            return true;
        }
        let of_tools = !path.contains('/') && is_one_of(" js mjs cjs ", path);
        FOUND.contains(&name)
            || path.starts_with(".well-known/")
            || is_one_of(WEB, path) && !of_tools
    };
    let (good, unsure): (Vec<String>, Vec<String>) = all.keys().cloned().partition(sure);
    let mut open = vec![];
    let mut goes: BTreeMap<String, Item> = BTreeMap::new();
    let last = |p: &str| p.rsplit('/').next().unwrap_or(p).to_lowercase();
    let mut times: BTreeMap<String, usize> = BTreeMap::new();
    for path in all.keys() {
        *times.entry(last(path)).or_default() += 1;
    }
    let mut wanted: Vec<(String, Vec<String>, bool)> = unsure
        .iter()
        .take(UNSURE)
        .map(|p| (p.clone(), names_of(p), times[&last(p)] == 1))
        .collect();
    let mut bytes = 0;
    let mut turn = good;
    while !turn.is_empty() {
        let mut next = vec![];
        for path in turn {
            let data = read(&top, &path)?;
            bytes += data.len() as u64;
            if bytes > MOST_BYTES {
                return Err(cant("tooBig"));
            }
            if goes.len() >= MOST_FILES {
                return Err(cant("tooMany"));
            }
            if !wanted.is_empty() && is_one_of(TEXTS, &path) && data.len() as u64 <= TEXT {
                let text = String::from_utf8_lossy(&data);
                let inside = if out.is_empty() { "" } else { &under };
                wanted.retain(|(file, names, alone)| {
                    let mut names = names.iter();
                    let said = names.any(|n| says(&text, n, file, &path, inside, *alone));
                    if said {
                        next.push(file.clone());
                    }
                    !said
                });
            }
            let hash = hex(&Sha256::digest(&data));
            let size = data.len() as u64;
            if is_one_of(PAPERS, &path) && (out.is_empty() || is_out(&path)) {
                open.push(path.clone());
            }
            goes.insert(path, Item { hash, size });
        }
        turn = next;
    }
    let unused = unsure.into_iter().filter(|p| !goes.contains_key(p));
    left.extend(unused.map(|path| Left {
        path,
        why: Why::Unused,
    }));
    left.sort_by(|a, b| a.path.cmp(&b.path));

    let taken = goes.keys().filter(|path| {
        let seen = if out.is_empty() {
            path.as_str()
        } else {
            path.strip_prefix(&under).unwrap_or_default()
        };
        let first = seen.split_once('/').map(|(first, _)| first);
        first.is_some_and(|f| TAKEN.contains(&f) || out.is_empty() && TAKEN_IN_PAGES.contains(&f))
    });
    let files: Vec<String> = taken.cloned().collect();
    if !files.is_empty() {
        let code = "taken";
        return Err(Cant { code, files });
    }
    Ok(Packed {
        out,
        items: goes,
        left,
        open,
        bytes,
    })
}

/// The files as they were seen, or `changed` if one isn't.
pub fn pack(folder: &Path, seen: &Packed) -> Result<Vec<u8>, Code> {
    let top: PathBuf = fs::canonicalize(folder).map_err(|_| "notFolder")?;
    let mut zip = Zip::default();
    for (path, item) in &seen.items {
        let data = read(&top, path).map_err(|c| c.code)?;
        if hex(&Sha256::digest(&data)) != item.hash {
            return Err("changed");
        }
        zip.add(path, &data);
    }
    Ok(zip.end())
}

/// A ZIP whose files go as they are.
#[derive(Default)]
struct Zip {
    all: Vec<u8>,
    index: Vec<u8>,
    count: u16,
}
impl Zip {
    fn add(&mut self, name: &str, data: &[u8]) {
        let at = self.all.len() as u32;
        let mut about = vec![];
        // Version 2.0, names in UTF-8, stored, 1980.
        for short in [20u16, 0x0800, 0, 0, 0x21] {
            about.extend(short.to_le_bytes());
        }
        for long in [crc(data), data.len() as u32, data.len() as u32] {
            about.extend(long.to_le_bytes());
        }
        about.extend((name.len() as u16).to_le_bytes());
        about.extend([0, 0]);
        self.all.extend(b"PK\x03\x04");
        self.all.extend(&about);
        self.all.extend(name.as_bytes());
        self.all.extend(data);
        self.index.extend(b"PK\x01\x02\x14\x00");
        self.index.extend(&about);
        self.index.extend([0; 10]);
        self.index.extend(at.to_le_bytes());
        self.index.extend(name.as_bytes());
        self.count += 1;
    }

    fn end(mut self) -> Vec<u8> {
        let (at, size) = (self.all.len() as u32, self.index.len() as u32);
        self.all.append(&mut self.index);
        self.all.extend(b"PK\x05\x06\0\0\0\0");
        for _ in 0..2 {
            self.all.extend(self.count.to_le_bytes());
        }
        self.all.extend(size.to_le_bytes());
        self.all.extend(at.to_le_bytes());
        self.all.extend([0, 0]);
        self.all
    }
}

fn crc(data: &[u8]) -> u32 {
    const TABLE: [u32; 256] = {
        let mut table = [0; 256];
        let mut i = 0;
        while i < 256 {
            let mut c = i as u32;
            let mut bit = 0;
            while bit < 8 {
                c = if c & 1 == 1 {
                    0xedb8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
                bit += 1;
            }
            table[i] = c;
            i += 1;
        }
        table
    };
    !data.iter().fold(!0u32, |c, b| {
        TABLE[((c ^ u32::from(*b)) & 0xff) as usize] ^ (c >> 8)
    })
}
