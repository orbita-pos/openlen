// The task goes on: what it has done so far. The answer says whether to stop; 410, that nobody waits for it.
// AUTHORIZATION: the person who asked Len, on the computer they asked from (lib/agent/local-team/store.ts).

import { BeatBody, bodyOf, json, personWithTeam } from "@/lib/agent/local-team/requests";
import { beat } from "@/lib/agent/local-team/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = paraLaApp(async (req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> => {
  const personId = personWithTeam(await usuarioDeLaPeticion(req));
  if (personId instanceof Response) return personId;
  const body = await bodyOf(req, BeatBody);
  if (body instanceof Response) return body;
  const answer = await beat((await params).id, personId, body.deviceId, body.steps);
  return answer === "gone" ? json({ error: "gone" }, 410) : json({ stop: answer === "stop" });
});

export const OPTIONS = respuestaPrevia;
