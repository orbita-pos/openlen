// LEN SPARK FROM THE HOME (Jesús, 21/12: «sí, agrégalo también»): the home's box has the mode picker, and what it
// chose rides with the first message (`PendingAttachments.mode`). That first turn goes out in that mode, and the
// chat's picker shows it afterwards, as if it had been picked there. Same harness as use-agent-chat.opening.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (clave: string) => clave,
  useLocale: () => "es",
}));

import { useAgentChat } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const enc = new TextEncoder();
const TURNO = `event: turno\ndata: ${JSON.stringify({ turnoId: "t1" })}\n\n`;
const ERROR = `event: error\ndata: ${JSON.stringify({ message: "falló", code: "provider_error" })}\n\n`;

/** The server offers Len Spark (`mini: true` on /api/agent/esfuerzo); every POST to /api/agent is kept. */
function stubAgent() {
  const cuerpos: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) === "/api/agent" && init?.method === "POST") {
        cuerpos.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              for (const e of [TURNO, ERROR]) c.enqueue(enc.encode(e));
              c.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      if (String(url) === "/api/agent/esfuerzo") return Response.json({ esfuerzo: "auto", mini: true });
      return new Response("{}", { status: 200 });
    }),
  );
  return cuerpos;
}

async function render(props: Record<string, unknown>, capturar: (c: ReturnType<typeof useAgentChat>) => void) {
  function Chat() {
    capturar(useAgentChat({ projectId: "p1", projectHtml: "", onLocalUpdate: () => {}, ...props } as Parameters<typeof useAgentChat>[0]));
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Chat />));
}
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))));
const fromHome = (extra: Record<string, unknown>) => ({
  pendingDraft: "Una página para mi panadería",
  pendingDraftAutoSend: true,
  pendingAttachments: { images: [], ...extra },
  onPendingDraftConsumed: () => {},
});

describe("the first message from the home, with its mode", () => {
  it("🔴 goes out as Len Spark when the home picked it, and the chat's picker stays on it", async () => {
    const cuerpos = stubAgent();
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render(fromHome({ mode: "mini" }), (c) => (chat = c));
    await tick();
    expect(cuerpos[0]).toMatchObject({ prompt: "Una página para mi panadería", mode: "mini" });
    expect(chat!.mode).toBe("mini");
  });

  it("goes out as Len, with no mode field, when the home didn't pick one", async () => {
    const cuerpos = stubAgent();
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render(fromHome({}), (c) => (chat = c));
    await tick();
    expect("mode" in cuerpos[0]!).toBe(false);
    expect(chat!.mode).toBe("len");
  });
});
