// Server-side archive extraction & unified project creation for Bloque 4
// (spec local docs/superpowers/specs/2026-12-11-importar-proyectos-multilenguaje-design.md).
// Accepts a ZIP buffer (uploaded locally or fetched from GitHub zipball), validates
// every path, filters caches & secrets, redacts literal secrets in source code,
// classifies the lane (Carril 1 HTML, Carril 2 React+TS, or Carril 3 data.build),
// stores binaries in blob storage, and persists the project atomically.

import "server-only";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import { isPublishableFolderPath } from "@/lib/agent/ficheros/folder";
import { decideAppShapeTransition, detectCustomBuild } from "@/lib/agent/sync-app-shape";
import { db, schema } from "@/lib/db";
import { putBlob } from "@/lib/files/blob";
import { makePointer } from "@/lib/files/blob-pointer";
import { findSecretsInText } from "@/lib/apps/env/secret-patterns";
import { gateReservedMarker } from "@/lib/html-engine";
import { folderFingerprint } from "@/lib/projects/files-hash";
import {
  classifyImportPath,
  detectSingleRootPrefix,
  extractEnvVarNames,
  guessStackHint,
  isBinaryContent,
  MAX_IMPORT_FILES,
  MAX_IMPORT_SINGLE_FILE_BYTES,
  MAX_IMPORT_UNCOMPRESSED_BYTES,
  MAX_IMPORT_ZIP_BYTES,
  normalizeImportPath,
  normalizeRootDir,
  redactSecretsInText,
  unlinkedDocuments,
  type RedactedSecretHit,
} from "@/lib/projects/import-filter";
import { extractTitle } from "@/lib/projects/create-from-html";
import { validatePageSlug } from "@/lib/projects/site-pages";
import type { BuildOfProject, ProjectData, SitePage } from "@/lib/projects/types";
import { createVersion } from "@/lib/projects/versions";

export interface ExtractedImportEntry {
  /** Absolute project path starting with `/` (e.g. `/package.json`, `/src/App.svelte`). */
  readonly path: string;
  readonly isBinary: boolean;
  readonly text?: string;
  readonly bytes?: Uint8Array;
  /** Only of a folder's upload: the sha256 of its bytes, as they were on the person's computer. */
  readonly raw?: string;
}

/** Where a key is written. Never the key. */
export interface SecretAt {
  readonly path: string;
  readonly line: number;
  readonly kind: string;
}

export interface ExtractedImportArchive {
  readonly entries: readonly ExtractedImportEntry[];
  readonly skippedCount: number;
  readonly totalBytes: number;
  readonly envVarNames: readonly string[];
  readonly secretFilesExcluded: readonly string[];
  readonly redactedSecrets: readonly RedactedSecretHit[];
  readonly stackHint: string;
}

export type ExtractArchiveResult =
  | { readonly ok: true; readonly archive: ExtractedImportArchive }
  | {
      readonly ok: false;
      readonly error: "zip_too_large" | "invalid_zip" | "too_large" | "too_many_files" | "empty_archive";
      readonly message: string;
    }
  | { readonly ok: false; readonly error: "secrets"; readonly message: string; readonly found: readonly SecretAt[] };

