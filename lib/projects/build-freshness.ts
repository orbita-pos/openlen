// lib/projects/build-freshness.ts — PURE STALE-BUILD DETECTOR FOR CARRIL 3
// (Bloque 2 UI polish): compares `projectFiles.updatedAt` timestamps of source
// files outside `outDir` against compiled output inside `outDir` (e.g. `/dist`).
//
// Rules:
//   - Empty/invalid `outDir` (code-only project, e.g. Rust CLI / Python script): always `"fresh"`.
//   - Missing `${outDir}/index.html`: `"missing"`.
//   - Any source file outside `outDir` (ignoring non-build folders like `/tests`, `/supabase`,
//     `/.artifacts`, `/.openlen`, `/.len`, `/ajustes`, docs/markdown, and `.gitignore`) with
//     `updatedAt > latestDistAt + toleranceMs`: `"stale"` with `newerFiles` sorted.
//   - Tolerance (default 1500 ms) prevents false positives when a single agent turn saves
//     both a source file and its freshly built `/dist` output within the same second.

import { normalizeOutDir } from "./build-output";

export type BuildFreshness =
  | { readonly state: "fresh" }
  | { readonly state: "missing" }
  | { readonly state: "stale"; readonly newerFiles: readonly string[] };

const IGNORED_PREFIXES = [
  "/.openlen/",
  "/.artifacts/",
  "/.len/",
  "/ajustes/",
  "/memoria/",
  "/tests/",
  "/supabase/",
] as const;

const IGNORED_EXACT = new Set([
  "/LEN.md",
  "/AGENTS.md",
  "/.gitignore",
  "/README.md",
  "/readme.md",
  "/LICENSE",
]);

/** Whether editing `path` can affect the compiled output inside `outDir`. */
export function isBuildSourcePath(path: string, outDir: string): boolean {
  const prefix = normalizeOutDir(outDir);
  if (!prefix) return false;
  if (path === prefix || path.startsWith(`${prefix}/`)) return false;
  if (IGNORED_EXACT.has(path)) return false;
  if (IGNORED_PREFIXES.some((p) => path.startsWith(p))) return false;
  if (/\.md$/i.test(path)) return false;
  return true;
}

/** Determine whether a Carril 3 web build (`outDir`, e.g. `"/dist"`) is fresh, missing, or stale. */
export function computeBuildFreshness(
  outDir: string | null | undefined,
  fileTimes: Readonly<Record<string, number>>,
  toleranceMs = 1500,
): BuildFreshness {
  const prefix = normalizeOutDir(outDir);
  if (!prefix) return { state: "fresh" };

  const slashPrefix = `${prefix}/`;
  const distIndex = `${slashPrefix}index.html`;
  if (!Object.hasOwn(fileTimes, distIndex)) {
    return { state: "missing" };
  }

  let latestDist = fileTimes[distIndex]!;
  for (const [path, ts] of Object.entries(fileTimes)) {
    if (path.startsWith(slashPrefix) && ts > latestDist) {
      latestDist = ts;
    }
  }

  const newerFiles: string[] = [];
  for (const path of Object.keys(fileTimes).sort()) {
    if (!isBuildSourcePath(path, prefix)) continue;
    if (fileTimes[path]! > latestDist + toleranceMs) {
      newerFiles.push(path);
    }
  }

  return newerFiles.length > 0 ? { state: "stale", newerFiles } : { state: "fresh" };
}
