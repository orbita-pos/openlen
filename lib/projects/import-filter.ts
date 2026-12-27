// Pure import filtering, secret scanning, and stack hint helpers (Bloque 4,
// spec local docs/superpowers/specs/2026-12-11-importar-proyectos-multilenguaje-design.md).
// Zero Node/DB dependencies so the exact same rules run in the browser preview
// AND on the server (defense in depth — the server never trusts the client).

import { findSecretsInText, type FoundSecret } from "@/lib/apps/env/secret-patterns";

export const MAX_IMPORT_ZIP_BYTES = 50 * 1024 * 1024;
export const MAX_IMPORT_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
export const MAX_IMPORT_FILES = 5_000;
export const MAX_IMPORT_SINGLE_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_SECRET_SCAN_BYTES = 2 * 1024 * 1024;

const SKIPPED_DIRS = new Set<string>([
  ".git",
  "node_modules",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".svelte-kit",
  ".astro",
  ".nuxt",
  ".next",
  ".vite",
  ".parcel-cache",
  ".turbo",
  ".cache",
  ".len",
  ".openlen",
  ".artifacts",
  "__MACOSX",
]);

const SKIPPED_BASENAMES = new Set<string>([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "AGENTS.md",
  "LEN.md",
]);

const ALLOWED_ENV_EXAMPLES = new Set<string>([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
]);

const SECRET_FILE_RE = /^(?:\.env(?:\..+)?|.*\.pem|.*\.key|id_rsa(?:\..*)?|id_ed25519(?:\..*)?)$/i;

const BINARY_EXTENSIONS = new Set<string>([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".ico", ".tiff",
  ".wasm", ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".pdf", ".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg", ".flac",
  ".zip", ".gz", ".tgz", ".tar", ".bz2", ".7z", ".rar",
  ".bin", ".dat", ".exe", ".dll", ".so", ".dylib", ".sqlite", ".db", ".pyc",
]);

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

/** Normalize a raw archive or folder path to a clean relative POSIX path, or null if unsafe/invalid. */
export function normalizeImportPath(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
  if (!cleaned) return null;
  const segments = cleaned.split("/");
  if (segments.length > 30) return null;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || CONTROL_CHARS_RE.test(seg)) return null;
  }
  return segments.join("/");
}

/** If all paths share one single top-level wrapper folder (e.g. GitHub `repo-main/`), strip it. */
export function detectSingleRootPrefix(relPaths: readonly string[]): string | null {
  if (relPaths.length === 0) return null;
  let candidate: string | null = null;
  for (const p of relPaths) {
    const slash = p.indexOf("/");
    if (slash <= 0) return null; // a top-level file exists directly at root
    const top = p.slice(0, slash);
    if (candidate === null) candidate = top;
    else if (candidate !== top) return null;
  }
  return candidate ? `${candidate}/` : null;
}

/** Normalize an optional monorepo `rootDir` (e.g. "apps/web" → "apps/web/"), or null if unset/invalid. */
export function normalizeRootDir(raw: string | undefined | null): string | null {
  if (!raw || !raw.trim()) return null;
  const norm = normalizeImportPath(raw.trim());
  return norm ? `${norm}/` : null;
}

export type ImportPathVerdict = "keep" | "skip-cache" | "skip-secret-file" | "skip-invalid";

export function classifyImportPath(relPath: string): ImportPathVerdict {
  const norm = normalizeImportPath(relPath);
  if (!norm) return "skip-invalid";
  const segments = norm.split("/");
  if (segments.some((s) => SKIPPED_DIRS.has(s))) return "skip-cache";
  const base = segments[segments.length - 1] ?? "";
  if (SKIPPED_BASENAMES.has(base)) return "skip-cache";
  if (SECRET_FILE_RE.test(base) && !ALLOWED_ENV_EXAMPLES.has(base.toLowerCase())) {
    return "skip-secret-file";
  }
  return "keep";
}

/** Extract only variable names (never values) from a `.env*` file so the UI can warn the user. */
export function extractEnvVarNames(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(trimmed);
    if (m?.[1]) names.add(m[1]);
  }
  return [...names].sort();
}

