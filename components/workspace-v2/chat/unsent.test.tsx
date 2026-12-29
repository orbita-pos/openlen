// @vitest-environment jsdom
//
// In the web's chat: what is written and not sent is back in its box, what Len's turn can't take in waits over it, and a
// sent message can be edited in a new chat.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => {
  const t = Object.assign((k: string) => k, { rich: (k: string) => k, has: () => true });
  return { useTranslations: () => t, useLocale: () => "es" };
});
// Len's face asks for it as it loads.
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("@/i18n/navigation", () => ({ Link: "a", useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/" }));

import { ChatHostProvider, type ChatHost } from "./chat-host";
import { ChatPanelView } from "./chat-panel-view";
import { forgetUnsent, keepUnsent, MAX_KEPT, readUnsent } from "./unsent";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const Nothing = () => null;
const HOST: ChatHost = { kind: "web", person: "Ana", parts: { Notices: Nothing, ToolCards: Nothing, AssetPicker: Nothing } as never };
const enc = new TextEncoder();
const sse = (event: string, data: unknown) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

let root: Root | null = null;
let turns: ReadableStreamDefaultController<Uint8Array>[] = [];
let sent: { url: string; body: Record<string, unknown> }[] = [];
let steers = true;
let history: unknown[] = [];
const extra: Record<string, () => Response> = {};
beforeEach(() => {
  localStorage.clear();
  turns = [];
  sent = [];
  steers = true;
  history = [];
  for (const k of Object.keys(extra)) delete extra[k];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") sent.push({ url, body: typeof init.body === "string" ? JSON.parse(init.body) : {} });
    const own = extra[`${init?.method ?? "GET"} ${url}`];
    if (own) return own();
    if (url === "/api/agent" && init?.method === "POST") {
      const n = turns.length + 1;
      return new Response(new ReadableStream<Uint8Array>({ start(c) { turns.push(c); c.enqueue(sse("turno", { turnoId: `t${n}`, conversationId: "c1" })); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (url === "/api/agent/dirigir") return new Response("{}", { status: steers ? 200 : 404 });
    if (url.startsWith("/api/chats?")) return Response.json({ sessions: [{ id: "c1", title: "Uno", lastActiveAt: new Date().toISOString(), working: false }] });
    if (url.endsWith("/messages")) return Response.json({ chatHistory: url.includes("/c1/") ? history : [] });
    return Response.json({});
  }));
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
});
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
async function open(o: { chatId?: string | null; chat?: unknown[]; project?: string } = {}) {
  if (root) act(() => root!.unmount());
  document.body.innerHTML = "";
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(
    <ChatHostProvider value={HOST}>
      <ChatPanelView flatProjectId={o.project ?? "p1"} flatProjectHtml="<p>x</p>" onFlatHtmlUpdate={painted} flatProjectChat={(o.chat ?? []) as never} chatId={o.chatId === undefined ? "c1" : o.chatId} />
    </ChatHostProvider>,
  ));
  await settle();
  return host;
}
const painted = vi.fn();
const box = () => document.querySelector("textarea")!;
const write = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const press = async (selector: string) => { await act(async () => document.querySelector<HTMLElement>(selector)!.click()); await settle(); };
const send = () => press("[data-send=send]");

describe("what isn't sent", () => {
  it("🔴 is in its box when the chat opens again, and only in its own", async () => {
    await open();
    write("la cabecera más");
    await open({ chatId: "c2" });
    expect(box().value).toBe("");
    await open({ project: "p2" });
    expect(box().value).toBe("");
    await open();
    expect(box().value).toBe("la cabecera más");
  });

  it("goes when it is sent, and when it is emptied", async () => {
    await open();
    write("hazlo azul");
    await send();
    expect(sent.some((s) => s.url === "/api/agent" && s.body.prompt === "hazlo azul")).toBe(true);
    expect(readUnsent("p1", "c1")).toBeNull();
    write("y otra");
    expect(readUnsent("p1", "c1")?.draft).toBe("y otra");
    write("");
    expect(readUnsent("p1", "c1")).toBeNull();
  });

  it("of a chat that hadn't begun goes with it once it has an id", async () => {
    await open({ chatId: null });
    write("uno");
    expect(readUnsent("p1", null)?.draft).toBe("uno");
    await send();
    write("dos");
    expect([readUnsent("p1", "c1")?.draft, readUnsent("p1", null)]).toEqual(["dos", null]);
  });

  it("isn't written down with a key in it, nor after a month, nor without end, nor for who comes next", () => {
    const its = (draft: string) => ({ draft, files: [], images: [], mentions: [] });
    keepUnsent("p1", "k", its(`usa sk_live_${"a1B2c3D4".repeat(4)}`));
    expect(readUnsent("p1", "k")).toBeNull();
    vi.useFakeTimers({ now: Date.now() - 31 * 86_400_000 });
    keepUnsent("p1", "old", its("viejo"));
    vi.useRealTimers();
    expect(readUnsent("p1", "old")).toBeNull();
    for (let i = 0; i < MAX_KEPT + 5; i++) keepUnsent("p1", `c${i}`, its("x"));
    expect(localStorage.length).toBe(MAX_KEPT);
    localStorage.setItem("other", "1");
    forgetUnsent();
    expect(localStorage.length).toBe(1);
  });
});

describe("what is written while Len works", () => {
  it("🔴 that his turn doesn't take in waits, and goes by itself when it ends", async () => {
    await open();
    write("uno");
    await send();
    steers = false;
    write("dos");
    await send();
    expect(box().value).toBe("");
    expect(document.querySelector("[data-waiting]")?.textContent).toContain("dos");
    write("tres");
    await act(async () => { turns[0]!.enqueue(sse("done", { turns: 1, toolCalls: 0 })); turns[0]!.close(); });
    await settle();
    expect(sent.filter((s) => s.url === "/api/agent").map((s) => s.body.prompt)).toEqual(["uno", "dos"]);
    expect(box().value).toBe("tres");
    expect(document.querySelector("[data-waiting]")).toBeNull();
  });

  it("can go back to the box", async () => {
    await open();
    write("uno");
    await send();
    steers = false;
    write("dos");
    await send();
    write("tres");
    await press("[data-waiting] button");
    expect(box().value).toBe("dos\n\ntres");
  });

  it("that he takes in doesn't wait", async () => {
    await open();
    write("uno");
    await send();
    write("dos");
    await send();
    expect([box().value, document.querySelector("[data-waiting]")]).toEqual(["", null]);
  });
});

describe("editing a sent message", () => {
  const CHAT = [{ id: "r1", userText: "hazme una web\n↳ y azul", assistantReasoning: "Hecho.", status: "applied", appliedAt: 0 }];
  const rewound = (undone?: unknown) => {
    history = CHAT;
    extra["GET /api/chats/c1/rewind?turn=r1"] = () => Response.json({ files: [{ path: "/index.html", gone: false }], stays: [] });
    extra["POST /api/chats/c1/rewind"] = () => Response.json({ id: "c9", ...(undone ? { undone } : {}) }, { status: 201 });
  };

  it("🔴 opens a new chat with it in the box, and sends nothing", async () => {
    rewound();
    await open({ chat: CHAT });
    await press("[data-edit-message]");
    await press("[data-edit-go]");
    expect(sent.filter((s) => s.url.includes("/rewind")).map((s) => s.body)).toEqual([{ turnId: "r1", files: false }]);
    expect(box().value).toBe("hazme una web\ny azul");
    expect(sent.some((s) => s.url === "/api/agent")).toBe(false);
    // The list is asked for again: the new chat is in it, by its name.
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.lastIndexOf(asked.find((u) => u.startsWith("/api/chats?"))!)).toBeGreaterThan(asked.indexOf("/api/chats/c1/rewind"));
    expect(document.querySelector("[data-went-back]")).toBeNull();
    expect(document.querySelector("[data-edit-message]")).toBeNull();
  });

  it("with the changes, paints the page as it was and can undo it", async () => {
    rewound({ pages: [{ page: null, html: "<p>antes</p>" }], folder: false, undoId: "u1" });
    extra["POST /api/projects/p1/turnos/u1/deshacer"] = () => Response.json({ paginas: [{ page: null, html: "<p>x</p>" }], ficheros: [], noSeDeshacen: [] });
    await open({ chat: CHAT });
    await press("[data-edit-message]");
    await act(async () => document.querySelectorAll<HTMLInputElement>("[data-edit-card] input")[1]!.click());
    await press("[data-edit-go]");
    expect(sent.find((s) => s.url.includes("/rewind"))?.body.files).toBe(true);
    expect(painted).toHaveBeenLastCalledWith("<p>antes</p>", null);
    await press("[data-went-back-undo]");
    expect(painted).toHaveBeenLastCalledWith("<p>x</p>", null);
    expect(document.querySelector("[data-went-back]")?.textContent).toContain("undone");
  });

  it("says why when it can't, and stays where it was", async () => {
    history = CHAT;
    extra["GET /api/chats/c1/rewind?turn=r1"] = () => Response.json({ cant: "clash", names: ["/index.html"] });
    extra["POST /api/chats/c1/rewind"] = () => Response.json({ error: "turn_in_progress" }, { status: 409 });
    await open({ chat: CHAT });
    await press("[data-edit-message]");
    expect(document.querySelector("[data-edit-card]")!.textContent).toContain("clash");
    expect(document.querySelectorAll<HTMLInputElement>("[data-edit-card] input")[1]!.disabled).toBe(true);
    await press("[data-edit-go]");
    expect(document.querySelector("[role=alert]")!.textContent).toBe("busy");
  });
});
