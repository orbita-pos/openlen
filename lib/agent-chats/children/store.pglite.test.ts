// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { CREATE_AGENT_CHATS, CREATE_CHAT_PEER_MESSAGES, CREATE_CHAT_PROPOSALS } from "@/scripts/agent-chats-migrate-sql";

const base = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return { schema: s, get db() { return base.db; } };
});

const chats = await import("../store");
const peers = await import("../peer-messages/store");
const store = await import("./store");

const OWNER = { projectId: "p1", assistantId: null };
const born = (id: string, parentChatId: string | null, more = "") =>
  `insert into "agentChats" ("id", "projectId", "title", "parentChatId") values ('${id}', 'p1', '${id}', ${parentChatId ? `'${parentChatId}'` : "null"}); ${more}`;

let pg: PGlite;
beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "users" ("id" text primary key);
    create table "projects" ("id" text primary key, "userId" text not null, "title" text not null default '');
    insert into "users" values ('u1');
    insert into "projects" values ('p1', 'u1', 'Bakery');`);
  // Twice: the deploy runs it again.
  for (let i = 0; i < 2; i++) for (const s of [...CREATE_AGENT_CHATS, ...CREATE_CHAT_PEER_MESSAGES, ...CREATE_CHAT_PROPOSALS]) await pg.exec(s);
  await pg.exec(born("a", null) + born("b", "a") + born("c", "b"));
  base.db = drizzle(pg, { schema });
});

const message = (kind: "message" | "brief" | "report", from = "b", to = "a", wakes = false) =>
  peers.addPeerMessage({
    fromProjectId: "p1", toProjectId: "p1", fromChatId: from, toChatId: to, senderUserId: "u1",
    text: "x", ownerWords: null, priority: "now", hopChain: [], kind, wakes,
  });

describe("child chats in the database", () => {
  it("a chat is born under its parent, with its mode and already working", async () => {
    const row = await chats.createChat(OWNER, { createdBy: "u1", title: "Envíos", byPerson: false, parentChatId: "a", mode: "mini", childState: "working" });
    expect(row).toMatchObject({ parentChatId: "a", mode: "mini", childState: "working", childWakes: 0, lastPersonAt: null });
  });

  it("deleting a chat moves its children one step up", async () => {
    await chats.softDeleteChat("b");
    expect((await chats.getChat("c"))!.parentChatId).toBe("a");
    await chats.softDeleteChat("a");
    expect((await chats.getChat("c"))!.parentChatId).toBeNull();
  });

  it("ten wakes since the person last wrote, and their message gives them back", async () => {
    for (let i = 0; i < 10; i++) expect(await store.takeWake("a")).toBe(true);
    expect(await store.takeWake("a")).toBe(false);
    await chats.touchChat("a", "server");
    expect(await store.takeWake("a")).toBe(false);
    await chats.touchChat("a", "person");
    expect(await store.takeWake("a")).toBe(true);
  });

  it("briefs and reports don't spend the four messages of a pair", async () => {
    await message("brief", "a", "b");
    await message("report");
    await message("message");
    expect(await peers.messagesBetweenSince("a", "b", null)).toBe(1);
  });

  it("what waits is read by the parent's next turn; what is on its way, only by the turn that carries it", async () => {
    const quiet = await message("report", "b", "a", false);
    await peers.hold([quiet.id], "report");
    expect(await store.parentsWithReports()).toEqual([]);
    const loud = await message("report", "c", "a", true);
    await peers.hold([loud.id], "report");
    expect(await store.parentsWithReports()).toEqual(["a"]);
    expect((await store.unreadReports("a")).map((r) => [r.id, r.wakes])).toEqual([[quiet.id, false], [loud.id, true]]);

    await store.markReportsDelivering([loud.id]);
    expect((await store.unreadReports("a")).map((r) => r.id)).toEqual([quiet.id]);
    expect((await peers.claimForChat("a", "person", new Date(), { rideAlong: true })).map((r) => r.id)).toEqual([quiet.id]);
    expect((await peers.claimForChat("a", "server", new Date())).map((r) => r.id)).toEqual([loud.id]);
  });

  it("a newer account of a chat replaces the one nobody read, and owes its wake", async () => {
    const first = await message("report", "b", "a", true);
    await peers.hold([first.id], "report");
    expect(await store.supersedeReports("b", "a")).toBe(true);
    expect(await store.unreadReports("a")).toEqual([]);
    expect(await store.supersedeReports("b", "a")).toBe(false);
  });

  it("knows who still works, and what is on its way to a chat", async () => {
    await store.setChildState("b", "working");
    expect(await store.childrenWorking("a")).toBe(1);
    await chats.softDeleteChat("b");
    expect(await store.childrenWorking("a")).toBe(0);
    const m = await message("brief", "a", "c");
    expect(await store.hasIncoming("c")).toBe(false);
    await peers.markDelivering(m.id, new Date());
    expect(await store.hasIncoming("c")).toBe(true);
  });

  it("opening a chat clears what it had to say, never that it works", async () => {
    for (const state of ["done", "waiting", "stopped"] as const) {
      await store.setChildState("b", state);
      await store.clearSeenState("b");
      expect((await chats.getChat("b"))!.childState).toBeNull();
    }
    await store.setChildState("b", "working");
    await store.clearSeenState("b");
    expect((await chats.getChat("b"))!.childState).toBe("working");
    expect((await store.workingChildren()).map((r) => r.id)).toEqual(["b"]);
  });

  it("counts what a chat opened since the person last wrote", async () => {
    expect(await store.startsSince("a", null)).toBe(1);
    expect(await store.startsSince("a", new Date(Date.now() + 60_000))).toBe(0);
    await chats.softDeleteChat("b");
    // «c» moved up and «b» still counts: deleting is no way to open more.
    expect(await store.startsSince("a", null)).toBe(2);
  });
});
