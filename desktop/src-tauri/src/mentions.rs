//! What a message can point at with an `@`: the files and folders of where its conversation works. The page only knows
//! their names from there; what goes to the agent is where they are, never what they hold.

use crate::{branches, review::is_secret};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashSet, VecDeque},
    fs,
    path::{Path, PathBuf},
};

const MOST: usize = 20_000;
/// How far down, where git doesn't say what there is.
const DEEP: usize = 8;
const COPIES: &str = ".len/worktrees/";

/// Each folder and what its names begin with: nothing in the one it works in, its own name in the added ones.
fn roots(cwd: Option<&Path>, more: &[PathBuf]) -> Vec<(String, PathBuf)> {
    let mut all: Vec<_> = cwd
        .map(|f| (String::new(), f.to_owned()))
        .into_iter()
        .collect();
    for folder in more {
        let name = folder.file_name().unwrap_or(folder.as_os_str());
        let name = name.to_string_lossy();
        let name = name.trim_end_matches(['\\', '/', ':']);
        let taken = |n: &String| {
            all.iter().any(|(p, _)| *p == format!("{n}/"))
                || cwd.is_some_and(|f| f.join(n).exists())
        };
        let free = (1..)
            .map(|i| match i {
                1 => name.to_owned(),
                _ => format!("{name} ({i})"),
            })
            .find(|n| !taken(n))
            .expect("endless");
        all.push((format!("{free}/"), folder.clone()));
    }
    all
}

/// All there is to point at, what is nearer first. A folder ends in `/`.
pub fn list(cwd: Option<&Path>, more: &[PathBuf]) -> Vec<String> {
    let mut all = vec![];
    for (start, folder) in roots(cwd, more) {
        if !start.is_empty() {
            all.push(start.clone());
        }
        let left = MOST.saturating_sub(all.len());
        all.extend(names(&folder, left).into_iter().map(|n| start.clone() + &n));
    }
    let depth = |n: &str| n.trim_end_matches('/').matches('/').count();
    all.sort_by_cached_key(|n| (depth(n), n.to_lowercase()));
    all
}

fn names(folder: &Path, most: usize) -> Vec<String> {
    // Nothing: it may be a folder that its repository ignores.
    let known = branches::files_in(folder).filter(|n| !n.is_empty());
    let files = known.unwrap_or_else(|| walk(folder, most));
    let good = files.into_iter().filter(|n| shows(n)).take(most);
    let mut all = BTreeSet::new();
    for name in good {
        for (at, _) in name.match_indices('/') {
            let above = &name[..=at];
            if !is_secret(above.trim_end_matches('/')) {
                all.insert(above.to_owned());
            }
        }
        all.insert(name);
    }
    all.into_iter().collect()
}

fn shows(name: &str) -> bool {
    let odd = |c: char| c.is_control() || c == '\u{fffd}';
    !name.starts_with(COPIES)
        && !name.contains(odd)
        && !name.split('/').any(|part| part == "node_modules")
        && !is_secret(name)
}

/// The nearest first, so that a folder with too much in it still shows what is at hand. Links aren't followed.
fn walk(folder: &Path, most: usize) -> Vec<String> {
    let mut found = vec![];
    let mut left = VecDeque::from([(folder.to_owned(), String::new(), 0)]);
    while let Some((at, start, depth)) = left.pop_front() {
        for entry in fs::read_dir(at).into_iter().flatten().flatten() {
            let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string()) else {
                continue;
            };
            let name = format!("{start}{name}");
            if kind.is_file() && shows(&name) {
                found.push(name);
                if found.len() >= most {
                    return found;
                }
            } else if kind.is_dir()
                && depth < DEEP
                && entry.file_name() != "node_modules"
                && entry.file_name() != ".git"
            {
                left.push_back((entry.path(), name + "/", depth + 1));
            }
        }
    }
    found
}

/// What goes with the message for each one it says. What isn't there to point at stays only in its text.
pub fn blocks(said: &[String], cwd: Option<&Path>, more: &[PathBuf]) -> Vec<Value> {
    if said.is_empty() {
        return vec![];
    }
    let there: HashSet<_> = list(cwd, more).into_iter().collect();
    let roots = roots(cwd, more);
    let place = |name: &String| {
        // The one it works in goes first and begins with nothing: the others are tried before.
        let mut from = roots.iter().rev();
        let (start, folder) = from.find(|(start, _)| name.starts_with(start))?;
        let rest = name[start.len()..].trim_end_matches('/');
        let path: PathBuf = folder.join(rest).components().collect();
        // A link may lead out of there, or to what isn't shown.
        let (real, top) = (
            fs::canonicalize(&path).ok()?,
            fs::canonicalize(folder).ok()?,
        );
        let inside = real.starts_with(&top) && !is_secret(&real.to_string_lossy());
        inside.then_some(path)
    };
    let known = said.iter().filter(|n| there.contains(*n));
    known
        .filter_map(|name| {
            let uri = crate::files::uri(&place(name)?);
            Some(json!({"type": "resource_link", "uri": uri, "name": name}))
        })
        .collect()
}