const isStored = (file: JSZip.JSZipObject): boolean => {
  const about = (file as unknown as { _data?: { compression?: { magic?: string } } })._data;
  // JSZip keeps nothing of an empty one.
  return !about?.compression || about.compression.magic === "\x00\x00";
};
/** What the ZIP says a file weighs once opened. JSZip keeps nothing of an empty one. */
const sizeOf = (file: JSZip.JSZipObject): number => (file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;

/** A file's bytes, or null as soon as it is over `most`: a few KB of ZIP can hold gigabytes, so it is never opened whole first. */
function readAtMost(file: JSZip.JSZipObject, most: number): Promise<Uint8Array | null> {
  type Stream = {
    on(event: "data", then: (chunk: Uint8Array) => void): Stream;
    on(event: "end", then: () => void): Stream;
    on(event: "error", then: (err: Error) => void): Stream;
    pause(): void;
    resume(): void;
  };
  // Of JSZip's own API (`internalStream`), missing in its types.
  const stream = (file as unknown as { internalStream(type: "uint8array"): Stream }).internalStream("uint8array");
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    stream
      .on("data", (chunk) => {
        size += chunk.byteLength;
        if (size > most) {
          chunks.length = 0;
          stream.pause();
          resolve(null);
        } else chunks.push(chunk);
      })
      .on("error", reject)
      .on("end", () => {
        const all = new Uint8Array(size);
        let at = 0;
        for (const c of chunks) {
          all.set(c, at);
          at += c.byteLength;
        }
        resolve(all);
      })
      .resume();
  });
}
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const isUtf8 = (bytes: Uint8Array): boolean => {
  try {
    strictUtf8.decode(bytes);
    return true;
  } catch {
    return false;
  }
};

