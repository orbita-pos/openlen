// @vitest-environment node
//
// SEVERAL CHATS IN ONE PROJECT (spec local 2026-11-28-varios-chats-como-claude-code): each chat keeps its own
// history, plan mode and goal; search and transcripts skip an agent's chats by the chat, not by a prefix; the
// retention drops a chat idle for 30 days unless a scheduled task still lands in it.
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

const chat = await import("./chat");

let pg: PGlite;

async function sesion(id: string, o: { assistantId?: string; lastActive?: Date } = {}) {
  await pg.query(`insert into "agentChats" ("id", "projectId", "assistantId", "lastActiveAt") values ($1, 'p1', $2, $3)`, [
    id,
    o.assistantId ?? null,
    o.lastActive ?? new Date(),
  ]);
}

async function fila(o: { id: string; conversation: string; minuto: number; transcript?: unknown; userText?: string }) {
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "conversation", "transcript")
     values ($1, 'p1', $2, 'ok', 'applied', $3, $4, $5::jsonb)`,
    [o.id, o.userText ?? "hola", new Date(Date.UTC(2026, 10, 1, 12, o.minuto)), o.conversation, o.transcript === undefined ? null : JSON.stringify(o.transcript)],
  );
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "users" ("id" text primary key, "name" text, "email" text);
    create table "projects" ("id" text primary key, "userId" text not null);
    create table "projectChatMessages" (
      "id" text primary key,
      "projectId" text not null references "projects"("id") on delete cascade,
      "userText" text not null, "attachedImage" jsonb, "attachedFiles" jsonb, "assistantReasoning" text not null,
      "page" text, "actions" jsonb, "noDocChange" boolean, "toolResults" jsonb, "transcript" jsonb,
      "status" text not null, "createdAt" timestamp not null default now(),
      "conversation" text, "centicredits" integer, "durationMs" integer, "autorId" text, "origen" jsonb, "tipo" text, "menciones" jsonb, "endReason" text,
      "compaction" jsonb);
    create table "projectTurnChanges" ("id" text primary key, "projectId" text not null, "turnId" text not null, "undoable" boolean, "undoneAt" timestamp, "createdAt" timestamp default now());
    create table "scheduledTasks" ("id" text primary key, "projectId" text not null, "status" text not null, "conversationId" text);
    insert into "users" values ('u1', 'Jesús', 'j@x');
    insert into "projects" ("id", "userId") values ('p1', 'u1');
  `);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  base.db = drizzle(pg, { schema });
});

describe("several chats in one project", () => {
  it("two chats of one project keep separate history, plan mode and goal", async () => {
    await sesion("A");
    await sesion("B");
    await fila({ id: "a1", conversation: "A", minuto: 1, userText: "de A", transcript: { mensajes: [], planMode: true } });
    await fila({ id: "b1", conversation: "B", minuto: 2, userText: "de B", transcript: { mensajes: [] } });
    const a = await chat.getChatMessages("p1", { conversationId: "A" });
    const b = await chat.getChatMessages("p1", { conversationId: "B" });
    expect(a.map((t) => t.userText)).toEqual(["de A"]);
    expect(b.map((t) => t.userText)).toEqual(["de B"]);
    expect(a.at(-1)!.planMode).toBe(true);
    expect(b.at(-1)!.planMode).toBeUndefined();
    expect((await chat.turnosParaElHistorial("p1", "B")).map((r) => r.userText)).toEqual(["de B"]);
  });

  it("appendChatMessage writes into the chat it is given", async () => {
    await sesion("A");
    await chat.appendChatMessage("p1", "A", { id: "n1", userText: "nuevo", assistantReasoning: "", status: "applied" } as never);
    const r = await pg.query<{ conversation: string }>(`select "conversation" from "projectChatMessages" where id = 'n1'`);
    expect(r.rows[0]!.conversation).toBe("A");
  });

  it("search and transcript readers skip agent chats by session, not by prefix", async () => {
    await sesion("L");
    await sesion("G", { assistantId: "lucia" });
    await fila({ id: "l1", conversation: "L", minuto: 1, transcript: { mensajes: [] } });
    await fila({ id: "g1", conversation: "G", minuto: 2, transcript: { mensajes: [] } });
    expect((await chat.filasParaBuscar("p1")).map((r) => r.id)).toEqual(["l1"]);
    expect(await chat.transcripcionDeLaFila("p1", "g1")).toBeNull();
    expect(await chat.transcripcionDeLaFila("p1", "l1")).not.toBeNull();
  });

  it("firstPromptsOf gives each chat's first Len turn, and chatHasRunningTurn sees only its own chat", async () => {
    await sesion("A");
    await sesion("B");
    await fila({ id: "a1", conversation: "A", minuto: 1, userText: "pon fotos" });
    await fila({ id: "a2", conversation: "A", minuto: 2, userText: "y un formulario" });
    await fila({ id: "b1", conversation: "B", minuto: 3, userText: "cambia el color" });
    const first = await chat.firstPromptsOf("p1", ["A", "B", "none"]);
    expect([...first]).toEqual(expect.arrayContaining([["A", "pon fotos"], ["B", "cambia el color"]]));
    expect(first.has("none")).toBe(false);
    await chat.abrirFilaDelTurno("p1", { id: "run", userText: "hazlo", page: null }, "B");
    expect(await chat.chatHasRunningTurn("p1", "B")).toBe(true);
    expect(await chat.chatHasRunningTurn("p1", "A")).toBe(false);
  });

  it("prune drops a chat idle for 31 days with its rows but keeps one with an active scheduled task", async () => {
    const viejo = new Date(Date.now() - 31 * 86_400_000);
    await sesion("old", { lastActive: viejo });
    await sesion("tasked", { lastActive: viejo });
    await sesion("fresh");
    await fila({ id: "o1", conversation: "old", minuto: 1 });
    await fila({ id: "t1", conversation: "tasked", minuto: 1 });
    await fila({ id: "f1", conversation: "fresh", minuto: 1 });
    await pg.query(`insert into "scheduledTasks" values ('s1', 'p1', 'active', 'tasked')`);
    await chat.pruneOldConversations("p1");
    const chats = (await pg.query<{ id: string }>(`select id from "agentChats" order by id`)).rows.map((r) => r.id);
    const filas = (await pg.query<{ id: string }>(`select id from "projectChatMessages" order by id`)).rows.map((r) => r.id);
    expect(chats).toEqual(["fresh", "tasked"]);
    expect(filas).toEqual(["f1", "t1"]);
  });

  it("a DELETED chat goes with the retention even with a task: the task already runs in the fallback chat", async () => {
    const viejo = new Date(Date.now() - 31 * 86_400_000);
    await sesion("gone", { lastActive: viejo });
    await pg.query(`update "agentChats" set "deletedAt" = now() where "id" = 'gone'`);
    await fila({ id: "g1", conversation: "gone", minuto: 1 });
    await pg.query(`insert into "scheduledTasks" values ('s2', 'p1', 'active', 'gone')`);
    await chat.pruneOldConversations("p1");
    expect((await pg.query(`select 1 from "agentChats" where "id" = 'gone'`)).rows).toHaveLength(0);
    expect((await pg.query(`select 1 from "projectChatMessages" where "id" = 'g1'`)).rows).toHaveLength(0);
  });
});