function extensionOf(relPath: string): string {
  const base = relPath.slice(relPath.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

/** Detect binary content by known extension or NUL byte in the first 8 KiB. */
export function isBinaryContent(relPath: string, bytes: Uint8Array): boolean {
  if (BINARY_EXTENSIONS.has(extensionOf(relPath))) return true;
  const limit = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export interface RedactedSecretHit {
  readonly path: string;
  readonly kind: FoundSecret["kind"];
}

/** Scan UTF-8 source text for literal secrets and replace them with safe markers. */
export function redactSecretsInText(
  relPath: string,
  text: string,
): { readonly text: string; readonly hits: readonly RedactedSecretHit[] } {
  if (text.length > MAX_SECRET_SCAN_BYTES) return { text, hits: [] };
  const found = findSecretsInText(text);
  if (found.length === 0) return { text, hits: [] };

  let out = text;
  const hits: RedactedSecretHit[] = [];
  // Replace from end to start so earlier offsets remain valid.
  for (let i = found.length - 1; i >= 0; i--) {
    const f = found[i]!;
    out = `${out.slice(0, f.start)}<REDACTED_SECRET:${f.kind}>${out.slice(f.end)}`;
    hits.push({ path: `/${relPath}`, kind: f.kind });
  }
  hits.reverse();
  return { text: out, hits };
}

/** Lightweight stack hint for client/server preview summaries (not a hard lock). */
export function guessStackHint(
  relPaths: readonly string[],
  packageJsonText?: string | null,
): string {
  const set = new Set(relPaths);
  const pkg = packageJsonText ?? "";
  if (relPaths.some((p) => /^next\.config\.(?:ts|js|mjs|cjs)$/.test(p)) || /"next"\s*:/.test(pkg)) return "nextjs";
  if (relPaths.some((p) => /^nuxt\.config\.(?:ts|js|mjs|cjs)$/.test(p)) || /"nuxt"\s*:/.test(pkg)) return "nuxt";
  if (relPaths.some((p) => /^astro\.config\.(?:ts|js|mjs|cjs)$/.test(p)) || /"astro"\s*:/.test(pkg)) return "astro";
  if (relPaths.some((p) => /^svelte\.config\.(?:ts|js|mjs|cjs)$/.test(p)) || /"svelte"\s*:/.test(pkg)) return "svelte";
  if (/"vue"\s*:/.test(pkg) || relPaths.some((p) => p.endsWith(".vue"))) return "vue";
  if (/"solid-js"\s*:/.test(pkg)) return "solid";
  if (set.has("Cargo.toml") || relPaths.some((p) => p.endsWith("/Cargo.toml"))) return "rust";
  if (set.has("go.mod")) return "go";
  if (set.has("pyproject.toml") || set.has("requirements.txt") || relPaths.some((p) => p.endsWith(".py"))) return "python";
  if (set.has("composer.json") || relPaths.some((p) => p.endsWith(".php"))) return "php";
  if (/"react"\s*:/.test(pkg) || relPaths.some((p) => p.startsWith("src/") && /\.(?:tsx|jsx)$/.test(p))) return "react";
  if (set.has("index.html")) return "html";
  return "code";
}

/** Somebody's papers, the list Len Desktop leaves at home (`PAPERS`, desktop/src-tauri/src/packing.rs). */
const PAPERS = /\.(?:xls[xmb]?|ods|docx?|odt|rtf|pptx?|odp|csv|tsv|pdf|sqlite3?|db|mdb|accdb|dump|sql|zip|rar|7z|gz|tar|bak|old|log|eml|msg|pst|ics|vcf)$/i;
const SITE_CODE = /\.(?:html?|css|m?js|cjs|[jt]sx?|json|xml|svg|webmanifest)$/i;

/** The documents that no file of the site names. A name written with its accents or spaces encoded counts too. */
export function unlinkedDocuments(files: Readonly<Record<string, string>>): string[] {
  const papers = Object.keys(files).filter((p) => PAPERS.test(p));
  if (papers.length === 0) return [];
  const code = Object.keys(files).filter((p) => SITE_CODE.test(p)).map((p) => files[p]!);
  const named = (name: string) => [name, encodeURI(name), encodeURIComponent(name)].some((n) => code.some((text) => text.includes(n)));
  return papers.filter((p) => !named(p.slice(p.lastIndexOf("/") + 1))).sort();
}
