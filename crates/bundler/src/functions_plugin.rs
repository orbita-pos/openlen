//! In-memory Rolldown plugin and runner for OpenLen Edge Functions (`/supabase/functions/**`).
//!
//! Mirrors `pluginDeFunciones` and `empaquetarFunciones` in `lib/apps/bundler/bundler-worker.mjs`,
//! producing `index.mjs` + code-split `chunks/[name]-[hash].mjs` compatible with both Node 22
//! and Cloudflare `workerd` (zero residual `import.meta.url`).

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use anyhow::anyhow;
use rolldown::{
    BundlerBuilder, BundlerOptions, CodeSplittingMode, ExperimentalOptions, InputItem,
    OutputFormat, Platform, RawMinifyOptions, SourceMapPathTransform, SourceMapType, TsConfig,
};
use rolldown_common::{
    AttachDebugInfo, BundlerTransformOptions, ModuleType, Output, ResolvedExternal,
};
use rolldown_plugin::{
    HookLoadArgs, HookLoadOutput, HookLoadReturn, HookResolveIdArgs, HookResolveIdOutput,
    HookResolveIdReturn, HookUsage, Plugin, PluginContext, SharedLoadPluginContext,
};
use serde::{Deserialize, Serialize};
#[cfg(windows)]
use url::Url;

use crate::diagnostics::{
    find_specifier_location, from_rolldown_diagnostic, normalize_sourcemap_source, posix_dirname,
    posix_join, BundlerDiagnosticMessage,
};
use crate::functions_resolve::{
    apply_import_map, resolve_specifier, FunctionsCatalog, ResolvedFunctionSpecifier,
    STD_HTTP_SERVER, TYPES_ONLY,
};
use crate::vendor_cache::{read_cached_file, resolve_contained_path};

