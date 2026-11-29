// @vitest-environment node
//
// THE BACKFILL OF TODAY'S CHATS (spec local 2026-11-28-varios-chats-como-claude-code): every chat that exists —
// Len's current one (NULL), the archived ones (a uuid) and each agent's (`assistant:<id>`) — becomes a session with
// its whole history, and running it again only sweeps rows written later with no chat.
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

const { backfillAgentChats } = await import("./backfill");

let pg: PGlite;

async function fila(o: { id: string; minuto: number; conversation?: string | null; tipo?: string; origen?: unknown; projectId?: string }) {
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "conversation", "tipo", "origen")
     values ($1, $2, 'hola', '', 'applied', $3, $4, $5, $6::jsonb)`,
    [
      o.id,
      o.projectId ?? "p1",
      new Date(Date.UTC(2026, 10, 1, 12, o.minuto)),
      o.conversation ?? null,
      o.tipo ?? null,
      o.origen === undefined ? null : JSON.stringify(o.origen),
    ],
  );
}

async function sesiones() {
  return (
    await pg.query<{ id: string; projectId: string; assistantId: string | null; lastActiveAt: Date; lastPersonAt: Date | null; title: string }>(
      `select * from "agentChats" order by "createdAt", "id"`,
    )
  ).rows;
}

async function chatDe(id: string) {
  return (await pg.query<{ conversation: string | null }>(`select "conversation" from "projectChatMessages" where id = $1`, [id])).rows[0]
    ?.conversation;
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projects" ("id" text primary key, "userId" text not null);
    create table "projectChatMessages" (
      "id" text primary key,
      "projectId" text not null references "projects"("id") on delete cascade,
      "userText" text not null, "attachedImage" jsonb, "attachedFiles" jsonb, "assistantReasoning" text not null,
      "page" text, "actions" jsonb, "noDocChange" boolean, "toolResults" jsonb, "transcript" jsonb,
      "status" text not null, "createdAt" timestamp not null default now(),
      "conversation" text, "centicredits" integer, "durationMs" integer, "autorId" text, "origen" jsonb, "tipo" text, "menciones" jsonb, "endReason" text,
      "compaction" jsonb);
    insert into "projects" ("id", "userId") values ('p1', 'u1'), ('p2', 'u2');
  `);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  base.db = drizzle(pg, { schema });
});

