// @vitest-environment node
//
// WHAT THE SERVER STARTS LANDS IN THE CHAT IT WAS BORN IN (spec local 2026-11-28-varios-chats-como-claude-code,
// decision 5 and its table), against Postgres semantics (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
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

const { chatForServerTurn } = await import("./server-turn");

let pg: PGlite;
const LEN = { projectId: "p1", assistantId: null };
const HER = { projectId: "home", assistantId: "a1" };

async function chat(id: string, o: { projectId?: string; assistantId?: string | null; lastPerson?: boolean; deleted?: boolean } = {}) {
  await pg.query(`insert into "agentChats" ("id", "projectId", "assistantId", "lastPersonAt", "deletedAt") values ($1, $2, $3, $4, $5)`, [
    id,
    o.projectId ?? "p1",
    o.assistantId ?? null,
    o.lastPerson ? new Date() : null,
    o.deleted ? new Date() : null,
  ]);
}
const titleOf = async (id: string) => (await pg.query<{ title: string }>(`select "title" from "agentChats" where "id" = $1`, [id])).rows[0]?.title;
const count = async () => Number((await pg.query<{ n: number }>(`select count(*)::int as n from "agentChats"`)).rows[0]!.n);

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projects" ("id" text primary key, "userId" text not null);
    insert into "projects" values ('p1', 'u1'), ('home', 'u1');
    create table "projectChatMessages" ("id" text primary key, "projectId" text not null, "conversation" text);
    create table "agentLenMessages" ("id" text primary key, "assistantId" text not null, "projectId" text not null, "direction" text not null,
      "createdAt" timestamp not null default now(), "fromConversationId" text);
  `);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  base.db = drizzle(pg, { schema });
});

describe("chatForServerTurn", () => {
  it("a scheduled task runs in the chat it was asked in", async () => {
    await chat("asked");
    await chat("other", { lastPerson: true });
    expect(await chatForServerTurn({ kind: "stored", owner: LEN, conversationId: "asked", titleIfNew: "PDF" }, "u1")).toBe("asked");
  });

  it("a scheduled task whose chat was deleted runs in the fallback chat", async () => {
    await chat("asked", { deleted: true });
    await chat("person", { lastPerson: true });
    expect(await chatForServerTurn({ kind: "stored", owner: LEN, conversationId: "asked", titleIfNew: "PDF" }, "u1")).toBe("person");
  });

  it("an old task with no conversationId runs in the fallback chat; with none, a new one titled with the task", async () => {
    const id = await chatForServerTurn({ kind: "stored", owner: LEN, conversationId: null, titleIfNew: "PDF de resultados" }, "u1");
    expect(await titleOf(id)).toBe("PDF de resultados");
    await chat("person", { lastPerson: true });
    expect(await chatForServerTurn({ kind: "stored", owner: LEN, conversationId: null, titleIfNew: "PDF" }, "u1")).toBe("person");
  });

  it("a new chat is made titled, and it never becomes the fallback", async () => {
    const id = await chatForServerTurn({ kind: "new", owner: LEN, title: "Len Watch · tu página" }, "u1");
    expect(await titleOf(id)).toBe("Len Watch · tu página");
    const fallback = await chatForServerTurn({ kind: "fallback", owner: LEN }, "u1");
    expect(fallback).not.toBe(id);
  });

  it("the email goes to the chat a person wrote in last", async () => {
    await chat("person", { lastPerson: true });
    expect(await chatForServerTurn({ kind: "fallback", owner: LEN }, "u1")).toBe("person");
  });

  it("message_len answers in the chat Len wrote from", async () => {
    await chat("len-chat");
    await pg.query(`insert into "agentLenMessages" values ('m1', 'a1', 'p1', 'to_agent', now() - interval '1 hour', 'len-chat')`);
    expect(await chatForServerTurn({ kind: "lastWrote", owner: LEN, assistantId: "a1", projectId: "p1", sentDirection: "to_agent" }, "u1")).toBe("len-chat");
  });

  it("message_agent answers in the agent chat that wrote to Len; none → a new agent chat", async () => {
    const fresh = await chatForServerTurn({ kind: "lastWrote", owner: HER, assistantId: "a1", projectId: "p1", sentDirection: "to_len" }, "u1");
    expect((await pg.query(`select "assistantId" from "agentChats" where "id" = $1`, [fresh])).rows[0]).toEqual({ assistantId: "a1" });
    await chat("her-chat", { projectId: "home", assistantId: "a1" });
    await pg.query(`insert into "agentLenMessages" values ('m2', 'a1', 'p1', 'to_len', now(), 'her-chat')`);
    expect(await chatForServerTurn({ kind: "lastWrote", owner: HER, assistantId: "a1", projectId: "p1", sentDirection: "to_len" }, "u1")).toBe("her-chat");
  });

  // Claude Code delivers a peer session's message INTO the receiving session («A peer session sent a message while you
  // were working»); it never opens one for it.
  it("a message with no earlier exchange lands in the chat a person wrote in last, not a new one", async () => {
    await chat("person", { lastPerson: true });
    const before = await count();
    expect(await chatForServerTurn({ kind: "lastWrote", owner: LEN, assistantId: "a1", projectId: "p1", sentDirection: "to_agent" }, "u1")).toBe("person");
    expect(await count()).toBe(before);
  });

});
