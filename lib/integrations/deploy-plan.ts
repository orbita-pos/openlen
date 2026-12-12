import { createHash } from "node:crypto";
import {
  isCompileInputPath,
  isPublishableFolderPath,
  publishableFolderFiles,
} from "@/lib/agent/ficheros/folder";
import {
  BUILD_CACHE_DIRS,
  EXTRA_SYNC_EXCLUDES,
  NEVER_SYNCED_ANYWHERE,
} from "@/lib/agent/sandbox/paths";
import { BUNDLER_DID_NOT_ANSWER, bundleApp } from "@/lib/apps/bundler/bundle-app";
import { ficherosDeLaApp } from "@/lib/apps/servir";
import { getBlob } from "@/lib/files/blob";
import { isBlobPointer, parsePointer } from "@/lib/files/blob-pointer";
import { buildOutputFiles } from "@/lib/projects/build-output";
import { splitPagesForPublish } from "@/lib/projects/site-pages";
import type { AppDeProyecto, ProjectData } from "@/lib/projects/types";
import { stripDesignStash } from "@/lib/publish/design-stash-strip";
import { optimizeHtmlForProduction } from "@/lib/publish/optimize-html";
import { injectTrackingStrip } from "@/lib/publish/tracking-strip";
import type { Provider } from "./oauth";

// ─────────────────────────────────────────────────────────────────────────────
// External deploy planner (Bloque 3, spec 2026-12-11-deploy-multilenguaje-vercel-github-design):
// Pure, testable planning for deploying ANY OpenLen project lane (Carril 1 HTML,
// Carril 2 React+TS, Carril 3A static web build, Carril 3B backend/API/SSR,
// Carril 3C CLI/library) to the user's own Vercel or GitHub account.
//
// Invariants:
//   - Never leaks `.env*`, `.artifacts/**`, `.git/**`, `.len/**`, `.openlen/**`,
//     or compiler/tool caches (`node_modules`, `target`, `.venv`, `__pycache__`, ...).
//   - Preserves the exact legacy SHA for Carril 1 HTML projects without folder
//     files so existing deployments never show false drift.
//   - Supports binary assets (`.wasm`, images, fonts) as base64.
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportFile {
  /** Relative path without leading slash (e.g. "index.html", "wasm/physics_bg.wasm", "api/index.py"). */
  readonly path: string;
  /** UTF-8 text when `encoding === "utf-8"`, or base64 payload when `encoding === "base64"`. */
  readonly data: string;
  readonly encoding: "utf-8" | "base64";
  readonly byteLength: number;
}

export type ExternalDeployMode =
  | "static"
  | "source"
  | "code-repo"
  | "unsupported-cli"
  | "build-missing"
  | "compile-error"
  | "payload-too-large";

export interface ExternalDeployPlan {
  readonly mode: ExternalDeployMode;
  readonly stack: string | null;
  readonly files: readonly ExportFile[];
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly sha: string;
  readonly title: string;
  readonly reason?: string;
}

export const MAX_VERCEL_INLINE_FILES = 500;
export const MAX_VERCEL_INLINE_BYTES = 45 * 1024 * 1024;

const CACHE_SEGMENTS = new Set<string>([
  ...NEVER_SYNCED_ANYWHERE,
  ...BUILD_CACHE_DIRS,
  ...EXTRA_SYNC_EXCLUDES,
]);

const ENV_FILE_RE = /^\.env(?:\..+)?$/i;
const VERCEL_API_FILE_RE = /^\/api\/.+\.(?:py|ts|tsx|js|jsx|mjs|cjs|go|rs)$/i;
const PYTHON_WEB_FW_RE = /\b(?:fastapi|flask|django|starlette|sanic|litestar|aiohttp|tornado|bottle)\b/i;
const PYTHON_WEB_ENTRY_PATHS = new Set<string>([
  "/app.py",
  "/main.py",
  "/index.py",
  "/server.py",
  "/wsgi.py",
  "/asgi.py",
  "/src/app.py",
  "/src/main.py",
]);
const NEXT_OR_NUXT_CONFIG_RE = /^\/(?:next|nuxt)\.config\.(?:ts|js|mjs|cjs)$/;
const SSR_ADAPTER_RE = /@(?:sveltejs|astrojs)\/(?:adapter-vercel|vercel|node)|"next"|"nuxt"/i;

