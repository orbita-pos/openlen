// THE CALL'S CHAT (spec local 2026-11-28-varios-chats-como-claude-code): every turn of one call runs in ONE chat — the one
// it was opened from (`?chat=`), or the one the server ran its first turn in (its `turno` event), adopted for the rest
// of the call, as the chat panel does. A call that names none lets the server pick the chat a person wrote in last.
import type { EventoSse } from "@/lib/len-bench/sse";

export interface ChatDeLaLlamada {
  /** The turn's body, with the call's chat when it has one. */
  cuerpo<T extends Record<string, unknown>>(base: T): T & { conversationId?: string };
  /** Reads each event of a turn: the first `turno` names the chat when the call had none. */
  ver(evento: EventoSse): void;
}

export function crearChatDeLaLlamada(inicial: string | null): ChatDeLaLlamada {
  let chat = inicial;
  return {
    cuerpo: (base) => (chat ? { ...base, conversationId: chat } : base),
    ver(evento) {
      if (chat || evento.nombre !== "turno") return;
      const id = (evento.datos as { conversationId?: unknown } | null)?.conversationId;
      if (typeof id === "string" && id) chat = id;
    },
  };
}
