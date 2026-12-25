// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import type { AgentSession } from "@/lib/agent/tools";
import { PEER_MESSAGE_CAP } from "./policy";
import type { PeerChatMessage } from "./store";
import { runListChats, runMessageChat, type PeerChatDeps } from "./tool";

function baseSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    projectId: "proj-1",
    page: null,
    peerChats: {
      userId: "user-1",
      chatId: "chat-a",
      ownerWords: "Tell the other chat to fix the hero",
      incomingHopChain: [],
      locale: "es",
    },
    ...overrides,
  } as AgentSession;
}

function makeStored(overrides: Partial<PeerChatMessage> = {}): PeerChatMessage {
  return {
    id: "msg-1",
    fromProjectId: "proj-1",
    toProjectId: "proj-1",
    fromChatId: "chat-a",
    toChatId: "chat-b",
    senderUserId: "user-1",
    text: "Fix the hero spacing",
    summary: "Fix the hero spacing",
    kind: "message",
    wakes: false,
    ownerWords: "Tell the other chat to fix the hero",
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

function makeDeps(overrides: Partial<PeerChatDeps> = {}): PeerChatDeps {
  return {
    listReachable: vi.fn(async () => [
      {
        id: "chat-b",
        title: "Hero polish",
        projectId: "proj-1",
        projectTitle: "Bakery",
        assistantId: null,
        sameProject: true,
        status: "busy" as const,
        lastActiveAt: new Date("2026-12-09T12:00:00Z"),
      },
      {
        id: "chat-c",
        title: "Checkout flow",
        projectId: "proj-2",
        projectTitle: "Shop",
        assistantId: null,
        sameProject: false,
        status: "idle" as const,
        lastActiveAt: new Date("2026-12-09T11:00:00Z"),
      },
    ]),
    resolveTarget: vi.fn(async () => ({
      ok: true as const,
      chat: { id: "chat-b", title: "Hero polish", projectId: "proj-1", projectTitle: "Bakery", assistantId: null },
    })),
    senderInfo: vi.fn(async () => ({ title: "Main chat", projectTitle: "Bakery" })),
    addMessage: vi.fn(async (input) => makeStored({ ...input, summary: input.summary ?? null })),
    lastHumanAt: vi.fn(async () => null),
    messagesSince: vi.fn(async () => 0),
    hold: vi.fn(async () => {}),
    deliver: vi.fn(async () => "steered" as const),
    now: () => new Date("2026-12-09T12:00:00Z"),
    ...overrides,
  };
}

describe("peer-messages tools", () => {
  it("lists reachable chats with live status and project labels", async () => {
    const out = await runListChats(baseSession(), {}, makeDeps());
    expect(out.response.ok).toBe(true);
    expect(out.response.tool_result).toContain("chat-b [busy] — Hero polish (this project)");
    expect(out.response.tool_result).toContain("chat-c [idle] — Checkout flow (project: Shop (proj-2))");
  });

  it("refuses self-messaging and inaccessible chats", async () => {
    const selfOut = await runMessageChat(
      baseSession(),
      { to: "chat-a", message: "hello" },
      makeDeps({ resolveTarget: vi.fn(async () => ({ ok: false as const, error: "self" as const })) }),
    );
    expect(selfOut.response.ok).toBe(false);
    expect(selfOut.response.error).toBe("self_message");

    const missingOut = await runMessageChat(
      baseSession(),
      { to: "chat-x", message: "hello" },
      makeDeps({ resolveTarget: vi.fn(async () => ({ ok: false as const, error: "not_found" as const })) }),
    );
    expect(missingOut.response.ok).toBe(false);
    expect(missingOut.response.error).toBe("chat_not_found");
  });

  it("delivers mid-turn to a busy chat and propagates hopChain", async () => {
    const deps = makeDeps();
    const out = await runMessageChat(baseSession(), { to: "chat-b", message: "Fix the hero spacing now" }, deps);
    expect(out.response.ok).toBe(true);
    expect(out.response.status).toBe("steered");
    expect(deps.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        fromChatId: "chat-a",
        toChatId: "chat-b",
        priority: "now",
        hopChain: ["chat-a"],
      }),
    );
    expect(deps.deliver).toHaveBeenCalledOnce();
  });

  it("holds messages when pair cap is reached without waking target", async () => {
    const deps = makeDeps({ messagesSince: vi.fn(async () => PEER_MESSAGE_CAP) });
    const out = await runMessageChat(baseSession(), { to: "chat-b", message: "One more ping" }, deps);
    expect(out.response.ok).toBe(true);
    expect(out.response.status).toBe("held");
    expect(out.response.reason).toBe("cap");
    expect(deps.hold).toHaveBeenCalledWith(["msg-1"], "cap");
    expect(deps.deliver).not.toHaveBeenCalled();
  });

  it("holds messages when hop-chain detects a relay loop", async () => {
    const deps = makeDeps();
    const session = baseSession({
      peerChats: {
        userId: "user-1",
        chatId: "chat-a",
        incomingHopChain: ["chat-b", "chat-a", "chat-b"],
      },
    });
    const out = await runMessageChat(session, { to: "chat-b", message: "Bouncing again" }, deps);
    expect(out.response.ok).toBe(true);
    expect(out.response.status).toBe("held");
    expect(out.response.reason).toBe("hop_limit");
    expect(deps.hold).toHaveBeenCalledWith(["msg-1"], "hop_limit");
    expect(deps.deliver).not.toHaveBeenCalled();
  });
});
