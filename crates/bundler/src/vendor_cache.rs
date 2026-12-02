//! Process-wide in-memory cache for immutable catalog vendor files.
//!
//! Enforces strict directory containment so no resolved vendor path can ever
//! escape its configured `vendor_root` (matching `delVendor` in the legacy
//! `bundler-worker.mjs`).

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use dashmap::DashMap;
use once_cell::sync::Lazy;

static VENDOR_FILE_CACHE: Lazy<DashMap<PathBuf, Arc<str>>> = Lazy::new(DashMap::new);

/// Rejects any relative subpath containing `..`, root, or drive prefixes, then
/// joins it onto `vendor_dir` and verifies containment.
pub fn resolve_contained_path(
    vendor_dir: &Path,
    relative_subpath: &str,
    display_id: &str,
) -> Result<PathBuf, String> {
    let rel_clean = relative_subpath.trim_start_matches('/');
    if rel_clean.is_empty() {
        return Err(format!("outside the catalog: {display_id}"));
    }
    let rel_path = Path::new(rel_clean);
    for comp in rel_path.components() {
        match comp {
            Component::Normal(_) => {}
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("outside the catalog: {display_id}"));
            }
        }
    }

    let joined = vendor_dir.join(rel_path);
    // Double belt: verify both lexical prefix and (when files exist) canonical path containment.
    if !joined.starts_with(vendor_dir) {
        return Err(format!("outside the catalog: {display_id}"));
    }
    if let (Ok(canon_dir), Ok(canon_file)) =
        (fs::canonicalize(vendor_dir), fs::canonicalize(&joined))
    {
        if !canon_file.starts_with(&canon_dir) || canon_file == canon_dir {
            return Err(format!("outside the catalog: {display_id}"));
        }
    }
    Ok(joined)
}

/// Reads an immutable file from disk once and caches it as `Arc<str>`.
pub fn read_cached_file(path: &Path) -> Result<Arc<str>, String> {
    if let Some(hit) = VENDOR_FILE_CACHE.get(path) {
        return Ok(Arc::clone(hit.value()));
    }
    let content = fs::read_to_string(path)
        .map_err(|e| format!("failed to read catalog file {}: {e}", path.display()))?;
    let arc: Arc<str> = Arc::from(content);
    VENDOR_FILE_CACHE.insert(path.to_path_buf(), Arc::clone(&arc));
    Ok(arc)
}

/// Resolves a public vendor URL (e.g. `/openlen/vendor/2026-11/react.js`) against
/// `vendor_roots` (`{ "/openlen/vendor/2026-11/": "<disk dir>" }`) and returns its cached source.
pub fn load_from_vendor_roots(
    vendor_roots: &HashMap<String, String>,
    public_path: &str,
) -> Result<Arc<str>, String> {
    let Some((prefix, root_dir)) = vendor_roots
        .iter()
        .find(|(prefix, _)| public_path.starts_with(prefix.as_str()))
    else {
        return Err(format!("not a catalog file: {public_path}"));
    };

    let rel = &public_path[prefix.len()..];
    let file_path = resolve_contained_path(Path::new(root_dir), rel, public_path)?;
    read_cached_file(&file_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_parent_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let err =
            resolve_contained_path(tmp.path(), "../secret.txt", "/openlen/vendor/../secret.txt")
                .unwrap_err();
        assert!(err.contains("outside the catalog"));
    }

    #[test]
    fn caches_valid_vendor_file() {
        let tmp = tempfile::tempdir().unwrap();
        let react = tmp.path().join("react.js");
        fs::write(&react, "export const version = '19.0.0';").unwrap();

        let mut roots = HashMap::new();
        roots.insert(
            "/openlen/vendor/2026-11/".to_string(),
            tmp.path().to_string_lossy().into_owned(),
        );

        let a = load_from_vendor_roots(&roots, "/openlen/vendor/2026-11/react.js").unwrap();
        let b = load_from_vendor_roots(&roots, "/openlen/vendor/2026-11/react.js").unwrap();
        assert!(Arc::ptr_eq(&a, &b));
        assert_eq!(&*a, "export const version = '19.0.0';");
    }
}
