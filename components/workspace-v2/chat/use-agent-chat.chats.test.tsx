// @vitest-environment jsdom
//
// THE CHAT IN EVERY REQUEST (spec local 2026-11-28-varios-chats-como-claude-code): a turn names the open chat; one with
// none adopts the chat the server ran it in; clearing the goal clears the open chat's (final review I5).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => {
  const t = Object.assign((k: string) => k, { rich: (k: string) => k, has: () => true });
  return { useTranslations: () => t, useLocale: () => "es" };
});

import { useAgentChat } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const enc = new TextEncoder();
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.unstubAllGlobals();
});

function stub(serverChat = "c-server") {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
      if (String(url) === "/api/agent" && init?.method === "POST") {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode(sse("turno", { turnoId: "t1", conversationId: serverChat })));
            c.enqueue(enc.encode(sse("done", { turns: 1, toolCalls: 0 })));
            c.close();
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return new Response("{}", { status: 200 });
    }),
  );
  return calls;
}

async function render(o: { conversationId: string | null; newChatDraft?: boolean; onConversation?: (id: string) => void }) {
  let chat: ReturnType<typeof useAgentChat> | null = null;
  function Chat() {
    chat = useAgentChat({ projectId: "p1", projectHtml: "", onLocalUpdate: () => {}, ...o } as Parameters<typeof useAgentChat>[0]);
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Chat />));
  return () => chat!;
}
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))));

describe("the chat in every request", () => {
  it("the request body carries conversationId", async () => {
    const calls = stub("c-open");
    const chat = await render({ conversationId: "c-open" });
    await act(async () => void chat().send("hola"));
    await tick();
    expect(calls.find((c) => c.url === "/api/agent")!.body.conversationId).toBe("c-open");
  });

  it("a panel with no chat adopts the one the server ran the turn in, and names it next time", async () => {
    const calls = stub("c-server");
    const adopted: string[] = [];
    const chat = await render({ conversationId: null, onConversation: (id) => adopted.push(id) });
    await act(async () => void chat().send("uno"));
    await tick();
    expect(calls.filter((c) => c.url === "/api/agent")[0]!.body).not.toHaveProperty("conversationId");
    expect(adopted).toEqual(["c-server"]);
    await act(async () => void chat().send("dos"));
    await tick();
    expect(calls.filter((c) => c.url === "/api/agent")[1]!.body.conversationId).toBe("c-server");
  });

  it("an explicit new-chat draft sends newChat: true on the first message, adopts the id, then sends conversationId", async () => {
    const calls = stub("c-brand-new");
    const adopted: string[] = [];
    const chat = await render({ conversationId: null, newChatDraft: true, onConversation: (id) => adopted.push(id) });
    await act(async () => void chat().send("primer mensaje"));
    await tick();
    const firstBody = calls.filter((c) => c.url === "/api/agent")[0]!.body;
    expect(firstBody.newChat).toBe(true);
    expect(firstBody).not.toHaveProperty("conversationId");
    expect(adopted).toEqual(["c-brand-new"]);
    await act(async () => void chat().send("segundo mensaje"));
    await tick();
    const secondBody = calls.filter((c) => c.url === "/api/agent")[1]!.body;
    expect(secondBody.conversationId).toBe("c-brand-new");
    expect(secondBody).not.toHaveProperty("newChat");
  });

  it("clearing the goal names the open chat", async () => {
    const calls = stub("c-open");
    const chat = await render({ conversationId: "c-open" });
    await act(async () => void (await chat().clearGoal()));
    expect(calls.find((c) => c.url === "/api/agent/encargo")!.body).toMatchObject({ projectId: "p1", action: "clear", conversationId: "c-open" });
  });
});
