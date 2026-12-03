// @vitest-environment node
//
// THE CHATS' STORE (spec local 2026-11-28-varios-chats-como-claude-code): list, fallback, rename, titles and who may
// use a chat — against Postgres semantics (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import type { AgentChatRow } from "@/lib/db/schema";
import { CREATE_AGENT_CHATS } from "@/scripts/agent-chats-migrate-sql";

const base = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return {
    schema: s,
    get db() {
      return base.db;
    },
  };
});

const store = await import("./store");

let pg: PGlite;
const LEN = { projectId: "p1", assistantId: null };

async function chat(o: { id: string; lastActive: number; lastPerson?: number | null; assistantId?: string | null; deleted?: boolean }) {
  const t = (m: number) => new Date(Date.UTC(2026, 10, 1, 12, m));
  await pg.query(
    `insert into "agentChats" ("id", "projectId", "assistantId", "lastActiveAt", "lastPersonAt", "deletedAt") values ($1, 'p1', $2, $3, $4, $5)`,
    [o.id, o.assistantId ?? null, t(o.lastActive), o.lastPerson == null ? null : t(o.lastPerson), o.deleted ? t(0) : null],
  );
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`create table "projects" ("id" text primary key, "userId" text not null); insert into "projects" values ('p1', 'u1');`);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  base.db = drizzle(pg, { schema });
});