/** Returns true when a project path must NEVER be exported to Vercel or GitHub. */
export function isExcludedFromExternalDeploy(absPath: string): boolean {
  if (!absPath.startsWith("/")) return true;
  if (absPath === "/AGENTS.md" || absPath === "/LEN.md") return true;
  const segments = absPath.split("/").slice(1);
  if (segments.length === 0) return true;
  const top = segments[0]!;
  if (top === ".git" || top === ".len" || top === ".openlen" || top === ".artifacts") return true;
  const base = segments[segments.length - 1] ?? "";
  if (ENV_FILE_RE.test(base)) return true;
  if (segments.some((s) => CACHE_SEGMENTS.has(s))) return true;
  return false;
}

function defaultOptimizeHtml(raw: string): Promise<string> {
  return optimizeHtmlForProduction(raw).then((r) =>
    injectTrackingStrip(stripDesignStash(r.html)),
  );
}

/** Detect whether the folder contains a Vercel-runnable backend / API / SSR project (Carril 3B). */
export function detectVercelSourceProject(
  folderFiles: Readonly<Record<string, string>>,
  data: ProjectData,
): { readonly isSource: boolean; readonly stack: string | null } {
  const keys = Object.keys(folderFiles).filter((k) => !isExcludedFromExternalDeploy(k));
  const hasKey = (p: string) => Object.hasOwn(folderFiles, p) && !isExcludedFromExternalDeploy(p);

  const hasApiRoute = keys.some((k) => VERCEL_API_FILE_RE.test(k));
  const hasVercelJson = hasKey("/vercel.json");
  const hasNextOrNuxt = keys.some((k) => NEXT_OR_NUXT_CONFIG_RE.test(k));

  // Explicit Next.js / Nuxt SSR config
  if (hasNextOrNuxt) {
    const stack = keys.some((k) => /^\/next\.config\./.test(k)) ? "nextjs" : "nuxt";
    return { isSource: true, stack };
  }

  // Package.json SSR adapter signal when there is no built static dist
  const pkgRaw = hasKey("/package.json") ? folderFiles["/package.json"]! : "";
  if (pkgRaw && !isBlobPointer(pkgRaw) && SSR_ADAPTER_RE.test(pkgRaw)) {
    const outDir = data.build?.outDir ?? "";
    const hasStaticDist = outDir !== "" && hasKey(`${outDir}/index.html`);
    if (!hasStaticDist) {
      return { isSource: true, stack: data.build?.stack ?? "node" };
    }
  }

  // Python ASGI/WSGI app (FastAPI, Flask, Django, etc.)
  const pyDepsText = [
    hasKey("/requirements.txt") && !isBlobPointer(folderFiles["/requirements.txt"]!)
      ? folderFiles["/requirements.txt"]!
      : "",
    hasKey("/pyproject.toml") && !isBlobPointer(folderFiles["/pyproject.toml"]!)
      ? folderFiles["/pyproject.toml"]!
      : "",
  ].join("\n");
  const pyEntryKey = keys.find((k) => PYTHON_WEB_ENTRY_PATHS.has(k));
  const pyEntryContent =
    pyEntryKey && !isBlobPointer(folderFiles[pyEntryKey]!) ? folderFiles[pyEntryKey]! : "";
  const hasPythonWebFw =
    PYTHON_WEB_FW_RE.test(pyDepsText) || PYTHON_WEB_FW_RE.test(pyEntryContent);

  if (hasApiRoute) {
    const apiStack = keys.some((k) => /^\/api\/.+\.py$/i.test(k))
      ? "python"
      : keys.some((k) => /^\/api\/.+\.go$/i.test(k))
        ? "go"
        : keys.some((k) => /^\/api\/.+\.rs$/i.test(k))
          ? "rust"
          : (data.build?.stack ?? "node");
    return { isSource: true, stack: apiStack };
  }

  if (hasPythonWebFw && pyEntryKey) {
    return { isSource: true, stack: "python" };
  }

  if (hasVercelJson) {
    // Only treat vercel.json as a source build when the project isn't purely static HTML/dist,
    // OR when vercel.json defines builds/functions/rewrites for a backend or code-only project.
    const rawJson = folderFiles["/vercel.json"]!;
    const hasServerConfig =
      !isBlobPointer(rawJson) && /"(?:builds|functions|routes|framework|buildCommand)"/.test(rawJson);
    if (hasServerConfig || data.build?.outDir === "") {
      return { isSource: true, stack: data.build?.stack ?? (hasPythonWebFw ? "python" : "custom") };
    }
  }

  return { isSource: false, stack: null };
}

