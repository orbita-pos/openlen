// lib/projects/build-output.ts — CARRIL 3 STATIC OUTPUT RE-ROOTING
// (Bloque 2, spec local docs/superpowers/specs/2026-12-11-multilenguaje-y-build-e2b-design.md, §5.4).
//
// Single pure helper feeding all 4 serving/publish paths identically:
//   1. Canvas (`/api/lienzo/site/[[...path]]/route.ts`)
//   2. Box view (`lib/lienzo/vista-de-la-caja.ts`)
//   3. Len's eyes (`lib/lienzo/documento.ts` → `view_page` / `use_page`)
//   4. Publishing (`lib/publish/filesystem.ts` → `publishToDir` → Caddy `*.openlen.app`)
//
// Rules:
//   - Only files under `outDir` (e.g. "/dist/**") enter the served/published tree.
//   - Source files outside `outDir` (/src, /rust, /Cargo.toml, /vite.config.ts, /.env, /package.json) NEVER leak.
//   - `${outDir}/index.html` becomes the root HTML (`html`); `${outDir}/<rest>` becomes `/<rest>`
//     (preserving `openlen-blob:` binary pointers verbatim, including `.wasm`, images, fonts, hashed JS/CSS).
//   - `/assets/*` IS allowed (Caddy serves `/assets/*` directly from `current/assets/*` with `immutable`,
//     matching Vite/Astro/Svelte/Vue output cleanly).
//   - Caddy-proxied roots (`/api`, `/rest`, `/auth`, `/storage`, `/functions`, `/realtime`, `/c`, `/uploads`,
//     `/ai`, `/email`, `/openlen`) are rejected with a clear diagnostic so a build never silently collides
//     with OpenLen's platform endpoints.

import type { SitePage } from "./types";

/** Top-level route segments proxied or owned by Caddy / OpenLen on `*.openlen.app`
 *  (excludes `assets`, which Caddy serves directly from `current/assets/*`). */
export const CADDY_PROXIED_ROOTS: ReadonlySet<string> = new Set([
  "api",
  "c",
  "uploads",
  "rest",
  "auth",
  "storage",
  "functions",
  "realtime",
  "ai",
  "email",
  "openlen",
]);

/** Directories that must never be used as `outDir` themselves. */
const FORBIDDEN_OUT_DIR_ROOTS: ReadonlySet<string> = new Set([
  ...CADDY_PROXIED_ROOTS,
  "assets",
  "memoria",
  "ajustes",
  "tmp",
  "bin",
  "usr",
  "dev",
  "proc",
  "home",
  "node_modules",
  ".git",
  ".len",
  ".openlen",
  ".artifacts",
  "supabase",
]);

const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

/** Validate and normalize `outDir`.
 *  - `""` means "no static web output" (CLI, library, script, exportable server) and returns `{ ok: true, outDir: "" }`.
 *  - Non-empty values normalize to `"/dist"` or `"/apps/web/dist"` (1–3 clean segments, no `..`, not a reserved root). */
export function validateOutDir(
  raw: string,
): { readonly ok: true; readonly outDir: string } | { readonly ok: false; readonly reason: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, outDir: "" };
  const cleaned = trimmed.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (cleaned === "" || cleaned === ".") {
    return { ok: false, reason: `Invalid build outDir "${raw}": must be a subfolder like "/dist", not the project root.` };
  }
  const segments = cleaned.split("/");
  if (segments.length > 3) {
    return { ok: false, reason: `Invalid build outDir "${raw}": at most 3 path levels (e.g. "/dist" or "/web/dist").` };
  }
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || !SEGMENT_RE.test(seg)) {
      return { ok: false, reason: `Invalid build outDir "${raw}": invalid segment "${seg}".` };
    }
  }
  if (FORBIDDEN_OUT_DIR_ROOTS.has(segments[0]!)) {
    return { ok: false, reason: `Invalid build outDir "${raw}": /${segments[0]} is reserved and cannot be used as build output.` };
  }
  return { ok: true, outDir: `/${segments.join("/")}` };
}

/** Normalize `outDir`, returning `null` if invalid or empty. */
export function normalizeOutDir(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const v = validateOutDir(raw);
  return v.ok && v.outDir !== "" ? v.outDir : null;
}

