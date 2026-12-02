//! N-API bindings for `@openlen/bundler`.
//!
//! Uses cooperative cancellation (`AtomicBool`) + detached `tokio::spawn` on
//! timeout so Rolldown's internal `ModuleLoader` channels always drain cleanly
//! instead of panicking if a caller passes `timeoutMs: 1`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use napi_derive::napi;
use once_cell::sync::Lazy;
use tokio::sync::Semaphore;

use crate::app_plugin::{run_app_bundler_cancellable, AppBundleSpec, NpmBundleData};
use crate::diagnostics::BundlerDiagnosticMessage;
use crate::functions_plugin::{run_functions_bundler_cancellable, FunctionsBundleSpec};
use crate::functions_resolve::FunctionsCatalog;

fn default_concurrency() -> usize {
    if let Ok(raw) = std::env::var("OPENLEN_BUNDLER_CONCURRENCY") {
        if let Ok(n) = raw.trim().parse::<usize>() {
            if (1..=32).contains(&n) {
                return n;
            }
        }
    }
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 4))
        .unwrap_or(4)
}

static BUNDLER_SEMAPHORE: Lazy<Arc<Semaphore>> =
    Lazy::new(|| Arc::new(Semaphore::new(default_concurrency())));

#[napi(object)]
pub struct NapiNpmBundleInput {
    pub entries: HashMap<String, String>,
    pub modules: HashMap<String, String>,
    pub styles: HashMap<String, String>,
    pub urls: HashMap<String, String>,
}

#[napi(object)]
pub struct NapiAppBundleInput {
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
    pub npm: Option<NapiNpmBundleInput>,
    pub timeout_ms: Option<u32>,
}

#[napi(object)]
pub struct NapiDiagnosticMessage {
    pub file: Option<String>,
    pub line: Option<u32>,
    pub column: Option<u32>,
    pub text: String,
}

impl From<BundlerDiagnosticMessage> for NapiDiagnosticMessage {
    fn from(d: BundlerDiagnosticMessage) -> Self {
        Self {
            file: d.file,
            line: d.line,
            column: d.column,
            text: d.text,
        }
    }
}

#[napi(object)]
pub struct NapiAppBundleOutput {
    pub outputs: HashMap<String, String>,
    pub errors: Vec<NapiDiagnosticMessage>,
    pub ms: u32,
}

#[napi(object)]
pub struct NapiFunctionsBundleInput {
    pub entry: String,
    pub sources: HashMap<String, String>,
    pub import_maps_json: String,
    pub shared_import_map_json: String,
    pub catalog_json: String,
    pub vendor_dir: String,
    pub runtime_file: String,
    pub minify: bool,
    pub timeout_ms: Option<u32>,
}

#[napi(object)]
pub struct NapiFunctionsBundleOutput {
    pub outputs: HashMap<String, String>,
    pub errors: Vec<NapiDiagnosticMessage>,
    pub warnings: Vec<NapiDiagnosticMessage>,
    pub ms: u32,
}

#[napi]
pub async fn bundle_app_native(input: NapiAppBundleInput) -> napi::Result<NapiAppBundleOutput> {
    let total_budget = Duration::from_millis(u64::from(input.timeout_ms.unwrap_or(30_000)).max(1));
    let started = Instant::now();

    let permit = tokio::time::timeout(total_budget, Arc::clone(&BUNDLER_SEMAPHORE).acquire_owned())
        .await
        .map_err(|_| napi::Error::from_reason("bundler_timeout"))?
        .map_err(|e| napi::Error::from_reason(format!("bundler_semaphore_closed: {e}")))?;

    let Some(remaining) = total_budget.checked_sub(started.elapsed()) else {
        return Err(napi::Error::from_reason("bundler_timeout"));
    };

    let spec = AppBundleSpec {
        entries: input.entries,
        modules: input.modules,
        virtual_modules: input.virtual_modules,
        mocked: input.mocked,
        empty: input.empty,
        catalog_files: input.catalog_files,
        vendor_roots: input.vendor_roots,
        minify: input.minify,
        node_env: input.node_env,
        sourcemap: input.sourcemap,
        npm: input.npm.map(|n| NpmBundleData {
            entries: n.entries,
            modules: n.modules,
            styles: n.styles,
            urls: n.urls,
        }),
    };

    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_bg = Arc::clone(&cancelled);
    let handle = tokio::spawn(async move {
        let out = run_app_bundler_cancellable(spec, cancelled_bg).await;
        drop(permit);
        out
    });

    match tokio::time::timeout(remaining, handle).await {
        Ok(Ok(out)) => Ok(NapiAppBundleOutput {
            outputs: out.outputs,
            errors: out.errors.into_iter().map(Into::into).collect(),
            ms: out.ms,
        }),
        Ok(Err(join_err)) => Err(napi::Error::from_reason(format!(
            "bundler_task_failed: {join_err}"
        ))),
        Err(_) => {
            cancelled.store(true, Ordering::Relaxed);
            Err(napi::Error::from_reason("bundler_timeout"))
        }
    }
}

#[napi]
pub async fn bundle_functions_native(
    input: NapiFunctionsBundleInput,
) -> napi::Result<NapiFunctionsBundleOutput> {
    let total_budget = Duration::from_millis(u64::from(input.timeout_ms.unwrap_or(30_000)).max(1));
    let started = Instant::now();

    let import_maps: HashMap<String, Option<HashMap<String, String>>> =
        serde_json::from_str(&input.import_maps_json)
            .map_err(|e| napi::Error::from_reason(format!("invalid import_maps_json: {e}")))?;
    let shared_import_map: Option<HashMap<String, String>> =
        serde_json::from_str(&input.shared_import_map_json).map_err(|e| {
            napi::Error::from_reason(format!("invalid shared_import_map_json: {e}"))
        })?;
    let catalog: FunctionsCatalog = serde_json::from_str(&input.catalog_json)
        .map_err(|e| napi::Error::from_reason(format!("invalid catalog_json: {e}")))?;

    let permit = tokio::time::timeout(total_budget, Arc::clone(&BUNDLER_SEMAPHORE).acquire_owned())
        .await
        .map_err(|_| napi::Error::from_reason("bundler_timeout"))?
        .map_err(|e| napi::Error::from_reason(format!("bundler_semaphore_closed: {e}")))?;

    let Some(remaining) = total_budget.checked_sub(started.elapsed()) else {
        return Err(napi::Error::from_reason("bundler_timeout"));
    };

    let spec = FunctionsBundleSpec {
        entry: input.entry,
        sources: input.sources,
        import_maps,
        shared_import_map,
        catalog,
        vendor_dir: input.vendor_dir,
        runtime_file: input.runtime_file,
        minify: input.minify,
    };

    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_bg = Arc::clone(&cancelled);
    let handle = tokio::spawn(async move {
        let out = run_functions_bundler_cancellable(spec, cancelled_bg).await;
        drop(permit);
        out
    });

    match tokio::time::timeout(remaining, handle).await {
        Ok(Ok(out)) => Ok(NapiFunctionsBundleOutput {
            outputs: out.outputs,
            errors: out.errors.into_iter().map(Into::into).collect(),
            warnings: out.warnings.into_iter().map(Into::into).collect(),
            ms: out.ms,
        }),
        Ok(Err(join_err)) => Err(napi::Error::from_reason(format!(
            "bundler_task_failed: {join_err}"
        ))),
        Err(_) => {
            cancelled.store(true, Ordering::Relaxed);
            Err(napi::Error::from_reason("bundler_timeout"))
        }
    }
}
