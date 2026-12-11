/**
 * JUST-IN-TIME PATH RULES (Plan Ruta 98 %, P2).
 *
 * Pure, deterministic glob-matched rules attached ONCE per turn at the end of a `Read`
 * result when Len touches high-risk paths (migrations, Edge Functions, the app's
 * package.json, motion artifacts). They are the platform's own: the list below.
 *
 * ⚰️ Project rules under `/.len/rules/*.md` were retired (Ruta 98 review, 2026-11-19).
 * They were never reachable: `/.len` is a hidden root of the folder (`folder.ts`,
 * `HIDDEN_ROOTS`), so nothing could write a file there and no store holds one — the
 * loader read a map that never had them. What a project wants Len to follow goes in
 * its `/LEN.md`, which is loaded every conversation.
 *
 * Cache effect: zero on the cached prefix — rules ride inside the tool result that
 * triggered them and never mutate message 0 or the tool catalog.
 */
import { pasaLosGlobs } from "./patron-glob";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";

export interface PathRule {
  readonly id: string;
  readonly globs: readonly string[];
  readonly body: string;
}

export const BUILTIN_PATH_RULES: readonly PathRule[] = [
  {
    id: "builtin:supabase-migrations",
    globs: ["supabase/migrations/**"],
    body:
      "Supabase migrations rules:\n" +
      "- Enable RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) on every public table; the browser ships the publishable key.\n" +
      "- Never write `FOR UPDATE/DELETE TO authenticated USING (true)` on user-owned rows: scope policies to `auth.uid()` or an explicit role check.\n" +
      "- Keep DDL idempotent (`IF NOT EXISTS`) and never rely on client-side checks for authorization.",
  },
  {
    id: "builtin:supabase-functions",
    globs: ["supabase/functions/**", "supabase/config.toml"],
    body:
      "Edge Functions rules:\n" +
      "- Edge Functions run on Deno. If `verify_jwt = false`, the endpoint is public: verify provider webhook signatures (Stripe, Mercado Pago) or explicitly authorize the caller before using the service_role/secret key.\n" +
      "- Never send email via `RESEND_API_KEY` to an arbitrary request-supplied recipient without caller authorization (open relay).\n" +
      "- Keep secrets strictly inside Edge Functions — never expose them to `/src` or HTML.",
  },
  {
    id: "builtin:app-package-json",
    // The ROOT's manifest, as `folder.ts` treats it: a glob without a slash matches by file name at any depth, so
    // the negation keeps /node_modules/x/package.json and /src/a/package.json out (it needs a folder before the name).
    globs: ["package.json", "!**/*/package.json"],
    body:
      "App package.json rule:\n" +
      "- Use verified packages compatible with OpenLen's app catalog; avoid inventing unverified versions or native Node binaries that cannot run in the browser bundle.",
  },
  {
    id: "builtin:motion-artifact",
    globs: [".len/artifacts/**/motion.json", ".len/artifacts/**/main.{ts,tsx,js,jsx}"],
    body:
      "Motion artifact (GSAP) rules:\n" +
      "- Build one `gsap.timeline({ paused: true })` with explicit `fromTo` endpoints and `immediateRender: false`; `seek(t)` must be purely deterministic.\n" +
      "- Avoid CSS `transition`/`@keyframes` on `transform` for GSAP-animated elements, and never call `getBoundingClientRect()` inside `onUpdate`.",
  },
];

/**
 * Unified project just-in-time React rule (Bloque 1, spec local 2026-12-11-proyecto-unificado-design, §6.2):
 * injected ONCE per turn on the first Read/Edit/Write under `/src`
 * when `OPENLEN_UNIFIED_PROJECT=1`, with zero token cost on HTML sites and zero impact on the cached prefix.
 */
export const BUILTIN_REACT_SRC_RULE: PathRule = {
  id: "builtin:react-src",
  globs: ["src/**/*.{tsx,ts,jsx,js}"],
  body:
    "OpenLen React/TS app rules (/src):\n" +
    "- Screens use <HashRouter> (`#/sales`, `<Link to=\"/sales\">`); never use BrowserRouter or create `/<slug>/index.html` static pages in an app.\n" +
    "- Write complete Tailwind CSS 3 class names (never assemble classes like ``bg-${color}-500``: publishing compiles only literal classes).\n" +
    "- Create the Supabase client once in `/src/lib/supabase.ts` using `import.meta.env.VITE_SUPABASE_URL` and `import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY`, and import it from `@/lib/supabase`.\n" +
    "- `npm install <pkg>`, `npx tsc --noEmit`, `npm run lint`, `npm run build` and `npm test` run for real in bash; load the `react-app` skill for the full catalog and shell details.",
};

