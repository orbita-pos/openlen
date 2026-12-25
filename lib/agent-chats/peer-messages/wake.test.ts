// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import type { PeerDeliveryItem } from "@/lib/agent/direcciones";
import type { PeerChatMessage } from "./store";
import { deliverPeerMessage, resumeChatPeerMessages, type PeerWakeDeps } from "./wake";

function makeMsg(overrides: Partial<PeerChatMessage> = {}): PeerChatMessage {
  return {
    id: "m-1",
    fromProjectId: "proj-1",
    toProjectId: "proj-2",
    fromChatId: "chat-a",
    toChatId: "chat-b",
    senderUserId: "user-1",
    text: "Update the footer links",
    summary: "Update footer links",
    kind: "message",
    wakes: false,
    ownerWords: "Tell chat B to update the footer links",
    priority: "now",
    hopChain: ["chat-a"],
    status: "pending",
    heldReason: null,
    createdAt: new Date("2026-12-09T12:00:00Z"),
    deliveringAt: null,
    deliveredAt: null,
    ...overrides,
  };
}

function makeDeps(overrides: Partial<PeerWakeDeps> = {}): PeerWakeDeps {
  return {
    store: {
      markDelivering: vi.fn(async () => {}),
      markDeliveredMidTurn: vi.fn(async () => {}),
      claimForChat: vi.fn(async () => [makeMsg()]),
      releaseToHeld: vi.fn(async () => {}),
      hold: vi.fn(async () => {}),
      toResume: vi.fn(async () => []),
      chatMetaOf: vi.fn(async () => new Map([
        ["chat-a", { title: "Header chat", projectId: "proj-1", projectTitle: "Alpha", assistantId: null }],
        ["chat-b", { title: "Footer chat", projectId: "proj-2", projectTitle: "Beta", assistantId: null }],
      ])),
    },
    injectMidTurn: vi.fn(() => ({ delivered: false as const })),
    zoneOf: vi.fn(async () => "America/Mexico_City"),
    launchTurn: vi.fn(),
    now: () => new Date("2026-12-09T12:01:00Z"),
    newRowId: () => "row-99",
    ...overrides,
  };
}

describe("peer-messages wake & mid-turn delivery", () => {
  it("steers a busy chat mid-turn when priority=now and marks delivered on read", async () => {
    let captured: PeerDeliveryItem | null = null;
    const deps = makeDeps({
      injectMidTurn: vi.fn((_cid, item) => {
        captured = item;
        return { delivered: true as const, turnoId: "turn-1", rowId: "row-live" };
      }),
    });
    const outcome = await deliverPeerMessage(
      makeMsg(),
      { fromTitle: "Header chat", fromProjectTitle: "Alpha", toAssistantId: null },
      deps,
    );
    expect(outcome).toBe("steered");
    expect(deps.launchTurn).not.toHaveBeenCalled();
    expect(captured!.framing).toContain("Another chat sent a message while you were working:");
    expect(captured!.framing).toContain("project «Alpha»");
    captured!.onRead?.();
    await Promise.resolve();
    expect(deps.store.markDeliveredMidTurn).toHaveBeenCalledWith("m-1", "row-live", expect.any(Date));
  });

  it("falls back to waking a new server turn if the busy turn closes before reading", async () => {
    let captured: PeerDeliveryItem | null = null;
    const deps = makeDeps({
      injectMidTurn: vi.fn((_cid, item) => {
        captured = item;
        return { delivered: true as const, turnoId: "turn-1", rowId: "row-live" };
      }),
    });
    await deliverPeerMessage(makeMsg(), { fromTitle: "Header chat", fromProjectTitle: "Alpha", toAssistantId: null }, deps);
    captured!.onCloseUnread?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.launchTurn).toHaveBeenCalledOnce();
  });

  it("skips mid-turn steer when priority=after_turn and wakes a queued server turn", async () => {
    const deps = makeDeps();
    const outcome = await deliverPeerMessage(
      makeMsg({ priority: "after_turn" }),
      { fromTitle: "Header chat", fromProjectTitle: "Alpha", toAssistantId: null },
      deps,
    );
    expect(outcome).toBe("waking");
    expect(deps.injectMidTurn).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.launchTurn).toHaveBeenCalledOnce();
    const arg = vi.mocked(deps.launchTurn).mock.calls[0]![0];
    expect(arg.chat).toEqual({ kind: "exact", owner: { projectId: "proj-2", assistantId: null }, conversationId: "chat-b" });
    const resolved = await arg.resolveAtStart?.();
    expect(resolved?.origin).toMatchObject({
      kind: "chat-peer",
      fromChatId: "chat-a",
      fromTitle: "Header chat",
      fromProjectTitle: "Alpha",
      withOwnerWords: true,
      hopChain: ["chat-a"],
    });
    expect(resolved?.framing).toContain("<cross-session-message");
  });

  it("an assignment wakes the chat in its own mode, framed as one; a chat with none runs as Len", async () => {
    const brief = makeMsg({ kind: "brief", ownerWords: null, priority: "after_turn", fromProjectId: "proj-1", toProjectId: "proj-1", text: JSON.stringify({ message: "Escribe /envios", background: "Velas" }) });
    const base = makeDeps().store;
    const deps = makeDeps({
      store: {
        ...base,
        claimForChat: vi.fn(async () => [brief]),
        chatMetaOf: vi.fn(async () => new Map([["chat-b", { title: "Envíos", projectId: "proj-1", projectTitle: "Alpha", assistantId: null, mode: "mini" }]])),
      },
    });
    await deliverPeerMessage(brief, { fromTitle: "Tienda", fromProjectTitle: "", toAssistantId: null }, deps);
    await new Promise((r) => setTimeout(r, 10));
    const arg = vi.mocked(deps.launchTurn).mock.calls[0]![0];
    expect(arg.extraBody).toEqual({ mode: "mini" });
    expect(arg.texto).toBe("Escribe /envios");
    const resolved = await arg.resolveAtStart?.();
    expect(resolved?.framing).toContain("<assignment>");
    expect(resolved?.framing).toContain("Velas");
    expect(resolved?.origin).toMatchObject({ kindOfMessage: "brief", fromTitle: "Tienda" });
    expect(resolved?.origin).not.toHaveProperty("withOwnerWords");

    const plain = makeDeps();
    await deliverPeerMessage(makeMsg({ priority: "after_turn" }), { fromTitle: "Header chat", fromProjectTitle: "Alpha", toAssistantId: null }, plain);
    await new Promise((r) => setTimeout(r, 10));
    expect(vi.mocked(plain.launchTurn).mock.calls[0]![0].extraBody).toEqual({});
  });

  it("resumes in-flight delivering messages once per target chat on boot", async () => {
    const deps = makeDeps({
      store: {
        ...makeDeps().store,
        toResume: vi.fn(async () => [makeMsg({ id: "m-1", status: "delivering" }), makeMsg({ id: "m-2", status: "delivering" })]),
      },
    });
    const woken = await resumeChatPeerMessages(deps);
    expect(woken).toBe(1);
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.launchTurn).toHaveBeenCalledOnce();
  });
});
