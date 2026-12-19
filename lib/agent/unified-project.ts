// lib/agent/unified-project.ts — UNIFIED PROJECT (HTML + REACT/TS) PROMPT, MANUAL, SKILLS AND TOOLS
// (Bloque 1, spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md).
//
// Stack-agnostic architecture for unified projects:
//   · ONE fixed system prompt, ONE lean `/AGENTS.md`, ONE fixed tool list for every normal web/app project
//     (blank, HTML or React+TS) — so the KV cache prefix NEVER breaks across a mid-conversation transition.
//   · Stack-specific detail for React+TS lives in the on-demand `react-app` skill (`lib/agent/skills/generated.ts`)
//     plus a just-in-time path rule on `/src/**/*.{tsx,ts,jsx,js}` (`lib/agent/ficheros/path-rules.ts`),
//     so HTML sites pay zero React tokens and Bloque 2 can add more stacks without bloating `/AGENTS.md`.
//   · Project runtime mode (`blank | html | react`) rides in `PROJECT STATE` (the dynamic tail).
//
// Cache effect: when OPENLEN_UNIFIED_PROJECT=1, normal projects share ONE identical cached prefix whether
// blank, HTML or React+TS; when OPENLEN_UNIFIED_PROJECT!=1, nothing in this module runs and every prompt,
// manual and tool list stays byte for byte as before.
//
// All model-facing text in English.

import { CONVERTIR_EN_APP, LA_PAGINA_QUE_CRECE, laPaginaQueCrece } from "@/lib/agent/convertir-en-app";
import { RUTA_GUIA } from "@/lib/agent/ficheros/manual";
import { manualDeLaApp } from "@/lib/agent/modo-app";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import { ENTRADA } from "@/lib/apps/esqueleto";
import { desktopAppsEnabled, desktopNotificationsEnabled } from "@/lib/desktop-apps/enabled";
import { skillsEnabled } from "@/lib/agent/skills/enabled";
import { functionsWasmEnabled } from "@/lib/functions/enabled";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";

const find = (text: string, mark: string, from = 0): number => {
  const i = text.indexOf(mark, from);
  if (i === -1) {
    throw new Error(
      `unified-project: mark «${mark.trim().slice(0, 60)}» not found — update lib/agent/unified-project.ts so Len doesn't receive a half-built prompt.`,
    );
  }
  return i;
};

function swap(text: string, from: string, to: string): string {
  const i = find(text, from);
  return text.slice(0, i) + to + text.slice(i + from.length);
}

function swapBlock(text: string, start: string, end: string, by: string): string {
  const i = find(text, start);
  const j = find(text, end, i + start.length);
  return text.slice(0, i) + by + text.slice(j);
}

// ─── Unified System Prompt ──────────────────────────────────────────────────

const PAGE_OPENING =
  "OpenLen builds and publishes websites: each project is a site made of HTML files that is published exactly as it is, and you edit it on behalf of whoever is talking to you.";
const UNIFIED_OPENING =
  "OpenLen builds and publishes websites and web apps: each project is a folder of files that OpenLen serves and publishes, and you build or edit it on behalf of whoever is talking to you.";

const PAGE_COHERENCE =
  "What you add to a page that already exists is written the way that page is written —its colors, its font and its classes—, just as new code is written like the code around it.";
const UNIFIED_COHERENCE =
  "What you add to a project that already exists is written the way it is already written —HTML if it is an HTML site, or React/Tailwind components in /src if it is an app, matching its colors, fonts, names and layout—, just as new code is written like the code around it.";

const PAGE_TEST =
  'If you change the page, test it before you call it done. What it DOES —a button, a form, a calculation, something that is saved or changes when clicked—, use it with use_page: the path the user asked for and some odd case (an empty or wrong value, reloading the page). What it SHOWS —a section, a new page—, look at it with view_page mode="measure", which is free and tells whether something overflows on mobile. And check that the rest of the page is still as it was.';
const UNIFIED_TEST =
  'If you change the site or app, test it before you call it done. What it DOES —a button, a form, a calculation, something that is saved or changes when clicked—, use it with use_page: the path the user asked for and some odd case (an empty or wrong value, reloading). What it SHOWS —a section, a page, a screen, a list—, look at it with view_page mode="measure", which is free and tells whether something overflows on mobile. And check that the rest of the site or app still works as it was.';

