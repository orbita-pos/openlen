// Which paths of the box are the project's (spec local 2026-10-21-real-terminal-e2b, §5). The
// project lives at the box's root, as in today's terminal, so no path changes for the model; the
// person's memory lives at `HOME_DIR`, which is the box's HOME too. Everything else of the box —
// the system, /tmp, node_modules, the read-only /.openlen and the bridge's mailbox — never syncs.

import { HOME_DIR } from "@/lib/agent/ficheros/len-md";

/** Top-level folders that belong to the box's system, never to the project. */
export const SYSTEM_TOP_LEVEL: readonly string[] = [
  "bin", "boot", "dev", "etc", "home", "lib", "lib32", "lib64", "libx32", "media", "mnt", "opt", "proc", "root", "run",
  "sbin", "srv", "sys", "tmp", "usr", "var", "node_modules",
  // E2B's own file at the root (seen in a real box, 21/10).
  ".e2b",
];

/** Visitor data: never in the box (Jesús, 21/10); Len reads it with its tools. */
export const NEVER_IN_BOX = /^\/\.openlen\/(bandeja|resultados)(\/|$)/;

/** Folders that are never a project's, at any depth: what an install, a clone or Python leaves.
 *  Baked into the E2B template's `openlen-manifest` script (changing this list requires a template bump). */
export const NEVER_SYNCED_ANYWHERE: readonly string[] = ["node_modules", ".git", "__pycache__"];

/** Heavy compiler/framework cache folders (Carril 3, spec 2026-12-11) kept inside the E2B box
 *  for fast incremental rebuilds and NEVER synced to Postgres/R2 (even on v5 boxes). */
export const BUILD_CACHE_DIRS: readonly string[] = [
  "target",
  ".venv",
  "venv",
  ".svelte-kit",
  ".astro",
  ".nuxt",
  ".next",
  ".vite",
  ".parcel-cache",
  ".turbo",
];

/** Tool-generated test/linter caches never synced back to Postgres/R2.
 *  Kept separate from `BUILD_CACHE_DIRS` so existing E2B template fingerprints stay valid. */
export const EXTRA_SYNC_EXCLUDES: readonly string[] = [
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
];

const SYSTEM = new Set(SYSTEM_TOP_LEVEL);
const ANYWHERE = new Set([...NEVER_SYNCED_ANYWHERE, ...BUILD_CACHE_DIRS, ...EXTRA_SYNC_EXCLUDES]);
const PERSONAL_MEMORY = `${HOME_DIR}/.len/`;

function topLevel(path: string): string {
  return path.split("/")[1] ?? "";
}

export function isSyncedPath(path: string): boolean {
  if (path.split("/").slice(1, -1).some((folder) => ANYWHERE.has(folder))) return false;
  if (path.startsWith(PERSONAL_MEMORY)) return true;
  const top = topLevel(path);
  return top !== "" && top !== ".openlen" && !SYSTEM.has(top);
}

/** The project's paths the box would never sync (a system folder, a nested node_modules…): any of them, and the turn uses today's terminal. */
export function conflictingTopLevel(projectPaths: readonly string[]): string[] {
  return projectPaths.filter((p) => !isSyncedPath(p));
}
