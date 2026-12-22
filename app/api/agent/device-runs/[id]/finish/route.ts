// How the task ended. Said twice, it is kept once: the second answer is «kept: false», and Len hears once.
// AUTHORIZATION: the person who asked Len, on the computer they asked from (lib/agent/local-team/store.ts).

import { deliver } from "@/lib/agent/local-team/deliver";
import { bodyOf, FinishBody, json, personWithTeam } from "@/lib/agent/local-team/requests";
import { finishRun } from "@/lib/agent/local-team/store";
import { runById } from "@/lib/agent/subagents/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = paraLaApp(async (req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> => {
  const personId = personWithTeam(await usuarioDeLaPeticion(req));
  if (personId instanceof Response) return personId;
  const body = await bodyOf(req, FinishBody);
  if (body instanceof Response) return body;
  const { id } = await params;
  const { deviceId, status, text, diagnostic, steps, files, refused, fetched } = body;
  const run = await finishRun(id, personId, deviceId, { status, text, diagnostic, steps, outcome: { files, refused, fetched } });
  if (run) deliver(run);
  else {
    const kept = await runById(id);
    if (kept?.personId !== personId || kept.deviceId !== deviceId) return json({ error: "not_found" }, 404);
  }
  return json({ kept: run !== null });
});

export const OPTIONS = respuestaPrevia;
