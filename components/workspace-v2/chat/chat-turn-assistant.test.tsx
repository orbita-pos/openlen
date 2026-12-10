// «LUCÍA, DILE A LEN…» IN LEN'S CHAT (spec local 2026-11-06-asistente-propio, §4.2): the owner's request, passed on by
// their own assistant with `ask_len`, shows as the owner's message with a «De Lucía» label. The model's framing never shows.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (clave: string, v?: Record<string, unknown>) => (v ? `${clave} ${JSON.stringify(v)}` : clave),
  useLocale: () => "es",
}));

import { UserMessage } from "./chat-turn";
import { restoreTurn } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function paint(turn: ReturnType<typeof restoreTurn>, onAbrirChat?: (chatId: string, fromProjectId?: string) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<UserMessage turn={turn} initial="A" onAbrirOrigen={() => {}} onAbrirChat={onAbrirChat} />));
  return host;
}

describe("a request from the person's own assistant, in Len's chat", () => {
  it("shows the owner's words with a «from» label naming the assistant, not the thread's button", () => {
    const turn = restoreTurn({
      id: "req-1",
      userText: "que el botón de pedir se vea más grande",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: { kind: "assistant", assistantId: "a1", assistantName: "Lucía" },
    });
    const host = paint(turn);
    expect(host.textContent).toContain("que el botón de pedir se vea más grande");
    const label = host.querySelector<HTMLElement>("[data-assistant-request-turn]")!;
    expect(label).not.toBeNull();
    expect(label.textContent).toContain("turn.fromAssistant");
    expect(label.textContent).toContain('"name":"Lucía"');
    expect(host.querySelector("[data-origen-del-turno]")).toBeNull();
  });

  // An agent's MESSAGE to Len (spec local 2026-11-21-len-y-el-agente-conversan): its turn in Len's chat carries the same
  // `assistant` origin plus `message: true`, and its row says «De <agent>» exactly as a request does.
  it("an agent's message to Len shows «De <agent>» as a request does", () => {
    const turn = restoreTurn({
      id: "msg-1",
      userText: "¿Cuál es el tope de gasto de la página?",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: { kind: "assistant", assistantId: "a1", assistantName: "Finanzas", message: true },
    });
    const host = paint(turn);
    expect(host.textContent).toContain("¿Cuál es el tope de gasto de la página?");
    const label = host.querySelector<HTMLElement>("[data-assistant-request-turn]")!;
    expect(label).not.toBeNull();
    expect(label.textContent).toContain("turn.fromAssistant");
    expect(label.textContent).toContain('"name":"Finanzas"');
    expect(host.querySelector("[data-len-message-turn]")).toBeNull();
    expect(host.querySelector("[data-origen-del-turno]")).toBeNull();
  });
});

describe("a message from Len, in the agent's own chat", () => {
  it("shows the message with a «from Len» label naming the project, not the thread's button", () => {
    const turn = restoreTurn({
      id: "msg-2",
      userText: "¿Puedes revisar el presupuesto de la página?",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: { kind: "len-message", projectId: "p1", projectTitle: "Presupuesto" },
    });
    const host = paint(turn);
    expect(host.textContent).toContain("¿Puedes revisar el presupuesto de la página?");
    const label = host.querySelector<HTMLElement>("[data-len-message-turn]")!;
    expect(label).not.toBeNull();
    expect(label.textContent).toContain("turn.fromLen");
    expect(label.textContent).toContain('"project":"Presupuesto"');
    // It is not a thread's origin (that one has a file and opens it), and not an agent's request either.
    expect(host.querySelector("[data-origen-del-turno]")).toBeNull();
    expect(host.querySelector("[data-assistant-request-turn]")).toBeNull();
  });

  it("a thread's origin still opens its file", () => {
    const turn = restoreTurn({
      id: "msg-3",
      userText: "@Len esto",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: { hiloId: "h1", ruta: "/index.html", linea: 7 },
    });
    const host = paint(turn);
    expect(host.querySelector("[data-origen-del-turno]")?.textContent).toContain("turn.desdeElHilo");
    expect(host.querySelector("[data-len-message-turn]")).toBeNull();
  });

  // Deferred minor of Task 7: an unrecognized origin object without `ruta` must not throw on `.ruta.replace(...)`,
  // and the real panelsChat.json copy says «De Len · {project}» / «From Len · {project}».
  it("🔴 an unrecognized origin object renders the message without crashing, and panelsChat carries the copy", async () => {
    const turn = restoreTurn({
      id: "msg-4",
      userText: "Hola",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: { kind: "future-origin" } as unknown as NonNullable<Parameters<typeof restoreTurn>[0]["origen"]>,
    });
    const host = paint(turn);
    expect(host.textContent).toContain("Hola");
    expect(host.querySelector("[data-origen-del-turno]")).toBeNull();
    const es = (await import("@/messages/es/panelsChat.json")).default;
    const en = (await import("@/messages/en/panelsChat.json")).default;
    expect(es.turn.fromLen).toBe("De Len · {project}");
    expect(en.turn.fromLen).toBe("From Len · {project}");
    expect(es.turn.fromAssistant).toBe("De {name}");
    expect(en.turn.fromAssistant).toBe("From {name}");
    expect(es.turn.fromChat).toBe("De otro chat · {chat}");
    expect(en.turn.fromChat).toBe("From chat · {chat}");
    expect(es.turn.fromChatProject).toBe("De otro chat · {chat} ({project})");
    expect(en.turn.fromChatProject).toBe("From chat · {chat} ({project})");
  });
});

