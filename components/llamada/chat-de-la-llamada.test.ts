// THE CALL'S CHAT (spec local 2026-11-28-varios-chats-como-claude-code): every turn of one call runs in ONE chat — the one
// it was opened from, or the one the server ran its first turn in, adopted for the rest of the call (as the panel does).
import { describe, expect, it } from "vitest";

import { crearChatDeLaLlamada } from "./chat-de-la-llamada";

describe("the call's chat", () => {
  it("a call opened from a chat names it in every turn", () => {
    const chat = crearChatDeLaLlamada("c1");
    expect(chat.cuerpo({ projectId: "p1", prompt: "hola" })).toEqual({ projectId: "p1", prompt: "hola", conversationId: "c1" });
  });

  it("a call with none adopts the first turn's chat and names it after", () => {
    const chat = crearChatDeLaLlamada(null);
    expect(chat.cuerpo({ projectId: "p1" })).toEqual({ projectId: "p1" });
    chat.ver({ nombre: "turno", datos: { turnoId: "t1", conversationId: "c-server" } });
    chat.ver({ nombre: "turno", datos: { turnoId: "t2", conversationId: "c-other" } });
    expect(chat.cuerpo({ projectId: "p1" })).toEqual({ projectId: "p1", conversationId: "c-server" });
  });

  it("other events change nothing", () => {
    const chat = crearChatDeLaLlamada(null);
    chat.ver({ nombre: "text", datos: { conversationId: "x" } });
    expect(chat.cuerpo({})).toEqual({});
  });
});