function hashLegacyHtml(
  optimizedHtml: string,
  pages: ReadonlyArray<{ readonly slug: string; readonly html: string }>,
): string {
  const hash = createHash("sha256").update(optimizedHtml, "utf8");
  for (const pg of pages) {
    hash.update(`\u0000${pg.slug}\u0000`, "utf8").update(pg.html, "utf8");
  }
  return hash.digest("hex").slice(0, 12);
}

/** Stable SHA over an arbitrary sorted map of relative paths -> raw content (text or BlobPointer). */
function hashTree(entries: ReadonlyArray<readonly [string, string]>): string {
  const hash = createHash("sha256");
  const sorted = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [relPath, raw] of sorted) {
    hash.update(relPath, "utf8").update("\u0000", "utf8");
    const ptr = parsePointer(raw);
    if (ptr) {
      hash.update("blob:", "utf8").update(ptr.sha256, "utf8");
    } else {
      hash.update("text:", "utf8").update(raw, "utf8");
    }
    hash.update("\u0001", "utf8");
  }
  return hash.digest("hex").slice(0, 12);
}

async function materializeFiles(
  entries: ReadonlyArray<readonly [string, string]>,
  includeBlobs: boolean,
  resolveBlob: (pointer: string) => Promise<Uint8Array>,
): Promise<{ readonly files: ExportFile[]; readonly totalBytes: number }> {
  const sorted = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const files: ExportFile[] = [];
  let totalBytes = 0;

  for (const [relPath, raw] of sorted) {
    const ptr = parsePointer(raw);
    if (ptr) {
      if (includeBlobs) {
        const buf = await resolveBlob(raw);
        const b64 = Buffer.from(buf).toString("base64");
        files.push({
          path: relPath,
          data: b64,
          encoding: "base64",
          byteLength: buf.byteLength,
        });
        totalBytes += b64.length;
      } else {
        // Summary mode (GET status): don't download bytes from R2; estimate base64 size.
        const estB64 = Math.ceil((ptr.size * 4) / 3);
        files.push({
          path: relPath,
          data: "",
          encoding: "base64",
          byteLength: ptr.size,
        });
        totalBytes += estB64;
      }
    } else {
      const byteLength = Buffer.byteLength(raw, "utf8");
      files.push({
        path: relPath,
        data: raw,
        encoding: "utf-8",
        byteLength,
      });
      totalBytes += byteLength;
    }
  }

  return { files, totalBytes };
}

export interface PlanExternalDeployInput {
  readonly provider: Provider;
  readonly title: string;
  readonly data: ProjectData;
  readonly folderFiles: Readonly<Record<string, string>>;
  /** Set false for fast status checks (`GET /api/projects/[id]/integrations/[provider]`) to skip R2 blob downloads and bundling. */
  readonly includeBlobs?: boolean;
  readonly resolveBlob?: (pointer: string) => Promise<Uint8Array>;
  readonly optimizeHtml?: (raw: string) => Promise<string>;
  readonly compileApp?: (
    carpeta: Readonly<Record<string, string>>,
    app: AppDeProyecto,
  ) => Promise<{ ok: true; js: string } | { ok: false; message: string }>;
}