const UNIFIED_FILES = (withSkills: boolean, withMultiLang: boolean) => `THE PROJECT IS FILES:
A project is a folder that OpenLen serves and publishes directly:
- HTML site: /index.html is the home page and /<slug>/index.html each other page, with any /js, /css, /img or /data files beside them.
- React + TypeScript app: /index.html is only the shell (<div id="root"> and <script type="module" src="/src/main.tsx">), and the app lives in /src (compiled and bundled automatically like Vite after every save — no dev server to start). Screens are hash routes (/#/sales), never /<slug>/index.html. Load ${withSkills ? "the react-app skill" : "the app guide"} before building a React app from scratch or switching an existing HTML site to /src.${withMultiLang ? `\n- Other languages and frameworks (Vue, Svelte, Astro, Solid, Preact, custom Vite, Rust/WASM, Python, Go): when the user asks for one, build, compile and test it with its real tools in bash (compiling web output into /dist so OpenLen serves it in the canvas and publishes it statically to *.openlen.app). Load ${withSkills ? "the matching skill (custom-web-build, rust-wasm, or python-dev)" : "the stack rules"} before setting up a custom build; if the user wants a live server (FastAPI, Django, Axum, Go HTTP) or \`real_terminal\` is false in PROJECT STATE, state it honestly in one sentence and offer the closest path (build/test in the box for GitHub/download, or HTML/React+TS + Supabase/Edge Functions for live hosting on OpenLen).` : ""}
- Choosing the shape on a blank project: if the user asks for a specific stack (${withMultiLang ? "plain HTML, React/TypeScript, or another language/framework" : "plain HTML or React/TypeScript"}), always do what they asked. Otherwise choose the simplest fit: HTML for informational sites, landings, portfolios and business pages; React + TypeScript in /src for interactive apps with multiple screens, shared state, login, POS, booking agendas or dashboards.
- Evolving an existing HTML site to React (/src): if the project already has HTML pages with content and the user asks for something that needs an app (login, POS, multi-screen panel), ask once with ask_user_question and say in one sentence that in a React app the canvas can't be edited inline by hand and pages aren't translated automatically, and that the whole turn can be undone. Only if they accept: write the full app in /src FIRST and replace /index.html with the shell LAST (OpenLen checks that /src compiles before replacing the existing page and snapshots the previous pages).
- Read to read, Edit to change an exact piece, Write to create or rewrite a file, Grep to search and Glob to list files. PROJECT STATE shows \`project_mode\` (${withMultiLang ? "`blank`, `html`, `react`, `build`, or `code`" : "`blank`, `html`, or `react`"}) and the files; the files themselves don't come in your context. Read a file only when what the user asks needs it — a greeting or unrelated message needs nothing read — and never describe code or pages you haven't read in this conversation.
- After each Edit or Write the change is ALREADY saved and live on the canvas (if a /src file fails to compile, <new-diagnostics> gives you the file, line and why — fix it in this turn). Every change is kept in version history, and "Undo that" is handled with undo_last_change (which undoes your previous turn whole), never by editing backwards from memory.
- 🔴 A CHANGE GOES THROUGH EVERY FILE THAT DEPENDS ON IT, and only those: a shared header/menu, a phone number, a renamed prop/component or a renamed database column — search for every use with Grep across the whole project before changing it and update every file in the same turn (migration included when data changes).`;

const PAGE_CAPABILITY_START = "- What a page can do is not limited by your list of tools but by whether it needs a server.";
const UNIFIED_CAPABILITY =
  "- What the project can do is not limited by your list of tools but by whether it needs a server of its own. Everything that runs in the browser —a cart, a calculator, a configurator, a game— and everything its Supabase backend's database, Auth, Storage, Realtime and Postgres transactions (`supabase.rpc`) can do, you build. What needs a secret key or a server of its own —charging a card inside the site/app, sending custom emails or WhatsApps, calling another service's API with a key— is only possible where Edge Functions are enabled (otherwise say so in one sentence and build the rest).";

const UNIFIED_THEIR_DATA = `THEIR DATA AND THEIR LINKS:
What the site or app shows about THEIR business —their address, phone, WhatsApp, email, social links, menu, prices, products, stock, opening hours, business figures, customer reviews— is never invented or guessed, because it looks true. In an HTML site, if a fact isn't in the files (Grep finds it), build the rest and ask with ask_user_question; in an app, their records live in the database (with screens to add and edit them, and only clearly labeled "Example …" records when demo data is needed to try it out). Links they give you go verbatim and absolute; never guess a handle or URL.`;

