import { z } from "zod";
import { auth } from "@/auth";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { exigirAcceso } from "@/lib/projects/acceso";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { localTeamEnabled } from "@/lib/agent/local-team/enabled";
import { proyectoCompartido } from "@/lib/projects/chat-equipo";
import { artifactsEnabled } from "@/lib/artifacts/enabled";
import { themesEnabled } from "@/lib/themes/enabled";
import { stopProject } from "@/lib/agent/subagents/registry";
import { SpaceHasAgentsError } from "@/lib/space/errors";
import {
  deleteProject,
  getProject,
  renameProject,
  setProjectLogoUrl,
  setProjectStatus,
  setProjectUserBrief,
  dismissDegradations,
  USER_BRIEF_MAX,
} from "@/lib/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/projects/[id] — load one full project (404 when you can't open it:
// the owner and its members can, lib/projects/acceso.ts). `rol` says which, and
// `artifacts` whether this server has Len 3.0's deliverables on (the bell), and `themes` whether its workspace
// themes are (OPENLEN_THEMES=0: a theme project gets no «Instalar», as a plugin turned off has no commands).
export const GET = paraLaApp(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  const acceso = await exigirAcceso(id, userId, "ver");
  if (acceso instanceof Response) return acceso;
  const project = await getProject(id, acceso.duenoId);
  if (!project) return json({ error: "not_found" }, 404);
  // Len's team works on the owner's own computer, and what it finds is read by everybody in the project.
  const localTeam = acceso.rol === "dueno" && localTeamEnabled(userId, process.env);
  const team = localTeam ? { localTeam, shared: await proyectoCompartido(id) } : {};
  return json({ project: { ...project, ...team, rol: acceso.rol, artifacts: artifactsEnabled(), themes: themesEnabled() } }, 200);
});

// PATCH /api/projects/[id] — accepts title, status, and/or userBrief. Apply
// only the fields present in the body so the client doesn't have to send all.
const PatchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  // userBrief is the persistent AI context the user writes in the Brief
  // sidebar tab. Empty string clears it (stored as NULL).
  userBrief: z.string().max(USER_BRIEF_MAX).optional(),
  // logoUrl is the project's favicon / brand mark. Null clears it; a string
  // sets it. Validated as http(s) URL or data: URI so the inspector can't
  // smuggle in javascript: or file: schemes that the published HTML would
  // happily honor.
  logoUrl: z
    .union([
      z.string().refine(
        (s) => /^(?:https?:|data:image\/)/i.test(s),
        { message: "logoUrl must be an http(s) URL or data:image/… URI" },
      ),
      z.null(),
    ])
    .optional(),
  // Ingestion-degradation notice: the user closed it. Only `true` — there is
  // no un-dismiss, and the record itself is never deleted by this.
  degradationsDismissed: z.literal(true).optional(),
}).refine(
  (v) =>
    v.title !== undefined ||
    v.status !== undefined ||
    v.userBrief !== undefined ||
    v.logoUrl !== undefined ||
    v.degradationsDismissed !== undefined,
  {
    message:
      "Provide at least one of: title, status, userBrief, logoUrl, degradationsDismissed",
  },
);

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  // Un editor cambia el título, el brief y el logo; archivar (el estado) es del dueño.
  const acceso = await exigirAcceso(id, session.user.id, "editar");
  if (acceso instanceof Response) return acceso;
  const duenoId = acceso.duenoId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, 400);
  }

  // Antes de tocar nada: si no, el título se cambiaría y el estado no.
  if (parsed.data.status !== undefined && acceso.rol !== "dueno") return json({ error: "solo_dueno" }, 403);

  let touched = false;
  if (parsed.data.title !== undefined) {
    const ok = await renameProject(id, duenoId, parsed.data.title);
    if (!ok) return json({ error: "not_found" }, 404);
    touched = true;
  }
  if (parsed.data.status !== undefined) {
    const ok = await setProjectStatus(id, duenoId, parsed.data.status);
    if (!ok) return json({ error: "not_found" }, 404);
    touched = true;
  }
  if (parsed.data.userBrief !== undefined) {
    const ok = await setProjectUserBrief(
      id,
      duenoId,
      parsed.data.userBrief,
    );
    if (!ok) return json({ error: "not_found" }, 404);
    touched = true;
  }
  if (parsed.data.logoUrl !== undefined) {
    const ok = await setProjectLogoUrl(
      id,
      duenoId,
      parsed.data.logoUrl,
    );
    if (!ok) return json({ error: "not_found" }, 404);
    touched = true;
  }
  if (parsed.data.degradationsDismissed !== undefined) {
    const ok = await dismissDegradations(id, duenoId);
    if (!ok) return json({ error: "not_found" }, 404);
    touched = true;
  }
  if (!touched) return json({ error: "no_op" }, 400);
  return json({ ok: true }, 200);
}

// DELETE /api/projects/[id]
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  let ok: boolean;
  try {
    ok = await deleteProject(id, session.user.id);
  } catch (err) {
    // The person's space while an agent lives in it (spec local 2026-11-19-agentes-para-todos, §6.2).
    if (err instanceof SpaceHasAgentsError) return json({ error: "space_has_agents" }, 409);
    throw err;
  }
  if (!ok) return json({ error: "not_found" }, 404);
  // Its subagents stop with it (after the owner check: a stranger stops nothing).
  stopProject(id);
  return json({ ok: true }, 200);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const OPTIONS = respuestaPrevia;
