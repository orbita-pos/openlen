// @vitest-environment jsdom
//
// THE PANEL'S CHATS (spec local 2026-11-28-varios-chats-como-claude-code): ✎ opens the new chat; deleting the open one
// opens the newest left; a chat adopted from a turn doesn't remount the view.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { useChatSessions, type ChatSessions } from "./use-chat-sessions";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let hook: ChatSessions | null = null;
function Probe({ initial }: { initial: string | null }) {
  hook = useChatSessions({ projectId: "p1" }, initial);
  return null;
}
const roots: Root[] = [];
async function montar(initial: string | null) {
  const host = document.createElement("div");
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(<Probe initial={initial} />));
}

let list = [
  { id: "a", title: "A", lastActiveAt: "2026-11-28T12:05:00Z", working: false },
  { id: "b", title: "B", lastActiveAt: "2026-11-28T12:01:00Z", working: false },
];
beforeEach(() => {
  list = [
    { id: "a", title: "A", lastActiveAt: "2026-11-28T12:05:00Z", working: false },
    { id: "b", title: "B", lastActiveAt: "2026-11-28T12:01:00Z", working: false },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/chats?")) return Response.json({ sessions: list });
      if (url === "/api/chats" && init?.method === "POST") return Response.json({ id: "fresh" }, { status: 201 });
      if (init?.method === "DELETE") {
        list = list.filter((s) => !url.includes(`/${s.id}`));
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/messages")) return Response.json({ chatHistory: [{ id: `${url.split("/")[3]}-t1` }] });
      return new Response(null, { status: 404 });
    }),
  );
});
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  vi.unstubAllGlobals();
  hook = null;
});

