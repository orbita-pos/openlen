//! In-memory Rolldown plugin and runner for OpenLen Apps, Vitest suites, and Artifacts.
//!
//! Mirrors `carpetaYCatalogo` and `empaquetar` in `lib/apps/bundler/bundler-worker.mjs`
//! with zero `child_process` spawns and zero uncontained filesystem access.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use anyhow::anyhow;
use rolldown::{
    BundlerBuilder, BundlerOptions, CodeSplittingMode, ExperimentalOptions, InputItem,
    OutputFormat, Platform, RawMinifyOptions, SourceMapPathTransform, SourceMapType, TsConfig,
};
use rolldown_common::{AttachDebugInfo, ModuleType, Output};
use rolldown_plugin::{
    HookLoadArgs, HookLoadOutput, HookLoadReturn, HookResolveIdArgs, HookResolveIdOutput,
    HookResolveIdReturn, HookUsage, Plugin, PluginContext, SharedLoadPluginContext,
};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::diagnostics::{
    find_specifier_location, from_rolldown_diagnostic, normalize_sourcemap_source, posix_dirname,
    posix_join, BundlerDiagnosticMessage,
};
use crate::vendor_cache::load_from_vendor_roots;

const ORIGINAL_SUFFIX: &str = "?original";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NpmBundleData {
    pub entries: HashMap<String, String>,
    pub modules: HashMap<String, String>,
    pub styles: HashMap<String, String>,
    pub urls: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppBundleSpec {
    pub entries: Vec<String>,
    pub modules: HashMap<String, String>,
    pub virtual_modules: HashMap<String, String>,
    pub mocked: Vec<String>,
    pub empty: Vec<String>,
    pub catalog_files: HashMap<String, String>,
    pub vendor_roots: HashMap<String, String>,
    pub minify: bool,
    pub node_env: String,
    pub sourcemap: bool,
    pub npm: Option<NpmBundleData>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppBundleOutcome {
    pub outputs: HashMap<String, String>,
    pub errors: Vec<BundlerDiagnosticMessage>,
    pub ms: u32,
}

#[derive(Debug)]
struct SharedAppState {
    modules: HashMap<String, String>,
    virtual_modules: HashMap<String, String>,
    mocked: HashSet<String>,
    empty: HashSet<String>,
    catalog_files: HashMap<String, String>,
    vendor_roots: HashMap<String, String>,
    npm: Option<NpmBundleData>,
}

#[derive(Debug)]
struct OpenLenAppPlugin {
    state: Arc<SharedAppState>,
    cancelled: Arc<AtomicBool>,
    recorded_errors: Arc<Mutex<Vec<BundlerDiagnosticMessage>>>,
}

impl OpenLenAppPlugin {
    fn importer_source_and_clean_path(
        &self,
        raw_importer: Option<&str>,
    ) -> (Option<String>, Option<&str>) {
        let Some(imp) = raw_importer else {
            return (None, None);
        };
        if let Some(p) = imp.strip_prefix("/__ol__/app:") {
            return (
                Some(p.to_string()),
                self.state.modules.get(p).map(|s| s.as_str()),
            );
        }
        if let Some(p) = imp.strip_prefix("/__ol__/virtual:") {
            let clean = p.strip_prefix("hoist:").unwrap_or(p).to_string();
            return (
                Some(clean),
                self.state.virtual_modules.get(p).map(|s| s.as_str()),
            );
        }
        if let Some(p) = imp.strip_prefix("/__ol__/npm:") {
            return (
                Some(p.to_string()),
                self.state
                    .npm
                    .as_ref()
                    .and_then(|n| n.modules.get(p))
                    .map(|s| s.as_str()),
            );
        }
        if let Some(p) = imp.strip_prefix("/__ol__/vendor:") {
            return (Some(p.to_string()), None);
        }
        (Some(imp.replace("/__ol__/", "")), None)
    }

    fn record_error(
        &self,
        raw_importer: Option<&str>,
        specifier: &str,
        text: String,
    ) -> anyhow::Error {
        let (file, src) = self.importer_source_and_clean_path(raw_importer);
        let (line, col) = src
            .map(|s| {
                let (l, c) = find_specifier_location(s, specifier);
                (Some(l), Some(c))
            })
            .unwrap_or((None, None));
        if let Ok(mut guard) = self.recorded_errors.lock() {
            guard.push(BundlerDiagnosticMessage {
                file,
                line,
                column: col,
                text: text.clone(),
            });
        }
        anyhow!(text)
    }
}

impl Plugin for OpenLenAppPlugin {
    fn name(&self) -> Cow<'static, str> {
        Cow::Borrowed("openlen-app")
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
                let target = if self.state.virtual_modules.contains_key(args.specifier) {
                    format!("/__ol__/virtual:{}", args.specifier)
                } else {
                    format!("/__ol__/app:{}", args.specifier)
                };
                return Ok(Some(HookResolveIdOutput::from_id(target)));
            }

            let original = args.specifier.ends_with(ORIGINAL_SUFFIX);
            let id = if original {
                &args.specifier[..args.specifier.len() - ORIGINAL_SUFFIX.len()]
            } else {
                args.specifier
            };

            if !original && self.state.mocked.contains(id) {
                return Ok(Some(HookResolveIdOutput::from_id(format!(
                    "/__ol__/mock:{id}"
                ))));
            }
            if self.state.empty.contains(id) {
                return Ok(Some(HookResolveIdOutput::from_id(format!(
                    "/__ol__/empty:{id}"
                ))));
            }
            if self.state.virtual_modules.contains_key(id) {
                return Ok(Some(HookResolveIdOutput::from_id(format!(
                    "/__ol__/virtual:{id}"
                ))));
            }

            if let Some(imp) = args.importer {
                if let Some(importer_url) = imp.strip_prefix("/__ol__/npm:") {
                    if id.starts_with('/')
                        || id.starts_with("./")
                        || id.starts_with("../")
                        || id.starts_with("http://")
                        || id.starts_with("https://")
                    {
                        let base = Url::parse(importer_url).map_err(|e| {
                            self.record_error(
                                args.importer,
                                args.specifier,
                                format!("Invalid esm.sh importer URL \"{importer_url}\": {e}"),
                            )
                        })?;
                        let joined = base.join(id).map_err(|e| {
                            self.record_error(
                                args.importer,
                                args.specifier,
                                format!("Cannot resolve \"{id}\" from {importer_url}: {e}"),
                            )
                        })?;
                        return Ok(Some(HookResolveIdOutput::from_id(format!(
                            "/__ol__/npm:{}",
                            joined.as_str()
                        ))));
                    }
                    if let Some(cat) = self.state.catalog_files.get(id) {
                        return Ok(Some(HookResolveIdOutput::from_id(format!(
                            "/__ol__/vendor:{cat}"
                        ))));
                    }
                    if let Some(npm) = &self.state.npm {
                        if let Some(entry_url) = npm.entries.get(id) {
                            return Ok(Some(HookResolveIdOutput::from_id(format!(
                                "/__ol__/npm:{entry_url}"
                            ))));
                        }
                    }
                    return Err(self.record_error(
                        args.importer,
                        args.specifier,
                        format!(
                            "Cannot resolve \"{id}\" (imported from {importer_url}): it is neither in the catalog nor in /package.json."
                        ),
                    ));
                }
            }

            if let Some(npm) = &self.state.npm {
                if npm.styles.contains_key(id) {
                    return Ok(Some(HookResolveIdOutput::from_id(format!(
                        "/__ol__/npm-style:{id}"
                    ))));
                }
                if npm.urls.contains_key(id) {
                    return Ok(Some(HookResolveIdOutput::from_id(format!(
                        "/__ol__/npm-url:{id}"
                    ))));
                }
            }

            if let Some(cat) = self.state.catalog_files.get(id) {
                return Ok(Some(HookResolveIdOutput::from_id(format!(
                    "/__ol__/vendor:{cat}"
                ))));
            }

            if let Some(imp) = args.importer {
                if let Some(vendor_imp) = imp.strip_prefix("/__ol__/vendor:") {
                    if id.starts_with("./") || id.starts_with("../") {
                        let joined = posix_join(posix_dirname(vendor_imp), id);
                        return Ok(Some(HookResolveIdOutput::from_id(format!(
                            "/__ol__/vendor:{joined}"
                        ))));
                    }
                }
            }

            if let Some(npm) = &self.state.npm {
                if let Some(entry_url) = npm.entries.get(id) {
                    return Ok(Some(HookResolveIdOutput::from_id(format!(
                        "/__ol__/npm:{entry_url}"
                    ))));
                }
            }

            if self.state.modules.contains_key(id) {
                return Ok(Some(HookResolveIdOutput::from_id(format!(
                    "/__ol__/app:{id}"
                ))));
            }

            let importer_label = args
                .importer
                .map(|i| i.replace("/__ol__/", ""))
                .unwrap_or_else(|| "<entry>".to_string());
            Err(self.record_error(
                args.importer,
                args.specifier,
                format!(
                    "Cannot resolve \"{}\" (imported from {importer_label}).",
                    args.specifier
                ),
            ))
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
            if let Some(p) = args.id.strip_prefix("/__ol__/app:") {
                let Some(code) = self.state.modules.get(p) else {
                    return Err(self.record_error(
                        None,
                        p,
                        format!("Module \"{p}\" does not exist in project files."),
                    ));
                };
                let module_type = if p.ends_with(".json") {
                    ModuleType::Json
                } else {
                    ModuleType::Js
                };
                return Ok(Some(HookLoadOutput {
                    code: code.as_str().into(),
                    module_type: Some(module_type),
                    ..Default::default()
                }));
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/virtual:") {
                let Some(code) = self.state.virtual_modules.get(p) else {
                    return Err(anyhow!("Unknown virtual module \"{p}\""));
                };
                return Ok(Some(HookLoadOutput {
                    code: code.as_str().into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/mock:") {
                let key = format!("mock:{p}");
                let Some(code) = self.state.virtual_modules.get(&key) else {
                    return Err(anyhow!("Unknown mock module \"{p}\""));
                };
                return Ok(Some(HookLoadOutput {
                    code: code.as_str().into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if args.id.starts_with("/__ol__/empty:") {
                return Ok(Some(HookLoadOutput {
                    code: "".into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/vendor:") {
                let code = load_from_vendor_roots(&self.state.vendor_roots, p)
                    .map_err(|msg| self.record_error(None, p, msg))?;
                return Ok(Some(HookLoadOutput {
                    code: (&*code).into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if let Some(url) = args.id.strip_prefix("/__ol__/npm:") {
                let Some(code) = self.state.npm.as_ref().and_then(|n| n.modules.get(url)) else {
                    return Err(self.record_error(
                        None,
                        url,
                        format!("{url} is not in the package cache. Run npm install again."),
                    ));
                };
                return Ok(Some(HookLoadOutput {
                    code: code.as_str().into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/npm-style:") {
                let css = self
                    .state
                    .npm
                    .as_ref()
                    .and_then(|n| n.styles.get(p))
                    .map(|s| s.as_str())
                    .unwrap_or("");
                let pkg_json = serde_json::to_string(p).unwrap_or_else(|_| "\"\"".to_string());
                let css_json = serde_json::to_string(css).unwrap_or_else(|_| "\"\"".to_string());
                let js = format!(
                    "const style = document.createElement(\"style\");\nstyle.dataset.package = {pkg_json};\nstyle.textContent = {css_json};\ndocument.head.appendChild(style);\n"
                );
                return Ok(Some(HookLoadOutput {
                    code: js.into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            if let Some(p) = args.id.strip_prefix("/__ol__/npm-url:") {
                let url = self
                    .state
                    .npm
                    .as_ref()
                    .and_then(|n| n.urls.get(p))
                    .map(|s| s.as_str())
                    .unwrap_or("");
                let url_json = serde_json::to_string(url).unwrap_or_else(|_| "\"\"".to_string());
                return Ok(Some(HookLoadOutput {
                    code: format!("export default {url_json};\n").into(),
                    module_type: Some(ModuleType::Js),
                    ..Default::default()
                }));
            }

            Ok(None)
        })();

        async move { res }
    }
}

fn entry_stem(entry: &str) -> String {
    let base = Path::new(entry)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "main".to_string());
    for ext in [".tsx", ".ts", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".js"] {
        if let Some(stripped) = base.strip_suffix(ext) {
            return stripped.to_string();
        }
    }
    base
}

async fn build_single_entry(
    state: Arc<SharedAppState>,
    cancelled: Arc<AtomicBool>,
    entry: &str,
    minify: bool,
    node_env: &str,
    sourcemap: bool,
) -> Result<HashMap<String, String>, Vec<BundlerDiagnosticMessage>> {
    let recorded_errors = Arc::new(Mutex::new(Vec::new()));
    let plugin = OpenLenAppPlugin {
        state,
        cancelled,
        recorded_errors: Arc::clone(&recorded_errors),
    };

    let stem = entry_stem(entry);
    let env_json =
        serde_json::to_string(node_env).unwrap_or_else(|_| "\"development\"".to_string());
    let define = [("process.env.NODE_ENV".to_string(), env_json)]
        .into_iter()
        .collect();

    let sourcemap_path_transform = sourcemap.then(|| {
        SourceMapPathTransform::new(Arc::new(|source, _map_path| {
            let normalized = normalize_sourcemap_source(source);
            Box::pin(async move { Ok(normalized) })
        }))
    });

    let options = BundlerOptions {
        input: Some(vec![InputItem {
            name: Some(stem),
            import: entry.to_string(),
        }]),
        dir: Some("/out".to_string()),
        entry_filenames: Some("[name].js".to_string().into()),
        format: Some(OutputFormat::Esm),
        platform: Some(Platform::Browser),
        code_splitting: Some(CodeSplittingMode::Bool(false)),
        minify: Some(RawMinifyOptions::Bool(minify)),
        sourcemap: sourcemap.then_some(SourceMapType::Hidden),
        sourcemap_exclude_sources: Some(true),
        sourcemap_path_transform,
        define: Some(define),
        tsconfig: Some(TsConfig::Auto(false)),
        experimental: Some(ExperimentalOptions {
            attach_debug_info: Some(AttachDebugInfo::None),
            ..Default::default()
        }),
        ..Default::default()
    };

    let mut bundler = BundlerBuilder::default()
        .with_options(options)
        .with_plugins(vec![Arc::new(plugin)])
        .build()
        .map_err(|errs| {
            let recorded = recorded_errors
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            if !recorded.is_empty() {
                recorded
            } else {
                errs.into_vec()
                    .iter()
                    .map(from_rolldown_diagnostic)
                    .collect()
            }
        })?;

    let output = bundler.generate().await.map_err(|errs| {
        let recorded = recorded_errors
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        if !recorded.is_empty() {
            recorded
        } else {
            errs.into_vec()
                .iter()
                .map(from_rolldown_diagnostic)
                .collect()
        }
    })?;
    let _ = bundler.close().await;

    let mut files = HashMap::new();
    for asset in output.assets {
        match asset {
            Output::Chunk(chunk) => {
                let name = Path::new(chunk.filename.as_str())
                    .file_name()
                    .map(|f| f.to_string_lossy().into_owned())
                    .unwrap_or_else(|| chunk.filename.to_string());
                if sourcemap {
                    if let Some(map) = &chunk.map {
                        // Ensure every `sources[i]` entry carries clean OpenLen namespace tags.
                        let rewritten_sources: Vec<String> =
                            map.get_sources().map(normalize_sourcemap_source).collect();
                        let raw_json = map.to_json_string();
                        let mut val = serde_json::from_str::<serde_json::Value>(&raw_json)
                            .unwrap_or_default();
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
                        files.insert(
                            format!("{name}.map"),
                            serde_json::to_string(&val).unwrap_or_default(),
                        );
                    }
                }
                files.insert(name, chunk.code.clone());
            }
            Output::Asset(asset) => {
                let name = Path::new(asset.filename.as_str())
                    .file_name()
                    .map(|f| f.to_string_lossy().into_owned())
                    .unwrap_or_else(|| asset.filename.to_string());
                if !sourcemap && name.ends_with(".map") {
                    continue;
                }
                let raw_text = String::from_utf8_lossy(asset.source.as_bytes()).into_owned();
                let final_text = if name.ends_with(".map") {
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
                files.entry(name).or_insert(final_text);
            }
        }
    }
    Ok(files)
}

/// Bundles one or more entries into standalone ESM bundles (with `CodeSplittingMode::Bool(false)`
/// per entry so mocked modules never evaluate prematurely in shared chunks).
pub async fn run_app_bundler(spec: AppBundleSpec) -> AppBundleOutcome {
    run_app_bundler_cancellable(spec, Arc::new(AtomicBool::new(false))).await
}

pub async fn run_app_bundler_cancellable(
    spec: AppBundleSpec,
    cancelled: Arc<AtomicBool>,
) -> AppBundleOutcome {
    let t0 = Instant::now();
    let entries = spec.entries;
    let minify = spec.minify;
    let node_env = spec.node_env;
    let sourcemap = spec.sourcemap;

    let state = Arc::new(SharedAppState {
        modules: spec.modules,
        virtual_modules: spec.virtual_modules,
        mocked: spec.mocked.into_iter().collect(),
        empty: spec.empty.into_iter().collect(),
        catalog_files: spec.catalog_files,
        vendor_roots: spec.vendor_roots,
        npm: spec.npm,
    });

    let mut all_outputs = HashMap::new();
    for entry in &entries {
        if cancelled.load(Ordering::Relaxed) {
            return AppBundleOutcome {
                outputs: HashMap::new(),
                errors: Vec::new(),
                ms: t0.elapsed().as_millis() as u32,
            };
        }
        match build_single_entry(
            Arc::clone(&state),
            Arc::clone(&cancelled),
            entry,
            minify,
            &node_env,
            sourcemap,
        )
        .await
        {
            Ok(map) => {
                all_outputs.extend(map);
            }
            Err(errors) => {
                return AppBundleOutcome {
                    outputs: HashMap::new(),
                    errors,
                    ms: t0.elapsed().as_millis() as u32,
                };
            }
        }
    }

    AppBundleOutcome {
        outputs: all_outputs,
        errors: Vec::new(),
        ms: t0.elapsed().as_millis() as u32,
    }
}
