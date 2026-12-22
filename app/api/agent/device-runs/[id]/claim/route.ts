// This computer takes the task: only the first one to ask gets it, with what its agent reads.
// AUTHORIZATION: the person who asked Len, on the computer they asked from (lib/agent/local-team/store.ts).

import { bodyOf, ClaimBody, json, personWithTeam } from "@/lib/agent/local-team/requests";
import { claimRun } from "@/lib/agent/local-team/store";
import { taskText } from "@/lib/agent/local-team/types";
import { runById } from "@/lib/agent/subagents/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = paraLaApp(async (req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> => {
  const personId = personWithTeam(await usuarioDeLaPeticion(req));
  if (personId instanceof Response) return personId;
  const body = await bodyOf(req, ClaimBody);
  if (body instanceof Response) return body;
  const { id } = await params;
  const run = (await claimRun(id, personId, body.deviceId, body.again)) ? await runById(id) : null;
  return run ? json({ prompt: taskText(run.prompt) }) : json({ error: "not_available" }, 409);
});

export const OPTIONS = respuestaPrevia;