const FUNCTIONS_DIR_PREFIX: &str = "/supabase/functions/";
const EXTENSIONS: &[&str] = &[
    "",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    "/index.ts",
    "/index.js",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionsBundleSpec {
    pub entry: String,
    pub sources: HashMap<String, String>,
    pub import_maps: HashMap<String, Option<HashMap<String, String>>>,
    pub shared_import_map: Option<HashMap<String, String>>,
    pub catalog: FunctionsCatalog,
    pub vendor_dir: String,
    pub runtime_file: String,
    pub minify: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionsBundleOutcome {
    pub outputs: HashMap<String, String>,
    pub errors: Vec<BundlerDiagnosticMessage>,
    pub warnings: Vec<BundlerDiagnosticMessage>,
    pub ms: u32,
}

#[derive(Debug)]
struct SharedFunctionsState {
    entry: String,
    sources: HashMap<String, String>,
    import_maps: HashMap<String, Option<HashMap<String, String>>>,
    shared_import_map: Option<HashMap<String, String>>,
    catalog: FunctionsCatalog,
    vendor_dir: PathBuf,
    runtime_file: PathBuf,
}

#[derive(Debug)]
struct OpenLenFunctionsPlugin {
    state: Arc<SharedFunctionsState>,
    cancelled: Arc<AtomicBool>,
    recorded_errors: Arc<Mutex<Vec<BundlerDiagnosticMessage>>>,
    recorded_warnings: Arc<Mutex<Vec<BundlerDiagnosticMessage>>>,
}

fn function_name_of(path: &str) -> Option<&str> {
    let rest = path.strip_prefix(FUNCTIONS_DIR_PREFIX)?;
    let first = rest.split('/').next()?;
    if first.is_empty() || first.starts_with('_') {
        None
    } else {
        Some(first)
    }
}

fn module_type_of(path: &str) -> ModuleType {
    if path.ends_with(".tsx") {
        ModuleType::Tsx
    } else if path.ends_with(".ts") {
        ModuleType::Ts
    } else if path.ends_with(".jsx") {
        ModuleType::Jsx
    } else if path.ends_with(".json") {
        ModuleType::Json
    } else {
        ModuleType::Js
    }
}

impl OpenLenFunctionsPlugin {
    fn import_map_for(&self, importer_app_path: Option<&str>) -> Option<&HashMap<String, String>> {
        if let Some(p) = importer_app_path {
            if let Some(fn_name) = function_name_of(p) {
                return self
                    .state
                    .import_maps
                    .get(fn_name)
                    .and_then(|opt| opt.as_ref());
            }
        }
        self.state.shared_import_map.as_ref()
    }

    fn locate_in_importer(
        &self,
        importer_app_path: Option<&str>,
        specifier: &str,
    ) -> (Option<String>, Option<u32>, Option<u32>) {
        let Some(p) = importer_app_path else {
            return (None, None, None);
        };
        let (line, col) = self
            .state
            .sources
            .get(p)
            .map(|src| {
                let (l, c) = find_specifier_location(src, specifier);
                (Some(l), Some(c))
            })
            .unwrap_or((Some(1), Some(0)));
        (Some(p.to_string()), line, col)
    }

    fn record_error(
        &self,
        importer_app_path: Option<&str>,
        specifier: &str,
        text: String,
    ) -> anyhow::Error {
        let (file, line, column) = self.locate_in_importer(importer_app_path, specifier);
        if let Ok(mut guard) = self.recorded_errors.lock() {
            guard.push(BundlerDiagnosticMessage {
                file,
                line,
                column,
                text: text.clone(),
            });
        }
        anyhow!(text)
    }

    fn record_warning(&self, importer_app_path: Option<&str>, specifier: &str, text: String) {
        let (file, line, column) = self.locate_in_importer(importer_app_path, specifier);
        if let Ok(mut guard) = self.recorded_warnings.lock() {
            guard.push(BundlerDiagnosticMessage {
                file,
                line,
                column,
                text,
            });
        }
    }
}

impl Plugin for OpenLenFunctionsPlugin {
    fn name(&self) -> Cow<'static, str> {
        Cow::Borrowed("openlen-functions")
    }

    fn register_hook_usage(&self) -> HookUsage {
        HookUsage::ResolveId | HookUsage::Load
    }

    fn resolve_id(
        &self,
        _ctx: &PluginContext,
        args: &HookResolveIdArgs<'_>,
    ) -> impl std::future::Future<Output = HookResolveIdReturn> + Send {
        let res: HookResolveIdReturn = (|| {
            if self.cancelled.load(Ordering::Relaxed) {
                return Err(anyhow!("bundler_cancelled"));
            }
            if args.is_entry {
                return Ok(Some(HookResolveIdOutput::from_id(
                    "/__ol__/fn-virtual:entry",
                )));
            }
            if args.specifier == "openlen:runtime" {
                return Ok(Some(HookResolveIdOutput::from_id(
                    "/__ol__/fn-virtual:runtime",
                )));
            }
            if args.specifier.starts_with("node:") {
                return Ok(Some(HookResolveIdOutput {
                    id: args.specifier.into(),
                    external: Some(ResolvedExternal::Bool(true)),
                    ..Default::default()
                }));
            }

            if let Some(imp) = args.importer {
                if imp.starts_with("/__ol__/vendor:") {
                    if let Some(rel) = args.specifier.strip_prefix("./") {
                        return Ok(Some(HookResolveIdOutput::from_id(format!(
                            "/__ol__/vendor:{rel}"
                        ))));
                    }
                    let starts_like_pkg = args.specifier.starts_with('@')
                        || args
                            .specifier
                            .bytes()
                            .next()
                            .is_some_and(|b| b.is_ascii_lowercase());
                    if starts_like_pkg {
                        if let ResolvedFunctionSpecifier::Catalog { file, .. } =
                            resolve_specifier(&self.state.catalog, args.specifier)
                        {
                            return Ok(Some(HookResolveIdOutput::from_id(format!(
                                "/__ol__/vendor:{file}"
                            ))));
                        }
                    }
                    return Ok(Some(HookResolveIdOutput {
                        id: args.specifier.into(),
                        external: Some(ResolvedExternal::Bool(true)),
                        ..Default::default()
                    }));
                }

                if imp == "/__ol__/fn-virtual:entry" {
                    return Ok(Some(HookResolveIdOutput::from_id(format!(
                        "/__ol__/app:{}",
                        args.specifier
                    ))));
                }
            }

            let importer_app_path = args.importer.and_then(|i| i.strip_prefix("/__ol__/app:"));
            let spec = apply_import_map(self.import_map_for(importer_app_path), args.specifier);

            if spec.starts_with("./") || spec.starts_with("../") || spec.starts_with('/') {
                let base = if spec.starts_with('/') {
                    spec.clone()
                } else {
                    let from_dir = importer_app_path.map(posix_dirname).unwrap_or("/");
                    posix_join(from_dir, &spec)
                };
                for ext in EXTENSIONS {
                    let candidate = format!("{base}{ext}");
                    if self.state.sources.contains_key(&candidate) {
                        return Ok(Some(HookResolveIdOutput::from_id(format!(
                            "/__ol__/app:{candidate}"
                        ))));
                    }
                }
                return Err(self.record_error(
                    importer_app_path,
                    args.specifier,
                    format!("Module not found \"{spec}\"."),
                ));
            }

            match resolve_specifier(&self.state.catalog, &spec) {
                ResolvedFunctionSpecifier::Node { id } => Ok(Some(HookResolveIdOutput {
                    id: id.into(),
                    external: Some(ResolvedExternal::Bool(true)),
                    ..Default::default()
                })),
                ResolvedFunctionSpecifier::Runtime { id } => Ok(Some(
                    HookResolveIdOutput::from_id(format!("/__ol__/fn-virtual:{id}")),
                )),
                ResolvedFunctionSpecifier::Error { message } => {
                    Err(self.record_error(importer_app_path, args.specifier, message))
                }
                ResolvedFunctionSpecifier::Catalog { file, warning, .. } => {
                    if let Some(w) = warning {
                        self.record_warning(importer_app_path, args.specifier, w);
                    }
                    Ok(Some(HookResolveIdOutput::from_id(format!(
                        "/__ol__/vendor:{file}"
                    ))))
                }
            }
        })();

        async move { res }
    }

    fn load(
        &self,
        _ctx: SharedLoadPluginContext,
        args: &HookLoadArgs<'_>,
    ) -> impl std::future::Future<Output = HookLoadReturn> + Send {
        let res: HookLoadReturn = (|| {
            if self.cancelled.load(Ordering::Relaxed) {
                return Err(anyhow!("bundler_cancelled"));
            }
            if let Some(v) = args.id.strip_prefix("/__ol__/fn-virtual:") {
                match v {
                    "entry" => {
                        return Ok(Some(HookLoadOutput {
                            code: self.state.entry.as_str().into(),
                            module_type: Some(ModuleType::Js),
                            ..Default::default()
                        }));
                    }
                    "runtime" => {
                        let code =
                            read_cached_file(&self.state.runtime_file).map_err(|e| anyhow!(e))?;
                        return Ok(Some(HookLoadOutput {
                            code: (&*code).into(),
                            module_type: Some(ModuleType::Js),
                            ..Default::default()
                        }));
                    }
                    STD_HTTP_SERVER => {
                        return Ok(Some(HookLoadOutput {
                            code: "export function serve(handler, options) { return Deno.serve(options ?? {}, handler); }\n".into(),
                            module_type: Some(ModuleType::Js),
                            ..Default::default()
                        }));
                    }
                    TYPES_ONLY => {
                        return Ok(Some(HookLoadOutput {
                            code: "".into(),
                            module_type: Some(ModuleType::Js),
                            ..Default::default()
                        }));
                    }
                    other => return Err(anyhow!("unknown module {other}")),
                }
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/app:") {
                let Some(code) = self.state.sources.get(p) else {
                    return Err(self.record_error(None, p, format!("Module not found \"{p}\".")));
                };
                return Ok(Some(HookLoadOutput {
                    code: code.as_str().into(),
                    module_type: Some(module_type_of(p)),
                    ..Default::default()
                }));
            }

            if let Some(rel) = args.id.strip_prefix("/__ol__/vendor:") {
                let path = resolve_contained_path(&self.state.vendor_dir, rel, rel)
                    .map_err(|msg| self.record_error(None, rel, msg))?;
                let code =
                    read_cached_file(&path).map_err(|msg| self.record_error(None, rel, msg))?;
                return Ok(Some(HookLoadOutput {
                    code: (&*code).into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            Ok(None)
        })();

        async move { res }
    }
}

/// Computes the exact `file://` URL that Node's `pathToFileURL("/bundle/index.mjs").href` produces:
/// - Unix: `file:///bundle/index.mjs`
/// - Windows: `file:///<Drive>:/bundle/index.mjs` (required by Node's `createRequire` on Windows)
fn fixed_bundle_file_url() -> String {
    #[cfg(windows)]
    {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("C:\\"));
        let root_str = cwd.to_string_lossy();
        let drive = root_str
            .chars()
            .next()
            .filter(|c| c.is_ascii_alphabetic())
            .unwrap_or('C');
        if let Ok(u) = Url::from_file_path(format!("{drive}:\\bundle\\index.mjs")) {
            return u.into();
        }
        format!("file:///{drive}:/bundle/index.mjs")
    }
    #[cfg(not(windows))]
    {
        "file:///bundle/index.mjs".to_string()
    }
}

pub async fn run_functions_bundler(spec: FunctionsBundleSpec) -> FunctionsBundleOutcome {
    run_functions_bundler_cancellable(spec, Arc::new(AtomicBool::new(false))).await
}

pub async fn run_functions_bundler_cancellable(
    spec: FunctionsBundleSpec,
    cancelled: Arc<AtomicBool>,
) -> FunctionsBundleOutcome {
    let t0 = Instant::now();
    let minify = spec.minify;

    let state = Arc::new(SharedFunctionsState {
        entry: spec.entry,
        sources: spec.sources,
        import_maps: spec.import_maps,
        shared_import_map: spec.shared_import_map,
        catalog: spec.catalog,
        vendor_dir: PathBuf::from(spec.vendor_dir),
        runtime_file: PathBuf::from(spec.runtime_file),
    });

    let recorded_errors = Arc::new(Mutex::new(Vec::new()));
    let recorded_warnings = Arc::new(Mutex::new(Vec::new()));
    let plugin = OpenLenFunctionsPlugin {
        state,
        cancelled,
        recorded_errors: Arc::clone(&recorded_errors),
        recorded_warnings: Arc::clone(&recorded_warnings),
    };

    let url_json = serde_json::to_string(&fixed_bundle_file_url())
        .unwrap_or_else(|_| "\"file:///bundle/index.mjs\"".to_string());
    let define = [("import.meta.url".to_string(), url_json)]
        .into_iter()
        .collect();

    let sourcemap_path_transform = SourceMapPathTransform::new(Arc::new(|source, _map_path| {
        let normalized = normalize_sourcemap_source(source);
        Box::pin(async move { Ok(normalized) })
    }));

    let transform = BundlerTransformOptions {
        jsx: Some(rolldown_common::Either::Left("react-jsx".to_string())),
        ..Default::default()
    };

    let options = BundlerOptions {
        input: Some(vec![InputItem {
            name: Some("index".to_string()),
            import: "entry".to_string(),
        }]),
        dir: Some("/out".to_string()),
        entry_filenames: Some("index.mjs".to_string().into()),
        chunk_filenames: Some("chunks/[name]-[hash].mjs".to_string().into()),
        format: Some(OutputFormat::Esm),
        platform: Some(Platform::Node),
        code_splitting: Some(CodeSplittingMode::Bool(true)),
        minify: Some(RawMinifyOptions::Bool(minify)),
        sourcemap: Some(SourceMapType::Hidden),
        sourcemap_exclude_sources: Some(true),
        sourcemap_path_transform: Some(sourcemap_path_transform),
        define: Some(define),
        transform: Some(transform),
        tsconfig: Some(TsConfig::Auto(false)),
        experimental: Some(ExperimentalOptions {
            attach_debug_info: Some(AttachDebugInfo::None),
            ..Default::default()
        }),
        ..Default::default()
    };

    let collect_warnings = || {
        recorded_warnings
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    };

    let mut bundler = match BundlerBuilder::default()
        .with_options(options)
        .with_plugins(vec![Arc::new(plugin)])
        .build()
    {
        Ok(b) => b,
        Err(errs) => {
            let custom = recorded_errors
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            let errors = if !custom.is_empty() {
                custom
            } else {
                errs.into_vec()
                    .iter()
                    .map(from_rolldown_diagnostic)
                    .collect()
            };
            return FunctionsBundleOutcome {
                outputs: HashMap::new(),
                errors,
                warnings: collect_warnings(),
                ms: t0.elapsed().as_millis() as u32,
            };
        }
    };

    let output = match bundler.generate().await {
        Ok(o) => o,
        Err(errs) => {
            let _ = bundler.close().await;
            let custom = recorded_errors
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            let errors = if !custom.is_empty() {
                custom
            } else {
                errs.into_vec()
                    .iter()
                    .map(from_rolldown_diagnostic)
                    .collect()
            };
            return FunctionsBundleOutcome {
                outputs: HashMap::new(),
                errors,
                warnings: collect_warnings(),
                ms: t0.elapsed().as_millis() as u32,
            };
        }
    };
    let _ = bundler.close().await;

    let mut outputs = HashMap::new();
    for asset in output.assets {
        match asset {
            Output::Chunk(chunk) => {
                let rel_name = chunk.filename.replace('\\', "/");
                let rel_name = rel_name
                    .strip_prefix("/out/")
                    .or_else(|| rel_name.strip_prefix("out/"))
                    .unwrap_or(&rel_name)
                    .to_string();
                if let Some(map) = &chunk.map {
                    let rewritten_sources: Vec<String> =
                        map.get_sources().map(normalize_sourcemap_source).collect();
                    let raw_json = map.to_json_string();
                    let mut val =
                        serde_json::from_str::<serde_json::Value>(&raw_json).unwrap_or_default();
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert(
                            "sources".to_string(),
                            serde_json::Value::Array(
                                rewritten_sources
                                    .into_iter()
                                    .map(serde_json::Value::String)
                                    .collect(),
                            ),
                        );
                        obj.remove("sourcesContent");
                    }
                    outputs.insert(
                        format!("{rel_name}.map"),
                        serde_json::to_string(&val).unwrap_or_default(),
                    );
                }
                outputs.insert(rel_name, chunk.code.clone());
            }
            Output::Asset(asset) => {
                let rel_name = asset.filename.replace('\\', "/");
                let rel_name = rel_name
                    .strip_prefix("/out/")
                    .or_else(|| rel_name.strip_prefix("out/"))
                    .unwrap_or(&rel_name)
                    .to_string();
                let raw_text = String::from_utf8_lossy(asset.source.as_bytes()).into_owned();
                let final_text = if rel_name.ends_with(".map") {
                    if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw_text) {
                        if let Some(obj) = val.as_object_mut() {
                            if let Some(arr) = obj.get_mut("sources").and_then(|v| v.as_array_mut())
                            {
                                for item in arr.iter_mut() {
                                    if let Some(s) = item.as_str() {
                                        *item = serde_json::Value::String(
                                            normalize_sourcemap_source(s),
                                        );
                                    }
                                }
                            }
                            obj.remove("sourcesContent");
                        }
                        serde_json::to_string(&val).unwrap_or(raw_text)
                    } else {
                        raw_text
                    }
                } else {
                    raw_text
                };
                outputs.entry(rel_name).or_insert(final_text);
            }
        }
    }

    FunctionsBundleOutcome {
        outputs,
        errors: Vec::new(),
        warnings: collect_warnings(),
        ms: t0.elapsed().as_millis() as u32,
    }
}
