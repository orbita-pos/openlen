// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  _vaciarTodo,
  abrirTurno,
  cerrarTurno,
  inyectarMensajeDeChat,
  leerDireccion,
  leerMensajesDeChat,
  liveConversations,
} from "@/lib/agent/direcciones";
import { runAgentLoop, type AgentStreamEvent } from "@/lib/agent/loop";
import type { StreamEvent } from "@/lib/ai-gateway";

beforeEach(() => {
  _vaciarTodo();
});

describe("mid-turn peer delivery in direcciones and agent loop", () => {
  it("keeps peer messages separate from human directions and triggers onCloseUnread if turn ends before reading", () => {
    abrirTurno("t1", "u1", Date.now(), { projectId: "p1", conversation: "c1", filaId: "f1" });
    expect(liveConversations().has("c1")).toBe(true);

    const onRead = vi.fn();
    const onCloseUnread = vi.fn();
    const res = inyectarMensajeDeChat("c1", {
      id: "pm-1",
      fromChatId: "c2",
      fromTitle: "Other chat",
      text: "Please pause",
      framing: "<cross-session-message>Please pause</cross-session-message>",
      hopChain: ["c2"],
      onRead,
      onCloseUnread,
    });
    expect(res).toEqual({ delivered: true, turnoId: "t1", rowId: "f1" });
    // Human direction queue stays empty.
    expect(leerDireccion("t1")).toBeNull();

    // Closing before reading invokes fallback.
    cerrarTurno("t1");
    expect(onRead).not.toHaveBeenCalled();
    expect(onCloseUnread).toHaveBeenCalledOnce();
  });

  it("injects mid-turn peer message into runAgentLoop and emits peer_message without closing early", async () => {
    abrirTurno("t2", "u1", Date.now(), { projectId: "p1", conversation: "c2", filaId: "f2" });
    const onRead = vi.fn();
    let step = 0;
    const seenMessages: string[] = [];
    const emitted: AgentStreamEvent[] = [];

    const openStream = async function* (messages: readonly { role: string; content: string }[]): AsyncIterable<StreamEvent> {
      step += 1;
      for (const m of messages) seenMessages.push(`${m.role}:${m.content}`);
      if (step === 1) {
        // Peer message arrives while step 1 is finishing its closing reply.
        inyectarMensajeDeChat("c2", {
          id: "pm-2",
          fromChatId: "c1",
          fromTitle: "Coordinator",
          text: "Double check the header",
          framing: "Another chat sent a message while you were working:\n\n<cross-session-message>Double check the header</cross-session-message>",
          hopChain: ["c1"],
          onRead,
        });
        yield { type: "text_delta", text: "First reply" };
        yield { type: "done", stopReason: { kind: "end_turn" } };
        return;
      }
      yield { type: "text_delta", text: "Handled peer note" };
      yield { type: "done", stopReason: { kind: "end_turn" } };
    };

    const result = await runAgentLoop({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "Do work" },
      ],
      tools: [],
      openStream,
      runTool: async () => ({ response: { ok: true } }),
      emit: (ev) => emitted.push(ev),
      leerMensajesDeChat: () => leerMensajesDeChat("t2"),
    });

    cerrarTurno("t2");
    expect(step).toBe(2);
    expect(onRead).toHaveBeenCalledOnce();
    expect(result.finalText).toBe("Handled peer note");
    expect(emitted.some((e) => e.type === "peer_message" && e.fromChatId === "c1")).toBe(true);
    expect(emitted.some((e) => e.type === "direccion")).toBe(false);
    expect(seenMessages.some((m) => m.includes("<cross-session-message>Double check the header</cross-session-message>"))).toBe(true);
  });
});
