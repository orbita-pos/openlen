// The person lets start a task Len wrote after reading strangers' words.
// AUTHORIZATION: the person who asked Len, on the computer they asked from (lib/agent/local-team/store.ts).

import { bodyOf, DeviceBody, json, personWithTeam } from "@/lib/agent/local-team/requests";
import { allowRun } from "@/lib/agent/local-team/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = paraLaApp(async (req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> => {
  const personId = personWithTeam(await usuarioDeLaPeticion(req));
  if (personId instanceof Response) return personId;
  const body = await bodyOf(req, DeviceBody);
  if (body instanceof Response) return body;
  return (await allowRun((await params).id, personId, body.deviceId)) ? json({ allowed: true }) : json({ error: "not_available" }, 409);
});

export const OPTIONS = respuestaPrevia;