describe("cross-session peer chat messages (Paso 2b)", () => {
  it("renders a clickable origin button that jumps to the sender chat (same or cross project)", () => {
    const onOpen = vi.fn();
    const turn = restoreTurn({
      id: "peer-1",
      userText: "Revisa el header de la portada",
      assistantReasoning: "",
      status: "applied",
      appliedAt: 0,
      origen: {
        kind: "chat-peer",
        fromChatId: "chat-src",
        fromTitle: "Diseño del hero",
        fromProjectId: "proj-other",
        fromProjectTitle: "Tienda",
      },
    });
    const host = paint(turn, onOpen);
    const btn = host.querySelector<HTMLButtonElement>("button[data-chat-peer-turn]")!;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain("turn.fromChatProject");
    expect(btn.textContent).toContain('"chat":"Diseño del hero"');
    expect(btn.textContent).toContain('"project":"Tienda"');
    act(() => btn.click());
    expect(onOpen).toHaveBeenCalledWith("chat-src", "proj-other");
  });

  it("renders an expandable live mid-turn peer message bubble with first-line preview and jump link", () => {
    const onOpen = vi.fn();
    const turn = {
      ...restoreTurn({
        id: "peer-2",
        userText: "Haz el footer",
        assistantReasoning: "",
        status: "applied",
        appliedAt: 0,
      }),
      status: "streaming" as const,
      peerMessages: [
        {
          fromChatId: "chat-coord",
          fromTitle: "Coordinador",
          fromProjectId: "proj-1",
          text: "Usa el nuevo azul primario\nTambién alinea los enlaces del pie a la izquierda.",
        },
      ],
    };
    const host = paint(turn, onOpen);
    const bubble = host.querySelector<HTMLElement>("[data-peer-message-bubble]")!;
    expect(bubble).not.toBeNull();
    // Collapsed: shows first line preview, hides second line.
    expect(bubble.textContent).toContain("Usa el nuevo azul primario");
    expect(bubble.textContent).not.toContain("También alinea los enlaces del pie");

    // Expand toggle reveals full body.
    const expandBtn = bubble.querySelector<HTMLButtonElement>("button[aria-expanded='false']")!;
    expect(expandBtn).not.toBeNull();
    act(() => expandBtn.click());
    expect(bubble.textContent).toContain("También alinea los enlaces del pie a la izquierda.");

    // Sender link jumps to the sender chat.
    const jumpBtn = bubble.querySelector<HTMLButtonElement>("button:not([aria-expanded])")!;
    act(() => jumpBtn.click());
    expect(onOpen).toHaveBeenCalledWith("chat-coord", "proj-1");
  });

  it("rehydrates persisted mid-turn peerMessages through restoreTurn after reload", () => {
    const onOpen = vi.fn();
    const restored = restoreTurn({
      id: "peer-reloaded",
      userText: "Actualiza el pie de página",
      assistantReasoning: "Listo, agregué el correo.",
      status: "applied",
      appliedAt: 1000,
      peerMessages: [
        {
          fromChatId: "chat-shop",
          fromTitle: "Tienda",
          fromProjectId: "proj-2",
          fromProjectTitle: "Shop",
          summary: "Correo de soporte",
          text: "Agrega soporte@shop.mx en el footer",
        },
      ],
    });
    const host = paint(restored, onOpen);
    const bubble = host.querySelector<HTMLElement>("[data-peer-message-bubble]")!;
    expect(bubble).not.toBeNull();
    expect(bubble.textContent).toContain("Correo de soporte");
    expect(bubble.textContent).toContain('"project":"Shop"');
    const jumpBtn = bubble.querySelector<HTMLButtonElement>("button:not([aria-expanded])")!;
    act(() => jumpBtn.click());
    expect(onOpen).toHaveBeenCalledWith("chat-shop", "proj-2");
  });
});
