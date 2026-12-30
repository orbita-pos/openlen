// @vitest-environment node
//
// A business's number, from connecting it to answering its customers, through the route the intermediary calls and against
// real Postgres (PGlite) with the tables of `npm run whatsapp:migrate`. The intermediary and the model are made up.
import { createHmac } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VisitorTurnInput, VisitorTurnResult } from "@/lib/assistants/visitor/turn";
import * as schema from "@/lib/db/schema";
import { CREATE_ASSISTANTS } from "@/scripts/assistants-migrate-sql";
import { CREATE_WHATSAPP } from "@/scripts/whatsapp-migrate-sql";

const m = vi.hoisted(() => ({
  db: null as unknown,
  plan: "pro",
  allowed: true,
  think: null as unknown as (i: { message: string; signal?: AbortSignal }) => Promise<unknown>,
  turns: [] as unknown[],
  told: [] as { key: string; event: Record<string, unknown> }[],
}));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return {
    schema: s,
    get db() {
      return m.db;
    },
  };
});
vi.mock("@/lib/limits", () => ({ getUserPlan: async () => m.plan, checkAndConsume: async () => ({ ok: m.allowed }) }));
vi.mock("@/lib/notifications/dispatch", () => ({ scheduleNotification: async (event: Record<string, unknown>, key: string) => void m.told.push({ event, key }) }));
vi.mock("@/lib/assistants/visitor/turn", async (real) => {
  const { kept } = await real<typeof import("@/lib/assistants/visitor/turn")>();
  const { saveVisit } = await import("@/lib/assistants/visitor/store");
  return {
    kept,
    runVisitorTurn: async (i: VisitorTurnInput): Promise<VisitorTurnResult> => {
      m.turns.push(i);
      const r = (await m.think(i)) as VisitorTurnResult;
      const at = new Date();
      const line = (role: "visitor" | "assistant", text: string) => ({ role, text, at: at.toISOString() });
      if (r.kind === "reply")
        await saveVisit({ assistantId: i.assistant.id, projectId: i.projectId, visitorId: i.visitorId, transcript: [], newLines: [line("visitor", i.message), line("assistant", r.text)], centicredits: 3, handedOff: r.intent === "handoff", at });
      return r;
    },
  };
});

Object.assign(process.env, {
  AUTH_SECRET: "a-secret-only-for-this-test-0123456789",
  NEXT_PUBLIC_SITE_URL: "https://openlen.test",
  PUBLISH_BASE_HOST: "pages.test",
  NEXT_PUBLIC_PUBLISH_BASE_HOST: "pages.test",
  KAPSO_API_KEY: "the-key",
  OPENLEN_WHATSAPP: "1",
});

const { disconnectWhatsapp, finishConnecting, startConnecting, whatsappView } = await import("./connect");
const { giveBack, ownerReplies, whatsappChats } = await import("./owner");
const { resumeWhatsapp } = await import("./run");
const { numberOfAssistant } = await import("./store");
const { visitsOf } = await import("@/lib/assistants/visitor/store");
const { assistantById } = await import("@/lib/assistants/store");
const { POST } = await import("@/app/api/whatsapp/[key]/route");

let pg: PGlite;
/** What was asked of the intermediary. */
let asked: { method: string; path: string; body: Record<string, any> }[];
/** Answers instead of the usual ones, by «METHOD path». */
let answers: Record<string, () => Response>;
let hook: { url: string; secret_key: string };

const NUMBERS = "GET /platform/v1/whatsapp/phone_numbers";
const SEND = "POST /meta/whatsapp/v24.0/num1/messages";
const reply = (text: string, intent = "answer") => ({ kind: "reply", text, intent, visuals: [] });
const sent = () => asked.filter((a) => a.path.endsWith("/messages") && a.body.type === "text").map((a) => a.body.text.body as string);
const seconds = (ago = 0) => String(Math.floor(Date.now() / 1000) - ago);
let n = 0;
const message = (over: Record<string, unknown> = {}, talk: Record<string, unknown> = {}) => ({
  message: { id: `wamid.${++n}`, timestamp: seconds(), type: "text", from: "5215550001111", text: { body: "hola" }, kapso: { direction: "inbound", origin: "cloud_api" }, ...over },
  conversation: { id: "c", contact_name: "Ana", phone_number: "5215550001111", ...talk },
  phone_number_id: "num1",
});
const says = (text: string, over: Record<string, unknown> = {}) => message({ text: { body: text }, ...over });

async function calls(event: string, body: unknown, signature?: string): Promise<number> {
  const raw = JSON.stringify(body);
  const headers = { "x-webhook-event": event, "x-webhook-signature": signature ?? createHmac("sha256", hook.secret_key).update(raw).digest("hex") };
  return (await POST(new Request(hook.url, { method: "POST", body: raw, headers }), { params: Promise.resolve({ key: hook.url.split("/").pop()! }) })).status;
}
const received = (...data: unknown[]) => calls("whatsapp.message.received", data.length === 1 ? data[0] : { type: "whatsapp.message.received", batch: true, data });

