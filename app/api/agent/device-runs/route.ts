// The tasks Len gave to this computer that wait for its window (spec local 2026-12-22-equipo-de-len-desktop-design, §4):
// to be taken, or for the person's yes. AUTHORIZATION: the person who asked Len, on the computer they asked from.

import { isDeviceId } from "@/lib/agent/local-team/enabled";
import { json, personWithTeam } from "@/lib/agent/local-team/requests";
import { pendingFor } from "@/lib/agent/local-team/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const personId = personWithTeam(await usuarioDeLaPeticion(req));
  if (personId instanceof Response) return personId;
  const deviceId = new URL(req.url).searchParams.get("device");
  if (!isDeviceId(deviceId)) return json({ error: "bad_request" }, 400);
  return json({ runs: await pendingFor(personId, deviceId) });
});

export const OPTIONS = respuestaPrevia;
