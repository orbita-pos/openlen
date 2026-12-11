// lib/agent/sync-app-shape.ts — AUTO-SYNC OF `data.app` FROM `/index.html` AND `/src`
// (Bloque 1, spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md, §6.1).
//
// Pure decision logic: decides how saving `/index.html` changes `ProjectData.app`
// when `OPENLEN_UNIFIED_PROJECT=1`:
//   - Blank project + `<script type="module" src="/src/...">` → activates `data.app` immediately.
//   - Existing HTML project + `<script type="module" src="/src/...">` → compiler-gated activation
//     (install packages, verify `/src` compiles with the new shell, snapshot previous pages, drop `data.pages`).
//   - Existing React app + updated `/src/...` entry → updates `entrada`, preserving frozen `catalogo`.
//   - Existing React app + plain HTML without `/src/...` entry:
//       · if `/src` still holds compilable files (or project is a game/tool) → keep `data.app` so
//         `problemasDelCascaron` reports the broken shell instead of silently dropping React mode;
//       · if `/src` has no compilable files left → clear `data.app` (intentional return to plain HTML).

import { shellEntry } from "@/lib/agent/compila-la-app";
import { esFuenteCompilable } from "@/lib/apps/compilador";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import type { AppDeProyecto, ProjectData } from "@/lib/projects/types";
import { isSpaceData } from "@/lib/space/types";

export type AppShapeTransition =
  | { readonly kind: "keep" }
  | { readonly kind: "activate-blank"; readonly nextApp: AppDeProyecto }
  | { readonly kind: "activate-from-html"; readonly nextApp: AppDeProyecto; readonly previousPages: readonly string[] }
  | { readonly kind: "update-entry"; readonly nextApp: AppDeProyecto }
  | { readonly kind: "deactivate-to-html" };

/** Whether the folder currently has any compilable source file under `/src/`. */
export function hasCompilableSrcFiles(folder: ReadonlyMap<string, string> | Readonly<Record<string, string>>): boolean {
  const keys = folder instanceof Map ? [...folder.keys()] : Object.keys(folder);
  return keys.some((path) => path.startsWith("/src/") && esFuenteCompilable(path, true));
}

/** Decide how writing `newHtml` to `/index.html` updates `data.app`. */
export function decideAppShapeTransition(args: {
  readonly data: Pick<ProjectData, "html" | "pages" | "app" | "game" | "tool" | "theme" | "space">;
  readonly newHtml: string;
  readonly folder: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
}): AppShapeTransition {
  const { data, newHtml, folder } = args;
  // Private agent space and workspace themes never become web apps.
  if (isSpaceData(data) || data.theme) return { kind: "keep" };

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
