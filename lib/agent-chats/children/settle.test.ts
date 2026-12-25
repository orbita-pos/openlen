// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { decodeReport, type ChildState } from "./policy";
import { childTurnEnded, settleChildrenLeftWorking, wakeParentIfReady, type ResumeChildrenDeps } from "./settle";

type Msg = { id: string; fromChatId: string; toChatId: string; text: string; wakes: boolean; status: string };

/** A parent «a» with two children, in memory. */
function world() {
  const chats = new Map<string, { id: string; projectId: string; parentChatId: string | null; childState: ChildState | null; createdBy: string }>();
  for (const [id, parentChatId, childState] of [["a", null, null], ["b", "a", "working"], ["c", "a", "working"]] as const) {
    chats.set(id, { id, projectId: "p1", parentChatId, childState, createdBy: "u1" });
  }
  const msgs: Msg[] = [];
  const unread = (m: Msg) => m.status === "pending" || m.status === "held";
  let wakes = 10;
  const deps = {
    getChat: async (id: string) => chats.get(id) ?? null,
    setChildState: async (id: string, s: ChildState | null) => void (chats.get(id)!.childState = s),
    supersedeReports: async (from: string, to: string) => {
      const old = msgs.filter((m) => m.fromChatId === from && m.toChatId === to && unread(m));
      for (const m of old) m.status = "expired";
      return old.some((m) => m.wakes);
    },
    childrenWorking: async (id: string) => [...chats.values()].filter((c) => c.parentChatId === id && c.childState === "working").length,
    unreadReports: async (id: string) => msgs.filter((m) => m.toChatId === id && unread(m)),
    parentsWithReports: async () => [...new Set(msgs.filter((m) => unread(m) && m.wakes).map((m) => m.toChatId))],
    takeWake: async () => wakes-- > 0,
    markReportsDelivering: async (ids: readonly string[]) => void msgs.filter((m) => ids.includes(m.id)).forEach((m) => (m.status = "delivering")),
    addMessage: async (m: Omit<Msg, "id" | "status">) => {
      const row = { ...m, id: `m${msgs.length}`, status: "pending" };
      msgs.push(row);
      return row;
    },
    hold: async (ids: readonly string[]) => void msgs.filter((m) => ids.includes(m.id)).forEach((m) => (m.status = "held")),
    deliver: vi.fn(async (_rows: readonly Msg[]) => "waking" as const),
    workingChildren: async () => [...chats.values()].filter((c) => c.childState === "working"),
    hasIncoming: vi.fn(async (_id: string) => false),
    isLive: vi.fn((_id: string) => false),
  };
  return { chats, msgs, raw: deps, deps: deps as unknown as ResumeChildrenDeps, spend: () => (wakes = 0) };
}

const end = (chatId: string, o: Partial<Parameters<typeof childTurnEnded>[0]> = {}) => ({ chatId, personId: "u1", byPerson: false, how: "done" as const, text: `listo ${chatId}`, files: [], locale: "es", ...o });

let w: ReturnType<typeof world>;
beforeEach(() => void (w = world()));

describe("a child's turn ended", () => {
  it("🔴 the parent wakes once, when nobody works any more, with everything they left", async () => {
    await childTurnEnded(end("b"), w.deps);
    expect(w.chats.get("b")!.childState).toBe("done");
    expect(w.raw.deliver).not.toHaveBeenCalled();
    await childTurnEnded(end("c", { how: "waiting" }), w.deps);
    expect(w.raw.deliver).toHaveBeenCalledOnce();
    expect(w.raw.deliver.mock.calls[0]![0].map((m) => decodeReport(m.text).text)).toEqual(["listo b", "listo c"]);
  });

  it("two ending at the same instant are still one wake", async () => {
    await Promise.all([childTurnEnded(end("b"), w.deps), childTurnEnded(end("c"), w.deps)]);
    expect(w.raw.deliver).toHaveBeenCalledOnce();
    expect(w.raw.deliver.mock.calls[0]![0]).toHaveLength(2);
  });

  it("one that stopped, or whose person was there, waits for the parent's next turn", async () => {
    w.chats.get("c")!.childState = null;
    await childTurnEnded(end("b", { how: "stopped", reason: "no_credits" }), w.deps);
    await childTurnEnded(end("c", { byPerson: true }), w.deps);
    expect(w.raw.deliver).not.toHaveBeenCalled();
    expect(w.msgs.map((m) => [m.status, m.wakes])).toEqual([["held", false], ["held", false]]);
  });

  it("a newer account replaces the unread one, and still wakes if that one was to", async () => {
    await childTurnEnded(end("b"), w.deps);
    await childTurnEnded(end("b", { byPerson: true, text: "corregido" }), w.deps);
    await childTurnEnded(end("c", { how: "stopped" }), w.deps);
    expect(w.raw.deliver).toHaveBeenCalledOnce();
    expect(w.raw.deliver.mock.calls[0]![0].map((m) => decodeReport(m.text).text)).toEqual(["corregido", "listo c"]);
  });

  it("with its wakes spent, the parent is left alone and the results wait", async () => {
    w.spend();
    w.chats.get("c")!.childState = null;
    await childTurnEnded(end("b"), w.deps);
    expect(w.raw.deliver).not.toHaveBeenCalled();
    expect(w.msgs[0]!.status).toBe("held");
    expect(await wakeParentIfReady("a", null, w.deps)).toBe("capped");
  });

  it("a chat nobody opened leaves nothing", async () => {
    await childTurnEnded(end("a"), w.deps);
    expect(w.msgs).toEqual([]);
  });
});

describe("after a restart", () => {
  it("a child it cut stops; one that runs or has something coming is left; the parent hears of what had ended", async () => {
    w.raw.hasIncoming.mockImplementation(async (id: string) => id === "b");
    expect(await settleChildrenLeftWorking(w.deps)).toBe(1);
    expect([w.chats.get("b")!.childState, w.chats.get("c")!.childState]).toEqual(["working", "stopped"]);
    expect(decodeReport(w.msgs[0]!.text)).toMatchObject({ how: "stopped", reason: "interrupted" });

    const again = world();
    again.chats.get("b")!.childState = "done";
    again.msgs.push({ id: "old", fromChatId: "b", toChatId: "a", text: "{}", wakes: true, status: "held" });
    await settleChildrenLeftWorking(again.deps);
    expect(again.raw.deliver).toHaveBeenCalledOnce();
    expect(again.raw.deliver.mock.calls[0]![0]).toHaveLength(2);
  });
});