/** Extract, validate, filter, and sanitize a ZIP buffer (local upload or GitHub zipball). */
export async function extractZipArchive(
  zipBytes: Uint8Array,
  options: {
    readonly rootDir?: string;
    /** A folder that Len Desktop packs (spec local 2026-12-26-carpeta-a-openlen): its paths are the project's already,
     *  a key written inside refuses it all instead of being covered up, and nothing is left out without saying it. */
    readonly folder?: boolean;
  } = {},
): Promise<ExtractArchiveResult> {
  if (zipBytes.byteLength === 0) {
    return { ok: false, error: "empty_archive", message: "The uploaded ZIP archive is empty." };
  }
  if (zipBytes.byteLength > MAX_IMPORT_ZIP_BYTES) {
    return {
      ok: false,
      error: "zip_too_large",
      message: `ZIP exceeds the ${Math.round(MAX_IMPORT_ZIP_BYTES / (1024 * 1024))} MB upload limit.`,
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBytes);
  } catch {
    return { ok: false, error: "invalid_zip", message: "Could not read ZIP archive (corrupt or unsupported format)." };
  }

  // First pass: collect non-directory normalized entries to unwrap single wrapper root (GitHub / macOS).
  const rawFiles: Array<{ readonly file: JSZip.JSZipObject; readonly norm: string }> = [];
  let skippedCount = 0;

  for (const [rawName, obj] of Object.entries(zip.files)) {
    if (obj.dir) continue;
    // Skip Unix symlinks stored in zip external attributes (mode 0120000 in upper 16 bits).
    const unixPerms = typeof obj.unixPermissions === "number" ? obj.unixPermissions : 0;
    if ((unixPerms & 0o170000) === 0o120000) {
      skippedCount++;
      continue;
    }
    const norm = normalizeImportPath(rawName);
    if (!norm) {
      skippedCount++;
      continue;
    }
    if (norm.startsWith("__MACOSX/")) {
      skippedCount++;
      continue;
    }
    rawFiles.push({ file: obj, norm });
  }

  // Len Desktop compresses nothing: what says it weighs little and grows when read isn't its.
  if (options.folder && rawFiles.some((r) => !isStored(r.file))) {
    return { ok: false, error: "invalid_zip", message: "The files must be stored without compression." };
  }

  const singleRoot = options.folder ? null : detectSingleRootPrefix(rawFiles.map((r) => r.norm));
  const rootDirPrefix = normalizeRootDir(options.rootDir);

  const entries: ExtractedImportEntry[] = [];
  const envVarSet = new Set<string>();
  const secretFilesExcluded: string[] = [];
  const redactedSecrets: RedactedSecretHit[] = [];
  const found: SecretAt[] = [];
  let totalBytes = 0;
  let packageJsonText: string | null = null;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  for (const item of rawFiles) {
    let rel = singleRoot && item.norm.startsWith(singleRoot)
      ? item.norm.slice(singleRoot.length)
      : item.norm;

    if (rootDirPrefix) {
      if (!rel.startsWith(rootDirPrefix)) {
        skippedCount++;
        continue;
      }
      rel = rel.slice(rootDirPrefix.length);
    }

    const verdict = classifyImportPath(rel);
    if (verdict === "skip-invalid" || verdict === "skip-cache") {
      skippedCount++;
      continue;
    }

    if (verdict === "skip-secret-file") {
      skippedCount++;
      secretFilesExcluded.push(`/${rel}`);
      // For `.env*` files, read only small ones to report variable NAMES (never values).
      const base = rel.slice(rel.lastIndexOf("/") + 1).toLowerCase();
      if (base.startsWith(".env")) {
        try {
          const buf = sizeOf(item.file) > 256 * 1024 ? null : await readAtMost(item.file, 256 * 1024);
          if (buf) {
            for (const name of extractEnvVarNames(decoder.decode(buf))) {
              envVarSet.add(name);
            }
          }
        } catch {
          /* best effort */
        }
      }
      continue;
    }

    if (entries.length >= MAX_IMPORT_FILES) {
      return {
        ok: false,
        error: "too_many_files",
        message: `Archive exceeds the maximum of ${MAX_IMPORT_FILES.toLocaleString()} files after filtering. Specify a subfolder or exclude build outputs.`,
      };
    }

    const size = sizeOf(item.file);
    if (size > MAX_IMPORT_SINGLE_FILE_BYTES) {
      if (options.folder) return { ok: false, error: "too_large", message: `/${rel} is over the limit for one file.` };
      skippedCount++;
      continue;
    }
    totalBytes += size;
    if (totalBytes > MAX_IMPORT_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        error: "too_large",
        message: `Uncompressed project exceeds the ${Math.round(MAX_IMPORT_UNCOMPRESSED_BYTES / (1024 * 1024))} MB limit.`,
      };
    }
    // One that weighs more than it said is lying: nothing of that ZIP is taken.
    const bytes = await readAtMost(item.file, size).catch(() => null);
    if (!bytes) return { ok: false, error: "invalid_zip", message: `Could not read /${rel} in the ZIP archive.` };

    if (options.folder) {
      const raw = createHash("sha256").update(bytes).digest("hex");
      const page = /\.html?$/i.test(rel);
      const utf8 = isUtf8(bytes);
      // A page is always kept as text: an old one that isn't UTF-8 is read as the browsers do.
      if (isBinaryContent(rel, bytes) || bytes.includes(0) || (!utf8 && !page)) {
        entries.push({ path: `/${rel}`, isBinary: true, bytes, raw });
        continue;
      }
      const text = utf8 ? decoder.decode(bytes) : new TextDecoder("windows-1252").decode(bytes);
      for (const s of findSecretsInText(text)) found.push({ path: `/${rel}`, line: text.slice(0, s.start).split("\n").length, kind: s.kind });
      if (rel === "package.json") packageJsonText = text;
      entries.push({ path: `/${rel}`, isBinary: false, text, raw });
      continue;
    }

    if (isBinaryContent(rel, bytes)) {
      entries.push({ path: `/${rel}`, isBinary: true, bytes });
    } else {
      const rawText = decoder.decode(bytes);
      const { text, hits } = redactSecretsInText(rel, rawText);
      if (hits.length > 0) redactedSecrets.push(...hits);
      if (rel === "package.json") packageJsonText = text;
      entries.push({ path: `/${rel}`, isBinary: false, text });
    }
  }

  if (found.length > 0) {
    return { ok: false, error: "secrets", message: "There are secret keys written in the files.", found: found.slice(0, 50) };
  }
  if (entries.length === 0) {
    return {
      ok: false,
      error: "empty_archive",
      message: rootDirPrefix
        ? `No importable files found inside "${rootDirPrefix.slice(0, -1)}".`
        : "No importable files found after filtering caches and secret files.",
    };
  }

  const stackHint = guessStackHint(
    entries.map((e) => e.path.slice(1)),
    packageJsonText,
  );

  return {
    ok: true,
    archive: {
      entries,
      skippedCount,
      totalBytes,
      envVarNames: [...envVarSet].sort(),
      secretFilesExcluded: secretFilesExcluded.sort(),
      redactedSecrets,
      stackHint,
    },
  };
}