describe("useChatSessions", () => {
  it("create opens a local empty draft without hitting POST /api/chats, and repeated clicks are a no-op", async () => {
    await montar("a");
    await act(async () => void (await hook!.create()));
    expect(hook!.open).toMatchObject({ id: null, history: [], draft: true, slot: 1 });
    // Clicking "New chat" repeatedly never creates empty DB rows or remounts the draft.
    await act(async () => void (await hook!.create()));
    await act(async () => void (await hook!.create()));
    expect(hook!.open).toMatchObject({ id: null, history: [], draft: true, slot: 1 });
    const postCalls = (fetch as unknown as { mock: { calls: [string, RequestInit | undefined][] } }).mock.calls.filter(
      ([u, init]) => u === "/api/chats" && init?.method === "POST",
    );
    expect(postCalls).toHaveLength(0);
    // Adopting the server id after the first message keeps the slot and clears draft.
    await act(async () => hook!.adopt("fresh"));
    expect(hook!.open).toMatchObject({ id: "fresh", draft: false, slot: 1 });
  });

  it("removing the open chat opens the newest remaining one", async () => {
    await montar("a");
    await act(async () => void (await hook!.openChat("a")));
    await act(async () => void (await hook!.remove("a")));
    expect(hook!.open.id).toBe("b");
    expect(hook!.open.history).toEqual([{ id: "b-t1" }]);
  });

  // Final review I4: the parent's history may be another chat's (the fallback moved); the open chat brings its own.
  it("refresh loads the open chat's own history even before any switch", async () => {
    await montar("a");
    expect(hook!.open.history).toBeNull();
    await act(async () => void (await hook!.refresh()));
    expect(hook!.open).toMatchObject({ id: "a", history: [{ id: "a-t1" }], slot: 0 });
  });

  // Found with real turns: the title is written seconds after the turn, and the list kept «Chat nuevo». Like Claude
  // Code's session list, the title shows when it arrives: the list asks again while one is pending, a few times at most.
  it("asks again while a chat's title is pending, and stops when it arrives", async () => {
    vi.useFakeTimers();
    try {
      list = [{ id: "a", title: "", lastActiveAt: "2026-11-28T12:05:00Z", working: false, titlePending: true } as (typeof list)[number]];
      await montar("a");
      const calls = () => (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) => u.startsWith("/api/chats?")).length;
      expect(calls()).toBe(1);
      list = [{ id: "a", title: "Horario", lastActiveAt: "2026-11-28T12:05:00Z", working: false, titlePending: false } as (typeof list)[number]];
      await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
      expect(calls()).toBe(2);
      expect(hook!.sessions?.[0]?.title).toBe("Horario");
      for (let i = 0; i < 10; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
      expect(calls()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // Found with real turns: the list asked at the turn's start and again at its end; the first answer arrived last and put
  // back «Chat nuevo». An older answer never replaces a newer one.
  it("an answer to an older reload never overwrites a newer one", async () => {
    await montar("a");
    let releaseOld: (r: Response) => void = () => {};
    const old = new Promise<Response>((r) => (releaseOld = r));
    const f = fetch as unknown as ReturnType<typeof vi.fn>;
    f.mockImplementationOnce(() => old);
    const first = hook!.reload();
    list = [{ id: "a", title: "Nuevo", lastActiveAt: "2026-11-28T12:06:00Z", working: false }];
    await act(async () => void (await hook!.reload()));
    expect(hook!.sessions?.[0]?.title).toBe("Nuevo");
    releaseOld(Response.json({ sessions: [{ id: "a", title: "", lastActiveAt: "2026-11-28T12:05:00Z", working: false }] }));
    await act(async () => void (await first));
    expect(hook!.sessions?.[0]?.title).toBe("Nuevo");
  });

  it("a title that never arrives stops the asking after six tries", async () => {
    vi.useFakeTimers();
    try {
      list = [{ id: "a", title: "", lastActiveAt: "2026-11-28T12:05:00Z", working: false, titlePending: true } as (typeof list)[number]];
      await montar("a");
      for (let i = 0; i < 20; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
      const calls = (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) => u.startsWith("/api/chats?")).length;
      expect(calls).toBe(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a turn that ends (refresh) gives the asking its tries back", async () => {
    vi.useFakeTimers();
    try {
      list = [{ id: "a", title: "", lastActiveAt: "2026-11-28T12:05:00Z", working: false, titlePending: true } as (typeof list)[number]];
      await montar("a");
      for (let i = 0; i < 20; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
      const calls = () => (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.filter(([u]) => u.startsWith("/api/chats?")).length;
      const spent = calls();
      await act(async () => void (await hook!.refresh()));
      await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
      expect(calls()).toBe(spent + 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adopting the turn's chat keeps the slot (no remount)", async () => {
    await montar(null);
    const slot = hook!.open.slot;
    await act(async () => hook!.adopt("a"));
    expect(hook!.open).toMatchObject({ id: "a", slot });
  });

  // The family of chats (spec local 2026-12-24-chats-hijos).
  const family = (state: string | null, at = "2026-11-28T12:01:00Z") =>
    [
      { id: "a", title: "A", lastActiveAt: "2026-11-28T12:05:00Z", working: false },
      { id: "b", title: "B", lastActiveAt: at, working: state === "working", parentId: "a", state },
    ] as unknown as typeof list;
  const callsTo = (what: (url: string, init?: RequestInit) => boolean) =>
    (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.filter(([u, i]) => what(u, i)).length;
  const looks = () => callsTo((u) => u.startsWith("/api/chats?"));
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("while a child works the list looks every 5 s, not hidden, and stops a little after it ends", async () => {
    vi.useFakeTimers();
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      list = family("working");
      await montar("a");
      expect(looks()).toBe(1);
      await pass(5000);
      expect(looks()).toBe(2);
      visible.mockReturnValue("hidden");
      await pass(30_000);
      expect(looks()).toBe(2);
      visible.mockReturnValue("visible");
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      expect(looks()).toBe(3);
      list = family("done");
      for (let i = 0; i < 12; i++) await pass(5000);
      const settled = looks();
      expect(hook!.sessions?.[1]?.state).toBe("done");
      expect(settled).toBeLessThanOrEqual(8);
      await pass(60_000);
      expect(looks()).toBe(settled);
    } finally {
      visible.mockRestore();
      vi.useRealTimers();
    }
  });

  it("opening a child marks what it had to say as seen; one working is left alone", async () => {
    const seen = () => callsTo((u, i) => u === "/api/chats/b" && i?.method === "PATCH" && i.body === JSON.stringify({ seen: true }));
    list = family("waiting");
    await montar("a");
    expect(seen()).toBe(0);
    await act(async () => void (await hook!.openChat("b")));
    expect(seen()).toBe(1);
    expect(hook!.sessions?.[1]?.state).toBeNull();
  });

  it("what the server writes in the open chat of a family is read when the list says it moved", async () => {
    vi.useFakeTimers();
    try {
      list = family("working");
      await montar("b");
      const reads = () => callsTo((u) => u === "/api/chats/b/messages");
      const before = reads();
      list = family("done", "2026-11-28T12:09:00Z");
      await pass(5000);
      expect(reads()).toBe(before + 1);
      expect(hook!.open.history).toEqual([{ id: "b-t1" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Seen in production (2026-12-25): crossing the phone's width remounts the panel, which starts from the history the
  // page had; the turn the server was running wasn't in it, so it vanished from the screen until a reload.
  it("mounted while the open chat works, or on a family's chat, it reads that chat once: the page's history may be older", async () => {
    const reads = () => callsTo((u) => u.endsWith("/messages"));
    list = [{ id: "a", title: "A", lastActiveAt: "2026-11-28T12:05:00Z", working: true }];
    await montar("a");
    expect(reads()).toBe(1);
    expect(hook!.open).toMatchObject({ id: "a", history: [{ id: "a-t1" }], slot: 0 });
    await act(async () => void (await hook!.reload()));
    expect(reads()).toBe(1);

    list = family("done");
    await montar("a");
    expect(reads()).toBe(2);
  });

  it("a chat at rest, with no family, is not read again on mount", async () => {
    await montar("a");
    expect(callsTo((u) => u.endsWith("/messages"))).toBe(0);
    expect(hook!.open.history).toBeNull();
  });
});
