//! Diagnostic normalization and POSIX path helpers for bundler errors, warnings, and sourcemaps.

use once_cell::sync::Lazy;
use regex::Regex;
use rolldown_error::BuildDiagnostic;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BundlerDiagnosticMessage {
    pub file: Option<String>,
    pub line: Option<u32>,
    pub column: Option<u32>,
    pub text: String,
}

static INTERNAL_PREFIX_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?:/__ol__/|\x00)?(?:fn-virtual:|(?:app|virtual|mock|empty|vendor|npm-style|npm-url):(?:(?:hoist|suite):)?)",
    )
    .unwrap()
});

/// Strips internal virtual/namespace prefixes so diagnostics always show clean
/// project-relative paths (`/src/App.tsx`, `/supabase/functions/pay/index.ts`).
pub fn clean_bundler_text(raw: &str) -> String {
    let forward = raw.replace('\\', "/");
    let no_npm = forward
        .replace("/__ol__/npm:https://", "https://")
        .replace("/__ol__/npm:http://", "http://")
        .replace("\x00npm:https://", "https://")
        .replace("\x00npm:http://", "http://")
        .replace("npm:https://", "https://")
        .replace("npm:http://", "http://");
    let cleaned = INTERNAL_PREFIX_RE.replace_all(&no_npm, "");
    cleaned.replace("/__ol__/", "").replace('\0', "")
}

/// Normalizes a Rolldown sourcemap `sources[i]` entry into the exact namespace
/// contract expected by `lib/ai/sitio-del-error.ts` and `lib/functions/bundler/bundle-functions.ts`:
/// - `app:/src/App.tsx` or `app:/supabase/functions/a/index.ts`
/// - `vendor:/openlen/vendor/...`
/// - `virtual:hoist:/src/a.test.tsx`, `virtual:...`
/// - `mock:...`, `empty:...`
pub fn normalize_sourcemap_source(raw: &str) -> String {
    let forward = raw.replace('\\', "/").replace('\0', "");
    if let Some(pos) = forward.find("/__ol__/") {
        let tail = &forward[pos + "/__ol__/".len()..];
        if tail.starts_with("npm:")
            || tail.starts_with("npm-style:")
            || tail.starts_with("npm-url:")
            || tail.starts_with("fn-virtual:")
        {
            return format!("vendor:{tail}");
        }
        return tail.to_string();
    }
    for marker in [
        "app:/",
        "vendor:",
        "virtual:",
        "mock:",
        "empty:",
        "fn-virtual:",
        "npm-style:",
        "npm-url:",
        "npm:",
    ] {
        if let Some(idx) = forward.find(marker) {
            let tail = &forward[idx..];
            if tail.starts_with("npm:")
                || tail.starts_with("npm-style:")
                || tail.starts_with("npm-url:")
                || tail.starts_with("fn-virtual:")
            {
                return format!("vendor:{tail}");
            }
            return tail.to_string();
        }
    }
    forward
}

/// Computes 1-based line and 0-based UTF-16 column for a byte offset.
pub fn offset_to_line_col(source: &str, byte_offset: usize) -> (u32, u32) {
    let clamped = byte_offset.min(source.len());
    let prefix = &source[..clamped];
    let mut line: u32 = 1;
    let mut last_nl: usize = 0;
    for (idx, b) in prefix.bytes().enumerate() {
        if b == b'\n' {
            line += 1;
            last_nl = idx + 1;
        }
    }
    let col = prefix[last_nl..].encode_utf16().count() as u32;
    (line, col)
}

/// Finds the 1-based line and 0-based column where `specifier` is imported in `source`.
pub fn find_specifier_location(source: &str, specifier: &str) -> (u32, u32) {
    for quote in ['"', '\'', '`'] {
        let needle = format!("{quote}{specifier}{quote}");
        if let Some(pos) = source.find(&needle) {
            return offset_to_line_col(source, pos + 1);
        }
    }
    if let Some(pos) = source.find(specifier) {
        return offset_to_line_col(source, pos);
    }
    (1, 0)
}

