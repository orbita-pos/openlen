// lib/agent/sync-app-shape.ts — AUTO-SYNC OF `data.app` (Carril 2) AND `data.build` (Carril 3)
// (Bloque 1, spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md, §6.1;
//  Bloque 2, spec local docs/superpowers/specs/2026-12-11-multilenguaje-y-build-e2b-design.md, §5.2).
//
// Pure decision logic:
//   - Carril 2 (`data.app`, React + TS in `crates/bundler`):
//     · Blank project + `<script type="module" src="/src/...">` (and no custom build) → activates `data.app`.
//     · Existing HTML project + `<script type="module" src="/src/...">` (and no custom build) → compiler-gated activation.
//     · Existing React app + updated `/src/...` entry → updates `entrada`, preserving frozen `catalogo`.
//     · Existing React app + plain HTML without `/src/...` entry and no `/src` sources → returns to HTML.
//   - Carril 3 (`data.build`, multi-language / custom build in E2B, behind `OPENLEN_MULTI_LANG=1`):
//     · Mutually exclusive with `data.app`.
//     · Triggered by external compiler configs (`vite.config.*`, `astro.config.*`, `svelte.config.*`, `nuxt.config.*`,
//       `solid.config.*`, `Trunk.toml`, `webpack.config.*`), non-React frameworks in `/package.json` (`vue`, `svelte`,
//       `@sveltejs/kit`, `astro`, `solid-js`, `preact`, `nuxt`), explicit `openlen.build` in `/package.json`,
//       built `/dist/index.html` without `data.app`, or standalone code-project manifests (`/Cargo.toml`, `/go.mod`,
//       `/pyproject.toml`, `/requirements.txt`) when there is no `/index.html`.

import { shellEntry } from "@/lib/agent/compila-la-app";
import { esFuenteCompilable } from "@/lib/apps/compilador";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import { validateOutDir } from "@/lib/projects/build-output";
import type { AppDeProyecto, BuildOfProject, ProjectData } from "@/lib/projects/types";
import { isSpaceData } from "@/lib/space/types";

export type AppShapeTransition =
  | { readonly kind: "keep" }
  | { readonly kind: "activate-blank"; readonly nextApp: AppDeProyecto }
  | { readonly kind: "activate-from-html"; readonly nextApp: AppDeProyecto; readonly previousPages: readonly string[] }
  | { readonly kind: "update-entry"; readonly nextApp: AppDeProyecto }
  | { readonly kind: "deactivate-to-html" };

export type BuildShapeTransition =
  | { readonly kind: "keep" }
  | { readonly kind: "activate-build"; readonly nextBuild: BuildOfProject; readonly clearApp: boolean }
  | { readonly kind: "update-build"; readonly nextBuild: BuildOfProject };

export interface DetectedCustomBuild {
  readonly build: BuildOfProject;
  /** True when the signal is an explicit external bundler/framework config (safe to supersede
   *  an accidentally auto-activated `data.app`, e.g. when `/index.html` was written before `/vite.config.ts`). */
  readonly explicitExternalWeb: boolean;
}

type FolderLike = ReadonlyMap<string, string> | Readonly<Record<string, string>>;

function folderKeys(folder: FolderLike): string[] {
  return folder instanceof Map ? [...folder.keys()] : Object.keys(folder);
}

function folderGet(folder: FolderLike, path: string): string | undefined {
  if (folder instanceof Map) return folder.get(path);
  const record = folder as Readonly<Record<string, string>>;
  return Object.hasOwn(record, path) ? record[path] : undefined;
}

function folderHas(folder: FolderLike, path: string): boolean {
  return folder instanceof Map ? folder.has(path) : Object.hasOwn(folder, path);
}

const CONFIG_PATTERNS: ReadonlyArray<{ readonly re: RegExp; readonly stack: string; readonly command: string; readonly defaultOutDir: string }> = [
  { re: /^\/astro\.config\.(?:ts|js|mjs|cjs)$/, stack: "astro", command: "npm run build", defaultOutDir: "/dist" },
  { re: /^\/svelte\.config\.(?:ts|js|mjs|cjs)$/, stack: "svelte", command: "npm run build", defaultOutDir: "/dist" },
  { re: /^\/nuxt\.config\.(?:ts|js|mjs|cjs)$/, stack: "nuxt", command: "npm run build", defaultOutDir: "/dist" },
  { re: /^\/solid\.config\.(?:ts|js|mjs|cjs)$/, stack: "solid", command: "npm run build", defaultOutDir: "/dist" },
  { re: /^\/Trunk\.toml$/, stack: "rust-wasm", command: "trunk build --release", defaultOutDir: "/dist" },
  { re: /^\/vite\.config\.(?:ts|js|mjs|cjs)$/, stack: "custom", command: "npm run build", defaultOutDir: "/dist" },
  { re: /^\/webpack\.config\.(?:ts|js|mjs|cjs)$/, stack: "custom", command: "npm run build", defaultOutDir: "/dist" },
];