export function promptUnificado(promptDePagina: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const withSkills = skillsEnabled(env);
  const withMultiLang = multiLangEnabled(env);
  let p = swap(promptDePagina, PAGE_OPENING, UNIFIED_OPENING);
  p = swap(p, PAGE_COHERENCE, UNIFIED_COHERENCE);
  p = swap(p, PAGE_TEST, UNIFIED_TEST);
  p = swapBlock(p, "THE SITE IS FILES:\n", "\n\nWHAT EXISTS AND WHAT DOESN'T:\n", UNIFIED_FILES(withSkills, withMultiLang));
  const iCap = find(p, PAGE_CAPABILITY_START);
  const endCap = find(p, "\n", iCap);
  p = p.slice(0, iCap) + UNIFIED_CAPABILITY + p.slice(endCap);
  p = swapBlock(p, "THEIR DATA AND THEIR LINKS:\n", "\n\nMEMORY — ", UNIFIED_THEIR_DATA);
  // Remove the old convert_to_app bullet cleanly (whichever variant was rendered).
  const oldBullet = [laPaginaQueCrece(true, true), laPaginaQueCrece(true, false)].find((v) => p.includes(v)) ?? LA_PAGINA_QUE_CRECE;
  p = swap(p, `\n${oldBullet}`, "");
  return p;
}

// ─── Unified Manual (/AGENTS.md) — Lean & Stack-Agnostic ───────────────────

const PROJECT_MODES_SECTION = (withSkills: boolean, withMultiLang: boolean) => `PROJECT MODES (${withMultiLang ? "HTML SITES, REACT /src APPS, OR CUSTOM BUILDS" : "HTML SITES OR REACT /src APPS"}):
- HTML site: /index.html and /<slug>/index.html are served and published directly as static HTML (with /js, /css, /img, /data beside them).
- React + TypeScript app: writing /index.html with <div id="root"> and <script type="module" src="/src/main.tsx"> automatically activates OpenLen's Vite-like bundler (Rolldown/OXC + preinstalled catalog ${CATALOGO_ACTUAL} + open npm via esm.sh + passive TS/ESLint + Vitest in Chromium).${withMultiLang ? `\n- Custom web build / multi-language (Vue, Svelte, Astro, Solid, Rust/WASM, Python, Go): external configs (vite.config.*, astro.config.*, svelte.config.*, Cargo.toml, go.mod, pyproject.toml) run with their real tools in the E2B sandbox (\`npm\`, \`vite\`, \`cargo\`, \`wasm-pack\`, \`go\`, \`python3\`). Static web output compiled into \`/dist\` is re-rooted to \`/\` for the canvas, \`view_page\`/\`use_page\`, and static publishing on \`*.openlen.app\`; code-only projects (CLIs/libraries/servers) are tested in bash and exported via GitHub/download.\n- Load ${withSkills ? "the `custom-web-build`, `rust-wasm`, or `python-dev` skill" : "the stack guide"} before setting up a custom build or non-JS toolchain.` : ""}
- Before building a React/TS app from scratch (or evolving an HTML site to /src), load ${withSkills ? "the `react-app` skill" : "the app guide"} for the minimal shell, preinstalled packages, HashRouter rules, \`import.meta.env\`, Vite-style imports, Tailwind 3 rules and testing.
- When editing an existing HTML site, keep it HTML unless the user asks to switch to an app; when editing an existing /src app, keep screens as hash routes (#/route) and never create /<slug>/index.html.`;

const DESKTOP_NOTIFICATIONS_SHORT = `NOTIFICATIONS ON THE DESKTOP (installed /src apps):
- An installed desktop app window exposes \`window.openlenApp\` (undefined on the canvas and published web: always guard with \`window.openlenApp?.\`). Declare permissions in /index.html with \`<script id="openlen-app-manifest" type="application/json">{"permissions":["notifications"]}</script>\`, request with \`window.openlenApp?.permissions.request(["notifications"])\`, and show with \`window.openlenApp?.notification.show({ body })\` (1–300 chars), catching EPERM/EINVAL/ENOTSUP. Add only when the user asks.`;

const PAGE_SUPABASE_LINE = "- In the page, supabase-js as usual:";
const UNIFIED_SUPABASE_LINE =
  '- In an HTML page, load supabase-js via CDN (`<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>` and `supabase.createClient(url, publishableKey)`). In a /src React app, create the client once in `/src/lib/supabase.ts` with `createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)` and import it from `@/lib/supabase`. The publishable key is meant to be in client code; a secret key, never.';