const open = async () => (await pg.query<{ n: number }>(`select count(*)::int n from "assistantWhatsappMessages" where "doneAt" is null`)).rows[0]!.n;
const settled = () => vi.waitFor(async () => expect(await open()).toBe(0), { timeout: 5_000, interval: 15 });
const told = (times: number) => vi.waitFor(() => expect(m.told).toHaveLength(times));
const lines = async () => (await visitsOf("a1", 5)).map((v) => v.lines.map((l) => `${l.by ?? l.role}: ${l.text}`));
const start = async () => startConnecting((await assistantById("a1"))!, "es");

async function connected() {
  await start();
  expect(await finishConnecting("a1")).toEqual({ view: { number: "+52 1 555 999" } });
  asked = [];
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.query(`create table "users" ("id" text primary key)`);
  await pg.query(`create table "projects" ("id" text primary key, "userId" text, "title" text, "subdomain" text, "data" jsonb not null default '{}')`);
  await pg.query(`create table "projectChatMessages" ("id" text primary key, "projectId" text not null references "projects"("id") on delete cascade, "conversation" text)`);
  await pg.query(`insert into "users" values ('u1')`);
  await pg.query(`insert into "projects" ("id","userId","title","subdomain") values ('p1','u1','Pastelería Canela','canela')`);
  for (const statement of [...CREATE_ASSISTANTS, ...CREATE_WHATSAPP]) await pg.query(statement);
  for (const id of ["a1", "a2"]) await pg.query(`insert into "assistants" ("id","personId","name","slug","shape","color","tone","homeProjectId") values ($1,'u1','Lucía',$1,'drop','#fff','friendly','p1')`, [id]);
  await pg.query(`insert into "assistantProjects" ("assistantId","projectId","knowledge") values ('a1','p1','Abrimos de 9 a 19.')`);
  m.db = drizzle(pg, { schema });
  Object.assign(m, { plan: "pro", allowed: true, turns: [], told: [], think: async (i: { message: string }) => reply(`re: ${i.message}`) });
  asked = [];
  answers = {
    "GET /platform/v1/customers": () => Response.json({ data: [] }),
    "POST /platform/v1/customers": () => Response.json({ data: { id: "cus1" } }),
    "POST /platform/v1/customers/cus1/setup_links": () => Response.json({ data: { url: "https://setup.kapso.ai/s/abc" } }),
    [NUMBERS]: () => Response.json({ data: [{ phone_number_id: "num1", display_phone_number: "+52 1 555 999" }] }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    expect(u.origin).toBe("https://api.kapso.ai");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("the-key");
    const body = init.body ? JSON.parse(String(init.body)) : {};
    asked.push({ method: init.method!, path: u.pathname, body });
    if (u.pathname.endsWith("/webhooks")) hook = body.whatsapp_webhook;
    return answers[`${init.method} ${u.pathname}`]?.() ?? Response.json({});
  });
  // The long waits (the rest of what they write, the next try) are short here.
  const later = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (f: () => void, ms?: number) => later(f, (ms ?? 0) >= 2_000 && (ms ?? 0) <= 10_000 && ms !== 5_000 ? 30 : ms));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await pg.close();
});