export interface ClassifiedImportShape {
  readonly data: ProjectData;
  readonly folderFiles: Record<string, string>;
  readonly lane: "html" | "react" | "build" | "code";
  readonly stack: string;
}

const TOP_PAGE_RE = /^\/([a-z0-9][a-z0-9-]*)\/index\.html$/;

/** Pure lane classification (Carril 1 HTML, Carril 2 React+TS, or Carril 3 data.build)
 *  from materialized absolute paths -> text or blob pointer strings. */
export function classifyImportedProject(
  allFiles: Readonly<Record<string, string>>,
  stackHint: string,
  /** What it is, when it's known: null for one that has nothing to compile first. */
  known?: BuildOfProject | null,
): ClassifiedImportShape {
  const rawHtml = allFiles["/index.html"] ?? "";
  const gatedHome = rawHtml ? gateReservedMarker(rawHtml).html : null;
  const html = gatedHome ?? "";

  const folderWithoutHome: Record<string, string> = {};
  for (const [p, content] of Object.entries(allFiles)) {
    if (p === "/index.html") continue;
    folderWithoutHome[p] = content;
  }

  // 1. Carril 3 (`data.build`: Svelte, Vue, Astro, Solid, Next/Nuxt, Rust, Python, Go, custom Vite, etc.)
  const build = known === undefined ? detectCustomBuild(folderWithoutHome, html)?.build : known;
  if (build) {
    return {
      data: { html, build },
      folderFiles: folderWithoutHome,
      lane: build.outDir === "" ? "code" : "build",
      stack: build.stack ?? stackHint,
    };
  }

  // 2. Carril 2 (`data.app`: React + TypeScript in `/src` via crates/bundler)
  if (html) {
    const appTransition = decideAppShapeTransition({
      data: { html: "" },
      newHtml: html,
      folder: folderWithoutHome,
      multiLang: known !== null,
    });
    if (appTransition.kind === "activate-blank") {
      return {
        data: { html, app: appTransition.nextApp },
        folderFiles: folderWithoutHome,
        lane: "react",
        stack: "react",
      };
    }
  }

  // 3. Carril 1 (HTML static site): promote valid top-level `/<slug>/index.html` into `data.pages`
  //    when `/index.html` is present.
  if (html) {
    const pages: Record<string, SitePage> = {};
    const remainingFolder: Record<string, string> = {};
    for (const [p, content] of Object.entries(folderWithoutHome)) {
      const m = TOP_PAGE_RE.exec(p);
      if (m && m[1] !== "dist" && validatePageSlug(m[1]!).ok) {
        const gatedPage = gateReservedMarker(content).html;
        if (gatedPage !== null) {
          pages[m[1]!] = { html: gatedPage };
          continue;
        }
      }
      remainingFolder[p] = content;
    }
    return {
      data: Object.keys(pages).length > 0 ? { html, pages } : { html },
      folderFiles: remainingFolder,
      lane: "html",
      stack: "html",
    };
  }

  // 4. Fallback: code project without HTML or known manifest (e.g. PHP, Ruby, shell, docs)
  return {
    data: {
      html: "",
      build: { outDir: "", stack: stackHint || "code" },
    },
    folderFiles: folderWithoutHome,
    lane: "code",
    stack: stackHint || "code",
  };
}

export interface CreateImportedProjectResult {
  readonly ok: true;
  readonly projectId: string;
  readonly title: string;
  readonly lane: "html" | "react" | "build" | "code";
  readonly stack: string;
  readonly fileCount: number;
  readonly skippedCount: number;
  readonly envVarNames: readonly string[];
  readonly secretFilesExcluded: readonly string[];
  readonly redactedSecrets: readonly RedactedSecretHit[];
  /** What publishing would show to anyone with its address, though no page names it. */
  readonly unlinkedDocuments: readonly string[];
}