const EXTERNAL_FRAMEWORK_DEPS: ReadonlyArray<{ readonly pkg: string; readonly stack: string; readonly defaultOutDir: string }> = [
  { pkg: "@sveltejs/kit", stack: "svelte", defaultOutDir: "/build" },
  { pkg: "svelte", stack: "svelte", defaultOutDir: "/dist" },
  { pkg: "vue", stack: "vue", defaultOutDir: "/dist" },
  { pkg: "astro", stack: "astro", defaultOutDir: "/dist" },
  { pkg: "solid-js", stack: "solid", defaultOutDir: "/dist" },
  { pkg: "preact", stack: "preact", defaultOutDir: "/dist" },
  { pkg: "nuxt", stack: "nuxt", defaultOutDir: "/dist" },
];

function inferExistingOutDir(folder: FolderLike, preferred: string): string {
  if (preferred === "") return "";
  if (folderHas(folder, `${preferred}/index.html`)) return preferred;
  for (const candidate of ["/dist", "/build", "/out"]) {
    if (folderHas(folder, `${candidate}/index.html`)) return candidate;
  }
  return preferred;
}

/** Detect whether the folder describes a Carril 3 project (external web build or standalone code project).
 *  Returns `null` for plain HTML sites (Carril 1) and standard React + TS apps (Carril 2). */
export function detectCustomBuild(
  folder: FolderLike,
  html?: string | null,
): DetectedCustomBuild | null {
  const keys = folderKeys(folder);
  const pkgRaw = folderGet(folder, "/package.json");
  let pkgDeps: Record<string, unknown> = {};
  let pkgBuildScript: string | undefined;

  if (pkgRaw) {
    try {
      const parsed = JSON.parse(pkgRaw) as Record<string, unknown>;
      const openlen = parsed.openlen as Record<string, unknown> | undefined;
      const explicit = openlen?.build as Record<string, unknown> | undefined;
      const scripts = parsed.scripts as Record<string, unknown> | undefined;
      if (typeof scripts?.build === "string" && scripts.build.trim() !== "") {
        pkgBuildScript = "npm run build";
      }
      pkgDeps = {
        ...((parsed.dependencies && typeof parsed.dependencies === "object" ? parsed.dependencies : {}) as Record<string, unknown>),
        ...((parsed.devDependencies && typeof parsed.devDependencies === "object" ? parsed.devDependencies : {}) as Record<string, unknown>),
      };

      if (explicit && typeof explicit === "object") {
        const rawOut = typeof explicit.outDir === "string" ? explicit.outDir : "/dist";
        const validated = validateOutDir(rawOut);
        if (validated.ok) {
          const command = typeof explicit.command === "string" && explicit.command.trim() !== ""
            ? explicit.command.trim()
            : pkgBuildScript;
          const stack = typeof explicit.stack === "string" && explicit.stack.trim() !== ""
            ? explicit.stack.trim()
            : "custom";
          return {
            build: {
              outDir: validated.outDir,
              ...(command ? { command } : {}),
              stack,
            },
            explicitExternalWeb: true,
          };
        }
      }
    } catch {
      // Invalid package.json — fall through to file-based checks.
    }
  }

  // 1. Framework dependency outside `crates/bundler` (Vue, Svelte, Astro, Solid, Preact, Nuxt).
  const matchedDep = EXTERNAL_FRAMEWORK_DEPS.find((d) => Object.hasOwn(pkgDeps, d.pkg));

  // 2. Root compiler/bundler config file (`vite.config.*`, `astro.config.*`, `svelte.config.*`, `Trunk.toml`, ...).
  const matchedConfig = CONFIG_PATTERNS.find((p) => keys.some((k) => p.re.test(k)));

  if (matchedDep || matchedConfig) {
    const stack = matchedDep?.stack ?? (matchedConfig!.stack === "custom" ? "custom" : matchedConfig!.stack);
    const defaultOut = matchedDep?.defaultOutDir ?? matchedConfig!.defaultOutDir;
    const outDir = inferExistingOutDir(folder, defaultOut);
    const command = pkgBuildScript ?? matchedConfig?.command ?? "npm run build";
    return {
      build: { outDir, command, stack },
      explicitExternalWeb: true,
    };
  }

  // 3. Built `/dist/index.html` already present (e.g. wasm-pack or custom static generator).
  if (folderHas(folder, "/dist/index.html")) {
    const hasCargo = keys.some((k) => k === "/Cargo.toml" || k.endsWith("/Cargo.toml"));
    return {
      build: {
        outDir: "/dist",
        ...(pkgBuildScript ? { command: pkgBuildScript } : {}),
        stack: hasCargo ? "rust-wasm" : "custom",
      },
      explicitExternalWeb: false,
    };
  }

  // 4. Standalone non-web code project (CLI / library / backend for GitHub/download) when there is no web HTML.
  const hasWebHtml = typeof html === "string" && html.trim() !== "";
  if (!hasWebHtml) {
    if (folderHas(folder, "/Cargo.toml")) {
      return { build: { outDir: "", command: "cargo test", stack: "rust" }, explicitExternalWeb: false };
    }
    if (folderHas(folder, "/go.mod")) {
      return { build: { outDir: "", command: "go test ./...", stack: "go" }, explicitExternalWeb: false };
    }
    if (
      folderHas(folder, "/pyproject.toml") ||
      folderHas(folder, "/requirements.txt") ||
      folderHas(folder, "/pytest.ini") ||
      keys.some((k) => /^\/[^/]+\.py$/.test(k))
    ) {
      return { build: { outDir: "", command: "pytest", stack: "python" }, explicitExternalWeb: false };
    }
  }

  return null;
}