/// Converts a Rolldown `BuildDiagnostic` into OpenLen's flat diagnostic envelope.
pub fn from_rolldown_diagnostic(bd: &BuildDiagnostic) -> BundlerDiagnosticMessage {
    let diag = bd.to_diagnostic();
    let raw_msg = bd.to_string();
    let first_line = raw_msg
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or(raw_msg.as_str());
    let text = clean_bundler_text(first_line);

    if let Some((raw_file, line, col, _)) = diag.get_primary_location() {
        let cleaned_file = clean_bundler_text(&raw_file);
        return BundlerDiagnosticMessage {
            file: if cleaned_file.is_empty() {
                None
            } else {
                Some(cleaned_file)
            },
            line: Some(line as u32),
            column: Some(col as u32),
            text,
        };
    }

    let fallback_file = bd
        .id()
        .map(|id| clean_bundler_text(&id))
        .filter(|s| !s.is_empty());
    BundlerDiagnosticMessage {
        file: fallback_file,
        line: None,
        column: None,
        text,
    }
}

/// Pure POSIX path dirname (matching Node's `path.posix.dirname`).
pub fn posix_dirname(p: &str) -> &str {
    if p.is_empty() {
        return ".";
    }
    let trimmed = p.trim_end_matches('/');
    if trimmed.is_empty() {
        return "/";
    }
    match trimmed.rfind('/') {
        None => ".",
        Some(0) => "/",
        Some(idx) => &trimmed[..idx],
    }
}

/// Pure POSIX path join & lexical normalization (matching Node's `path.posix.join`).
pub fn posix_join(base: &str, rel: &str) -> String {
    let combined = if rel.starts_with('/') {
        rel.to_string()
    } else if base.ends_with('/') {
        format!("{base}{rel}")
    } else {
        format!("{base}/{rel}")
    };
    let is_abs = combined.starts_with('/');
    let mut stack: Vec<&str> = Vec::new();
    for seg in combined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if let Some(last) = stack.last() {
                    if *last != ".." {
                        stack.pop();
                        continue;
                    }
                }
                if !is_abs {
                    stack.push("..");
                }
            }
            s => stack.push(s),
        }
    }
    if is_abs {
        format!("/{}", stack.join("/"))
    } else if stack.is_empty() {
        ".".to_string()
    } else {
        stack.join("/")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_internal_prefixes() {
        assert_eq!(
            clean_bundler_text("/__ol__/app:/src/App.tsx"),
            "/src/App.tsx"
        );
        assert_eq!(
            clean_bundler_text(
                "\"APELLIDO\" is not exported by \"/__ol__/app:/src/lib/todo.js\", imported by \"/__ol__/app:/src/App.tsx\"."
            ),
            "\"APELLIDO\" is not exported by \"/src/lib/todo.js\", imported by \"/src/App.tsx\"."
        );
    }

    #[test]
    fn normalizes_sourcemap_sources() {
        assert_eq!(
            normalize_sourcemap_source("../__ol__/app:/src/App.tsx"),
            "app:/src/App.tsx"
        );
        assert_eq!(
            normalize_sourcemap_source("/__ol__/vendor:/openlen/vendor/2026-11/react.js"),
            "vendor:/openlen/vendor/2026-11/react.js"
        );
        assert_eq!(
            normalize_sourcemap_source("/__ol__/virtual:hoist:/src/x.test.tsx"),
            "virtual:hoist:/src/x.test.tsx"
        );
    }

    #[test]
    fn joins_posix_paths() {
        assert_eq!(
            posix_join("/supabase/functions/hola", "../_shared/cors.ts"),
            "/supabase/functions/_shared/cors.ts"
        );
        assert_eq!(
            posix_join("/openlen/vendor/2026-11", "./chunk-abc.js"),
            "/openlen/vendor/2026-11/chunk-abc.js"
        );
    }
}
