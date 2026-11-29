// @vitest-environment node
//
// THE ASSISTANT'S CHATS APART (spec local 2026-11-06-asistente-propio, §4.1; since 2026-11-28 its chats are
// `agentChats` rows with its `assistantId`, spec local 2026-11-28-varios-chats-como-claude-code): Len's chats, their
// history and Len's search never see them, and the assistant's turn reads only its own. Against Postgres (PGlite).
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

const { abrirFilaDelTurno, filasParaBuscar, filasParaElHistorialConEquipo, getChatMessages, lastTurnOfTheConversation, latestTodoListForChat, leerTurnoDelUsuario, registrarTurnoDelServidor, transcripcionDeLaFila, turnosParaElHistorial } =
  await import("./chat");

/** Len's chat and the assistant's. */
const LEN = "c0";
const KEY = "g1";
let pg: PGlite;

async function fila(o: { id: string; minuto: number; texto: string; conversation?: string; actions?: unknown }) {
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "conversation", "actions")
     values ($1, 'p1', $2, 'ok', 'applied', $3, $4, $5::jsonb)`,
    [o.id, o.texto, new Date(Date.now() - (60 - o.minuto) * 60_000), o.conversation ?? LEN, o.actions === undefined ? null : JSON.stringify(o.actions)],
  );
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projects" ("id" text primary key, "userId" text not null);
    create table "users" ("id" text primary key, "name" text, "email" text);
    create table "projectChatMessages" (
      "id" text primary key,
      "projectId" text not null references "projects"("id") on delete cascade,
      "userText" text not null, "attachedImage" jsonb, "attachedFiles" jsonb, "assistantReasoning" text not null,
      "page" text, "actions" jsonb, "noDocChange" boolean, "toolResults" jsonb, "transcript" jsonb,
      "status" text not null, "createdAt" timestamp not null default now(),
      "conversation" text, "centicredits" integer, "durationMs" integer, "autorId" text, "origen" jsonb, "tipo" text, "menciones" jsonb, "endReason" text,
      "compaction" jsonb);
    create table "projectMembers" ("id" text primary key, "projectId" text not null, "userId" text not null, "rol" text not null);
    insert into "projects" ("id", "userId") values ('p1', 'u1');
  `);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  await pg.exec(`insert into "agentChats" ("id", "projectId", "assistantId") values ('${LEN}', 'p1', null), ('${KEY}', 'p1', 'a1');`);
  base.db = drizzle(pg, { schema });
  await fila({ id: "len1", minuto: 1, texto: "hola Len" });
  await fila({ id: "luc1", minuto: 2, texto: "hola Lucía", conversation: KEY });
});

describe("the assistant's chats, apart from Len's", () => {
  it("Len's history never sees the assistant's rows, and the assistant's sees only its own", async () => {
    expect((await turnosParaElHistorial("p1", LEN)).map((f) => f.userText)).toEqual(["hola Len"]);
    expect((await turnosParaElHistorial("p1", KEY)).map((f) => f.userText)).toEqual(["hola Lucía"]);
    expect((await filasParaElHistorialConEquipo("p1", LEN)).map((f) => f.fila.userText)).toEqual(["hola Len"]);
    expect((await filasParaElHistorialConEquipo("p1", KEY)).map((f) => f.fila.userText)).toEqual(["hola Lucía"]);
  });

  it("the panel's rows and its «load earlier» cursor stay in their chat", async () => {
    await fila({ id: "luc2", minuto: 3, texto: "¿qué tal ayer?", conversation: KEY });
    expect((await getChatMessages("p1", { conversationId: LEN })).map((t) => t.userText)).toEqual(["hola Len"]);
    expect((await getChatMessages("p1", { conversationId: KEY })).map((t) => t.userText)).toEqual(["hola Lucía", "¿qué tal ayer?"]);
    expect((await getChatMessages("p1", { conversationId: KEY, before: "luc2" })).map((t) => t.userText)).toEqual(["hola Lucía"]);
    expect(await getChatMessages("p1", { conversationId: LEN, before: "luc2" })).toEqual([]);
  });

  it("a turn's row opens in the chat it is given", async () => {
    await abrirFilaDelTurno("p1", { id: "luc3", userText: "recuerda esto", page: null }, KEY);
    await abrirFilaDelTurno("p1", { id: "len2", userText: "cambia el título", page: null }, LEN);
    const r = await pg.query<{ id: string; conversation: string | null }>(`select "id", "conversation" from "projectChatMessages" where "id" in ('luc3', 'len2') order by "id"`);
    expect(r.rows).toEqual([{ id: "len2", conversation: LEN }, { id: "luc3", conversation: KEY }]);
  });

  it("🔴 Len's session search never finds the assistant's chats, nor reads one of their rows", async () => {
    expect((await filasParaBuscar("p1")).map((r) => r.id)).toEqual(["len1"]);
    expect(await transcripcionDeLaFila("p1", "luc1")).toBeNull();
  });

  it("a closing row the server writes without an opened one lands in the chat it is given", async () => {
    await registrarTurnoDelServidor("p1", { id: "luc9", userText: "hola", assistantReasoning: "Hola.", status: "applied" }, KEY);
    await registrarTurnoDelServidor("p1", { id: "len9", userText: "hola", assistantReasoning: "Hola.", status: "applied" }, LEN);
    const r = await pg.query<{ id: string; conversation: string | null }>(`select "id", "conversation" from "projectChatMessages" where "id" in ('luc9', 'len9') order by "id"`);
    expect(r.rows).toEqual([{ id: "len9", conversation: LEN }, { id: "luc9", conversation: KEY }]);
  });

  it("the time context and the progress list read their own chat", async () => {
    await fila({ id: "luc4", minuto: 4, texto: "lista", conversation: KEY, actions: [{ tool: "todo_write", status: "done", summary: "x", todos: [{ content: "a", status: "pending" }] }] });
    expect((await lastTurnOfTheConversation("p1", LEN))?.createdAt.getTime()).toBeLessThan((await lastTurnOfTheConversation("p1", KEY))!.createdAt.getTime());
    expect(await latestTodoListForChat("p1", LEN)).toBeNull();
  });
});

// SPEC §6.12 (checked after phase 5's final review): her chats with her owner are only her person's. A member of
// her home project follows Len's turns by row id (GET /api/agent/turno/[fila], the reattach) but never hers.
describe("a row read by its id (the reattach)", () => {
  it("🔴 a member reads Len's rows by id, never the assistant's; her owner reads both", async () => {
    await pg.query(`insert into "projectMembers" ("id", "projectId", "userId", "rol") values ('m1', 'p1', 'u2', 'editor')`);
    expect((await leerTurnoDelUsuario("len1", "u2"))?.userText).toBe("hola Len");
    expect(await leerTurnoDelUsuario("luc1", "u2")).toBeNull();
    expect((await leerTurnoDelUsuario("luc1", "u1"))?.userText).toBe("hola Lucía");
    expect(await leerTurnoDelUsuario("luc1", "u3")).toBeNull();
  });
});
