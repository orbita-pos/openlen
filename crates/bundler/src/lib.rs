//! OpenLen native in-memory JS/TS bundler (`@openlen/bundler`).
//!
//! Replaces `esbuild-wasm` (`bundler-worker.mjs`) with an in-process Rolldown + OXC
//! + Tokio engine with zero child processes and zero uncontained filesystem access.

pub mod app_plugin;
pub mod diagnostics;
pub mod functions_plugin;
pub mod functions_resolve;
pub mod vendor_cache;

#[cfg(feature = "napi-bindings")]
pub mod napi_binding;

#[cfg(test)]
mod integration_tests {
    use std::collections::HashMap;

    use crate::app_plugin::{run_app_bundler, AppBundleSpec};
    use crate::functions_plugin::{run_functions_bundler, FunctionsBundleSpec};
    use crate::functions_resolve::{CatalogDependency, FunctionsCatalog};

    #[tokio::test]
    async fn bundles_app_in_memory_with_sourcemap() {
        let mut modules = HashMap::new();
        modules.insert(
            "/src/App.tsx".to_string(),
            "export function App() { return 'Guardar'; }\n".to_string(),
        );
        modules.insert(
            "/src/main.tsx".to_string(),
            "import { App } from '/src/App.tsx';\nconsole.log(App());\n".to_string(),
        );

        let res = run_app_bundler(AppBundleSpec {
            entries: vec!["/src/main.tsx".to_string()],
            modules,
            virtual_modules: HashMap::new(),
            mocked: Vec::new(),
            empty: Vec::new(),
            catalog_files: HashMap::new(),
            vendor_roots: HashMap::new(),
            minify: false,
            node_env: "development".to_string(),
            sourcemap: true,
            npm: None,
        })
        .await;

        assert!(res.errors.is_empty(), "unexpected errors: {:?}", res.errors);
        let js = res.outputs.get("main.js").expect("main.js present");
        assert!(js.contains("Guardar"));
        let map = res.outputs.get("main.js.map").expect("main.js.map present");
        assert!(map.contains("\"app:/src/App.tsx\""));
        assert!(map.contains("\"app:/src/main.tsx\""));
    }

    #[tokio::test]
    async fn bundles_functions_and_replaces_import_meta_url() {
        let tmp = tempfile::tempdir().unwrap();
        let runtime = tmp.path().join("runtime.mjs");
        std::fs::write(
            &runtime,
            "export function installGlobals() {}\nexport function createHandler(m) { return m; }\n",
        )
        .unwrap();
        let stripe = tmp.path().join("stripe.mjs");
        std::fs::write(
            &stripe,
            "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nexport default function Stripe() { return typeof req; }\n",
        )
        .unwrap();

        let mut sources = HashMap::new();
        sources.insert(
            "/supabase/functions/pago/index.ts".to_string(),
            "import Stripe from 'npm:stripe@14';\nexport default Stripe();\n".to_string(),
        );

        let res = run_functions_bundler(FunctionsBundleSpec {
            entry: "import { createHandler, installGlobals } from \"openlen:runtime\";\ninstallGlobals();\nexport const invoke = createHandler({ \"pago\": () => import(\"/supabase/functions/pago/index.ts\") });\n".to_string(),
            sources,
            import_maps: HashMap::new(),
            shared_import_map: None,
            catalog: FunctionsCatalog {
                dependencies: vec![CatalogDependency {
                    name: "stripe".to_string(),
                    version: "17.4.0".to_string(),
                    file: "stripe.mjs".to_string(),
                    subpaths: None,
                }],
            },
            vendor_dir: tmp.path().to_string_lossy().into_owned(),
            runtime_file: runtime.to_string_lossy().into_owned(),
            minify: true,
        })
        .await;

        assert!(res.errors.is_empty(), "errors: {:?}", res.errors);
        assert_eq!(res.warnings.len(), 1);
        assert_eq!(
            res.warnings[0].file.as_deref(),
            Some("/supabase/functions/pago/index.ts")
        );
        assert_eq!(res.warnings[0].line, Some(1));
        for (name, content) in &res.outputs {
            if !name.ends_with(".map") {
                assert!(
                    !content.contains("import.meta.url"),
                    "{name} still contains import.meta.url: {content}"
                );
            }
        }
    }
}