describe("backfillAgentChats", () => {
  it("turns the current NULL chat into a session and keeps every row", async () => {
    await fila({ id: "a", minuto: 1 });
    await fila({ id: "b", minuto: 2, tipo: "persona" });
    await fila({ id: "c", minuto: 3 });
    const r = await backfillAgentChats();
    const s = await sesiones();
    expect(r.created).toBe(1);
    expect(s).toHaveLength(1);
    expect(s[0]!.assistantId).toBeNull();
    expect(s[0]!.title).toBe("");
    for (const id of ["a", "b", "c"]) expect(await chatDe(id)).toBe(s[0]!.id);
    expect(s[0]!.lastActiveAt.toISOString()).toBe(new Date(Date.UTC(2026, 10, 1, 12, 3)).toISOString());
  });

  it("keeps an archived uuid as the session id", async () => {
    await fila({ id: "a", minuto: 1, conversation: "u-1" });
    await fila({ id: "b", minuto: 2 });
    await backfillAgentChats();
    const s = await sesiones();
    expect(s.map((x) => x.id)).toContain("u-1");
    expect(await chatDe("a")).toBe("u-1");
    expect(await chatDe("b")).not.toBe("u-1");
    expect(s).toHaveLength(2);
  });

  it("gives each assistant chat its own session", async () => {
    await fila({ id: "a", minuto: 1, conversation: "assistant:a1" });
    await fila({ id: "b", minuto: 2, conversation: "assistant:a1" });
    await fila({ id: "c", minuto: 3, conversation: "assistant:a2", projectId: "p2" });
    await backfillAgentChats();
    const s = await sesiones();
    const a1 = s.find((x) => x.assistantId === "a1")!;
    const a2 = s.find((x) => x.assistantId === "a2")!;
    expect(a1.projectId).toBe("p1");
    expect(a2.projectId).toBe("p2");
    expect(await chatDe("a")).toBe(a1.id);
    expect(await chatDe("b")).toBe(a1.id);
    expect(await chatDe("c")).toBe(a2.id);
    const quedan = await pg.query(`select 1 from "projectChatMessages" where "conversation" like 'assistant:%'`);
    expect(quedan.rows).toHaveLength(0);
  });

  it("lastPersonAt ignores server-started rows", async () => {
    await fila({ id: "a", minuto: 1 });
    await fila({ id: "b", minuto: 5, origen: { kind: "scheduled" } });
    await backfillAgentChats();
    const [s] = await sesiones();
    expect(s!.lastPersonAt!.toISOString()).toBe(new Date(Date.UTC(2026, 10, 1, 12, 1)).toISOString());
    expect(s!.lastActiveAt.toISOString()).toBe(new Date(Date.UTC(2026, 10, 1, 12, 5)).toISOString());
  });

  // Final review I7: the old process writes `assistant:<id>` rows until the swap; they belong in her chat.
  it("a late assistant row joins the agent's existing chat on a re-run, not a new one", async () => {
    await fila({ id: "h1", minuto: 1, conversation: "assistant:a1" });
    await backfillAgentChats();
    const hers = (await sesiones()).find((x) => x.assistantId === "a1")!;
    await pg.query(`update "agentChats" set "lastPersonAt" = "lastActiveAt" where "id" = $1`, [hers.id]);
    await fila({ id: "h2", minuto: 9, conversation: "assistant:a1" });
    const r = await backfillAgentChats();
    expect(r.created).toBe(0);
    expect(await chatDe("h2")).toBe(hers.id);
    expect((await sesiones()).filter((x) => x.assistantId === "a1")).toHaveLength(1);
  });

  // Claude Code's `--continue` opens the most recent conversation: the chat that was open when chats got ids stays
  // the one that opens, even when only the server wrote in it.
  it("the chat that was open stays the one that opens, even if only the server wrote in it", async () => {
    await fila({ id: "w1", minuto: 3, origen: { kind: "len_watch" } });
    await backfillAgentChats();
    const [s] = await sesiones();
    expect(s!.lastPersonAt!.toISOString()).toBe(new Date(Date.UTC(2026, 10, 1, 12, 3)).toISOString());
  });

  // The same rule as `findFallbackChat`: a late row never lands in a chat only the server opened.
  it("a re-run sweeps late rows into the chat a person wrote in last, never a server-only one", async () => {
    await fila({ id: "a", minuto: 1 });
    await backfillAgentChats();
    const personal = (await sesiones())[0]!.id;
    await pg.query(`insert into "agentChats" ("id", "projectId", "lastActiveAt", "lastPersonAt") values ('watch', 'p1', now(), null)`);
    await fila({ id: "late", minuto: 9 });
    await backfillAgentChats();
    expect(await chatDe("late")).toBe(personal);
    // With only server chats in a project, a late row starts its own chat.
    await pg.query(`insert into "agentChats" ("id", "projectId", "lastActiveAt", "lastPersonAt") values ('watch2', 'p2', now(), null)`);
    await fila({ id: "late2", minuto: 9, projectId: "p2" });
    await backfillAgentChats();
    expect(await chatDe("late2")).not.toBe("watch2");
  });

  it("backfill is re-runnable and sweeps late NULL rows", async () => {
    await fila({ id: "a", minuto: 1, conversation: "u-1" });
    await fila({ id: "b", minuto: 2 });
    await backfillAgentChats();
    const antes = await sesiones();
    const actual = await chatDe("b");
    await fila({ id: "late", minuto: 9 });
    const r = await backfillAgentChats();
    expect(r.created).toBe(0);
    expect(r.rowsMoved).toBe(1);
    expect(await sesiones()).toHaveLength(antes.length);
    // The fallback = the chat a person wrote in last (b's, minute 2 > u-1's minute 1).
    expect(await chatDe("late")).toBe(actual);
    const s = (await sesiones()).find((x) => x.id === actual)!;
    expect(s.lastActiveAt.toISOString()).toBe(new Date(Date.UTC(2026, 10, 1, 12, 9)).toISOString());
  });
});