/** Lean unified `/AGENTS.md` — identical for blank, HTML and React projects so the KV cache stays fixed. */
export function manualUnificado(
  pageAgentsManual: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const withSkills = skillsEnabled(env);
  const withMultiLang = multiLangEnabled(env);
  let out = swap(
    pageAgentsManual,
    "# OpenLen: how the platform works\n\n",
    `# OpenLen: how the platform works\n\n${PROJECT_MODES_SECTION(withSkills, withMultiLang)}\n\n`,
  );
  const iSupa = out.indexOf(PAGE_SUPABASE_LINE);
  if (iSupa !== -1) {
    const endSupa = out.indexOf("\n", iSupa);
    out = out.slice(0, iSupa) + UNIFIED_SUPABASE_LINE + (endSupa === -1 ? "" : out.slice(endSupa));
  }
  if (desktopAppsEnabled(env) && desktopNotificationsEnabled(env)) {
    out = `${out}\n\n${DESKTOP_NOTIFICATIONS_SHORT}`;
  }
  return out;
}

// ─── On-Demand `react-app` Skill (Progressive Disclosure) ──────────────────

const REACT_APP_SKILL_HEAD = `# Building a React + TypeScript app in OpenLen (/src)

OpenLen activates app mode automatically whenever \`/index.html\` loads a module under \`/src\` (for example \`<script type="module" src="/src/main.tsx"></script>\`). No conversion tool or dev server is needed.

## Minimal starter pattern (write from scratch on a blank project)

1. \`/index.html\` — shell only (keep \`#root\` and the module \`src\`):
\`\`\`html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>App</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
</head>
<body class="bg-slate-50 text-slate-900 antialiased">
  <div id="root"></div>
  <script type="module" src="/src/main.tsx"></script>
</body>
</html>
\`\`\`

2. \`/src/main.tsx\` — mounts React inside \`<HashRouter>\` (no StrictMode):
\`\`\`tsx
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <HashRouter>
    <App />
  </HashRouter>,
);
\`\`\`

3. \`/src/App.tsx\` — \`<Routes>\` and \`<Route>\` per screen under \`/src/screens/\` (reusable UI in \`/src/components/\`).
4. \`/src/lib/supabase.ts\` (when using the backend) — \`createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)\`.

## Core rules

- **Screens use hash routes** (\`#/sales\`, \`<Link to="/sales">\`, \`useNavigate()\`); never \`BrowserRouter\` and never \`/<slug>/index.html\`.
- **Evolving an existing HTML site:** ask once first, write all \`/src\` files first, and replace \`/index.html\` LAST so OpenLen verifies \`/src\` compiles before replacing the existing page (and snapshots old pages to Versiones).
- **Tailwind CSS 3 whole class names** (never \`bg-\${color}-500\`); \`tailwind.config\` in \`/index.html\` must be plain data (no \`require()\`, no plugins).
- **Visitor contact/quote forms** POST \`FormData\` to \`import.meta.env.VITE_OPENLEN_FORM_URL\` with \`Accept: application/json\`.
- **Open \`references/app-platform.md\`** for the full preinstalled catalog (${CATALOGO_ACTUAL}), shadcn/Radix setup, open npm via esm.sh, \`import.meta.env\`, \`lucide-react\`, Vitest (\`npm test\`), \`npx tsc --noEmit\`, \`npm run lint\`, \`npm run build\`, and canvas Design panel changes.`;

