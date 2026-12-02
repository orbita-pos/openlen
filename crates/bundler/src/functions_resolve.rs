//! Rust port of `lib/functions/bundler/resolve.mjs`.
//!
//! Resolves Supabase/Deno-style Edge Function specifiers (`npm:stripe@14`,
//! `jsr:@supabase/supabase-js@2`, `https://esm.sh/...`, `https://deno.land/std/...`,
//! `node:crypto`, and bare catalog names) against a frozen OpenLen Functions catalog.

use std::collections::HashMap;

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};

pub const STD_HTTP_SERVER: &str = "openlen:std-http-server";
pub const TYPES_ONLY: &str = "openlen:types-only";

const NODE_BUILTINS: &[&str] = &[
    "assert",
    "async_hooks",
    "buffer",
    "child_process",
    "crypto",
    "dns",
    "events",
    "fs",
    "http",
    "https",
    "net",
    "os",
    "path",
    "perf_hooks",
    "process",
    "querystring",
    "readline",
    "stream",
    "string_decoder",
    "timers",
    "tls",
    "url",
    "util",
    "worker_threads",
    "zlib",
];

static DENO_STD_HTTP_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^https://deno\.land/std(@[^/]+)?/http/server\.ts$").unwrap());
static ESM_SH_VER_PREFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^v\d+/").unwrap());
static QUERY_OR_HASH_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[?#].*$").unwrap());
static PACKAGE_SPEC_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^((?:@[^/@]+/)?[^/@?#]+)(?:@([^/?#]+))?(/[^?#]*)?$").unwrap());
static MAJOR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\^~]?v?(\d+)").unwrap());

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogDependency {
    pub name: String,
    pub version: String,
    pub file: String,
    #[serde(default)]
    pub subpaths: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionsCatalog {
    pub dependencies: Vec<CatalogDependency>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolvedFunctionSpecifier {
    Node {
        id: String,
    },
    Runtime {
        id: &'static str,
    },
    Catalog {
        name: String,
        file: String,
        warning: Option<String>,
    },
    Error {
        message: String,
    },
}

pub fn apply_import_map(imports: Option<&HashMap<String, String>>, specifier: &str) -> String {
    let Some(map) = imports else {
        return specifier.to_string();
    };
    if let Some(exact) = map.get(specifier) {
        return exact.clone();
    }
    let mut best_key: Option<&str> = None;
    for key in map.keys() {
        if key.ends_with('/')
            && specifier.starts_with(key.as_str())
            && best_key.is_none_or(|b| key.len() > b.len())
        {
            best_key = Some(key.as_str());
        }
    }
    if let Some(prefix) = best_key {
        let mapped = &map[prefix];
        return format!("{mapped}{}", &specifier[prefix.len()..]);
    }
    specifier.to_string()
}

struct ParsedPackage<'a> {
    name: &'a str,
    range: Option<&'a str>,
    subpath: &'a str,
}

fn parse_package(rest: &str) -> Option<ParsedPackage<'_>> {
    let caps = PACKAGE_SPEC_RE.captures(rest)?;
    let name = caps.get(1)?.as_str();
    let range = caps.get(2).map(|m| m.as_str());
    let subpath = caps.get(3).map_or("", |m| m.as_str());
    Some(ParsedPackage {
        name,
        range,
        subpath,
    })
}

fn major_of(range: Option<&str>) -> Option<u64> {
    let r = range?;
    let caps = MAJOR_RE.captures(r)?;
    caps.get(1)?.as_str().parse::<u64>().ok()
}

fn catalog_list(catalog: &FunctionsCatalog) -> String {
    catalog
        .dependencies
        .iter()
        .map(|d| format!("npm:{}", d.name))
        .collect::<Vec<_>>()
        .join(", ")
}

fn not_in_catalog(catalog: &FunctionsCatalog, specifier: &str) -> ResolvedFunctionSpecifier {
    ResolvedFunctionSpecifier::Error {
        message: format!(
            "\"{specifier}\" isn't in this project's Edge Functions catalog. Import one of: {} (any version resolves to the catalog's).",
            catalog_list(catalog)
        ),
    }
}

pub fn resolve_specifier(catalog: &FunctionsCatalog, specifier: &str) -> ResolvedFunctionSpecifier {
    if specifier.starts_with("node:") {
        return ResolvedFunctionSpecifier::Node {
            id: specifier.to_string(),
        };
    }
    if NODE_BUILTINS.binary_search(&specifier).is_ok() {
        return ResolvedFunctionSpecifier::Error {
            message: format!(
                "\"{specifier}\" is a Node built-in: import it as \"node:{specifier}\"."
            ),
        };
    }
    if DENO_STD_HTTP_RE.is_match(specifier) {
        return ResolvedFunctionSpecifier::Runtime {
            id: STD_HTTP_SERVER,
        };
    }

    let mut scheme = "npm";
    let owned_rest: String;
    let rest: &str = if let Some(r) = specifier.strip_prefix("npm:") {
        r
    } else if let Some(r) = specifier.strip_prefix("jsr:") {
        scheme = "jsr";
        r
    } else if let Some(r) = specifier.strip_prefix("https://esm.sh/") {
        let no_ver = ESM_SH_VER_PREFIX_RE.replace(r, "");
        owned_rest = QUERY_OR_HASH_RE.replace(&no_ver, "").into_owned();
        &owned_rest
    } else if specifier.starts_with("http://") || specifier.starts_with("https://") {
        return not_in_catalog(catalog, specifier);
    } else {
        specifier
    };

    let Some(p) = parse_package(rest) else {
        return not_in_catalog(catalog, specifier);
    };
    if p.subpath.ends_with(".d.ts") {
        return ResolvedFunctionSpecifier::Runtime { id: TYPES_ONLY };
    }
    let Some(dep) = catalog.dependencies.iter().find(|d| d.name == p.name) else {
        return not_in_catalog(catalog, specifier);
    };

    let file = if p.subpath.is_empty() {
        Some(dep.file.as_str())
    } else {
        dep.subpaths
            .as_ref()
            .and_then(|s| s.get(p.subpath))
            .map(|f| f.as_str())
    };
    let Some(file) = file else {
        return ResolvedFunctionSpecifier::Error {
            message: format!(
                "Only the main entry of {} is available here: import from \"npm:{}\".",
                dep.name, dep.name
            ),
        };
    };

    let requested_major = major_of(p.range);
    let frozen_major = major_of(Some(dep.version.as_str()));
    let warning = match (requested_major, frozen_major, p.range) {
        (Some(req), Some(froz), Some(raw_range)) if req != froz => Some(format!(
            "{scheme}:{}@{raw_range} resolves to {} {}, the version in this project's Edge Functions catalog.",
            dep.name, dep.name, dep.version
        )),
        _ => None,
    };

    ResolvedFunctionSpecifier::Catalog {
        name: dep.name.clone(),
        file: file.to_string(),
        warning,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_catalog() -> FunctionsCatalog {
        let mut react_subs = HashMap::new();
        react_subs.insert(
            "/jsx-runtime".to_string(),
            "react-jsx-runtime.mjs".to_string(),
        );
        FunctionsCatalog {
            dependencies: vec![
                CatalogDependency {
                    name: "stripe".to_string(),
                    version: "17.4.0".to_string(),
                    file: "stripe.mjs".to_string(),
                    subpaths: None,
                },
                CatalogDependency {
                    name: "@supabase/supabase-js".to_string(),
                    version: "2.47.0".to_string(),
                    file: "supabase-js.mjs".to_string(),
                    subpaths: None,
                },
                CatalogDependency {
                    name: "react".to_string(),
                    version: "19.0.0".to_string(),
                    file: "react.mjs".to_string(),
                    subpaths: Some(react_subs),
                },
            ],
        }
    }

    #[test]
    fn resolves_npm_jsr_esm_and_warnings() {
        let cat = sample_catalog();

        assert_eq!(
            resolve_specifier(&cat, "npm:stripe@14"),
            ResolvedFunctionSpecifier::Catalog {
                name: "stripe".to_string(),
                file: "stripe.mjs".to_string(),
                warning: Some(
                    "npm:stripe@14 resolves to stripe 17.4.0, the version in this project's Edge Functions catalog."
                        .to_string()
                ),
            }
        );

        assert_eq!(
            resolve_specifier(&cat, "https://esm.sh/v135/stripe@17.4.0?target=deno"),
            ResolvedFunctionSpecifier::Catalog {
                name: "stripe".to_string(),
                file: "stripe.mjs".to_string(),
                warning: None,
            }
        );

        assert_eq!(
            resolve_specifier(&cat, "https://deno.land/std@0.168.0/http/server.ts"),
            ResolvedFunctionSpecifier::Runtime {
                id: STD_HTTP_SERVER
            }
        );

        assert_eq!(
            resolve_specifier(&cat, "crypto"),
            ResolvedFunctionSpecifier::Error {
                message: "\"crypto\" is a Node built-in: import it as \"node:crypto\".".to_string()
            }
        );

        assert_eq!(
            resolve_specifier(&cat, "react/jsx-runtime"),
            ResolvedFunctionSpecifier::Catalog {
                name: "react".to_string(),
                file: "react-jsx-runtime.mjs".to_string(),
                warning: None,
            }
        );
    }

    #[test]
    fn applies_import_map_longest_prefix() {
        let mut map = HashMap::new();
        map.insert(
            "std/".to_string(),
            "https://deno.land/std@0.200.0/".to_string(),
        );
        map.insert(
            "std/http/".to_string(),
            "https://deno.land/std@0.168.0/http/".to_string(),
        );
        assert_eq!(
            apply_import_map(Some(&map), "std/http/server.ts"),
            "https://deno.land/std@0.168.0/http/server.ts"
        );
    }
}