async function defaultCompileApp(
  carpeta: Readonly<Record<string, string>>,
  app: AppDeProyecto,
): Promise<{ ok: true; js: string } | { ok: false; message: string }> {
  const res = await bundleApp({ carpeta, app, modo: "produccion" });
  if (!res) return { ok: false, message: BUNDLER_DID_NOT_ANSWER };
  if (!res.ok) {
    const first = res.errores[0];
    const msg = first
      ? `${first.ruta}${first.linea ? `:${first.linea}` : ""}: ${first.mensaje}`
      : "Compilation failed.";
    return { ok: false, message: msg };
  }
  return { ok: true, js: res.js };
}

function isSafeExportPath(absPath: string): boolean {
  if (!absPath.startsWith("/")) return false;
  const segments = absPath.split("/").slice(1);
  if (segments.length === 0) return false;
  return segments.every(
    (s) => s !== "" && s !== "." && s !== ".." && !/[\u0000-\u001f\u007f\\]/.test(s),
  );
}

function collectSourceRepoEntries(
  folderFiles: Readonly<Record<string, string>>,
  data: ProjectData,
  excludeOutDir?: string,
): Array<readonly [string, string]> {
  const entries: Array<readonly [string, string]> = [];
  const skipPrefix = excludeOutDir && excludeOutDir !== "" ? `${excludeOutDir}/` : null;

  for (const [absPath, raw] of Object.entries(folderFiles)) {
    if (isExcludedFromExternalDeploy(absPath)) continue;
    // Note: do NOT filter by `isFolderPath` here — Caddy-reserved roots like `/api/*`
    // are disallowed on `*.openlen.app` static publishes, but valid Vercel serverless
    // routes and GitHub source repositories.
    if (!isSafeExportPath(absPath)) continue;
    if (skipPrefix && absPath.startsWith(skipPrefix)) continue;
    entries.push([absPath.slice(1), raw]);
  }

  // Include root index.html when present in data.html and not already in folder
  if (typeof data.html === "string" && data.html.trim() !== "") {
    if (!entries.some(([p]) => p === "index.html")) {
      entries.push(["index.html", data.html]);
    }
  }

  return entries;
}

function hasUnderscoreTopDir(entries: ReadonlyArray<readonly [string, string]>): boolean {
  return entries.some(([rel]) => rel.startsWith("_") && rel.includes("/"));
}

