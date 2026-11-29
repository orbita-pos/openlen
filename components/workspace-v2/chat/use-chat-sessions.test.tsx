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
  it("create opens the new chat", async () => {
    await montar("a");
    await act(async () => void (await hook!.create()));
    expect(hook!.open).toMatchObject({ id: "fresh", history: [], slot: 1 });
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

  it("adopting the turn's chat keeps the slot (no remount)", async () => {
    await montar(null);
    const slot = hook!.open.slot;
    await act(async () => hook!.adopt("a"));
    expect(hook!.open).toMatchObject({ id: "a", slot });
  });
});
