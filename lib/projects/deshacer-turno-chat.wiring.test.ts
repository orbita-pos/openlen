// «DESHAZ ESO» TWICE IN ONE CHAT (spec local 2026-11-28-varios-chats-como-claude-code; final review I3): Len's undo is
// recorded under the asking turn's OWN row, which is in its chat — so a second «deshaz eso» in that chat finds it (the
// chat-scoped lookup only sees rows of the chat) and puts the turn back, as before chats had ids.
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ lookup: [] as unknown[][], undo: [] as Record<string, unknown>[] }));
vi.mock("@/lib/projects/deshacer-turno", () => ({
  ultimoTurnoDeshacible: async (...a: unknown[]) => {
    calls.lookup.push(a);
    return "a1";
  },
  deshacerTurno: async (p: Record<string, unknown>) => {
    calls.undo.push(p);
    return { ok: true, paginas: [], ficheros: [], noSeDeshacen: [], deshacerId: String(p.recordAs ?? "random") };
  },
}));

const { realDeps } = await import("@/lib/agent/tools");

describe("Len's undo in a chat", () => {
  it("looks only in its chat and records the undo under the asking row", async () => {
    await realDeps().deshacerTurnoAnterior!("p1", "u1", "a2");
    expect(calls.lookup).toEqual([["p1", "a2"]]);
    expect(calls.undo).toEqual([{ projectId: "p1", userId: "u1", turnId: "a1", recordAs: "a2" }]);
  });
});
