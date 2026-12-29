import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, v?: Record<string, unknown>) => (v ? `${key} ${JSON.stringify(v)}` : key),
  useLocale: () => "es",
}));
vi.mock("../chat/visual-frame", () => ({ VisualFrame: () => null }));

import { HerWhatsapp } from "./her-whatsapp";
import { VisitorConversations } from "./visitor-conversations";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
const asked: string[] = [];
let answer: (method: string, url: string) => [number, unknown];
async function mount(el: React.ReactElement) {
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url}`);
    const [status, body] = answer(method, url);
    return new Response(JSON.stringify(body), { status });
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(el));
  await act(async () => {});
}
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q);
const click = (q: string) => act(async () => $(q)!.click());

it("isn't there when WhatsApp is off", async () => {
  answer = () => [404, { error: "whatsapp_off" }];
  await mount(<HerWhatsapp assistantId="a1" name="Lucía" />);
  expect($("[data-whatsapp-open]")).toBeNull();
});

it("connecting leaves for the page the server says, or says why not", async () => {
  const leave = vi.fn();
  answer = (method) => (method === "GET" ? [200, { whatsapp: null }] : [402, { error: "plan_required" }]);
  await mount(<HerWhatsapp assistantId="a1" name="Lucía" leave={leave} />);
  expect(asked).toHaveLength(1);
  await click("[data-whatsapp-open]");
  await click("[data-whatsapp-connect]");
  expect($("[role=alert]")!.textContent).toBe("ownAssistant.whatsapp.errors.plan_required");
  answer = () => [200, { url: "https://setup.kapso.ai/s/1" }];
  await click("[data-whatsapp-connect]");
  expect(leave).toHaveBeenCalledWith("https://setup.kapso.ai/s/1");
});

it("coming back it looks, shows the number, and it can be taken away", async () => {
  answer = (method) => [200, { whatsapp: method === "GET" ? { number: null } : method === "PATCH" ? { number: "+52 1" } : null }];
  await mount(<HerWhatsapp assistantId="a1" name="Lucía" />);
  expect($("[data-whatsapp=connected]")!.textContent).toContain("+52 1");
  await click("[data-whatsapp-disconnect]");
  expect($("[data-whatsapp=connect]")).not.toBeNull();
});

it("a WhatsApp chat says who it is, its owner can answer and give it back; a page's visit has none of it", async () => {
  const lines = [
    { role: "visitor", text: "hola", at: "" },
    { role: "assistant", by: "owner", text: "soy yo", at: "" },
  ];
  const visit = (id: string, more = {}) => ({ id, lastAt: "2026-12-29T10:00:00Z", messageCount: 1, handedOff: false, lines, ...more });
  const chat = { name: "Ana", phone: "+521", quiet: false, open: true };
  answer = (method, url) => (method !== "GET" ? [200, {}] : url.endsWith("/visits") ? [200, { visits: [visit("v1", { whatsapp: chat }), visit("v2")] }] : [404, {}]);
  await mount(<VisitorConversations assistantId="a1" name="Lucía" />);
  expect($("[data-whatsapp-chat]")!.textContent).toBe("AnaWhatsApp · +521");
  expect(document.querySelectorAll("[data-whatsapp-reply]")).toHaveLength(1);
  const box = $<HTMLTextAreaElement>("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "voy");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  chat.quiet = true;
  await act(async () => void box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  await act(async () => {});
  expect(asked).toContain("POST /api/assistants/a1/visits/v1/whatsapp");
  expect(box.value).toBe("");
  Object.assign(chat, { quiet: false, open: false });
  await click("[data-whatsapp-give-back]");
  expect(asked).toContain("DELETE /api/assistants/a1/visits/v1/whatsapp");
  expect($("[data-whatsapp-give-back]")).toBeNull();
  expect($("textarea")).toBeNull();
});
