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

const cards = await import("./proposals");

let pg: PGlite;
beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "users" ("id" text primary key);
    create table "projects" ("id" text primary key, "userId" text not null, "title" text not null default '');
    insert into "users" values ('u1'), ('u2');
    insert into "projects" values ('p1', 'u1', 'Bakery');`);
  for (const s of [...CREATE_AGENT_CHATS, ...CREATE_CHAT_PEER_MESSAGES, ...CREATE_CHAT_PROPOSALS]) await pg.exec(s);
  await pg.exec(`insert into "agentChats" ("id", "projectId", "title") values ('a', 'p1', 'a')`);
  base.db = drizzle(pg, { schema });
});

const propose = () => cards.insertProposal({ projectId: "p1", chatId: "a", chatRowId: "row", personId: "u1", title: "Envíos", message: "m", background: "b", model: null });
const opens = () => vi.fn(async (_i: object) => ({ ok: true as const, chatId: "n1", title: "Envíos" }));

describe("the card of a proposed chat", () => {
  it("🔴 pressed twice at once opens one chat", async () => {
    const card = await propose();
    const open = opens();
    const both = await Promise.all([cards.pressProposal(card.id, "u1", "open", "es", open), cards.pressProposal(card.id, "u1", "open", "es", open)]);
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]![0]).toMatchObject({ parentChatId: "a", background: "b", personId: "u1", locale: "es" });
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await cards.proposalsOfChat("a", "u1")).toEqual([expect.objectContaining({ state: "opened", openedChatId: "n1" })]);
  });

  it("another person doesn't see it nor press it", async () => {
    const card = await propose();
    const open = opens();
    expect(await cards.pressProposal(card.id, "u2", "open", null, open)).toEqual({ ok: false, error: "not_found" });
    expect(await cards.proposalsOfChat("a", "u2")).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it("a week later it opens nothing", async () => {
    const card = await propose();
    await pg.exec(`update "chatProposals" set "createdAt" = now() - interval '8 days'`);
    const open = opens();
    expect(await cards.pressProposal(card.id, "u1", "open", null, open)).toMatchObject({ ok: false, error: "already_settled", proposal: { state: "expired" } });
    expect(open).not.toHaveBeenCalled();
  });

  it("with no room, or if opening breaks, it can be pressed again", async () => {
    const card = await propose();
    expect(await cards.pressProposal(card.id, "u1", "open", null, async () => ({ ok: false, error: "too_many_working" }))).toMatchObject({ ok: false, error: "too_many_working", proposal: { state: "proposed" } });
    await expect(cards.pressProposal(card.id, "u1", "open", null, async () => { throw new Error("db"); })).rejects.toThrow("db");
    expect(await cards.pressProposal(card.id, "u1", "open", null, opens())).toMatchObject({ ok: true });
  });

  it("«not now» and taking it back settle it; one opened by Len is born opened", async () => {
    const [no, back] = [await propose(), await propose()];
    expect(await cards.pressProposal(no.id, "u1", "dismiss", null, opens())).toMatchObject({ ok: true, proposal: { state: "dismissed" } });
    expect(await cards.withdrawProposal(back.id, "other", "u1")).toBeNull();
    expect(await cards.withdrawProposal(back.id, "a", "u1")).toMatchObject({ state: "withdrawn" });
    expect(await cards.withdrawProposal(back.id, "a", "u1")).toBeNull();
    const direct = await cards.insertProposal({ projectId: "p1", chatId: "a", chatRowId: "row", personId: "u1", title: "t", message: "m", background: "b", model: "len-spark", openedChatId: "n2" });
    expect(direct).toMatchObject({ state: "opened", openedChatId: "n2", model: "len-spark" });
  });
});