/** What each file is kept as: a binary, by its pointer (its bytes go to storage). */
export async function storedEntries(entries: readonly ExtractedImportEntry[]): Promise<Record<string, string>> {
  const allFiles: Record<string, string> = {};
  const binaryEntries = entries.filter((e) => e.isBinary && e.bytes);
  for (const e of entries) {
    if (!e.isBinary) allFiles[e.path] = e.text ?? "";
  }
  const BLOB_BATCH = 8;
  for (let i = 0; i < binaryEntries.length; i += BLOB_BATCH) {
    const slice = binaryEntries.slice(i, i + BLOB_BATCH);
    const pointers = await Promise.all(
      slice.map(async (e) => {
        const ref = await putBlob(e.bytes!);
        return [e.path, makePointer(ref)] as const;
      }),
    );
    for (const [p, ptr] of pointers) {
      allFiles[p] = ptr;
    }
  }
  return allFiles;
}

/** Persist an extracted archive as a real unified OpenLen project (DB + binary blobs + initial version). */
export async function createProjectFromImportedArchive(params: {
  readonly userId: string;
  readonly title?: string;
  readonly source: "zip" | "github";
  readonly githubOriginUrl?: string;
  readonly archive: ExtractedImportArchive;
}): Promise<CreateImportedProjectResult | { readonly ok: false; readonly error: "db_insert_failed"; readonly message: string }> {
  const { userId, source, githubOriginUrl, archive } = params;

  // 1. Materialize text & binary entries (store binary files in blob storage in small batches).
  const allFiles = await storedEntries(archive.entries);

  // 2. Classify lane automatically (Carril 1 / 2 / 3).
  const shape = classifyImportedProject(allFiles, archive.stackHint);
  const title =
    params.title?.trim() ||
    (shape.data.html ? extractTitle(shape.data.html) : null) ||
    "Imported project";

  const projectId = crypto.randomUUID();
  const folderEntries = Object.entries(shape.folderFiles);
  const filesHash = folderFingerprint(shape.folderFiles);

  try {
    await db.insert(schema.projects).values({
      id: projectId,
      userId,
      title,
      brief:
        source === "github" && githubOriginUrl
          ? `Imported from GitHub: ${githubOriginUrl}`
          : `Imported project (${shape.stack})`,
      thumbnailUrl: null,
      tags: ["import", source, shape.stack].filter(Boolean),
      status: "draft",
      data: shape.data,
      filesHash,
    });

    // Insert projectFiles in chunks of 100 to stay well within Postgres parameter limits.
    const CHUNK = 100;
    for (let i = 0; i < folderEntries.length; i += CHUNK) {
      const batch = folderEntries.slice(i, i + CHUNK);
      await db.insert(schema.projectFiles).values(
        batch.map(([path, content]) => ({
          projectId,
          path,
          content,
        })),
      );
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[import-project] db insert failed", err);
    return { ok: false, error: "db_insert_failed", message: "Could not save imported project." };
  }

  // Best-effort initial version snapshot (only when there is an HTML doc)
  if (shape.data.html) {
    await createVersion({
      projectId,
      html: shape.data.html,
      label: source === "github" ? "Imported from GitHub" : "Imported ZIP",
      source: "initial",
    }).catch(() => undefined);
  }

  const totalSavedFiles =
    folderEntries.length +
    (shape.data.html ? 1 : 0) +
    Object.keys(shape.data.pages ?? {}).length;

  return {
    ok: true,
    projectId,
    title,
    lane: shape.lane,
    stack: shape.stack,
    fileCount: totalSavedFiles,
    skippedCount: archive.skippedCount,
    envVarNames: archive.envVarNames,
    secretFilesExcluded: archive.secretFilesExcluded,
    redactedSecrets: archive.redactedSecrets,
    unlinkedDocuments: shape.data.build ? [] : unlinkedDocuments(allFiles).filter(isPublishableFolderPath),
  };
}
