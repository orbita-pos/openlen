// OPENING A CANVAS DOCUMENT — what POST /api/lienzo does once it knows who asks and that they may see the
// project, shared with the phone app's preview (POST /api/movil/canvas).
//
// The document is kept in memory (`almacen.ts`) and served on the project's `lienzo-<label>` host by
// /api/lienzo/site, where an app runs through the compiler, as it does in the web workspace (CLAUDE.md,
// invariant 6). The workspace sends the document it has on screen; the phone shows what is saved.

import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { entornoPublicoDeLaApp } from "@/lib/apps/entorno";
import { buildOutputFiles } from "@/lib/projects/build-output";
import type { BuildOfProject, ProjectData } from "@/lib/projects/types";
import { validatePageSlug } from "@/lib/projects/site-pages";
import { injectToolBridge } from "@/lib/tools/bridge/inject";
import { guardarDocumento } from "./almacen";
import { documentoDeVista } from "./documento";
import { urlDelDocumento } from "./host";

export type OpenDocumentResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly status: 404; readonly error: "no_encontrado" }
  | { readonly ok: false; readonly status: 503; readonly error: "sin_host" };

/** Tiny handshake script telling the workspace parent that the remote canvas document loaded.
 *  Carril 1/2 HTML already carries this via `use-inline-edit.ts`; Carril 3 serves compiled
 *  `/dist/index.html` directly from project files so `openCanvasDocument` stamps it here. */
export const LIENZO_ALIVE_SCRIPT = `<script>try{if(window.parent&&window.parent!==window)window.parent.postMessage({type:"openlen:lienzo-vivo"},"*")}catch(_){}</script>`;

export function injectLienzoAlive(html: string): string {
  if (html.includes("openlen:lienzo-vivo")) return html;
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const pos = headMatch.index + headMatch[0].length;
    return html.slice(0, pos) + LIENZO_ALIVE_SCRIPT + html.slice(pos);
  }
  return `${LIENZO_ALIVE_SCRIPT}${html}`;
}

export function buildPlaceholderHtml(build: BuildOfProject): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const stack = esc(build.stack || "custom");
  const isCodeOnly = !build.outDir;
  const heading = isCodeOnly ? `Code project (${stack})` : `Build pending (${stack})`;
  const detail = isCodeOnly
    ? "This project has no static web output. Browse its files in Code, run tests in the terminal, or export/push to GitHub."
    : `Run <code>${esc(build.command || "npm run build")}</code> to generate <code>${esc(build.outDir)}/index.html</code> and preview it here.`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,sans-serif;background:#0d0f12;color:#e8eaed;padding:24px}.card{max-width:460px;background:#16191f;border:1px solid #2a2f3a;border-radius:14px;padding:24px 28px}h1{margin:0 0 8px;font-size:18px;font-weight:600}p{margin:0;color:#9aa3b2;font-size:14px;line-height:1.55}code{background:#232833;color:#f1f3f5;padding:2px 6px;border-radius:5px;font-size:13px}</style></head><body><main class="card"><h1>${heading}</h1><p>${detail}</p></main></body></html>`;
}

/** Resolve the HTML to display for a Carril 3 project (`build.outDir/index.html` or placeholder). */
export async function resolveBuildCanvasHtml(
  projectId: string,
  projectBuild: BuildOfProject,
  pages?: ProjectData["pages"],
): Promise<string> {
  if (!projectBuild.outDir) return buildPlaceholderHtml(projectBuild);
  const { listProjectFiles } = await import("@/lib/backend/files");
  const files = await listProjectFiles(projectId).catch(() => ({}));
  const out = buildOutputFiles(files, projectBuild.outDir, pages);
  return out.html ?? buildPlaceholderHtml(projectBuild);
}

export async function openCanvasDocument(input: {
  readonly projectId: string;
  /** The project's owner (`lib/projects/acceso.ts`): the row is read as theirs. */
  readonly ownerId: string;
  /** Who opens it: the document counts against their own cap in the store. */
  readonly personId: string;
  /** A site page's slug, or null for the home page. */
  readonly page: string | null;
  /** The document to show; null = what is saved. */
  readonly html: string | null;
  /** The request's Host: in development only its port is used. */
  readonly requestHost: string | null;
  /** Origins besides the workspace that may frame this document. */
  readonly framedBy?: readonly string[];
}): Promise<OpenDocumentResult> {
  const [row] = await db
    .select({
      data: schema.projects.data,
      title: schema.projects.title,
      subdomain: schema.projects.subdomain,
      logoUrl: schema.projects.logoUrl,
    })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, input.projectId), eq(schema.projects.userId, input.ownerId)))
    .limit(1);
  if (!row) return { ok: false, status: 404, error: "no_encontrado" };

  let page: string | null = null;
  if (input.page) {
    const check = validatePageSlug(input.page);
    if (!check.ok || !row.data?.pages?.[check.slug]) return { ok: false, status: 404, error: "no_encontrado" };
    page = check.slug;
  }

  // With nowhere to serve it, nothing is baked or stored: it says so. The URL is built from the REAL id, so the
  // pure function checks first, before any work is spent, and the final result is checked again.
  const build = (docId: string) =>
    urlDelDocumento({ projectId: input.projectId, docId, pagina: page, hostDeLaPeticion: input.requestHost });
  if (build("check") === null) return { ok: false, status: 503, error: "sin_host" };

  // A WEB APP (local spec 2026-10-07-apps): the store remembers the app and its `import.meta.env`, which is what
  // /api/lienzo/site needs to bundle its modules. The draft's, never production's.
  const app = row.data?.app ?? null;
  const projectBuild = row.data?.build ?? null;
  const env = app ? await entornoPublicoDeLaApp(input.projectId, "draft") : undefined;
  let sourceHtml = input.html ?? (page ? (row.data?.pages?.[page]?.html ?? "") : (row.data?.html ?? ""));
  if (projectBuild) {
    sourceHtml = await resolveBuildCanvasHtml(input.projectId, projectBuild, row.data?.pages);
  }
  // A TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.4): its canvas runs it with `window.openlen` in
  // draft mode — the workspace answers, and production is never written from here.
  const tool = !!row.data?.tool;
  const vista = documentoDeVista(sourceHtml, {
    projectId: input.projectId,
    title: row.title ?? null,
    sub: row.subdomain ?? null,
    pagina: page,
    settings: row.data?.settings,
    logoUrl: row.logoUrl ?? null,
    app,
    build: projectBuild,
  });
  const withBridge = tool ? injectToolBridge(vista) : vista;
  const html = projectBuild ? injectLienzoAlive(withBridge) : withBridge;
  const docId = guardarDocumento({
    html,
    projectId: input.projectId,
    userId: input.personId,
    pagina: page,
    app,
    ...(projectBuild ? { build: projectBuild } : {}),
    ...(env ? { entorno: env } : {}),
    ...(input.framedBy?.length ? { framedBy: input.framedBy } : {}),
    ...(tool ? { tool: true } : {}),
  });
  const url = build(docId);
  // ⚠️ THIS `null` CANNOT HAPPEN, and is left on purpose. `urlDelDocumento` depends only on the projectId and the
  // environment, not on the docId, so if the check above passed this one does too: it is defense in depth against
  // a future change that makes the URL depend on the id, not a live branch.
  return url === null ? { ok: false, status: 503, error: "sin_host" } : { ok: true, url };
}
