import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useAgentChat, type AgentChat, type AgentChatOptions } from "./use-agent-chat";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "es" }));
const roots: Root[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()));
  vi.unstubAllGlobals();
});

function mount(options: Partial<AgentChatOptions> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let chat: AgentChat;
  function Harness() {
    chat = useAgentChat({ projectId: "demo", projectHtml: "", onLocalUpdate: () => {}, ...options });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  act(() => root.render(<Harness />));
  return () => chat;
}

function server() {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) =>
    path === "/api/agent"
      ? new Response(new ReadableStream<Uint8Array>({ start(c) { streams.push(c); } }))
      : new Response("{}"));
  vi.stubGlobal("fetch", fetcher);
  function push(index: number, frames: string) {
    for (const byte of new TextEncoder().encode(frames)) streams[index].enqueue(Uint8Array.of(byte));
  }
  return { fetcher, push, finish(index: number, frames: string) {
    push(index, frames);
    streams[index].close();
  }};
}
const done = 'event: done\ndata: {"turns":1,"toolCalls":0}\n\n';

it("keeps a local text turn out of web billing, history, effort and fallback routes", async () => {
  const { fetcher } = server();
  const chat = mount({runtime: {
    kind: "claude",
    start(key, text) {
      expect(key.projectId).toBe("demo");
      expect(text).toBe("local");
      return {
        events: (async function* () {
          yield {kind:"delta", text:"hola"} as const;
          yield {kind:"end", reason:"ok"} as const;
          yield {kind:"delta", text:"late"} as const;
        })(),
        cancel: vi.fn(), decide: vi.fn(),
      };
    },
  }});
  await act(async () => { await chat().send("local"); });
  expect(chat().turns).toMatchObject([{status:"applied",assistantReasoning:"hola"}]);
  await act(async () => { await chat().loadOlder(); });
  expect(chat().busy).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it("cancels a local run once and never falls back to a web request", async () => {
  const { fetcher } = server();
  let finish!: () => void;
  const stopped = new Promise<void>((resolve) => { finish = resolve; });
  const cancel = vi.fn(async () => { finish(); });
  const chat = mount({ runtime: {
    kind: "claude",
    start: () => ({
      events: (async function* () {
        await stopped;
        yield { kind: "end", reason: "cancelled" } as const;
      })(),
      cancel,
      decide: vi.fn(),
    }),
  }});
  await act(async () => {
    const pending = chat().send("hola");
    chat().handleCancel();
    chat().handleCancel();
    await pending;
  });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(chat().turns).toMatchObject([{ status: "error", errorText: "errors.cancelled" }]);
  expect(fetcher).not.toHaveBeenCalled();
});

it("separates two threads and restores the same text after a reload", async () => {
  const { finish } = server();
  const a = mount({conversationId:"a"}), b = mount({conversationId:"b"});
  await act(async () => {
    const one = a().send("uno"), two = b().send("dos");
    finish(1, 'event: text\ndata: {"text":"dos"}\n\n'+done);
    finish(0, 'event: text\ndata: {"text":"café 🌱"}\n\n'+done);
    await Promise.all([one,two]);
  });
  expect(a().turns[0].assistantReasoning).toBe("café 🌱");
  expect(b().turns[0].assistantReasoning).toBe("dos");
  const restored = mount({initialChat:[{id:"1",userText:"uno",assistantReasoning:"café 🌱",status:"applied",appliedAt:1}]});
  expect(restored().turns[0].assistantReasoning).toBe("café 🌱");
});

it("stops before turno and preserves an error followed by done", async () => {
  const { fetcher, finish } = server();
  const chat = mount();
  await act(async () => {
    const pending = chat().send("hola");
    chat().handleCancel();
    finish(0,'event: turno\ndata: {"turnoId":"t1"}\n\nevent: error\ndata: {"code":"cancelled"}\n\n'+done);
    await pending;
  });
  const stops = fetcher.mock.calls.filter(([url])=>url==="/api/agent/cancelar");
  expect(stops).toHaveLength(1);
  expect(JSON.parse(String(stops[0][1]?.body)).turnoId).toBe("t1");
  expect(chat().turns).toMatchObject([{status:"error",errorText:"errors.cancelled"}]);
  expect(chat().busy).toBe(false);
});

it("asks the server again when the person presses stop again, as before the runtime", async () => {
  const { fetcher, finish, push } = server();
  let lost = true;
  const base = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (path, init) => {
    if (path === "/api/agent/cancelar" && lost) {
      lost = false;
      throw new TypeError("Failed to fetch");
    }
    return base(path, init);
  });
  const chat = mount();
  await act(async () => {
    const pending = chat().send("hola");
    chat().handleCancel();
    chat().handleCancel();
    push(0, 'event: turno\ndata: {"turnoId":"t1"}\n\n');
    await vi.waitFor(() => expect(stops()).toHaveLength(1));
    chat().handleCancel();
    expect(stops()).toHaveLength(2);
    finish(0, 'event: error\ndata: {"code":"cancelled"}\n\n' + done);
    await pending;
  });
  expect(chat().turns).toMatchObject([{ status: "error", errorText: "errors.cancelled" }]);

  function stops() {
    return fetcher.mock.calls.filter(([url]) => url === "/api/agent/cancelar");
  }
});

it("still stops a local run if the panel loses its runtime mid-turn", async () => {
  server();
  const cancel = vi.fn(async () => {});
  const runtime: AgentChatOptions["runtime"] = {
    kind: "claude",
    start: () => ({ events: (async function* () { await new Promise(() => {}); })(), cancel, decide: vi.fn() }),
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let chat!: AgentChat;
  function Harness({ local }: { local: boolean }) {
    chat = useAgentChat({ projectId: "demo", projectHtml: "", onLocalUpdate: () => {}, ...(local ? { runtime } : {}) });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => root.render(<Harness local />));
  await act(async () => { void chat.send("hola"); });
  await act(async () => root.render(<Harness local={false} />));
  act(() => chat.handleCancel());
  expect(cancel).toHaveBeenCalledTimes(1);
});
