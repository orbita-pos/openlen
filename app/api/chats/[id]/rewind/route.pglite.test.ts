// @vitest-environment node
//
// EDITING A SENT MESSAGE, against Postgres (PGlite): a new chat with what came before it, the first one as it was, and
// what Len changed since undone whole or not at all.
import { PGlite } from "@electric-sql/pglite";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";

const m = vi.hoisted(() => ({ db: null as unknown, person: "u1" as string | null, live: false }));
vi.mock("@/lib/db", async () => ({ schema: await import("@/lib/db/schema"), get db() { return m.db; } }));
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: async () => m.person }));
vi.mock("@/lib/assistants/enabled", () => ({ assistantsEnabled: () => true }));
vi.mock("@/lib/assistants/store", () => ({ assistantById: async () => null }));
vi.mock("@/lib/agent/direcciones", () => ({ hayTurnoVivoEnElChat: () => m.live }));
vi.mock("@/lib/projects/acceso", () => ({ exigirAcceso: async (_p: string, who: string) => (who === "u1" ? { rol: "dueno", duenoId: "u1" } : new Response(null, { status: 404 })) }));

const { GET, POST } = await import("./route");
const { deshacerTurno, turnosDeshacibles, ultimoTurnoDeshacible } = await import("@/lib/projects/deshacer-turno");
const { originalRowId } = await import("@/lib/projects/copied-row");

let pg: PGlite;
/** The table as the schema says it is, without what ties it to others. */
async function create(table: PgTable) {
  const { name, columns } = getTableConfig(table);
  await pg.exec(`create table "${name}" (${columns.map((c) => `"${c.name}" ${c.getSQLType()}${c.primary ? " primary key" : ""}${/createdAt|updatedAt|lastActiveAt/.test(c.name) ? " default now()" : c.name === "titleAttempts" || c.name === "childWakes" ? " default 0" : c.name === "title" ? " default ''" : ""}`).join(", ")})`);
}
const ids = ["t1", "t2", "t3"];
beforeEach(async () => {
  m.person = "u1";
  m.live = false;
  pg = new PGlite();
  for (const t of [schema.projects, schema.projectChatMessages, schema.projectTurnChanges, schema.projectFiles, schema.projectFileVersions, schema.projectVersions, schema.agentChats]) await create(t);
  await pg.exec(`create unique index on "projectFiles" ("projectId", "path")`);
  m.db = drizzle(pg, { schema });
  await pg.query(`insert into "projects" ("id", "userId", "data", "updatedAt") values ('p1', 'u1', $1, now())`, [JSON.stringify({ html: "C" })]);
  await pg.exec(`
    insert into "projectFiles" ("projectId", "path", "content") values ('p1', '/css/x.css', 'x');
    insert into "agentChats" ("id", "projectId", "title", "mode", "createdBy") values ('c1', 'p1', 'Panadería', 'mini', 'u1');
    insert into "projectChatMessages" ("id", "projectId", "conversation", "userText", "assistantReasoning", "status", "createdAt") values
      ('t1', 'p1', 'c1', 'uno', 'hecho', 'applied', '2026-12-28 10:00'), ('t2', 'p1', 'c1', 'dos', 'hecho', 'applied', '2026-12-28 10:01'), ('t3', 'p1', 'c1', 'tres', 'hecho', 'applied', '2026-12-28 10:02');
    insert into "projectTurnChanges" ("id", "projectId", "turnId", "path", "contentBefore", "contentAfter", "undoable", "createdAt") values
      ('x1', 'p1', 't1', '/index.html', '0', 'A', true, '2026-12-28 10:00:30'), ('x2', 'p1', 't2', '/index.html', 'A', 'B', true, '2026-12-28 10:01:30'),
      ('x3', 'p1', 't3', '/index.html', 'B', 'C', true, '2026-12-28 10:02:30'), ('x4', 'p1', 't3', '/css/x.css', null, 'x', true, '2026-12-28 10:02:30');
  `);
});
const ctx = { params: Promise.resolve({ id: "c1" }) };
const look = (turn: string) => GET(new Request(`https://x.test/api/chats/c1/rewind?turn=${turn}`), ctx);
const go = (turnId: string, files: boolean) => POST(new Request("https://x.test/api/chats/c1/rewind", { method: "POST", body: JSON.stringify({ turnId, files }) }), ctx);
const rows = async (chat: string) => (await pg.query<{ id: string; userText: string }>(`select "id", "userText" from "projectChatMessages" where "conversation" = $1 order by "createdAt"`, [chat])).rows;
const html = async () => (await pg.query<{ data: { html: string } }>(`select "data" from "projects"`)).rows[0]!.data.html;
const files = async () => (await pg.query<{ path: string }>(`select "path" from "projectFiles"`)).rows.map((f) => f.path);
const chats = async () => (await pg.query<{ id: string }>(`select "id" from "agentChats" where "deletedAt" is null`)).rows.length;