describe("agent chats store", () => {
  it("lists newest first and hides deleted", async () => {
    await chat({ id: "a", lastActive: 1 });
    await chat({ id: "b", lastActive: 3 });
    await chat({ id: "c", lastActive: 5, deleted: true });
    await chat({ id: "d", lastActive: 9, assistantId: "x" });
    expect((await store.listChats(LEN)).map((c) => c.id)).toEqual(["b", "a"]);
    expect((await store.listChats({ projectId: "p1", assistantId: "x" })).map((c) => c.id)).toEqual(["d"]);
  });

  it("keeps a scheduled run's chat out of the list until a person writes in it", async () => {
    await chat({ id: "mine", lastActive: 1, lastPerson: 1 });
    await chat({ id: "run", lastActive: 5 });
    await chat({ id: "run-answered", lastActive: 7, lastPerson: 7 });
    await pg.query(`update "agentChats" set "scheduledTaskId" = 'task-1' where "id" in ('run', 'run-answered')`);
    expect((await store.listChats(LEN)).map((c) => c.id)).toEqual(["run-answered", "mine"]);
    expect((await store.getChat("run"))?.scheduledTaskId).toBe("task-1");
  });

  it("fallback picks the last chat a person wrote in, not a server one", async () => {
    await chat({ id: "person", lastActive: 2, lastPerson: 2 });
    await chat({ id: "server", lastActive: 8, lastPerson: null });
    expect((await store.fallbackChat(LEN, "u1")).id).toBe("person");
  });

  it("findFallbackChat only reads: none is null and nothing is created", async () => {
    await chat({ id: "server", lastActive: 8, lastPerson: null });
    expect(await store.findFallbackChat(LEN)).toBeNull();
    expect(await store.listChats(LEN)).toHaveLength(1);
    await chat({ id: "person", lastActive: 2, lastPerson: 2 });
    expect((await store.findFallbackChat(LEN))!.id).toBe("person");
  });

  it("resolveChat: a named chat must be that owner's; none named is the fallback", async () => {
    await chat({ id: "len", lastActive: 1, lastPerson: 1 });
    await chat({ id: "hers", lastActive: 2, assistantId: "x" });
    await chat({ id: "gone", lastActive: 3, deleted: true });
    expect((await store.resolveChat(LEN, "len", "u1"))!.id).toBe("len");
    expect(await store.resolveChat(LEN, "hers", "u1")).toBeNull();
    expect(await store.resolveChat({ projectId: "p1", assistantId: "x" }, "len", "u1")).toBeNull();
    expect(await store.resolveChat(LEN, "gone", "u1")).toBeNull();
    expect(await store.resolveChat(LEN, "nope", "u1")).toBeNull();
    expect((await store.resolveChat(LEN, undefined, "u1"))!.id).toBe("len");
  });

  it("fallback creates one when there is none", async () => {
    await chat({ id: "server", lastActive: 8, lastPerson: null });
    const c = await store.fallbackChat(LEN, "u1");
    expect(c.id).not.toBe("server");
    expect(c.assistantId).toBeNull();
    expect(c.lastPersonAt).toBeNull();
    expect(await store.getChat(c.id)).not.toBeNull();
  });

  it("touch by a person moves lastPersonAt, by the server only lastActiveAt", async () => {
    await chat({ id: "a", lastActive: 1, lastPerson: 1 });
    await store.touchChat("a", "server");
    const s = (await store.getChat("a"))!;
    expect(s.lastPersonAt!.getTime()).toBe(Date.UTC(2026, 10, 1, 12, 1));
    expect(s.lastActiveAt.getTime()).toBeGreaterThan(Date.UTC(2026, 10, 1, 12, 1));
    await store.touchChat("a", "person");
    expect((await store.getChat("a"))!.lastPersonAt!.getTime()).toBeGreaterThan(Date.UTC(2026, 10, 1, 12, 1));
  });

  it('rename trims, caps at 80 and clears with ""', async () => {
    await chat({ id: "a", lastActive: 1 });
    await store.renameChat("a", `  ${"x".repeat(100)}  `);
    expect((await store.getChat("a"))!.customTitle).toBe("x".repeat(80));
    await store.renameChat("a", "   ");
    expect((await store.getChat("a"))!.customTitle).toBeNull();
  });

  it("titles: an attempt is claimed once at a time, up to 3, never once titled", async () => {
    await chat({ id: "a", lastActive: 1 });
    expect(await store.claimTitleAttempt("a")).toBe(true);
    expect(await store.claimTitleAttempt("a")).toBe(true);
    expect(await store.claimTitleAttempt("a")).toBe(true);
    expect(await store.claimTitleAttempt("a")).toBe(false);
    await chat({ id: "b", lastActive: 1 });
    await store.setGeneratedTitle("b", "Horario de la panadería");
    expect((await store.getChat("b"))!.title).toBe("Horario de la panadería");
    expect(await store.claimTitleAttempt("b")).toBe(false);
    await chat({ id: "c", lastActive: 1 });
    await store.renameChat("c", "Mío");
    expect(await store.claimTitleAttempt("c")).toBe(false);
  });

  it("a deleted chat is not found", async () => {
    await chat({ id: "a", lastActive: 1 });
    await store.softDeleteChat("a");
    expect(await store.getChat("a")).toBeNull();
  });

  it("displayTitle prefers customTitle then title then the first prompt", () => {
    const row = { customTitle: null, title: "" } as AgentChatRow;
    expect(store.displayTitle({ ...row, customTitle: "Mío", title: "Gen" }, "hola")).toBe("Mío");
    expect(store.displayTitle({ ...row, title: "Gen" }, "hola")).toBe("Gen");
    expect(store.displayTitle(row, `  ${"y".repeat(100)}`)).toBe("y".repeat(80));
    expect(store.displayTitle(row, null)).toBe("");
  });

  it("canUseChat: an agent chat is only its person's", async () => {
    await chat({ id: "a", lastActive: 1, assistantId: "x" });
    const row = (await store.getChat("a"))!;
    const who = (personId: string) => ({ personId, canReadProject: async () => true, assistantPersonId: async () => "owner" });
    expect(await store.canUseChat(row, who("owner"))).toBe(true);
    expect(await store.canUseChat(row, who("member"))).toBe(false);
  });

  it("canUseChat: a Len chat follows project access", async () => {
    await chat({ id: "a", lastActive: 1 });
    const row = (await store.getChat("a"))!;
    const who = (ok: boolean) => ({ personId: "m", canReadProject: async (id: string) => ok && id === "p1", assistantPersonId: async () => null });
    expect(await store.canUseChat(row, who(true))).toBe(true);
    expect(await store.canUseChat(row, who(false))).toBe(false);
  });
});
