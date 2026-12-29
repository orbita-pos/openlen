/**
 * POST /api/agent/local/web `{ tool, args, turn }` — `web_search` and `web_fetch` for the Len that works in a folder of the
 * person's computer: the web's own, with their limits and their charge (spec local 2026-12-26-len-en-local-design, §4).
 * And what they have in OpenLen: `skills` and `connectors` list it, `mcp__<service>__<tool>` asks a connector.
 */
import { z } from "zod";
import { callConnector, connectorNames } from "@/lib/agent/local/connectors";
import { EXTRA_NAME, LOCAL_LISTS, LOCAL_WEB_TOOLS } from "@/lib/agent/local/contract";
import { localLenEnabled } from "@/lib/agent/local/enabled";
import { skillsEnabled } from "@/lib/agent/skills/enabled";
import { listSkills } from "@/lib/agent/skills/store";
import { realDeps, type AgentSession } from "@/lib/agent/tools";
import { toolWebFetch, toolWebSearch } from "@/lib/agent/web/herramientas";
import { chargeCredits, getCreditState } from "@/lib/credits";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ tool: z.union([z.enum(LOCAL_WEB_TOOLS), z.enum(LOCAL_LISTS), z.string().regex(EXTRA_NAME)]), turn: z.string().regex(/^[\w-]{8,80}$/), args: z.record(z.string(), z.unknown()) });
const say = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

type Counted = Pick<AgentSession, "projectId" | "userId" | "consultasWebEsteTurno" | "paginasWebEsteTurno">;
/** What each turn has looked for, for its limits. */
const turns = new Map<string, { session: Counted; at: number }>();
/** And each person, whatever turns they say: a page read costs them nothing. */
const people = new Map<string, number[]>();
const HOUR = 3_600_000;
const PAGES_AN_HOUR = 120;

export const POST = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return say(401, { error: "unauthorized", code: "unauthorized" });
  if (!localLenEnabled(userId)) return say(404, { error: "off", code: "off" });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return say(400, { error: "invalid", code: "invalid" });
  const { tool, turn, args } = parsed.data;
  if (tool === "skills") {
    const all = skillsEnabled() ? await listSkills("personal", userId).catch(() => []) : [];
    return say(200, { response: { ok: true, skills: all.map(({ name, text }) => ({ name, text })) } });
  }
  if (tool === "connectors") return say(200, { response: { ok: true, names: await connectorNames(userId).catch(() => []) } });
  if (tool !== "web_search" && tool !== "web_fetch") return say(200, await callConnector(userId, tool, args, req.signal));
  if ((await getCreditState(userId)).balance < 1) return say(402, { error: "no_credits", code: "no_credits" });

  const now = Date.now();
  for (const [key, t] of turns) if (now - t.at > HOUR) turns.delete(key);
  const recent = (people.get(userId) ?? []).filter((at) => now - at < HOUR);
  if (recent.length >= PAGES_AN_HOUR) return say(429, { error: "busy", code: "busy" });
  people.set(userId, [...recent, now]);
  const key = `${userId}\n${turn}`;
  const mine = turns.get(key) ?? { session: { projectId: "", userId }, at: now };
  turns.set(key, mine);

  const deps = realDeps((payer, centicredits, use) =>
    chargeCredits(payer, centicredits, { surface: "agent_tool", outcome: "ok", listCenticredits: centicredits, uses: [use] }),
  );
  const run = tool === "web_search" ? toolWebSearch : toolWebFetch;
  const { response, sources } = await run(mine.session as AgentSession, deps, args);
  return say(200, { response, ...(sources ? { sources } : {}) });
});

export const OPTIONS = respuestaPrevia;
