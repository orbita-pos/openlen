/**
 * LEN IN A FOLDER OF THE PERSON'S COMPUTER (spec local 2026-12-26-len-en-local-design, §4): one call to the model. Len
 * Desktop runs the loop and the tools; this knows nothing of the folder and asks for nothing. The prompt and the tools are
 * written here, so it isn't a model for hire.
 *
 *   GET            what there is: modes, credits.
 *   POST LocalCall the answer, a JSON per line (`LocalLine`). The same id again within two minutes is the same answer.
 *   DELETE ?id=    the person stopped it.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Message } from "@/lib/ai-gateway";
import { AGENT_MODES, DYNAMIS_MAX_OUTPUT_TOKENS, dynamisAvailable, odysseyUserAllowed, type AgentMode } from "@/lib/agent/dynamis";
import { capacidadDeEsfuerzo, caparEsfuerzo, NIVELES, resolverEsfuerzo } from "@/lib/agent/esfuerzo";
import { operatorEffort } from "@/lib/agent/esfuerzo-efectivo";
import { getEsfuerzoGuardado } from "@/lib/agent/esfuerzo-guardado";
import { resolveCompaction } from "@/lib/agent/compaction/policy";
import { MINI_COMPACTION_POLICY, miniAvailable } from "@/lib/agent/len-mini";
import { localCalls } from "@/lib/agent/local/calls";
import {
  EXTRA_NAME,
  LOCAL_CONTRACT,
  MAX_CALL_BYTES,
  MAX_CONNECTOR_TOOLS,
  MAX_EXTRAS,
  MAX_EXTRAS_CHARS,
  MAX_INSTRUCTIONS_CHARS,
  MAX_SKILLS_CHARS,
  type LocalCall,
  type LocalOffer,
  type LocalRefusal,
} from "@/lib/agent/local/contract";
import { declaredConnectors } from "@/lib/agent/local/connectors";
import { localLenEnabled } from "@/lib/agent/local/enabled";
import { runLocalStep } from "@/lib/agent/local/step";
import { getUserMemoryBounded } from "@/lib/agent/user-memory";
import { getCreditState } from "@/lib/credits";
import { getUserPlan } from "@/lib/limits";
import { modelIdForRole } from "@/lib/generation/model-policy";
import { accountMark } from "@/lib/movil/account-mark";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NAMES: Readonly<Record<AgentMode, string>> = { len: "Len", mini: "Len Spark", dynamis: "Len Odyssey" };
const POLICY = resolveCompaction({ windowTokens: 1_048_576, maxOutputTokens: DYNAMIS_MAX_OUTPUT_TOKENS });

const line = z.string().max(4_000);
const args = z.record(z.string(), z.unknown());
const MessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  functionCalls: z.array(z.object({ id: z.string().optional(), name: z.string(), args }).passthrough()).optional(),
  functionResponses: z.array(z.object({ id: z.string().optional(), name: z.string(), response: args }).passthrough()).optional(),
  images: z.array(z.object({ mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]), dataBase64: z.string() })).max(40).optional(),
  reasoning: z.string().optional(),
});
const CallSchema = z.object({
  v: z.number(),
  id: z.string().regex(/^[\w-]{8,80}$/),
  chat: z.string().regex(/^[\w-]{1,80}$/),
  mode: z.enum(AGENT_MODES),
  kind: z.enum(["step", "close"]),
  plan: z.boolean(),
  shell: z.enum(["bash", "powershell"]),
  place: z.object({ cwd: line, platform: line, instructions: z.string().max(MAX_INSTRUCTIONS_CHARS).nullable(), skills: z.string().max(MAX_SKILLS_CHARS).nullish() }),
  extras: z
    .array(z.object({ name: z.string().regex(EXTRA_NAME), description: z.string(), parameters: args }))
    .max(MAX_EXTRAS)
    .refine((all) => JSON.stringify(all).length <= MAX_EXTRAS_CHARS),
  messages: z.array(MessageSchema).min(1),
  unlock: z.literal("high").optional(),
  effort: z.enum(NIVELES).optional(),
  connectors: z.array(z.string().regex(EXTRA_NAME)).max(MAX_CONNECTOR_TOOLS).optional(),
});

const STATUS: Readonly<Record<LocalRefusal, number>> = {
  unauthorized: 401, off: 404, update_app: 426, too_big: 413, invalid: 400, no_credits: 402, plan: 403, busy: 429, id_reused: 409,
};
const HEADERS = { "cache-control": "no-store" };
const refuse = (code: LocalRefusal): Response => Response.json({ error: code, code }, { status: STATUS[code], headers: HEADERS });

const who = async (req: Request): Promise<{ userId: string } | Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return refuse("unauthorized");
  return process.env.OPENLEN_AGENT === "0" || !localLenEnabled(userId) ? refuse("off") : { userId };
};

/** The body, or null when it is more than it may be: what is said of its length isn't believed. */
async function read(req: Request): Promise<string | null> {
  const said = Number(req.headers.get("content-length") ?? 0);
  if (said > MAX_CALL_BYTES) return null;
  const reader = req.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString("utf8");
    size += value.byteLength;
    if (size > MAX_CALL_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
}

async function offered(userId: string): Promise<AgentMode[]> {
  const plan = await getUserPlan(userId).catch(() => null);
  return [
    "len" as const,
    ...(miniAvailable({ userId }) ? ["mini" as const] : []),
    ...(dynamisAvailable() && odysseyUserAllowed({ plan, userId }) ? ["dynamis" as const] : []),
  ];
}

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const me = await who(req);
  if (me instanceof Response) return me;
  const [modes, credits, saved] = await Promise.all([offered(me.userId), getCreditState(me.userId), getEsfuerzoGuardado(me.userId).catch(() => null)]);
  const can = capacidadDeEsfuerzo(modelIdForRole("agent"));
  // The other two have theirs fixed, and the operator's is over everybody's.
  const efforts = operatorEffort(process.env.OPENLEN_AGENT_EFFORT) === null ? can.niveles : [];
  const offer: LocalOffer = {
    v: LOCAL_CONTRACT,
    who: accountMark(me.userId),
    modes: modes.map((id) => ({ id, name: NAMES[id], compaction: id === "mini" ? MINI_COMPACTION_POLICY : POLICY, efforts: id === "len" ? efforts : [] })),
    effort: resolverEsfuerzo(caparEsfuerzo(saved ?? "auto", can)),
    balance: credits.balance,
    allotment: credits.allotment,
  };
  return Response.json(offer, { headers: HEADERS });
});

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  const me = await who(req);
  if (me instanceof Response) return me;
  const { userId } = me;
  const text = await read(req);
  if (text === null) return refuse("too_big");
  let given: unknown = null;
  try {
    given = JSON.parse(text);
  } catch {
    return refuse("invalid");
  }
  // Before the rest: another version may have another shape.
  if ((given as { v?: unknown } | null)?.v !== LOCAL_CONTRACT) return refuse("update_app");
  const parsed = CallSchema.safeParse(given);
  if (!parsed.success) return refuse("invalid");
  const call = { ...parsed.data, messages: parsed.data.messages as Message[] } satisfies LocalCall;

  const calls = localCalls();
  const digest = createHash("sha256").update(text).digest("hex");
  const follow = () =>
    new Response(calls.follow(userId, call.id), {
      headers: { ...HEADERS, "content-type": "application/x-ndjson; charset=utf-8", "x-accel-buffering": "no" },
    });
  const known = calls.known(userId, call.id);
  if (known !== null) return known === digest ? follow() : refuse("id_reused");

  const [modes, credits, personal, effort, connectors] = await Promise.all([
    offered(userId),
    getCreditState(userId),
    getUserMemoryBounded(userId).catch(() => null),
    getEsfuerzoGuardado(userId).catch(() => null),
    declaredConnectors(userId, call.connectors).catch(() => null),
  ]);
  if (!modes.includes(call.mode)) return refuse("plan");
  if (credits.balance < 1) return refuse("no_credits");
  // Asked for twice at the same time.
  if (calls.known(userId, call.id) !== null) return calls.known(userId, call.id) === digest ? follow() : refuse("id_reused");
  const began = calls.start(userId, call.id, digest, (say, signal) => runLocalStep({ userId, call, personal, effort, connectors }, say, signal));
  return began ? follow() : refuse("busy");
});

export const DELETE = paraLaApp(async (req: Request): Promise<Response> => {
  const me = await who(req);
  if (me instanceof Response) return me;
  localCalls().stop(me.userId, new URL(req.url).searchParams.get("id") ?? "");
  return new Response(null, { status: 204, headers: HEADERS });
});

export const OPTIONS = respuestaPrevia;