describe("going back to before a message", () => {
  it("only the conversation: a new chat with what came before, and nothing else moves", async () => {
    const res = await go("t2", false);
    expect(res.status).toBe(201);
    const { id, undone } = (await res.json()) as { id: string; undone?: unknown };
    expect(undone).toBeUndefined();
    expect((await rows(id)).map((r) => r.userText)).toEqual(["uno"]);
    expect((await rows("c1")).map((r) => r.id)).toEqual(ids);
    expect(await html()).toBe("C");
    expect((await pg.query(`select "title", "mode" from "agentChats" where "id" = $1`, [id])).rows[0]).toEqual({ title: "Panadería", mode: "mini" });
  });

  it("from the first one, an empty chat with no title", async () => {
    const { id } = (await (await go("t1", false)).json()) as { id: string };
    expect(await rows(id)).toEqual([]);
    expect((await pg.query(`select "title" from "agentChats" where "id" = $1`, [id])).rows[0]).toEqual({ title: "" });
  });

  it("🔴 with the changes: the pages and the files as they were, and undoing it brings them back", async () => {
    expect(await (await look("t2")).json()).toEqual({ files: [{ path: "/css/x.css", gone: true }, { path: "/index.html", gone: false }].sort((a, b) => (a.path < b.path ? 1 : -1)), stays: [] });
    const { id, undone } = (await (await go("t2", true)).json()) as { id: string; undone: { pages: unknown; folder: boolean; undoId: string } };
    expect(undone).toMatchObject({ pages: [{ page: null, html: "A" }], folder: true });
    expect([await html(), await files()]).toEqual(["A", []]);
    expect(await turnosDeshacibles("p1", ids)).toEqual(new Set(["t1"]));
    // In the new chat, the copy of the first turn is still the one that can be undone.
    const [copy] = await rows(id);
    expect(copy!.id).not.toBe("t1");
    expect(originalRowId(copy!.id)).toBe("t1");
    expect(await ultimoTurnoDeshacible("p1", copy!.id)).toBe("t1");
    expect((await deshacerTurno({ projectId: "p1", userId: "u1", turnId: undone.undoId })).ok).toBe(true);
    expect([await html(), await files()]).toEqual(["C", ["/css/x.css"]]);
    expect((await deshacerTurno({ projectId: "p1", userId: "u1", turnId: copy!.id })).ok).toBe(false);
  });

  it("🔴 if somebody edited it since, nothing goes back and no chat is left behind", async () => {
    await pg.query(`update "projects" set "data" = $1`, [JSON.stringify({ html: "by hand" })]);
    expect(await (await look("t2")).json()).toEqual({ cant: "clash", names: ["/index.html"] });
    const res = await go("t2", true);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "cant", cant: "clash", names: ["/index.html"] });
    expect([await html(), await files(), await chats()]).toEqual(["by hand", ["/css/x.css"], 1]);
  });

  it("says so when how it was is no longer kept", async () => {
    await pg.exec(`delete from "projectTurnChanges" where "turnId" in ('t1', 't2')`);
    expect(await (await look("t2")).json()).toEqual({ cant: "unknown" });
    expect(((await (await look("t3")).json()) as { files: unknown[] }).files).toHaveLength(2);
  });

  it("not while it works, nor for others, nor from what a person didn't write", async () => {
    await pg.exec(`update "projectChatMessages" set "origen" = '{"kind":"scheduled"}' where "id" = 't3'`);
    expect((await go("t3", false)).status).toBe(404);
    expect((await go("nope", false)).status).toBe(404);
    m.live = true;
    expect((await go("t2", false)).status).toBe(409);
    m.person = "u2";
    expect((await go("t2", false)).status).toBe(404);
    m.person = null;
    expect((await look("t2")).status).toBe(401);
    expect(await chats()).toBe(1);
  });
});