export interface BuildOutputResult {
  /** Root HTML from `${outDir}/index.html`, or `null` if not built yet. */
  readonly html: string | null;
  /** Re-rooted static files (`/${rest}` → content or `openlen-blob:` pointer), excluding `/index.html`. */
  readonly files: Record<string, string>;
  /** Paths under `outDir` that collided with Caddy-proxied roots (e.g. `/api/...`, `/rest/...`). */
  readonly reservedCollisions: readonly string[];
}

/** Re-root compiled static files under `outDir` (e.g. `"/dist"`) to `/`.
 *  `pages` is an optional fallback for single-segment outDirs (e.g. `"/build"` or `"/out"`)
 *  whose `index.html` was stored under `data.pages[slug]` before normalization. */
export function buildOutputFiles(
  files: Readonly<Record<string, string>>,
  outDir: string,
  pages?: Readonly<Record<string, Pick<SitePage, "html"> | undefined>> | null,
): BuildOutputResult {
  const prefix = normalizeOutDir(outDir);
  if (!prefix) {
    return { html: null, files: {}, reservedCollisions: [] };
  }
  const slashPrefix = `${prefix}/`;
  let html: string | null = null;
  const out: Record<string, string> = {};
  const collisions: string[] = [];

  for (const ruta of Object.keys(files).sort()) {
    if (!ruta.startsWith(slashPrefix)) continue;
    const rel = ruta.slice(slashPrefix.length);
    if (!rel) continue;
    if (rel === "index.html") {
      html = files[ruta]!;
      continue;
    }
    const firstSegment = rel.split("/")[0]!;
    if (CADDY_PROXIED_ROOTS.has(firstSegment)) {
      collisions.push(`/${rel}`);
      continue;
    }
    out[`/${rel}`] = files[ruta]!;
  }

  // Fallback for single-segment outDirs other than "/dist" (e.g. "/build", "/out") if stored in data.pages.
  if (html === null && pages) {
    const slug = prefix.slice(1);
    if (!slug.includes("/") && typeof pages[slug]?.html === "string" && pages[slug]!.html !== "") {
      html = pages[slug]!.html;
    }
  }

  return { html, files: out, reservedCollisions: collisions };
}

/** Resolve a requested URL path (e.g. `"/assets/app.js"`, `"/about"`, `"/pkg/sim_bg.wasm"`)
 *  against re-rooted build output files. Supports direct file hits and clean multi-page
 *  directory URLs (`/about` → `/about/index.html`). */
export function resolveBuildOutputPath(
  output: BuildOutputResult,
  reqPath: string,
): { readonly kind: "html"; readonly path: string; readonly content: string }
  | { readonly kind: "file"; readonly path: string; readonly content: string }
  | null {
  const clean = reqPath.startsWith("/") ? reqPath : `/${reqPath}`;
  if (clean === "/" || clean === "/index.html") {
    return output.html !== null ? { kind: "html", path: "/index.html", content: output.html } : null;
  }
  if (Object.hasOwn(output.files, clean)) {
    const content = output.files[clean]!;
    return /\.html?$/i.test(clean)
      ? { kind: "html", path: clean, content }
      : { kind: "file", path: clean, content };
  }
  // Multi-page static sites (Astro, SvelteKit static): `/about` or `/about/` → `/about/index.html` or `/about.html`.
  const trimmed = clean.replace(/\/+$/, "");
  const dirIndex = `${trimmed}/index.html`;
  if (Object.hasOwn(output.files, dirIndex)) {
    return { kind: "html", path: dirIndex, content: output.files[dirIndex]! };
  }
  const htmlSibling = `${trimmed}.html`;
  if (!trimmed.includes(".") && Object.hasOwn(output.files, htmlSibling)) {
    return { kind: "html", path: htmlSibling, content: output.files[htmlSibling]! };
  }
  return null;
}

/** Human/model-readable error when a build output collides with Caddy-proxied roots. */
export function formatReservedCollisionError(outDir: string, collisions: readonly string[]): string {
  const sample = collisions.slice(0, 5).join(", ");
  const extra = collisions.length > 5 ? ` (+${collisions.length - 5} more)` : "";
  return `Build output in ${outDir} writes to reserved OpenLen route(s): ${sample}${extra}. Move those output files out of /api, /rest, /auth, /storage, /functions, /realtime, /c, /uploads, /ai, /email, and /openlen (Vite's /assets/ is allowed).`;
}