/**
 * Multi-language just-in-time path rules (Bloque 2, spec local 2026-12-11-multilenguaje-y-build-e2b-design, §5.5):
 * injected ONCE per turn only when Len actually touches custom bundler configs, Rust, or Python files.
 */
export const BUILTIN_CUSTOM_WEB_CONFIG_RULE: PathRule = {
  id: "builtin:custom-web-config",
  globs: [
    "vite.config.{ts,js,mjs,cjs}",
    "astro.config.{ts,js,mjs,cjs}",
    "svelte.config.{ts,js,mjs,cjs}",
    "nuxt.config.{ts,js,mjs,cjs}",
    "solid.config.{ts,js,mjs,cjs}",
    "Trunk.toml",
  ],
  body:
    "OpenLen custom web build rules:\n" +
    "- Emit static output to `/dist` (`outDir: \"dist\"`) so OpenLen serves it in the canvas, view_page/use_page, and `*.openlen.app`.\n" +
    "- Do not output files under reserved OpenLen roots (`/api`, `/rest`, `/auth`, `/storage`, `/functions`, `/realtime`, `/c`, `/uploads`, `/ai`, `/email`, `/openlen`); Vite's `/assets/` is supported.\n" +
    "- Re-run the build command (`npm run build`) in bash after source edits to refresh `/dist` and the canvas.",
};

export const BUILTIN_RUST_CARGO_RULE: PathRule = {
  id: "builtin:rust-cargo",
  globs: ["Cargo.toml", "**/Cargo.toml", "**/*.rs"],
  body:
    "OpenLen Rust / WASM rules:\n" +
    "- For browser web apps, compile with `wasm-pack build --target web` (into `/dist/pkg` or `/wasm`) — OpenLen serves `.wasm` with `application/wasm`.\n" +
    "- Keep `target/` in `/.gitignore` (it stays cached in the E2B sandbox and never syncs to OpenLen storage).\n" +
    "- Verify changes with `cargo test` or `wasm-pack build` in bash (if `real_terminal` is false, tell the user honestly you cannot compile Rust in this session).",
};

export const BUILTIN_PYTHON_PROJECT_RULE: PathRule = {
  id: "builtin:python-project",
  globs: ["pyproject.toml", "requirements.txt", "**/*.py"],
  body:
    "OpenLen Python rules:\n" +
    "- Scripts, CLIs, and backend APIs can be run and tested with `python3` / `pytest` in the E2B sandbox and exported via GitHub/download; `*.openlen.app` hosts static web apps, not always-on Python servers.\n" +
    "- Because the project root is `/`, always pass explicit test paths to `pytest` (e.g. `pytest tests/` or `pytest test_app.py`) or set `testpaths` / `norecursedirs` in `pytest.ini` — never run unscoped `pytest` at `/`.\n" +
    "- For a Python web app published live on `*.openlen.app`, run Python in the browser with Pyodide (`cdn.jsdelivr.net/pyodide/`) or pair a static frontend with Supabase + Edge Functions.",
};

/** Returns newly-matched path rules formatted in `<path-rules>` (mutating `seen` so each rule fires at most once per turn), or null. */
export function collectPathRules(
  absolutePath: string,
  seen: Set<string>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const rel = absolutePath.replace(/^\/+/, "");
  if (!rel) return null;
  const rules = [
    ...BUILTIN_PATH_RULES,
    ...(unifiedProjectEnabled(env) ? [BUILTIN_REACT_SRC_RULE] : []),
    ...(multiLangEnabled(env)
      ? [BUILTIN_CUSTOM_WEB_CONFIG_RULE, BUILTIN_RUST_CARGO_RULE, BUILTIN_PYTHON_PROJECT_RULE]
      : []),
  ];
  const matched: PathRule[] = [];
  for (const rule of rules) {
    if (seen.has(rule.id)) continue;
    if (pasaLosGlobs(rel, rule.globs)) {
      seen.add(rule.id);
      matched.push(rule);
    }
  }
  if (matched.length === 0) return null;
  return `<path-rules for="${absolutePath}">\n${matched.map((r) => r.body).join("\n\n")}\n</path-rules>`;
}
