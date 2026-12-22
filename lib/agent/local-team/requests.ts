// What the window of the person's computer may say of its tasks (app/api/agent/device-runs), and who is saying it. A task
// is only that person's on that computer: anyone else is answered as if it didn't exist.
import "server-only";

import { z } from "zod";

import { isDeviceId, localTeamEnabled } from "./enabled";

/** The whole of a request: more is refused before it is read. */
const BODY_MAX = 1_000_000;

/** What Postgres can keep: no NUL, no half of an emoji cut in two. */
const kept = (s: string) => Buffer.from(s.replaceAll("\0", ""), "utf8").toString("utf8");

const Device = z.object({ deviceId: z.string().refine(isDeviceId) });
const Steps = z
  .array(z.object({ status: z.enum(["running", "done", "error"]), summary: z.string().max(500).transform(kept) }))
  .max(200)
  .transform((steps) => steps.map((s) => ({ tool: "device_step" as const, ...s })));
const Names = z.array(z.string().max(1_000).transform(kept)).max(200);

export const DeviceBody = Device;
export const ClaimBody = Device.extend({ again: z.boolean().default(false) });
export const BeatBody = Device.extend({ steps: Steps });
export const FinishBody = Device.extend({
  status: z.enum(["completed", "aborted", "error"]),
  text: z.string().transform(kept),
  diagnostic: z.string().max(2_000).transform(kept).nullable(),
  steps: Steps,
  files: Names,
  refused: Names,
  fetched: z.boolean(),
});

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** The person of the request, or the answer that refuses it. */
export function personWithTeam(personId: string | null): string | Response {
  if (!personId) return json({ error: "no_autenticado" }, 401);
  return localTeamEnabled(personId, process.env) ? personId : json({ error: "not_found" }, 404);
}

export async function bodyOf<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.output<T> | Response> {
  if (Number(req.headers.get("content-length") ?? 0) > BODY_MAX) return json({ error: "too_large" }, 413);
  const text = await req.text();
  if (text.length > BODY_MAX) return json({ error: "too_large" }, 413);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data as z.output<T>;
  const tooBig = parsed.error.issues.some((i) => i.code === "too_big");
  return json({ error: tooBig ? "too_large" : "bad_request" }, tooBig ? 413 : 400);
}