describe("connecting", () => {
  it("sends the person to the connection page, for a number they keep on their phone and pay Meta for themself", async () => {
    expect(await start()).toEqual({ url: "https://setup.kapso.ai/s/abc" });
    expect(asked.find((a) => a.path.endsWith("/setup_links"))!.body.setup_link).toMatchObject({
      allowed_connection_types: ["coexistence"],
      meta_billing_mode: "customer_managed",
      language: "es",
      success_redirect_url: "https://openlen.test/es/assistant/a1",
    });
    expect(await whatsappView("a1")).toEqual({ number: null });
  });

  it("coming back, it asks the intermediary, and listens with a secret nobody can read in the base", async () => {
    await start();
    const usual = answers[NUMBERS]!;
    answers[NUMBERS] = () => Response.json({ data: [] });
    expect(await finishConnecting("a1")).toEqual({ view: { number: null } });
    answers[NUMBERS] = usual;
    expect(await finishConnecting("a1")).toEqual({ view: { number: "+52 1 555 999" } });
    const row = (await numberOfAssistant("a1"))!;
    expect(hook.url).toBe(`https://openlen.test/api/whatsapp/${row.hookKey}`);
    expect(JSON.stringify(row)).not.toContain(hook.secret_key);
  });

  it("begun twice, it is one customer and one address", async () => {
    await start();
    const first = await numberOfAssistant("a1");
    await start();
    expect(await numberOfAssistant("a1")).toEqual(first);
    expect(asked.filter((a) => a.method === "POST" && a.path === "/platform/v1/customers")).toHaveLength(1);
  });

  it("not on the free plan, nor without a published page, nor with the intermediary down; and it leaves nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.plan = "free";
    expect(await start()).toEqual({ error: "plan_required" });
    m.plan = "pro";
    await pg.query(`update "assistantProjects" set "knowledge" = null`);
    expect(await start()).toEqual({ error: "not_published" });
    expect(asked).toEqual([]);
    await pg.query(`update "assistantProjects" set "knowledge" = 'x'`);
    answers["POST /platform/v1/customers"] = () => new Response("no", { status: 500 });
    expect(await start()).toEqual({ error: "whatsapp_down" });
    expect(await numberOfAssistant("a1")).toBeNull();
  });

  it("a connection page that isn't theirs is never opened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answers["POST /platform/v1/customers/cus1/setup_links"] = () => Response.json({ data: { url: "https://kapso.ai.evil.test/s" } });
    expect(await start()).toEqual({ error: "whatsapp_down" });
  });

  it("a number another assistant answers is refused", async () => {
    await connected();
    await pg.query(`insert into "assistantWhatsapp" ("assistantId","customerId","hookKey","hookSecret","locale") select 'a2','cus2','k2',"hookSecret",'es' from "assistantWhatsapp"`);
    expect(await finishConnecting("a2")).toEqual({ error: "number_taken" });
  });

  it("disconnecting frees it at the intermediary, and what still arrives is nobody's", async () => {
    await connected();
    await disconnectWhatsapp("a1");
    expect(asked.map((a) => `${a.method} ${a.path}`)).toEqual(["DELETE /platform/v1/whatsapp/phone_numbers/num1", "DELETE /platform/v1/customers/cus1"]);
    expect(await received(says("hola"))).toBe(200);
    expect(m.turns).toEqual([]);
  });
});

describe("a customer writes", () => {
  beforeEach(connected);

  it("gets one answer to everything they wrote in a row, with the business's own words to go by", async () => {
    await received(says("hola"));
    await received(says("¿a qué hora abren?"));
    await settled();
    expect(sent()).toEqual(["re: hola ¿a qué hora abren?"]);
    expect(m.turns).toHaveLength(1);
    expect(m.turns[0]).toMatchObject({ knowledge: "Abrimos de 9 a 19.", businessName: "Pastelería Canela", projectId: "p1", handoffAvailable: false, whatsapp: { site: "https://canela.pages.test" } });
    expect(asked.find((a) => a.body.type === "text")!.body.to).toBe("5215550001111");
    expect(m.told).toEqual([]);
  });

  it("the same message twice, or one with a false signature, changes nothing", async () => {
    const one = says("hola");
    await received(one, one);
    await received(one);
    expect(await calls("whatsapp.message.received", says("otra"), "00")).toBe(401);
    await settled();
    expect(sent()).toEqual(["re: hola"]);
  });

  it("two customers never share a chat, and one who hides their phone is answered by their id", async () => {
    await received(says("soy Ana"), message({ from: undefined, from_user_id: "MX.77", text: { body: "soy otro" } }, { phone_number: undefined, contact_name: "Beto" }));
    await settled();
    expect(new Set(m.turns.map((t) => (t as VisitorTurnInput).visitorId)).size).toBe(2);
    const other = asked.find((a) => a.body.text?.body === "re: soy otro")!.body;
    expect(other.recipient).toBe("MX.77");
    expect(other.to).toBeUndefined();
  });

  it("the same person is one chat when WhatsApp names them by phone and then by both", async () => {
    await received(says("uno"));
    await settled();
    await received(says("dos", { from_user_id: "MX.1" }));
    await settled();
    expect(new Set(m.turns.map((t) => (t as VisitorTurnInput).visitorId)).size).toBe(1);
  });

  it("what was written before connecting, what came with the history, and what isn't a message are left alone", async () => {
    await received(says("viejo", { timestamp: seconds(7200) }), says("copia", { kapso: { origin: "history_sync" } }), says("x", { type: "reaction" }));
    await calls("whatsapp.message.sent", message({ to: "5215550001111", kapso: { origin: "cloud_api", direction: "outbound" } }));
    expect(await open()).toBe(0);
    expect(m.turns).toEqual([]);
  });

  it("asking for a person tells the owner, once a day for each chat", async () => {
    m.think = async () => reply("Ya le avisé.", "handoff");
    await received(says("quiero hablar con alguien"));
    await settled();
    await told(1);
    expect(m.told[0]!.event).toMatchObject({ recipientUserId: "u1", push: "Ana espera tu respuesta en WhatsApp." });
    expect(m.told[0]!.key).toMatch(/^assistant-whatsapp:.+:\d{4}-\d\d-\d\d$/);
  });

  it("asleep, over the limit or off the paid plan she says nothing, and the owner can read it", async () => {
    m.think = async () => ({ kind: "asleep", reason: "credits" });
    await received(says("uno"));
    await settled();
    m.think = async () => reply("no");
    m.allowed = false;
    await received(says("dos"));
    await settled();
    Object.assign(m, { allowed: true, plan: "free" });
    await received(says("tres"));
    await settled();
    expect(sent()).toEqual([]);
    expect(await lines()).toEqual([["visitor: uno", "visitor: dos", "visitor: tres"]]);
  });

  it("a turn that breaks, or an answer that can't go, is the owner's to answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.think = async () => {
      throw new Error("down");
    };
    await received(says("uno"));
    await settled();
    await told(1);
    m.think = async () => reply("hola");
    answers[SEND] = () => new Response("{}", { status: 400 });
    await received(says("dos"));
    await settled();
    await told(2);
  });
});