/** Build the exact external deploy plan for Vercel or GitHub across all OpenLen lanes. */
export async function planExternalDeploy(
  input: PlanExternalDeployInput,
): Promise<ExternalDeployPlan> {
  const {
    provider,
    title,
    data,
    folderFiles,
    includeBlobs = true,
    resolveBlob = getBlob,
    optimizeHtml = defaultOptimizeHtml,
    compileApp = defaultCompileApp,
  } = input;

  // ── 1. Carril 3B: Backend / API / SSR project (Vercel source build / GitHub code repo) ──
  const vercelSource = detectVercelSourceProject(folderFiles, data);
  if (vercelSource.isSource) {
    const outDirToSkip = provider === "vercel" ? data.build?.outDir : undefined;
    const entries = collectSourceRepoEntries(folderFiles, data, outDirToSkip);
    const sha = hashTree(entries);
    const { files, totalBytes } = await materializeFiles(entries, includeBlobs, resolveBlob);

    if (
      provider === "vercel" &&
      (files.length > MAX_VERCEL_INLINE_FILES || totalBytes > MAX_VERCEL_INLINE_BYTES)
    ) {
      return {
        mode: "payload-too-large",
        stack: vercelSource.stack,
        files: [],
        fileCount: files.length,
        totalBytes,
        sha,
        title,
        reason: `This project (${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds Vercel's direct upload limit. Push it to GitHub and import the repository in Vercel.`,
      };
    }

    return {
      mode: provider === "vercel" ? "source" : "code-repo",
      stack: vercelSource.stack,
      files,
      fileCount: files.length,
      totalBytes,
      sha,
      title,
    };
  }

  // ── 2. Carril 3C: Code-only CLI / library (data.build.outDir === "") ──
  if (data.build && data.build.outDir === "") {
    const entries = collectSourceRepoEntries(folderFiles, data);
    const sha = hashTree(entries);
    const stack = data.build.stack ?? "code";

    if (provider === "vercel") {
      return {
        mode: "unsupported-cli",
        stack,
        files: [],
        fileCount: entries.length,
        totalBytes: 0,
        sha,
        title,
        reason:
          "This is a CLI/script project without a web or API entrypoint. Push it to GitHub or download the ZIP, or ask Len to add an /api endpoint and vercel.json to deploy it on Vercel.",
      };
    }

    const { files, totalBytes } = await materializeFiles(entries, includeBlobs, resolveBlob);
    return {
      mode: "code-repo",
      stack,
      files,
      fileCount: files.length,
      totalBytes,
      sha,
      title,
    };
  }

  // ── 3. Carril 3A: Static custom web build (data.build with non-empty outDir, e.g. /dist) ──
  if (data.build && data.build.outDir !== "") {
    const stack = data.build.stack ?? "custom";
    const safeFolder: Record<string, string> = {};
    for (const [k, v] of Object.entries(folderFiles)) {
      if (!isExcludedFromExternalDeploy(k)) safeFolder[k] = v;
    }

    const out = buildOutputFiles(safeFolder, data.build.outDir, data.pages);
    if (!out.html) {
      const sha = hashTree(collectSourceRepoEntries(folderFiles, data));
      return {
        mode: "build-missing",
        stack,
        files: [],
        fileCount: 0,
        totalBytes: 0,
        sha,
        title,
        reason: `No compiled output found at ${data.build.outDir}/index.html. Run the build first so OpenLen can deploy the static output.`,
      };
    }

    const entries: Array<readonly [string, string]> = [["index.html", out.html]];
    for (const [absPath, raw] of Object.entries(out.files)) {
      entries.push([absPath.slice(1), raw]);
    }
    if (provider === "github" && hasUnderscoreTopDir(entries) && !entries.some(([p]) => p === ".nojekyll")) {
      entries.push([".nojekyll", ""]);
    }

    const sha = hashTree(entries);
    const { files, totalBytes } = await materializeFiles(entries, includeBlobs, resolveBlob);

    if (
      provider === "vercel" &&
      (files.length > MAX_VERCEL_INLINE_FILES || totalBytes > MAX_VERCEL_INLINE_BYTES)
    ) {
      return {
        mode: "payload-too-large",
        stack,
        files: [],
        fileCount: files.length,
        totalBytes,
        sha,
        title,
        reason: `The compiled output (${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds Vercel's direct upload limit. Push it to GitHub instead.`,
      };
    }

    return {
      mode: "static",
      stack,
      files,
      fileCount: files.length,
      totalBytes,
      sha,
      title,
    };
  }

  // ── 4. Carril 2: React + TypeScript app (`data.app`, compiled via crates/bundler) ──
  if (data.app) {
    const optimizedHtml = await optimizeHtml(data.html ?? "");
    const compileInputs: Record<string, string> = {};
    for (const [absPath, raw] of Object.entries(folderFiles)) {
      if (isCompileInputPath(absPath)) compileInputs[absPath] = raw;
    }

    // Deterministic SHA over inputs (matches identically between GET summary and POST deploy)
    const shaEntries: Array<readonly [string, string]> = [
      ["index.html", optimizedHtml],
      ...Object.entries(compileInputs)
        .filter(([p]) => !isExcludedFromExternalDeploy(p))
        .map(([p, v]) => [p.slice(1), v] as const),
    ];
    const sha = hashTree(shaEntries);

    if (!includeBlobs) {
      // Fast summary path for GET status without running bundler or fetching R2 blobs
      const staticCount = Object.keys(compileInputs).filter(
        (p) => !isExcludedFromExternalDeploy(p) && isPublishableFolderPath(p),
      ).length;
      return {
        mode: "static",
        stack: "react",
        files: [],
        fileCount: Math.max(1, staticCount + 1),
        totalBytes: Buffer.byteLength(optimizedHtml, "utf8"),
        sha,
        title,
      };
    }

    const compiled = await compileApp(compileInputs, data.app);
    if (!compiled.ok) {
      return {
        mode: "compile-error",
        stack: "react",
        files: [],
        fileCount: 0,
        totalBytes: 0,
        sha,
        title,
        reason: compiled.message,
      };
    }

    const appFilesMap = ficherosDeLaApp(compileInputs, data.app, compiled.js);
    const publishable = publishableFolderFiles(appFilesMap);
    const entries: Array<readonly [string, string]> = [["index.html", optimizedHtml]];
    for (const f of publishable) {
      if (isExcludedFromExternalDeploy(`/${f.path}`)) continue;
      entries.push([f.path, f.content]);
    }

    const { files, totalBytes } = await materializeFiles(entries, true, resolveBlob);
    if (
      provider === "vercel" &&
      (files.length > MAX_VERCEL_INLINE_FILES || totalBytes > MAX_VERCEL_INLINE_BYTES)
    ) {
      return {
        mode: "payload-too-large",
        stack: "react",
        files: [],
        fileCount: files.length,
        totalBytes,
        sha,
        title,
        reason: `The compiled app (${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds Vercel's direct upload limit.`,
      };
    }

    return {
      mode: "static",
      stack: "react",
      files,
      fileCount: files.length,
      totalBytes,
      sha,
      title,
    };
  }

  // ── 5. Carril 1: Static HTML site (+ optional publishable folder assets) ──
  const optimizedHtml = await optimizeHtml(data.html ?? "");
  const pages = await Promise.all(
    splitPagesForPublish(data).publicPages.map(async (pg) => ({
      slug: pg.slug,
      html: await optimizeHtml(pg.html),
    })),
  );

  const extraFolder: Array<readonly [string, string]> = [];
  for (const [absPath, raw] of Object.entries(folderFiles)) {
    if (isExcludedFromExternalDeploy(absPath)) continue;
    if (!isPublishableFolderPath(absPath)) continue;
    extraFolder.push([absPath.slice(1), raw]);
  }

  const entries: Array<readonly [string, string]> = [
    ["index.html", optimizedHtml],
    ...pages.map((pg) => [`${pg.slug}/index.html`, pg.html] as const),
    ...extraFolder,
  ];
  if (provider === "github" && hasUnderscoreTopDir(entries) && !entries.some(([p]) => p === ".nojekyll")) {
    entries.push([".nojekyll", ""]);
  }

  // Preserve the EXACT legacy SHA when a Carril 1 HTML project has no extra folder files
  // so existing deployments never show a spurious "unpublished changes" drift.
  const sha = extraFolder.length === 0 ? hashLegacyHtml(optimizedHtml, pages) : hashTree(entries);
  const { files, totalBytes } = await materializeFiles(entries, includeBlobs, resolveBlob);

  if (
    provider === "vercel" &&
    (files.length > MAX_VERCEL_INLINE_FILES || totalBytes > MAX_VERCEL_INLINE_BYTES)
  ) {
    return {
      mode: "payload-too-large",
      stack: "html",
      files: [],
      fileCount: files.length,
      totalBytes,
      sha,
      title,
      reason: `This site (${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds Vercel's direct upload limit.`,
    };
  }

  return {
    mode: "static",
    stack: "html",
    files,
    fileCount: files.length,
    totalBytes,
    sha,
    title,
  };
}
