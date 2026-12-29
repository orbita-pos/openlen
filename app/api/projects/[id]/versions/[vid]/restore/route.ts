import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { restoreVersion } from "@/lib/projects/versions";
import { exigirAcceso } from "@/lib/projects/acceso";
import { conAutorDeLaPeticion } from "@/lib/projects/autor-del-cambio";

export const runtime = "nodejs";

// POST /api/projects/<id>/versions/<vid>/restore — overwrites the version's
// own document (home's data.html, or data.pages[slug].html for a site-page
// snapshot) with the snapshot. Snapshots the pre-restore state as a new
// version first, so the restore is itself undoable.
//
// Returns the restored HTML + the page scope it landed on so the client can
// refresh the right document without a round-trip through GET /api/projects.
export const POST = paraLaApp(conAutorDeLaPeticion((req: Request, _ctx: { params: Promise<{ id: string; vid: string }> }) => usuarioDeLaPeticion(req), async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; vid: string }> },
): Promise<Response> {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return json({ error: "unauthorized" }, 401);

  const { id, vid } = await ctx.params;
  const acceso = await exigirAcceso(id, userId, "editar");
  if (acceso instanceof Response) return acceso;
  const duenoId = acceso.duenoId;
  if (!id || !vid) return json({ error: "missing id" }, 400);

  const result = await restoreVersion({
    projectId: id,
    versionId: vid,
    userId: duenoId,
  });
  if (!result) return json({ error: "not found" }, 404);

  return json(result, 200);
}));

export const OPTIONS = respuestaPrevia;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
