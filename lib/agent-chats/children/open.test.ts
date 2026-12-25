// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { decodeBrief, type ChildState } from "./policy";
import { openChildChat, type OpenDeps } from "./open";

const PARENT = { id: "a", projectId: "p1", assistantId: null, parentChatId: null, title: "Tienda", customTitle: null, lastPersonAt: new Date("2026-12-24T10:00:00Z") };

function world(o: { working?: number; started?: number; parent?: object | null } = {}) {
  const rows: { id: string; parentChatId: string | null; childState: ChildState | null }[] = [{ id: "a", parentChatId: null, childState: null }];
  for (let i = 0; i < (o.working ?? 0); i++) rows.push({ id: `w${i}`, parentChatId: "a", childState: "working" });
  let n = 0;
  const sent: Record<string, unknown>[] = [];
  const deps = {
    getChat: vi.fn(async () => (o.parent === undefined ? PARENT : o.parent)),
    family: vi.fn(async () => [...rows]),
    startsSince: vi.fn(async () => o.started ?? 0),
    createChat: vi.fn(async (_owner: unknown, opts: { title?: string; parentChatId?: string }) => {
      await new Promise((r) => setTimeout(r, 1));
      const row = { id: `n${n++}`, title: opts.title, parentChatId: opts.parentChatId ?? null, childState: "working" as const };
      rows.push(row);
      return row;
    }),
    addMessage: vi.fn(async (m: Record<string, unknown>) => (sent.push(m), { ...m, id: "m" })),
    firstWritten: vi.fn(async () => "Reparte la ortografía en dos chats" as string | null),
    deliver: vi.fn(async () => "waking"),
    drop: vi.fn(async () => {}),
  };
  return { deps: deps as unknown as OpenDeps, raw: deps, sent };
}

const INPUT = { parentChatId: "a", projectId: "p1", personId: "u1", title: "Envíos", message: "Escribe /envios", background: "Velas a mano", mode: "mini" as const, locale: "es" };

describe("opening a child chat", () => {
  it("is born under its parent, working, in its mode, and with nobody having written in it", async () => {
    const w = world();
    expect(await openChildChat(INPUT, w.deps)).toEqual({ ok: true, chatId: "n0", title: "Envíos" });
    expect(w.raw.createChat).toHaveBeenCalledWith(
      { projectId: "p1", assistantId: null },
      { createdBy: "u1", title: "Envíos", byPerson: false, parentChatId: "a", mode: "mini", childState: "working" },
    );
    expect(w.sent[0]).toMatchObject({ kind: "brief", ownerWords: null, fromChatId: "a", toChatId: "n0", senderUserId: "u1", priority: "after_turn" });
    expect(decodeBrief(w.sent[0]!.text as string)).toEqual({ message: "Escribe /envios", background: "Velas a mano" });
    expect(w.raw.deliver).toHaveBeenCalledOnce();
  });

  it("a parent with no title yet goes by the first thing written in it, as in the list", async () => {
    const fresh = world({ parent: { ...PARENT, title: "" } });
    await openChildChat(INPUT, fresh.deps);
    expect(fresh.raw.deliver).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ fromTitle: "Reparte la ortografía en dos chats" }));
    const named = world();
    await openChildChat(INPUT, named.deps);
    expect(named.raw.deliver).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ fromTitle: "Tienda" }));
    expect(named.raw.firstWritten).not.toHaveBeenCalled();
  });

  it("five of a family at once, and ten since the person last wrote", async () => {
    const five = world({ working: 5 });
    expect(await openChildChat(INPUT, five.deps)).toEqual({ ok: false, error: "too_many_working" });
    expect(five.raw.createChat).not.toHaveBeenCalled();
    const ten = world({ started: 10 });
    expect(await openChildChat(INPUT, ten.deps)).toEqual({ ok: false, error: "too_many_started" });
    expect(ten.raw.startsSince).toHaveBeenCalledWith("a", PARENT.lastPersonAt);
  });

  it("six asked for at the same time are five", async () => {
    const w = world();
    const all = await Promise.all(Array.from({ length: 6 }, () => openChildChat(INPUT, w.deps)));
    expect(all.filter((r) => r.ok)).toHaveLength(5);
  });

  it("a parent that is gone, another project's or an agent's opens nothing", async () => {
    for (const parent of [null, { ...PARENT, projectId: "p2" }, { ...PARENT, assistantId: "lucia" }]) {
      expect(await openChildChat(INPUT, world({ parent }).deps)).toEqual({ ok: false, error: "parent_gone" });
    }
  });

  it("an assignment that couldn't be written leaves no chat behind", async () => {
    const w = world();
    w.raw.addMessage.mockRejectedValueOnce(new Error("db"));
    await expect(openChildChat(INPUT, w.deps)).rejects.toThrow("db");
    expect(w.raw.drop).toHaveBeenCalledWith("n0");
  });
});
