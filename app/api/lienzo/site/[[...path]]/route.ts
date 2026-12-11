import { contentTypeFor, isCompileInputPath, isPublishableFolderPath } from "@/lib/agent/ficheros/folder";
import { BOX_MARKER_HEADER, projectOfBoxMarker } from "@/lib/agent/sandbox/box-marker";
import { esFuenteCompilable } from "@/lib/apps/compilador";
import { entradaServida, servirFuenteDePagina } from "@/lib/apps/servir";
import { bundleApp } from "@/lib/apps/bundler/bundle-app";
import { leerDocumento, proyectoDeEtiqueta } from "@/lib/lienzo/almacen";
import { LIENZO_PARAM, etiquetaDeLienzo, etiquetaDelHost, frameAncestors } from "@/lib/lienzo/host";
import { PAGE_PERMISSIONS_POLICY } from "@/lib/publish/permissions-policy";
import { isBlobPointer } from "@/lib/files/blob-pointer";
import { buildOutputFiles, resolveBuildOutputPath } from "@/lib/projects/build-output";
import { TOOL_BRIDGE_PATH, toolBridgeScriptResponse } from "@/lib/tools/serve";

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/lienzo/site/<ruta> — EL SITIO ENTERO DEL LIENZO (pieza 9 de Len 2.5).
//
// En un host `lienzo-<etiqueta>.<dominio>` las `rewrites` de next.config mandan
// aquí TODO (`lib/lienzo/site-rewrite.ts`), con la ruta que pidió el navegador. Se
// contestan dos cosas, como las contestaría la publicada:
//
//   · un fichero de la carpeta (`/js/app.js`, `/data/menu.json`): lo GUARDADO
//     en `projectFiles`, sólo si se publica, y sólo mientras el dueño tiene un
//     documento vivo de ese proyecto (`proyectoDeEtiqueta`);
//   · el documento del lienzo, `?__lienzo=<docId>`, en la ruta de su página
//     (`/` o `/<slug>/index.html`): lo que el dueño tiene en pantalla.
//
// 🔴 La llave es el HOST: su etiqueta es un HMAC del id (no se adivina) y sólo
// abre lo de su proyecto. Un solo 404 para todo —host ajeno, documento ajeno,
// caducado, fichero que no existe o no se publica— para no confirmar qué
// existe, con las mismas cabeceras que `[docId]`.
// ─────────────────────────────────────────────────────────────────────────────

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noEncontrado(): Response {
  return new Response("not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `frame-ancestors ${frameAncestors()}`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const { path = [] } = await params;
  const url = new URL(req.url);
  const etiqueta = etiquetaDelHost(req.headers.get("host") ?? url.host);
  if (!etiqueta) return noEncontrado();
  // Los segmentos de la carpeta y de las páginas son `[A-Za-z0-9._-]`: no hay
  // nada que decodificar, y lo que traiga otra cosa no casa con nada.
  const ruta = `/${path.join("/")}`;

  // LA CAJA DE LEN (plan local 2026-10-21-playwright-in-the-box): con su marca —la pone el proxy de E2B,
  // la caja no la ve— y de ESTE proyecto, el borrador guardado en cualquier ruta, sin documento vivo.
  const deLaCaja = projectOfBoxMarker(req.headers.get(BOX_MARKER_HEADER));
  if (deLaCaja && etiquetaDeLienzo(deLaCaja) === etiqueta) {
    const { servirVistaDeLaCaja } = await import("@/lib/lienzo/vista-de-la-caja");
    return (await servirVistaDeLaCaja(deLaCaja, ruta)) ?? noEncontrado();
  }

  // AN INSTALLED TOOL (spec local 2026-11-04-herramientas-hechas-por-len, §4.4): its private host has this label's
  // shape but lives in `toolInstallations`, not in the live documents; its release is served as installed, with
  // the bridge. A label with a live canvas document is a canvas, and never reaches the table.
  const canvas = proyectoDeEtiqueta(etiqueta);
  if (!canvas) {
    const { toolsEnabled } = await import("@/lib/tools/enabled");
    if (toolsEnabled()) {
      const { installationByLabel } = await import("@/lib/tools/store");
      const tool = await installationByLabel(etiqueta).catch(() => null);
      if (tool) {
        const { serveToolRelease } = await import("@/lib/tools/serve");
        return serveToolRelease(tool, ruta, { requestHost: req.headers.get("host"), acceptLanguage: req.headers.get("accept-language"), servedTo: tool.servedTo });
      }
    }
    // AN APP ON THE DESKTOP (spec local 2026-11-26-apps-en-el-escritorio, §4.3): third — no canvas and no installed tool
    // owns the label. Its release as installed (the bridge only if it is a tool), on its own switch (OPENLEN_DESKTOP_APPS),
    // whether or not the installed tools (OPENLEN_TOOLS) are on. Its row is not removed, and a tool's installation is on:
    // `serveDesktopApp` decides, and answers a 404 when it is not.
    const { desktopAppsEnabled } = await import("@/lib/desktop-apps/enabled");
    if (desktopAppsEnabled()) {
      const { desktopAppByLabel } = await import("@/lib/desktop-apps/store");
      const desktop = await desktopAppByLabel(etiqueta).catch(() => null);
      if (desktop) {
        const { serveDesktopApp } = await import("@/lib/desktop-apps/serve");
        return serveDesktopApp(desktop, ruta, { requestHost: req.headers.get("host"), acceptLanguage: req.headers.get("accept-language") });
      }
    }
    // AN AGENT'S TOOL (spec local 2026-11-22-artifacts-de-len, §2): fourth and last — no canvas, no installed
    // tool and no app of the desktop owns the label. Its published version, with the bridge, on its own switch
    // (OPENLEN_LEN_ARTIFACTS), whether or not the installed tools (OPENLEN_TOOLS) are on.
    const { lenArtifactsEnabled } = await import("@/lib/len-artifacts/enabled");
    if (lenArtifactsEnabled()) {
      const { lenArtifactByLabel } = await import("@/lib/len-artifacts/store");
      const lenArtifact = await lenArtifactByLabel(etiqueta).catch(() => null);
      if (lenArtifact) {
        const { serveLenArtifact } = await import("@/lib/len-artifacts/serve");
        return serveLenArtifact(lenArtifact, ruta, { requestHost: req.headers.get("host") });
      }
    }
  }
  // A TOOL PROJECT'S CANVAS gets `window.openlen` too, in draft mode: the workspace answers it.
  if (ruta === TOOL_BRIDGE_PATH) {
    if (!canvas?.tool) return noEncontrado();
    return toolBridgeScriptResponse(req.headers.get("host"));
  }

  // CARRIL 3 (spec local 2026-12-11): static output re-rooted from `build.outDir` (e.g. "/dist/**") to "/".
  // Root requests carrying `?__lienzo=<docId>` fall through to the stored document (already built from `outDir/index.html`);
  // all assets (`/assets/*`, `/*.wasm`, etc.) and clean multi-page routes (`/about`) serve directly from `outDir`
  // without touching `crates/bundler` or leaking raw source files.
  if (canvas?.build?.outDir && !(ruta === "/" && url.searchParams.has(LIENZO_PARAM))) {
    const { listProjectFiles } = await import("@/lib/backend/files");
    const todos = await listProjectFiles(canvas.projectId).catch(() => null);
    if (!todos) return noEncontrado();
    const out = buildOutputFiles(todos, canvas.build.outDir);
    const hit = resolveBuildOutputPath(out, ruta);
    if (!hit) return noEncontrado();
    if (hit.kind === "html") {
      return new Response(hit.content, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": `frame-ancestors ${frameAncestors()}`,
          "permissions-policy": PAGE_PERMISSIONS_POLICY,
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      });
    }
    const body = isBlobPointer(hit.content) ? new Uint8Array(await (await import("@/lib/files/blob")).getBlob(hit.content)) : hit.content;
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": contentTypeFor(hit.path),
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  }

  // LOS FUENTES (.jsx .tsx .ts, y en una app también .js), antes que la
  // carpeta: un `.jsx` es un fichero de la carpeta, pero el navegador nunca
  // recibe el fuente. Por las MISMAS funciones que usan los ojos de Len
  // (`carpetaServida`) y la publicación, así que todos ven lo mismo:
  //   · UNA APP SE SIRVE EMPAQUETADA (plan 02): su entrada ES el paquete de
  //     desarrollo, o un módulo que lanza sus errores; cualquier otro fuente es
  //     un 404, como en la publicada, que no lo lleva (va DENTRO del paquete).
  //   · UNA PÁGINA: cada fuente, compilado en su ruta.
  if (esFuenteCompilable(ruta, true)) {
    const dueno = proyectoDeEtiqueta(etiqueta);
    if (!dueno) return noEncontrado();
    if (dueno.app && ruta !== dueno.app.entrada) return noEncontrado();
    if (dueno.app || esFuenteCompilable(ruta, false)) {
      // La carpeta ENTERA: resolver `./App` necesita saber qué ficheros hay.
      // Sólo lo publicable, y `/.env` para `import.meta.env` (no se sirve: la rama
      // de la carpeta, abajo, sólo sirve lo publicable): ni /tests ni /supabase.
      const { listProjectFiles } = await import("@/lib/backend/files");
      const todos = await listProjectFiles(dueno.projectId).catch(() => null);
      if (!todos) return noEncontrado();
      const carpeta = Object.fromEntries(Object.entries(todos).filter(([r]) => isCompileInputPath(r)));
      const entorno = dueno.entorno ? { entorno: dueno.entorno } : {};
      // Con la marca de ESTE lienzo: cada cambio de Len lo recarga, y la
      // petición del iframe que ya no existe no puede hacer esperar a la nueva.
      const cuerpo = dueno.app
        ? entradaServida(ruta, await bundleApp({ carpeta, app: dueno.app, ...entorno, modo: "desarrollo", supersedes: `lienzo:${dueno.projectId}` }), carpeta)
        : servirFuenteDePagina(ruta, carpeta, dueno.entorno);
      if (cuerpo === null) return noEncontrado();
      return new Response(cuerpo, {
        status: 200,
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          // Un borrador: ni el navegador ni el borde lo guardan.
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        },
      });
    }
  }

  // UN FICHERO DE LA CARPETA. Primero, porque una ruta de la carpeta nunca es
  // la de un documento (`index.html` no puede ser un fichero de la carpeta).
  if (isPublishableFolderPath(ruta)) {
    const dueno = proyectoDeEtiqueta(etiqueta);
    if (!dueno) return noEncontrado();
    const { listProjectFiles } = await import("@/lib/backend/files");
    const files = await listProjectFiles(dueno.projectId, ruta).catch(() => null);
    const guardado = files?.[ruta];
    if (guardado === undefined) return noEncontrado();
    // Un binario (spec local 2026-10-28): sus bytes, nunca el texto de su puntero.
    const body = isBlobPointer(guardado) ? new Uint8Array(await (await import("@/lib/files/blob")).getBlob(guardado)) : guardado;
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": contentTypeFor(ruta),
        // Un borrador: ni el navegador ni el borde lo guardan.
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  }

  // EL DOCUMENTO, en la ruta de su página.
  const docId = url.searchParams.get(LIENZO_PARAM);
  if (!docId) return noEncontrado();
  const doc = leerDocumento(docId);
  if (!doc || etiquetaDeLienzo(doc.projectId) !== etiqueta) return noEncontrado();
  const suRuta = doc.pagina ? `/${doc.pagina}/index.html` : "/";
  if (ruta !== suRuta) return noEncontrado();

  return new Response(doc.html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // El taller, y la app del teléfono sólo en lo que se abrió para ella.
      "content-security-policy": `frame-ancestors ${[frameAncestors(), ...(doc.framedBy ?? [])].join(" ")}`,
      // La misma que la publicada (infra/caddy/Caddyfile, bloque *.openlen.app).
      "permissions-policy": PAGE_PERMISSIONS_POLICY,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}
