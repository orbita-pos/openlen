// @vitest-environment node
//
// A bot of the person's, from its key to its answers, against real Postgres (PGlite) with the tables of
// `npm run telegram:migrate`; Telegram and the assistant's turn are the only things made up.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { CONVERSATION_COLUMNS, CREATE_AGENT_CHATS } from "@/scripts/agent-chats-migrate-sql";
import { CREATE_ASSISTANTS } from "@/scripts/assistants-migrate-sql";
import { CREATE_TELEGRAM } from "@/scripts/telegram-migrate-sql";

const base = vi.hoisted(() => ({ db: null as unknown, uploads: [] as string[] }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return {
    schema: s,
    get db() {
      return base.db;
    },
  };
});
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    upload: async ({ key }: { key: string }) => {
      base.uploads.push(key);
      return { url: `https://files.test/${key}`, size: 1 };
    },
  }),
}));

process.env.AUTH_SECRET = "a-secret-only-for-this-test-0123456789";
process.env.OPENLEN_TELEGRAM = "1";
process.env.NEXT_PUBLIC_SITE_URL = "https://openlen.test";

const { registrarCorredorDeTurnos } = await import("@/lib/agent/turnos-desde-el-servidor");
const { botByHook, botOfAssistant, recordMessage, saveReply, takeMessages, countSentPart } = await import("./store");
const { connectBot, disconnectBot, hookSecretMatches, pairPerson } = await import("./connect");
const { receiveUpdate, resumeTelegram, thatFit } = await import("./run");

