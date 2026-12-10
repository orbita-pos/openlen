// @vitest-environment node
//
// PGlite integration tests for `chatPeerMessages` (Paso 2b): atomic claim, human-turn cap reset,
// boot resume expiration, and strict cross-project co-membership isolation for `listReachableChats`.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { CREATE_AGENT_CHATS, CREATE_CHAT_PEER_MESSAGES } from "@/scripts/agent-chats-migrate-sql";
import { _vaciarTodo, abrirTurno } from "@/lib/agent/direcciones";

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

beforeEach(async () => {
  _vaciarTodo();
  pg = new PGlite();
  await pg.exec(`
    create table "users" ("id" text primary key);
    create table "projects" ("id" text primary key, "userId" text not null, "title" text not null default '');
    create table "projectMembers" ("projectId" text not null, "userId" text not null, "rol" text not null);
    create table "projectChatMessages" (
      "id" text primary key,
      "projectId" text not null,
      "conversation" text,
      "origen" jsonb,
      "createdAt" timestamp with time zone not null default now()
    );
    insert into "users" values ('u1'), ('u2');
    insert into "projects" values ('p1', 'u1', 'Bakery'), ('p2', 'u1', 'Shop'), ('p3', 'u2', 'Private');
    insert into "projectMembers" values ('p1', 'u2', 'editor');
  `);
  for (const s of [...CREATE_AGENT_CHATS, ...CREATE_CHAT_PEER_MESSAGES]) await pg.exec(s);
  await pg.exec(`
    insert into "agentChats" ("id", "projectId", "title", "lastActiveAt", "lastPersonAt") values
      ('c1', 'p1', 'Header', '2026-12-09T10:00:00Z', '2026-12-09T10:00:00Z'),
      ('c2', 'p1', 'Footer', '2026-12-09T11:00:00Z', '2026-12-09T11:00:00Z'),
      ('c3', 'p2', 'Cart',   '2026-12-09T12:00:00Z', '2026-12-09T12:00:00Z'),
      ('c4', 'p3', 'Secret', '2026-12-09T12:30:00Z', '2026-12-09T12:30:00Z');
  `);
  base.db = drizzle(pg, { schema });
});

describe("chatPeerMessages store (PGlite)", () => {
  it("lists same-project and cross-project editable chats with busy/idle state and enforces user isolation", async () => {
    abrirTurno("turn-live", "u1", Date.now(), { projectId: "p1", conversation: "c2" });

    // Owner u1 sees c2 (same project, busy) then c3 (other own project, idle) — never u2's private p3.
    const forOwner = await store.listReachableChats({
      userId: "u1",
      currentChatId: "c1",
      currentProjectId: "p1",
      currentAssistantId: null,
    });
    expect(forOwner.map((c) => [c.id, c.status, c.sameProject])).toEqual([
      ["c2", "busy", true],
      ["c3", "idle", false],
    ]);

    // Member u2 (editor on p1, owner of p3) sees c2 (p1) and c4 (p3), NEVER u1's private p2.
    const forMember = await store.listReachableChats({
      userId: "u2",
      currentChatId: "c1",
      currentProjectId: "p1",
      currentAssistantId: null,
    });
    expect(forMember.map((c) => c.id)).toEqual(["c2", "c4"]);
  });

  it("claims messages atomically once, resets pair count after a human turn, and expires stale rows on resume", async () => {
    const m1 = await store.addPeerMessage({
      fromProjectId: "p1",
      toProjectId: "p1",
      fromChatId: "c1",
      toChatId: "c2",
      senderUserId: "u1",
      text: "Check the footer",
      ownerWords: null,
      priority: "now",
      hopChain: ["c1"],
    });
    expect(await store.messagesBetweenSince("c1", "c2", null)).toBe(1);

    const firstClaim = await store.claimForChat("c2", "row-1", new Date());
    expect(firstClaim.map((r) => r.id)).toEqual([m1.id]);
    const secondClaim = await store.claimForChat("c2", "row-2", new Date());
    expect(secondClaim).toEqual([]);

    // Release back to held (e.g. no credits) -> next claim picks it up again.
    await store.releaseToHeld([m1.id], "no_credits");
    const thirdClaim = await store.claimForChat("c2", "row-3", new Date());
    expect(thirdClaim.map((r) => r.id)).toEqual([m1.id]);

    // Human message in c2 (`lastPersonAt` bumped via touchChat) resets the count since human to 0.
    const future = new Date(Date.now() + 60_000);
    await pg.query(`update "agentChats" set "lastPersonAt" = $1 where "id" = 'c2'`, [future]);
    const lastHuman = await store.lastHumanMessageAt("c1", "c2");
    expect(lastHuman).not.toBeNull();
    expect(await store.messagesBetweenSince("c1", "c2", lastHuman)).toBe(0);

    // Boot resume expires delivering rows older than 24 h and returns recent delivering rows.
    const stale = await store.addPeerMessage({
      fromProjectId: "p1",
      toProjectId: "p1",
      fromChatId: "c1",
      toChatId: "c2",
      senderUserId: "u1",
      text: "Old in-flight",
      ownerWords: null,
      priority: "now",
      hopChain: ["c1"],
    });
    const fresh = await store.addPeerMessage({
      fromProjectId: "p1",
      toProjectId: "p1",
      fromChatId: "c1",
      toChatId: "c2",
      senderUserId: "u1",
      text: "Fresh in-flight",
      ownerWords: null,
      priority: "now",
      hopChain: ["c1"],
    });
    const now = new Date();
    await store.markDelivering(stale.id, new Date(now.getTime() - 25 * 3_600_000));
    await store.markDelivering(fresh.id, new Date(now.getTime() - 10 * 60_000));
    const resumed = await store.toResume(now);
    expect(resumed.map((r) => r.id)).toEqual([fresh.id]);
  });

  it("loads delivered mid-turn peer messages by readByRow with cross-project titles for reload hydration", async () => {
    const midSame = await store.addPeerMessage({
      fromProjectId: "p1",
      toProjectId: "p1",
      fromChatId: "c1",
      toChatId: "c2",
      senderUserId: "u1",
      text: "Usa el nuevo espaciado",
      summary: "Nuevo espaciado",
      ownerWords: null,
      priority: "now",
      hopChain: ["c1"],
    });
    const midCross = await store.addPeerMessage({
      fromProjectId: "p2",
      toProjectId: "p1",
      fromChatId: "c3",
      toChatId: "c2",
      senderUserId: "u1",
      text: "El checkout ya usa USD",
      summary: "Checkout en USD",
      ownerWords: null,
      priority: "now",
      hopChain: ["c3"],
    });
    const t1 = new Date("2026-12-09T13:00:00Z");
    const t2 = new Date("2026-12-09T13:01:00Z");
    await store.markDeliveredMidTurn(midSame.id, "row-live-1", t1);
    await store.markDeliveredMidTurn(midCross.id, "row-live-1", t2);

    const byRow = await store.deliveredPeerMessagesByRow(["row-live-1", "row-empty"], "p1");
    expect(byRow.has("row-empty")).toBe(false);
    expect(byRow.get("row-live-1")).toEqual([
      {
        fromChatId: "c1",
        fromTitle: "Header",
        fromProjectId: "p1",
        summary: "Nuevo espaciado",
        text: "Usa el nuevo espaciado",
      },
      {
        fromChatId: "c3",
        fromTitle: "Cart",
        fromProjectId: "p2",
        fromProjectTitle: "Shop",
        summary: "Checkout en USD",
        text: "El checkout ya usa USD",
      },
    ]);
  });
});
