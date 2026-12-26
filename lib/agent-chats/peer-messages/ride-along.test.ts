// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { claimPeerRideAlong } from "./ride-along";
import type { PeerChatMessage } from "./store";

const row = (o: Partial<PeerChatMessage>) =>
  ({ id: "m", fromProjectId: "p1", toProjectId: "p1", fromChatId: "b", toChatId: "a", senderUserId: "u1", text: "hola", ownerWords: null, hopChain: ["b"], kind: "message", wakes: false, ...o }) as PeerChatMessage;

describe("what the person's next turn reads of what waited", () => {
  it("a message and a child's result, each in its own frame", async () => {
    const claimForChat = vi.fn(async () => [row({}), row({ id: "r", fromChatId: "c", kind: "report", text: JSON.stringify({ how: "done", text: "Escrita /envios", files: [] }) })]);
    const deps = { claimForChat, releaseToHeld: vi.fn(), chatMetaOf: vi.fn(async () => new Map([["c", { title: "Envíos", projectId: "p1", projectTitle: "", assistantId: null }]])) };
    const got = await claimPeerRideAlong("a", "row", new Date(), deps as never);
    expect(got!.framing).toContain("<cross-session-message");
    expect(got!.framing).toMatch(/<chat-report chat="c" title="Envíos" outcome="done">\nEscrita \/envios/);
    expect(got!.framing).not.toContain('"how"');
    expect(got!.ids).toEqual(["m", "r"]);
    expect(claimForChat).toHaveBeenCalledWith("a", "row", expect.any(Date), { rideAlong: true });
  });
});