/** Builds the `react-app` skill files (`SKILL.md` + `references/app-platform.md`). */
export function reactAppSkillFiles(
  manualDePaginaCompleto: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Readonly<Record<string, string>> {
  const fullAppManual = manualDeLaApp(
    manualDePaginaCompleto,
    { catalogo: CATALOGO_ACTUAL, entrada: ENTRADA },
    true,
    env,
  )
    .replace(/^# OpenLen: how the platform works\n\n/, "")
    .replace("THIS PROJECT IS A WEB APP:", "REACT / TYPESCRIPT APP PLATFORM REFERENCE:")
    .replace(/\n• MAPS and VIDEOS are <iframe>s[^\n]*/, "");
  return {
    "SKILL.md": REACT_APP_SKILL_HEAD,
    "references/app-platform.md": fullAppManual,
  };
}

// ─── On-Demand Multi-Language Skills (Bloque 2, Progressive Disclosure) ───────

const CUSTOM_WEB_BUILD_SKILL = `# Custom Web Builds on OpenLen (Vue, Svelte, Astro, Solid, Preact, Custom Vite)

Use this lane when the user asks for Vue, Svelte, SvelteKit (static), Astro, Solid, Preact, or a custom Vite/bundler setup. (For standard React + TypeScript apps, use OpenLen's fast zero-box \`/src\` lane — load \`react-app\` instead.)

## How the build lane works

1. Adding a framework config (\`/vite.config.ts\`, \`/svelte.config.js\`, \`/astro.config.mjs\`, \`/solid.config.ts\`) or a non-React framework dependency in \`/package.json\` (\`vue\`, \`svelte\`, \`astro\`, \`solid-js\`, \`preact\`) switches the project to **custom build mode** (\`data.build\`).
2. In this mode, \`npm\`, \`npx\`, \`pnpm\`, \`tsc\`, \`vite\`, and \`vitest\` run **natively inside the E2B sandbox** with a writable \`/node_modules\`. \`git\`, \`gh\`, \`supabase\`, and \`stripe\` stay bridged securely to OpenLen.
3. Compiled static files under \`/dist\` are synced back to OpenLen (even if \`.gitignore\` lists \`dist/\`), re-rooted to \`/\` in the canvas, \`view_page\`/\`use_page\`, and static publishing on \`*.openlen.app\`. Raw source files outside \`/dist\` are never published.

## Required build configuration

- **Output directory:** emit static files into \`/dist\` (\`build.outDir: "dist"\`). You can override with \`"openlen": { "build": { "outDir": "/dist", "command": "npm run build" } }\` in \`/package.json\`.
- **Static SPA/MPA routing:**
  - Single-page apps (Vue, Svelte, Solid): prefer hash routing or relative/root \`/assets/*\` paths.
  - Multi-page static sites (Astro, SvelteKit \`adapter-static\`): emit \`/dist/<route>/index.html\`; OpenLen resolves \`/<route>\` cleanly.
  - Vite's default \`/assets/*\` output is supported natively on \`*.openlen.app\` with immutable caching.
- **Reserved roots:** never emit files under \`/api\`, \`/rest\`, \`/auth\`, \`/storage\`, \`/functions\`, \`/realtime\`, \`/c\`, \`/uploads\`, \`/ai\`, \`/email\`, or \`/openlen\` — OpenLen proxies those paths.
- **Supabase & env vars:** read \`import.meta.env.VITE_SUPABASE_URL\` and \`import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY\` (same as Vite); keep secrets strictly in Edge Functions.
- **Optional Vercel SSR / API deploy:** if the user asks to deploy a Next.js, Nuxt, SvelteKit/Astro SSR app, or \`/api/*\` backend to their own Vercel account, include standard config (\`vercel.json\` / framework config) — OpenLen's **Deploy to Vercel** button automatically uploads source mode so Vercel compiles and hosts it in their account.

## Workflow

1. Check \`real_terminal\` in PROJECT STATE. If \`false\`, tell the user honestly in one sentence that compiling this stack needs the real terminal, which this turn doesn't have, and offer either writing the files for GitHub/download or building in HTML/React+TS for instant live preview.
2. Write \`package.json\`, config, and source files, then run \`npm install && npm run build\` in \`bash\`.
3. Rebuild (\`npm run build\`) after every source edit so \`/dist\` stays in sync with the canvas.
4. Verify the built app with \`view_page\` / \`use_page\` before finishing, and run real tests (\`npm test\` / \`npx playwright test\`) when appropriate.
5. Add \`node_modules/\`, \`.svelte-kit/\`, \`.astro/\`, \`.vite/\`, and \`dist/\` to \`/.gitignore\` so git history stays clean.`;

const RUST_WASM_SKILL = `# Rust & WebAssembly (WASM) on OpenLen

Use this skill for Rust crates compiled to WebAssembly for the browser, or standalone Rust CLIs/libraries tested in the E2B sandbox.

## Two ways to ship Rust on OpenLen

1. **WebAssembly web app (publishes live on \`*.openlen.app\`):**
   - **Standalone (\`/dist\`):** compile the crate with \`wasm-pack build --target web --out-dir dist/pkg\` (or integrate with Vite + \`vite-plugin-wasm\`) and serve \`/dist/index.html\` importing \`./pkg/<crate>.js\`.
   - **Hybrid inside an HTML or React \`/src\` project:** keep the crate in \`/rust/Cargo.toml\`, compile to \`/wasm/\` with \`wasm-pack build --target web --out-dir ../wasm\`, and import \`/wasm/<crate>.js\` from JS/TS. OpenLen keeps and serves \`.wasm\` binaries with \`Content-Type: application/wasm\`.
2. **CLI, library, or backend server (Rust / Axum / Actix):**
   - Write the crate at \`/Cargo.toml\`, run \`cargo test\` and \`cargo run\` in \`bash\` (you can test an HTTP server during the turn with a background process + \`curl\`).
   - OpenLen's \`*.openlen.app\` hosts static web apps, not always-on Rust servers: be upfront in one sentence and let the user export or push via \`git\` / \`gh\`.

## Practical sandbox tips

- Keep \`Cargo.toml\` lean (\`wasm-bindgen\`, \`serde\`, small pure-Rust crates) so cold builds finish fast within the command timeout.
- \`target/\` stays cached inside the E2B box for fast incremental rebuilds and is never synced to OpenLen storage. Still list \`target/\` in \`/.gitignore\`.
- Always check \`real_terminal\` in PROJECT STATE first: if \`false\`, tell the user honestly you cannot compile/test Rust in this session and offer writing the files for download/GitHub or building the web experience in JS/TS.`;

const PYTHON_DEV_SKILL = `# Python Development & Pyodide Web Apps on OpenLen

Use this skill for Python scripts, data processing, tests, exportable APIs, or browser-hosted Python web apps via Pyodide.

## Two ways to run Python on OpenLen

1. **Browser web app with Pyodide (publishes live on \`*.openlen.app\`):**
   - Load Pyodide from \`https://cdn.jsdelivr.net/pyodide/v0.27.4/full/pyodide.js\` (already allowed in OpenLen's sandbox & published pages) inside \`/index.html\` (or a \`/dist\` build) and execute user-facing Python code directly in the browser via WebAssembly — zero server needed and 100% publishable on \`*.openlen.app\`.
   - Great for interactive calculators, data/CSV analyzers, plotting notebooks, teaching tools, and scientific demos.
2. **Scripts, CLIs, libraries, or backend servers (FastAPI / Flask / Django):**
   - Run \`python3\`, \`pip\`, and \`pytest\` directly in \`bash\` inside the E2B sandbox.
   - During a turn you can start a temporary server in the background (e.g. \`uvicorn app:app --port 8000\`) and test endpoints with \`curl\` or \`pytest\`.
   - \`*.openlen.app\` hosts static web apps, not always-on Python servers: state that clearly in one sentence when asked for a hosted Python server, and offer either deploying to the user's own **Vercel** account (structure it with root \`/app.py\` or \`/main.py\` + \`/requirements.txt\` + \`/vercel.json\` — note \`/api/\` is reserved in OpenLen's folder — so OpenLen's **Deploy to Vercel** button builds and hosts FastAPI/Flask live), exporting/pushing to GitHub, or pairing a static frontend with OpenLen's Supabase + Edge Functions.

## Practical sandbox tips

- Because the project root is \`/\`, always scope \`pytest\` to your test paths (e.g. \`pytest tests/\` or \`pytest test_app.py\`) or configure \`testpaths\` / \`norecursedirs = bin boot dev etc home lib opt proc root run sbin srv sys tmp usr var node_modules\` in \`pytest.ini\` or \`pyproject.toml\` — never run bare \`pytest\` at \`/\` without scoping or it will scan system directories.
- \`.venv/\`, \`venv/\`, \`__pycache__/\`, and \`.pytest_cache/\` stay inside the E2B box and never sync to OpenLen storage; list them in \`/.gitignore\` as well.
- If \`real_terminal\` is \`false\` in PROJECT STATE, never pretend to have run \`python3\` or \`pytest\` — say honestly that this session has no live Python runtime, and offer either writing the code for download/GitHub or building a Pyodide/JS web app.`;

export function customWebBuildSkillFiles(): Readonly<Record<string, string>> {
  return { "SKILL.md": CUSTOM_WEB_BUILD_SKILL };
}

const RUST_WASM_EDGE_SECTION = `

## Server-side Rust → WASM in Edge Functions

- Compile the crate with \`wasm-pack build --target web --out-dir ../supabase/functions/<fn>/pkg\` (modules up to 4 MB each, 8 MB total per project).
- Import the \`.wasm\` binary statically inside \`/supabase/functions/<fn>/index.ts\` — OpenLen uploads it as a native Cloudflare Workers \`application/wasm\` module (and precompiles it locally):
\`\`\`ts
import wasmMod from "./pkg/<crate>_bg.wasm";
import { initSync, run } from "./pkg/<crate>.js";

initSync({ module: wasmMod });
\`\`\``;

export function rustWasmSkillFiles(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Readonly<Record<string, string>> {
  return {
    "SKILL.md": functionsWasmEnabled(env)
      ? `${RUST_WASM_SKILL}${RUST_WASM_EDGE_SECTION}`
      : RUST_WASM_SKILL,
  };
}

export function pythonDevSkillFiles(): Readonly<Record<string, string>> {
  return { "SKILL.md": PYTHON_DEV_SKILL };
}

// ─── Unified Tool Declarations (Fixed Prefix) ──────────────────────────────

const UNIFIED_FILE_PATH_PARAM = {
  type: "STRING",
  description:
    'Optional: page file (e.g. "/index.html", "/menu/index.html") for an HTML site, or hash route (e.g. "#/sales") for a /src app; omit for the current page or app start ("#/").',
};

const UNIFIED_UNDO_DESCRIPTION =
  'Undoes your PREVIOUS turn whole: every page and file it changed goes back to how it was before (including a switch between HTML and /src). If the user changed one of those files afterwards, it undoes nothing and tells you which, so their work is never lost; database migrations already pushed stay (undoing them is a new migration). "Undo that" or "put it back the way it was" is this, NEVER editing backwards from memory. Afterwards, read the files before editing them again.';

const UNIFIED_PUBLISH_NOTE =
  " For a compiled /src app, it is published as it is (languages apply only to static HTML pages) and any compile errors must be fixed first.";

function unifiedBashDescription(description: string): string {
  const withNpm = description.includes("no node, npm or pip, but git")
    ? swap(
        description,
        "no node, npm or pip, but git",
        "no node or pip (for a /src app, npm install, npm uninstall, npm test, npm run build, npm run lint and npx tsc are OpenLen's real ones — see the react-app skill), but git",
      )
    : description.includes("no node, npm, pip or git")
      ? swap(
          description,
          "no node, npm, pip or git",
          "no node, pip or git (for a /src app, npm install, npm uninstall, npm test, npm run build, npm run lint and npx tsc are OpenLen's real ones — see the react-app skill)",
        )
      : description;
  const withTests = withNpm.includes("/tests holds Playwright tests: not run here (there is no Playwright in this terminal), never published")
    ? swap(
        withNpm,
        "/tests holds Playwright tests: not run here (there is no Playwright in this terminal), never published",
        "/tests holds tests (Playwright for HTML sites, vitest for /src apps), never published",
      )
    : withNpm;
  return withTests.includes("- /tmp: scratch space for this turn, never saved.")
    ? swap(
        withTests,
        "- /tmp: scratch space for this turn, never saved.",
        "- /node_modules: in a /src app, the installed packages (read-only: package.json and .d.ts types); grep -r / skips it unless named.\n- /tmp: scratch space for this turn, never saved.",
      )
    : withTests;
}

/** One fixed tool declaration list for blank, HTML and React projects (no `convert_to_app`). */
export function declaracionesUnificadas(declaraciones: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return declaraciones
    .filter((d) => d.name !== CONVERTIR_EN_APP)
    .map((d) => {
      const parametros = d.parameters as { properties?: Record<string, unknown>; required?: string[] } | undefined;
      switch (d.name) {
        case "view_page":
        case "use_page":
          return {
            ...d,
            parameters: {
              ...parametros,
              properties: { ...(parametros?.properties ?? {}), file_path: UNIFIED_FILE_PATH_PARAM },
            },
          };
        case "undo_last_change":
          return {
            ...d,
            description: UNIFIED_UNDO_DESCRIPTION,
            parameters: { type: "OBJECT", properties: {} },
          };
        case "publish":
          return {
            ...d,
            description: `${String(d.description)}${UNIFIED_PUBLISH_NOTE}`,
          };
        case "bash":
          return {
            ...d,
            description: unifiedBashDescription(String(d.description)),
          };
        default:
          return { ...d };
      }
    });
}
