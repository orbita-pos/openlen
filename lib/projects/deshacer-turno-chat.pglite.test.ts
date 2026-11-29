// @vitest-environment node
//
// «DESHAZ ESO» IN ITS OWN CHAT (spec local 2026-11-28-varios-chats-como-claude-code, «Dos chats a la vez»): two chats
// of one page run at once, so the turn undo_last_change undoes is the last one of the chat the asking turn is in —
// never one of another chat. Against Postgres (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";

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

const { ultimoTurnoDeshacible } = await import("./deshacer-turno");

let pg: PGlite;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projectChatMessages" ("id" text primary key, "projectId" text not null, "conversation" text);
    create table "projectTurnChanges" (
      "id" text primary key, "projectId" text not null, "turnId" text not null, "path" text not null,
      "contentBefore" text, "contentAfter" text, "undoable" boolean not null, "undoneAt" timestamp, "createdAt" timestamp not null default now());
    insert into "projectChatMessages" values ('a1', 'p1', 'A'), ('a2', 'p1', 'A'), ('b1', 'p1', 'B'), ('b2', 'p1', 'B');
    insert into "projectTurnChanges" ("id", "projectId", "turnId", "path", "undoable", "createdAt") values
      ('x1', 'p1', 'a1', '/index.html', true, '2026-11-28 10:00'),
      ('x2', 'p1', 'b1', '/index.html', true, '2026-11-28 11:00');
  `);
  base.db = drizzle(pg, { schema });
});

describe("ultimoTurnoDeshacible", () => {
  it("undo only takes turns of its own chat", async () => {
    // Chat B's turn is the project's newest; asked from chat A (row a2), A's own last turn is undone.
    expect(await ultimoTurnoDeshacible("p1", "a2")).toBe("a1");
    expect(await ultimoTurnoDeshacible("p1", "b2")).toBe("b1");
  });

  it("without the asking row, the project's newest as before", async () => {
    expect(await ultimoTurnoDeshacible("p1")).toBe("b1");
  });
});