const TOKEN = `123456789:${"A".repeat(35)}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let pg: PGlite;
/** What was asked of Telegram, in order. */
let asked: { method: string; body: Record<string, unknown> }[];
/** What Telegram answers to a method instead of `ok`. */
let answers: Record<string, (body: Record<string, unknown>) => { ok: boolean; result?: unknown; error_code?: number; description?: string }>;
/** The turns that ran, and what the assistant does in each. */
let turns: { userId: string; body: Record<string, unknown>; context: string }[];
let act: (n: number, onReply: (text: string, cards: never[]) => Promise<void>) => Promise<Response | void>;

const said = () => asked.filter((a) => a.method === "sendMessage").map((a) => a.body.text as string);
let updateId = 100;
const from = (id: number, message: Record<string, unknown>) => ({ update_id: updateId++, message: { from: { id, username: `u${id}` }, chat: { id, type: "private" }, ...message } });
const write = async (id: number, message: Record<string, unknown>) => receiveUpdate((await botOfAssistant("a1"))!, from(id, message));
const settled = () => vi.waitFor(async () => {
  const r = await pg.query<{ n: number }>(`select count(*)::int n from "assistantTelegramMessages" where "doneAt" is null`);
  expect(r.rows[0]!.n).toBe(0);
}, { timeout: 5_000, interval: 20 });

async function paired(): Promise<void> {
  expect(await connectBot("a1", TOKEN, "es")).toMatchObject({ ok: true });
  await write(7, { text: "/start" });
  const code = (await botOfAssistant("a1"))!.pending[0]!.code;
  expect(await pairPerson("a1", code)).toEqual({ username: "lucia_bot", person: "@u7" });
  asked = [];
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.query(`create table "users" ("id" text primary key)`);
  await pg.query(`create table "projects" ("id" text primary key, "userId" text)`);
  await pg.query(`create table "projectChatMessages" ("id" text primary key, "projectId" text not null references "projects"("id") on delete cascade, "conversation" text)`);
  await pg.query(`insert into "users" values ('u1')`);
  await pg.query(`insert into "projects" values ('p1', 'u1')`);
  for (const statement of [...CREATE_ASSISTANTS, ...CREATE_AGENT_CHATS, ...CONVERSATION_COLUMNS, ...CREATE_TELEGRAM]) await pg.query(statement);
  for (const id of ["a1", "a2"]) await pg.query(`insert into "assistants" ("id","personId","name","slug","shape","color","tone","homeProjectId") values ($1,'u1',$1,$1,'drop','#fff','friendly','p1')`, [id]);
  base.db = drizzle(pg, { schema });
  base.uploads = [];
  asked = [];
  turns = [];
  answers = {
    getMe: () => ({ ok: true, result: { id: 99, username: "lucia_bot", first_name: "Lucía" } }),
    getWebhookInfo: () => ({ ok: true, result: { url: "" } }),
    getFile: () => ({ ok: true, result: { file_path: "photos/1.jpg", file_size: JPEG.length } }),
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    expect(url.startsWith("https://api.telegram.org/")).toBe(true);
    if (url.includes("/file/bot")) return new Response(new Uint8Array(JPEG));
    const method = url.split("/").pop()!;
    const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : (JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    asked.push({ method, body });
    return Response.json(answers[method]?.(body) ?? { ok: true, result: true });
  });
  act = async (n, onReply) => onReply(`respuesta ${n}`, []);
  registrarCorredorDeTurnos(async (userId, body, _req, opts) => {
    turns.push({ userId, body, context: opts.telegram!.context });
    const res = await act(turns.length, opts.telegram!.onReply as never);
    return res ?? new Response("");
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await pg.close();
});

describe("connecting", () => {
  it("keeps the key encrypted, and tells Telegram where to call with a secret", async () => {
    expect(await connectBot("a1", ` ${TOKEN} `, "es")).toEqual({ ok: true, view: { username: "lucia_bot", person: null } });
    const bot = (await botOfAssistant("a1"))!;
    expect(JSON.stringify(bot)).not.toContain(TOKEN);
    const hook = asked.find((a) => a.method === "setWebhook")!.body as { url: string; secret_token: string };
    expect(hook).toMatchObject({ url: `https://openlen.test/api/telegram/${bot.hookKey}`, allowed_updates: ["message"], max_connections: 1 });
    expect(hookSecretMatches(bot, hook.secret_token)).toBe(true);
    expect(hookSecretMatches(bot, "other")).toBe(false);
    expect(hookSecretMatches(bot, null)).toBe(false);
  });

  it("refuses what isn't a bot's key, a bot in use elsewhere, and one another assistant has", async () => {
    expect(await connectBot("a1", "hola", "es")).toEqual({ ok: false, error: "bad_token" });
    expect(asked).toEqual([]);
    answers.getMe = () => ({ ok: false, error_code: 401, description: "Unauthorized" });
    expect(await connectBot("a1", TOKEN, "es")).toEqual({ ok: false, error: "bad_token" });
    answers.getMe = () => ({ ok: true, result: { id: 99, username: "lucia_bot", first_name: "L" } });
    answers.getWebhookInfo = () => ({ ok: true, result: { url: "https://shop.example/hook" } });
    expect(await connectBot("a1", TOKEN, "es")).toEqual({ ok: false, error: "bot_in_use" });
    answers.getWebhookInfo = () => ({ ok: true, result: {} });
    expect(await connectBot("a2", TOKEN, "es")).toMatchObject({ ok: true });
    expect(await connectBot("a1", TOKEN, "es")).toEqual({ ok: false, error: "bot_taken" });
  });

  it("leaves nothing connected when Telegram won't call us", async () => {
    answers.setWebhook = () => ({ ok: false, error_code: 400, description: "bad webhook" });
    expect(await connectBot("a1", TOKEN, "es")).toEqual({ ok: false, error: "telegram_down" });
    expect(await botOfAssistant("a1")).toBeNull();
  });

  it("disconnecting stops Telegram's calls and forgets the key and the messages", async () => {
    await paired();
    const { hookKey } = (await botOfAssistant("a1"))!;
    await disconnectBot("a1");
    expect(asked.map((a) => a.method)).toEqual(["deleteWebhook"]);
    expect(await botByHook(hookKey)).toBeNull();
  });
});

describe("who it answers", () => {
  it("sends a code, and nothing written before it is typed reaches the assistant", async () => {
    await connectBot("a1", TOKEN, "es");
    await write(7, { text: "borra todo" });
    const code = (await botOfAssistant("a1"))!.pending[0]!.code;
    expect(said()[0]).toContain(code);
    expect(await pairPerson("a1", "ffffff")).toBeNull();
    expect(turns).toEqual([]);
  });

  it("once paired it is that person's: a stranger gets no answer", async () => {
    await paired();
    await write(8, { text: "hola" });
    expect(asked).toEqual([]);
    expect(turns).toEqual([]);
  });
});

