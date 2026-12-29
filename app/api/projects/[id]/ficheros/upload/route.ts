// POST /api/projects/[id]/ficheros/upload — files from the person's computer into the project's folder
// (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §6), as bytes: dropped on the Code lens's tree,
// one or many, a folder with its relative paths. Each one is saved on its own by the editor's path
// (lib/files/upload.ts): all or nothing per file, a version each.
//
//   multipart: dir (the folder, "" or "/" for the root) + file … (its name may carry a relative path)
//   → 200 { guardados: [ruta], rechazados: [{ ruta, motivo }] }
//
// ?optimize=image is the image modal (Jesús's decision 4 of the spec): a JPG/PNG/WebP is optimized as the modal
// always did (2000 px, WebP 85) and named `<dir>/<name>.webp` (-2, -3 when taken); a GIF, an SVG or a video as it
// is; without a dir, each kind to its folder (/img, /video…). The answer adds `url`: what the page references.
//
// 401 without a session, 404 if you can't open the project, 403 for a viewer, 400 without files, 429 over
// the upload budget shared with the other upload routes.

import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { uploadProjectFile } from "@/lib/files/upload";
import { folderFor, imagePathFor } from "@/lib/files/image-paths";
import { conAutorDeLaPeticion } from "@/lib/projects/autor-del-cambio";
import { exigirAcceso } from "@/lib/projects/acceso";
import { consumeToken, RATE_LIMITS, rateLimitedResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
}

/** A relative name from the browser: parts that are not empty, "." or "..", and no backslash. */
function nombreRelativo(nombre: string): string | null {
  const partes = nombre.split("/");
  return partes.every((p) => p !== "" && p !== "." && p !== ".." && !p.includes("\\")) ? partes.join("/") : null;
}

export const POST = paraLaApp(conAutorDeLaPeticion((req: Request, _ctx: { params: Promise<{ id: string }> }) => usuarioDeLaPeticion(req), async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const quien = await usuarioDeLaPeticion(req);
  if (!quien) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  const acceso = await exigirAcceso(id, quien, "editar");
  if (acceso instanceof Response) return acceso;

  const rate = consumeToken(`upload:${quien}`, RATE_LIMITS.upload);
  if (!rate.allowed) return rateLimitedResponse(rate, "archivos");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "invalid_form" }, 400);
  }
  const dir = String(form.get("dir") ?? "").replace(/^\/+|\/+$/g, "");
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) return json({ error: "missing_file" }, 400);

  const guardados: string[] = [];
  const rechazados: { ruta: string; motivo: string }[] = [];
  if (new URL(req.url).searchParams.get("optimize") === "image") {
    const { listProjectFiles } = await import("@/lib/backend/files");
    const { optimizeImageForWeb } = await import("@/lib/files/image-upload");
    const existentes = new Set(Object.keys(await listProjectFiles(id).catch(() => ({}))));
    for (const file of files) {
      const original = new Uint8Array(await file.arrayBuffer());
      const optimizada = await optimizeImageForWeb(original, file.type);
      const ext = optimizada?.ext ?? (/\.([A-Za-z0-9]+)$/.exec(file.name)?.[1]?.toLowerCase() || "bin");
      const ruta = imagePathFor(file.name, existentes, ext, dir ? `/${dir}` : folderFor(file.type));
      existentes.add(ruta);
      const r = await uploadProjectFile({ projectId: id, ownerId: acceso.duenoId, personId: quien, ruta, bytes: optimizada?.bytes ?? original });
      if (r.ok) guardados.push(r.ruta);
      else rechazados.push({ ruta, motivo: r.motivo });
    }
    return json({ guardados, rechazados, ...(guardados[0] ? { url: guardados[0] } : {}) });
  }
  for (const file of files) {
    const nombre = nombreRelativo(file.name);
    if (!nombre) {
      rechazados.push({ ruta: file.name, motivo: "not a valid file name" });
      continue;
    }
    const ruta = `/${dir ? `${dir}/` : ""}${nombre}`;
    const r = await uploadProjectFile({ projectId: id, ownerId: acceso.duenoId, personId: quien, ruta, bytes: new Uint8Array(await file.arrayBuffer()) });
    if (r.ok) guardados.push(r.ruta);
    else rechazados.push({ ruta, motivo: r.motivo });
  }
  return json({ guardados, rechazados });
}));

export const OPTIONS = respuestaPrevia;