describe("the owner steps in", () => {
  beforeEach(connected);

  it("from their phone: the answer under way isn't sent, and she stays quiet there but hears it all", async () => {
    m.think = (i) => new Promise((_, no) => i.signal!.addEventListener("abort", () => no(new Error("stopped"))));
    await received(says("¿hacen pasteles de boda?"));
    await vi.waitFor(() => expect(m.turns).toHaveLength(1));
    await calls("whatsapp.message.sent", message({ text: { body: "Sí, te paso precios" }, from: "num1", to: "5215550001111", kapso: { direction: "outbound", origin: "business_app" } }));
    await settled();
    m.think = async () => reply("no debería");
    await received(says("gracias"));
    await settled();
    expect(sent()).toEqual([]);
    expect(await lines()).toEqual([["visitor: ¿hacen pasteles de boda?", "owner: Sí, te paso precios", "visitor: gracias"]]);
    const [visit] = await visitsOf("a1", 1);
    expect(visit!.messageCount).toBe(2);
    expect((visit!.transcript as { role: string }[]).map((t) => t.role)).toEqual(["user", "assistant", "user"]);
  });

  it("from OpenLen: it goes to the customer, she steps aside, and answers again when told to", async () => {
    await received(says("hola"));
    await settled();
    const [visit] = await visitsOf("a1", 1);
    const view = async () => (await whatsappChats("a1", [visit!.visitorId])).get(visit!.visitorId);
    expect(await view()).toEqual({ name: "Ana", phone: "+5215550001111", quiet: false, open: true });
    expect(await ownerReplies("a1", visit!.id, " Soy Jesús ")).toBe("sent");
    expect(sent()).toEqual(["re: hola", "Soy Jesús"]);
    expect((await view())!.quiet).toBe(true);
    expect(await giveBack("a1", visit!.id)).toBe(true);
    await received(says("¿precio?"));
    await settled();
    expect(sent().at(-1)).toBe("re: ¿precio?");
  });

  it("not to someone quiet for a day, nor in another assistant's chat; and a failed one isn't written as said", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await received(says("hola"));
    await settled();
    const [visit] = await visitsOf("a1", 1);
    expect(await ownerReplies("a2", visit!.id, "x")).toBe("not_found");
    expect(await ownerReplies("a1", visit!.id, "  ")).toBe("empty");
    answers[SEND] = () => new Response("{}", { status: 500 });
    expect(await ownerReplies("a1", visit!.id, "x")).toBe("whatsapp_down");
    await pg.query(`update "assistantWhatsappChats" set "lastInboundAt" = now() - interval '25 hours'`);
    expect(await ownerReplies("a1", visit!.id, "x")).toBe("closed");
    expect(await lines()).toEqual([["visitor: hola", "assistant: re: hola"]]);
  });
});

it("a restart finishes the answer half sent, answers what waited, and leaves what is old to the owner", async () => {
  await connected();
  const put = (id: string, chat: string, ago: string, extra = "null, null, 0") =>
    pg.query(`insert into "assistantWhatsappMessages" ("id","chatId","waId","text","at","createdAt","turnId","reply","sentParts") values ('${id}','${chat}','w-${id}','pregunta ${id}', now() - interval '${ago}', now() - interval '${ago}', ${extra})`);
  for (const chat of ["c1", "c2", "c3"]) await pg.query(`insert into "assistantWhatsappChats" ("id","assistantId","visitorId","phone") values ($1,'a1',$2,$3)`, [chat, `wa:${chat}`, chat.slice(1)]);
  await put("m1", "c1", "1 minute", `'m1', '${"a".repeat(4096)}b', 1`);
  await put("m2", "c2", "1 minute", `'m2', null, 0`);
  await put("m3", "c3", "5 hours");
  await resumeWhatsapp();
  await settled();
  expect(sent().sort()).toEqual(["b", "re: pregunta m2"]);
  await told(1);
});
