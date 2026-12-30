import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayOf } from "@/components/workspace-v2/chat/chat-sessions-list";
import type { LocalHistory } from "@/components/workspace-v2/chat/runtime/types";
import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { loadText } from "./text";
import { chosenTheme, followTheme, THEMES } from "./themes";

let root: Root;
let host: HTMLElement;
const native = { minimize: vi.fn(async () => {}), toggleMaximize: vi.fn(async () => {}), isMaximized: vi.fn(async () => false), close: vi.fn(async () => {}) };
const openFolder = vi.fn(async () => {});
const history: LocalHistory = {
  list: async () => [
    { id: "a", title: "First chat", lastActiveAt: new Date().toISOString() },
    { id: "b", title: "Second chat", lastActiveAt: new Date(Date.now() - 86_400_000).toISOString() },
  ],
  read: async (id) => [{ id: `${id}1`, userText: "hi", assistantReasoning: "hello", status: "applied", noDocChange: true, appliedAt: Date.now() }],
  rename: async () => {},
  remove: async () => "ok",
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected request"); }));
  URL.createObjectURL = () => "blob:still";
  window.matchMedia = ((media: string) => ({ matches: media.includes("reduced-motion"), media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  document.documentElement.className = "";
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function mount(kept?: LocalHistory) {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={{ runtime: createFakeRuntime(0), openFolder, ...(kept ? { history: kept } : {}) }} text={text} native={native} />));
}
const bar = () => host.querySelector("header.title-bar")!;
const button = (label: string) => bar().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });

it("moves the window with its own buttons", async () => {
  await mount();
  await click(button("Minimize"));
  await click(button("Maximize"));
  await click(button("Panel"));
  await click(host.querySelector('[data-tool="folder"]')!);
  await click(button("Close"));
  for (const what of [native.minimize, native.toggleMaximize, openFolder, native.close]) expect(what).toHaveBeenCalledOnce();
});

it("keeps the window's buttons while the chats load, or if they never do", async () => {
  await mount({ ...history, list: () => new Promise(() => {}) });
  expect(host.querySelector("textarea")).toBeNull();
  expect(button("Close")).not.toBeNull();
});

it("says the open chat once, also with several alive", async () => {
  await mount(history);
  const names = () => [...bar().querySelectorAll("h1")].map((h) => h.textContent);
  if (!host.querySelector("[data-chats-sidebar]")) await click(button("Chats"));
  const row = (id: string) => host.querySelector(`[data-chat-session-row="${id}"] [data-chat-open]`)!;
  await click(row("a"));
  expect(names()).toEqual(["First chat"]);
  await click(row("b"));
  expect(names()).toEqual(["Second chat"]);
  await click(host.querySelector("[data-stage] > div > div:not([hidden]) [data-chat-new], [data-stage] [data-chat-new]")!);
  expect(names()).toEqual(["New chat"]);
  await click(button("Chats"));
  expect(host.querySelector("[data-chats-sidebar]")).toBeNull();
});

it("finds a chat by its name", async () => {
  await mount(history);
  if (!host.querySelector("[data-chats-sidebar]")) await click(button("Chats"));
  const side = () => host.querySelector("[data-chats-sidebar]")!;
  const press = (label: string) => click([...side().querySelectorAll("button")].find((b) => b.textContent === label)!);
  // The bar keeps its own, with the list shown too.
  expect(button("Panel")).not.toBeNull();
  expect(side().querySelector('[aria-label="Theme"]')).not.toBeNull();
  await press("Search chats");
  const field = side().querySelector("input")!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const names = () => [...side().querySelectorAll("[data-chat-open]")].map((b) => b.textContent);
  await type("SÉCOND");
  expect(names()).toEqual(["Second chat"]);
  await type("nothing like it");
  expect(side().textContent).toContain("No chat with that name.");
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(names()).toEqual(["First chat", "Second chat"]);
});

it("renames and deletes the open chat from its name", async () => {
  const rename = vi.fn(async () => {});
  const remove = vi.fn(async (): Promise<"ok" | "busy"> => "busy");
  await mount({ ...history, rename, remove });
  if (!host.querySelector("[data-chats-sidebar]")) await click(button("Chats"));
  await click(host.querySelector('[data-chat-session-row="a"] [data-chat-open]')!);
  const press = (label: string) => click([...bar().querySelectorAll("button")].find((b) => b.textContent === label)!);
  await press("First chat");
  await press("Rename");
  const field = bar().querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Better name");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(rename).toHaveBeenCalledWith("a", "Better name");
  await click(bar().querySelector("h1 button")!);
  await press("Delete");
  expect(remove).not.toHaveBeenCalled();
  await press("Delete");
  expect(remove).toHaveBeenCalledWith("a");
  expect(bar().querySelector('[role="status"]')!.textContent).toContain("working in this chat");
});

it("wears a theme, keeps the choice and takes its light", async () => {
  followTheme();
  await mount(history);
  if (!host.querySelector("[data-chats-sidebar]")) await click(button("Chats"));
  const shell = () => host.querySelector(".workspace-v2")!;
  expect(chosenTheme()).toBe("honu-lagoon");
  expect(shell().getAttribute("data-scene")).toBe("light");
  await click(host.querySelector('[aria-label="Theme"]')!);
  expect(host.querySelectorAll('[role="menuitemradio"]')).toHaveLength(THEMES.length + 1);
  const choice = (title: string) => [...host.querySelectorAll('[role="menuitemradio"]')].find((b) => b.textContent === title)!;
  await click(choice("Night Reef"));
  expect(shell().getAttribute("data-scene")).toBe("dark");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(localStorage.getItem("len:theme")).toBe("night-reef");
  await click(choice("No theme"));
  expect(shell().hasAttribute("data-scene")).toBe(false);
  expect(host.querySelector(".scene")).toBeNull();
  expect(document.documentElement.classList.contains("dark")).toBe(false);
});

it("has every theme of OpenLen's gallery", () => {
  expect(THEMES).toHaveLength(Object.keys(import.meta.glob("../../lib/themes/bundled/*.svg")).length);
});

it("puts each chat under its day", () => {
  const now = new Date(2026, 11, 21, 0, 30).getTime();
  expect(dayOf(new Date(2026, 11, 21, 0, 5).getTime(), now, "es")).toBe("Hoy");
  expect(dayOf(new Date(2026, 11, 20, 23, 50).getTime(), now, "es")).toBe("Ayer");
  expect(dayOf(new Date(2026, 11, 12).getTime(), now, "es")).toBe("12 de diciembre");
  expect(dayOf(new Date(2025, 11, 12).getTime(), now, "es")).toContain("2025");
});