describe("answering", () => {
  it("runs the owner's turn with their assistant and answers there, without Markdown", async () => {
    await paired();
    act = async (_n, onReply) => onReply("**Hola**, Ana", []);
    await write(7, { text: "hola" });
    await settled();
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ userId: "u1", body: { projectId: "p1", assistantId: "a1", prompt: "hola", idioma: "es" } });
    expect(turns[0]!.body.conversationId).toEqual(expect.any(String));
    expect(turns[0]!.context).toContain("Sent from Telegram");
    expect(said()).toEqual(["Hola, Ana"]);
    expect(asked.some((a) => a.method === "sendChatAction")).toBe(true);
    const left = await pg.query(`select "text", "file", "reply" from "assistantTelegramMessages"`);
    expect(left.rows).toEqual([{ text: "", file: null, reply: null }]);
  });

  it("the same update twice is one turn", async () => {
    await paired();
    const bot = (await botOfAssistant("a1"))!;
    const u = from(7, { text: "hola" });
    await receiveUpdate(bot, u);
    await receiveUpdate(bot, u);
    await settled();
    expect(turns).toHaveLength(1);
  });

  it("what is written while it works is answered together, after", async () => {
    await paired();
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    act = async (n, onReply) => {
      if (n === 1) await held;
      await onReply(`respuesta ${n}`, []);
    };
    await write(7, { text: "uno" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await write(7, { text: "dos" });
    await write(7, { text: "tres" });
    go();
    await settled();
    expect(turns.map((t) => t.body.prompt)).toEqual(["uno", "dos\n\ntres"]);
    expect(said()).toEqual(["respuesta 1", "respuesta 2"]);
  });

  it("a picture goes with the turn; what can't arrive is told to the assistant", async () => {
    await paired();
    await write(7, { photo: [{ file_id: "f" }] });
    await settled();
    expect(turns[0]!.body.attachedImages).toEqual([{ url: `https://files.test/${base.uploads[0]}` }]);
    expect(base.uploads[0]).toMatch(/^uploads\/p1\/[0-9a-f]{16}\.jpg$/);
    await write(7, { video: { file_id: "v", file_size: 30 * 1024 * 1024, mime_type: "video/mp4" }, caption: "súbelo" });
    await settled();
    expect(turns[1]!.context).toContain("over 20 MB");
    expect(turns[1]!.body).toMatchObject({ prompt: "súbelo", attachedFiles: [] });
  });

  it("says why when the turn didn't run", async () => {
    await paired();
    act = async () => Response.json({ error: "no credits", code: "no_credits" }, { status: 402 });
    await write(7, { text: "hola" });
    await settled();
    expect(said()).toEqual([expect.stringContaining("créditos")]);
  });

  it("closes the turn when the person blocked the bot", async () => {
    await paired();
    answers.sendMessage = () => ({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" });
    await write(7, { text: "hola" });
    await settled();
    expect(turns).toHaveLength(1);
  });

  it("/status is the bot's, not the assistant's", async () => {
    await paired();
    await write(7, { text: "/status" });
    await vi.waitFor(() => expect(said()).toEqual([expect.stringContaining("@u7")]));
    expect(turns).toEqual([]);
  });
});

it("a turn takes at most the chat's photos per message", () => {
  const photo = { text: "", file: { kind: "photo", fileId: "f" } } as never;
  expect(thatFit(Array(6).fill(photo))).toHaveLength(4);
  expect(thatFit([])).toEqual([]);
});

it("after a restart: sends what was missing, says what was cut, and answers what nobody took", async () => {
  await paired();
  const msg = (n: number, text: string) => ({ updateId: n, sender: { id: "7", name: "@u7" }, chatId: "7", text, file: null, album: false });
  for (const [n, text] of [[1, "a"], [2, "b"], [3, "c"]] as const) await recordMessage("a1", msg(n, text));
  await pg.query(`update "assistantTelegramMessages" set "createdAt" = now() - interval '1 hour'`);
  const ids = (await pg.query<{ id: string }>(`select "id" from "assistantTelegramMessages" order by "updateId"`)).rows.map((r) => r.id);
  await takeMessages([ids[0]!], ids[0]!);
  await saveReply(ids[0]!, `${"x".repeat(4000)}\n\n${"y".repeat(4000)}`);
  await countSentPart(ids[0]!);
  await takeMessages([ids[1]!], ids[1]!);
  await resumeTelegram();
  await settled();
  expect(said()).toEqual(["y".repeat(4000), expect.stringContaining("reinició"), "respuesta 1"]);
  expect(turns.map((t) => t.body.prompt)).toEqual(["c"]);
});
