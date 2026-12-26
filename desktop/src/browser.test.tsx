import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalEvent } from "@/components/workspace-v2/chat/runtime/types";
import { createBrowsers, type Browsers, type Page } from "./browser";
import { BrowserPanel } from "./browser-panel";
import { createClaudeRuntime } from "./claude-runtime";
import { sayStep } from "./openlen";
import { loadText, type DesktopText } from "./text";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class { onmessage = () => {}; } }));

let root: Root;
let host: HTMLElement;
let text: DesktopText;
let browsers: Browsers;
let rect = { x: 500, y: 90, width: 300, height: 400 };
const page = (more: Partial<Page> = {}): Page => ({ url: "http://localhost:3000/", title: "Shop", loading: false, back: false, forward: false, size: null, ...more });
const calls = (command: string) => invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Record<string, never>);
const news = (one: object) => act(async () => (calls("watch_browser")[0]!.news as { onmessage(n: object): void }).onmessage(one));
const chat = { of: "claude", id: "a" } as const;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const stop = vi.fn();
const close = vi.fn();
const draw = () => act(async () => root.render(<BrowserPanel browsers={browsers} kind="claude" chat="a" tab={browsers.of("claude", "a")} words={text.own.browser} onStop={stop} onClose={close} />));
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("devicePixelRatio", 1.5);
  rect = { x: 500, y: 90, width: 300, height: 400 };
  HTMLElement.prototype.getBoundingClientRect = function () {
    const r = this.hasAttribute("data-browser-place") ? rect : this.dataset.at === "over" ? { x: 450, y: 60, width: 100, height: 100 } : { x: 0, y: 0, width: 50, height: 50 };
    return { ...r, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => r } as DOMRect;
  };
  invoke.mockReset().mockImplementation(async (c: string) => (c === "picture_browser" ? "data:image/jpeg;base64,AA" : null));
  text = await loadText("en");
  browsers = createBrowsers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("opens by itself once, beside the chat on screen, and never after the person closed it", async () => {
  await news({ kind: "opened", chat });
  expect(browsers.of("claude", "a")).toMatchObject({ shown: false, fresh: true });
  const away = browsers.front("claude", "a", false);
  await news({ kind: "opened", chat });
  expect(browsers.of("claude", "a").shown).toBe(false);
  away();
  browsers.front("claude", "a", true);
  await news({ kind: "opened", chat });
  expect(browsers.of("claude", "a").shown).toBe(true);
  browsers.show("claude", "a", false);
  await news({ kind: "opened", chat });
  expect(browsers.of("claude", "a")).toMatchObject({ shown: false, fresh: true });
  // Another's, with the same name, is another.
  await news({ kind: "opened", chat: { of: "codex", id: "a" } });
  expect(browsers.of("codex", "a").shown).toBe(false);
});

it("keeps the page where the panel is, and a picture under what opens over it", async () => {
  await news({ kind: "page", chat, page: page() });
  await draw();
  expect(calls("place_browser").at(-1)).toEqual({ agent: "claude", chat: "a", spot: { x: 750, y: 135, width: 450, height: 600, ratio: 1.5 } });
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  await act(async () => void document.body.append(menu));
  await tick();
  expect(calls("picture_browser")).toHaveLength(0);
  menu.remove();
  menu.dataset.at = "over";
  await act(async () => void document.body.append(menu));
  await tick();
  expect(host.querySelector(".browser-place img")).not.toBeNull();
  expect(calls("place_browser").at(-1)).toEqual({ agent: "claude", chat: "a" });
  await act(async () => menu.remove());
  await tick();
  expect(host.querySelector(".browser-place img")).toBeNull();
  expect(calls("place_browser").at(-1)).toHaveProperty("spot");
  await act(async () => root.render(null));
  await tick();
  expect(calls("place_browser").at(-1)).toEqual({ agent: "claude", chat: "a" });
});

it("goes where the person writes, and says when it can't", async () => {
  await draw();
  expect(host.textContent).toContain("ask Claude to try what it builds");
  expect(host.querySelector("[data-browser-place]")).toBeNull();
  const field = host.querySelector("input")!;
  const write = (what: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, what);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.form!.requestSubmit();
  });
  await write("localhost:3000");
  expect(calls("drive_browser")).toEqual([{ agent: "claude", chat: "a", drive: { do: "go", to: "localhost:3000" } }]);
  invoke.mockRejectedValueOnce("noAddress");
  await write("how to cook");
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(text.own.browser.noAddress);
  expect(field.value).toBe("how to cook");
});

it("turns into a phone and back, says who is at it, and clears only after asking", async () => {
  await news({ kind: "page", chat, page: page({ back: true }) });
  await news({ kind: "acting", chat, on: true });
  await draw();
  expect(button("Forward").disabled).toBe(true);
  await act(async () => button("See it as on a phone").click());
  expect(calls("drive_browser").at(-1)!.drive).toEqual({ do: "size", size: [375, 812] });
  await news({ kind: "page", chat, page: page({ size: [375, 812] }) });
  await draw();
  await act(async () => button("See it as on a phone").click());
  expect(calls("drive_browser").at(-1)!.drive).toEqual({ do: "size", size: null });
  expect(host.querySelector('[role="status"]')!.textContent).toContain("Claude is using the browser");
  await act(async () => button("Stop").click());
  expect(stop).toHaveBeenCalled();
  await act(async () => button("Clear the browser's data").click());
  expect(calls("clear_browser")).toHaveLength(0);
  await act(async () => button("Clear").click());
  expect(calls("clear_browser")).toHaveLength(1);
});

it("asks in the chat, in the reader's words, before it goes to a site", async () => {
  const words = (await loadText("es")).own.browser;
  const site = ({ host, home }: { host: string; home: boolean }) => ({ title: words.wants.replace("{host}", host), detail: home ? words.wantsHome : words.wantsWhy, options: { yes: words.allow, no: words.refuse } });
  let stops: (() => Promise<void>) | undefined;
  const runtime = createClaudeRuntime(text.own.ends, { site, onStart: (_, how) => { stops = how; } });
  const run = runtime.start({ threadId: "a", runId: "r", projectId: "local" }, "look at it");
  const { key, updates } = calls("start_run")[0]! as unknown as { key: object; updates: { onmessage(u: object): void } };
  updates.onmessage({ key, seq: 0, event: { kind: "permission", id: "p1", title: "example.com", detail: null, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], openlen: null, site: { host: "example.com", home: false } } });
  const first = await run.events[Symbol.asyncIterator]().next();
  const asked = first.value as Extract<LocalEvent, { kind: "permission" }>;
  expect(asked).toMatchObject({ title: "Usar el navegador en example.com", detail: words.wantsWhy, options: [{ id: "yes", label: "Permitir" }, { id: "no", label: "No permitir" }] });
  await stops!();
  expect(calls("cancel_run")).toHaveLength(1);
});

it("names its steps", () => {
  expect(sayStep(text.own.openlen, "mcp__len_desktop__read_page")).toBe("Read the page");
  expect(sayStep(text.own.openlen, "read_page")).toBe("read_page");
});