/** Whether the folder currently has any compilable source file under `/src/`. */
export function hasCompilableSrcFiles(folder: FolderLike): boolean {
  const keys = folderKeys(folder);
  return keys.some((path) => path.startsWith("/src/") && esFuenteCompilable(path, true));
}

/** Decide how writing `newHtml` to `/index.html` updates `data.app`. */
export function decideAppShapeTransition(args: {
  readonly data: Pick<ProjectData, "html" | "pages" | "app" | "build" | "game" | "tool" | "theme" | "space">;
  readonly newHtml: string;
  readonly folder: FolderLike;
  /** When true (Bloque 2, `OPENLEN_MULTI_LANG=1`), custom build projects never activate `data.app`. */
  readonly multiLang?: boolean;
}): AppShapeTransition {
  const { data, newHtml, folder, multiLang } = args;
  // Private agent space and workspace themes never become web apps.
  if (isSpaceData(data) || data.theme) return { kind: "keep" };
  // Carril 3 (`data.build`) is mutually exclusive with Carril 2 (`data.app`).
  if (data.build) return { kind: "keep" };
  if (multiLang && detectCustomBuild(folder, newHtml)?.explicitExternalWeb) {
    return { kind: "keep" };
  }

  const entry = shellEntry(newHtml);

  if (!data.app) {
    if (!entry) return { kind: "keep" };
    const nextApp: AppDeProyecto = { catalogo: CATALOGO_ACTUAL, entrada: entry };
    const prevPages = Object.keys(data.pages ?? {}).sort();
    const isBlank = (data.html ?? "").trim() === "" && prevPages.length === 0;
    return isBlank
      ? { kind: "activate-blank", nextApp }
      : { kind: "activate-from-html", nextApp, previousPages: prevPages };
  }

  // Already has `data.app`:
  if (entry) {
    return entry !== data.app.entrada
      ? { kind: "update-entry", nextApp: { ...data.app, entrada: entry } }
      : { kind: "keep" };
  }

  // No `/src/...` module script in `/index.html`:
  // Games and tools are always apps; and if `/src` still has source files, treat as broken shell.
  if (data.game || data.tool || hasCompilableSrcFiles(folder)) {
    return { kind: "keep" };
  }
  return { kind: "deactivate-to-html" };
}

function sameBuild(a: BuildOfProject, b: BuildOfProject): boolean {
  return a.outDir === b.outDir && a.command === b.command && a.stack === b.stack;
}

/** Decide how current project files update `data.build` (Carril 3) when `OPENLEN_MULTI_LANG=1`. */
export function decideBuildShapeTransition(args: {
  readonly data: Pick<ProjectData, "html" | "app" | "build" | "game" | "tool" | "theme" | "space">;
  readonly folder: FolderLike;
}): BuildShapeTransition {
  const { data, folder } = args;
  // Spaces, themes, tools, and games keep their own lanes.
  if (isSpaceData(data) || data.theme || data.tool || data.game) return { kind: "keep" };

  const detected = detectCustomBuild(folder, data.html);
  if (!detected) return { kind: "keep" };

  if (data.build) {
    // Preserve an explicit build command/outDir if the newly detected build is identical.
    if (sameBuild(data.build, detected.build)) return { kind: "keep" };
    // Never downgrade a web outDir to "" just because Cargo.toml exists alongside it.
    if (data.build.outDir !== "" && detected.build.outDir === "") return { kind: "keep" };
    return { kind: "update-build", nextBuild: detected.build };
  }

  if (data.app) {
    // Only supersede `data.app` when an explicit external web framework/bundler config was written
    // (e.g. Len wrote `/index.html` before `/vite.config.ts` or `/package.json` with svelte/vue).
    if (!detected.explicitExternalWeb) return { kind: "keep" };
    return { kind: "activate-build", nextBuild: detected.build, clearApp: true };
  }

  return { kind: "activate-build", nextBuild: detected.build, clearApp: false };
}
