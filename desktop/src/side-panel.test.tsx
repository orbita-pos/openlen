import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalHistory } from "@/components/workspace-v2/chat/runtime/types";
import { DesktopApp } from "./App";
import { createChanges } from "./changes";
import { createFakeRuntime } from "./fake";
import { createWork } from "./side-panel";
import { loadText } from "./text";

const helper = { tool: "local", label: "Look at the menu", status: "done" as const, summary: "", helper: { id: "h1", steps: [] }, output: "Fine" };
const todos = [{ content: "Door", status: "completed" as const }, { content: "Window", status: "pending" as const }];
const list = (items: typeof todos | [(typeof todos)[0]]) => ({ tool: "todo_write", status: "done" as const, summary: "", todos: items });
const given = { tool: "local_files", status: "done" as const, summary: "", delivered: [{ name: "menu.pdf", url: "len-given:claude/a/1", size: 9 }] };
const turn = (id: string, actions: readonly object[] = []) => ({ id, userText: "hi", assistantReasoning: "hello", status: "applied", noDocChange: true, appliedAt: 1, actions });
const history = {
  list: async () => [{ id: "a", title: "Menu", lastActiveAt: new Date().toISOString() }, { id: "b", title: "Empty", lastActiveAt: new Date(0).toISOString() }],
  read: async (id: string) => (id === "a" ? [turn("a1", [helper, list(todos), given]), turn("a2")] : [turn("b1")]),
  rename: async () => {},
  remove: async () => "ok" as const,
} as unknown as LocalHistory;

let root: Root;
let host: HTMLElement;
const openFolder = vi.fn(async () => {});
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("len:theme", "none");
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={{ runtime: createFakeRuntime(0), history, openFolder, changes: createChanges(), delivered: { word: "Show", load: async () => new Blob(), show: async () => {} } }} text={text} />));
  if (!seen("[data-chats-sidebar]")) await click('[aria-label="Chats"]');
  await open("a");
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});
const seen = (what: string) => host.querySelector<HTMLElement>(what);
const click = (what: string) => act(async () => seen(what)!.click());
const open = (id: string) => click(`[data-chat-session-row="${id}"] [data-chat-open]`);
const key = (code: string, more: object, on: EventTarget = window) => act(async () => void on.dispatchEvent(new KeyboardEvent("keydown", { code, ctrlKey: true, bubbles: true, cancelable: true, ...more })));
const parts = () => [...host.querySelectorAll<HTMLElement>("[data-panel-part]")].map((p) => p.dataset.panelPart);
const BUTTON = "[data-panel-button]";

it("has the tools, and what this chat has done", async () => {
  expect(host.querySelectorAll(".title-bar .bar-btn-wide")).toHaveLength(1);
  await click(BUTTON);
  expect([...host.querySelectorAll<HTMLElement>("[data-tool]")].map((r) => r.dataset.tool)).toEqual(["changes", "folder"]);
  expect(parts()).toEqual(["tasks", "helpers", "files"]);
  expect(seen('[data-panel-part="tasks"]')!.textContent).toContain("Window");
  expect(seen('[data-panel-part="files"]')!.textContent).toContain("menu.pdf");
  await click('[data-to-helper="h1"]');
  expect(document.activeElement).toBe(seen('[data-subagent-card="h1"] button'));
  await click('[data-tool="folder"]');
  expect(openFolder).toHaveBeenCalledOnce();
  // One that has done nothing has only the tools.
  await open("b");
  expect(seen("[data-panel-home]")).not.toBeNull();
  expect(parts()).toEqual([]);
});

it("a tool takes its place, goes back to it and is remembered", async () => {
  await click(BUTTON);
  await click('[data-tool="changes"]');
  expect(seen("[data-panel-home]")).toBeNull();
  expect(host.querySelectorAll(".side-panel")).toHaveLength(1);
  await click(BUTTON);
  expect(seen(".side-panel")).toBeNull();
  await click(BUTTON);
  expect(seen('.side-panel[aria-label="Changed files"]')).not.toBeNull();
  await click(".panel-back");
  expect(seen("[data-panel-home]")).not.toBeNull();
  await click(BUTTON);
  await click(BUTTON);
  expect(seen("[data-panel-home]")).not.toBeNull();
});

it("opens with the keyboard", async () => {
  await key("KeyD", { shiftKey: true });
  expect(seen('.side-panel[aria-label="Changed files"]')).not.toBeNull();
  await key("KeyD", { shiftKey: true });
  expect(seen(".side-panel")).toBeNull();
  await key("Backslash", {});
  expect(seen(".side-panel")).not.toBeNull();
  await key("Backslash", {});
  expect(seen(".side-panel")).toBeNull();
  // Without its Ctrl it is only writing.
  await key("Backslash", { ctrlKey: false });
  expect(seen(".side-panel")).toBeNull();
});

it("Len's subagents are one each, also when he writes to them again", () => {
  const work = createWork();
  const sent = (tool: string, id: string, summary: string) => ({ tool, status: "done" as const, summary, subagent: { id, preset: "general-purpose" } });
  work.put([{ actions: [sent("subagent", "s1", "Look for photos"), sent("subagent", "s2", "Check the phone")] }, { actions: [sent("send_message", "s1", "One more")] }]);
  expect(work.now().helpers).toEqual([{ id: "s2", label: "Check the phone", status: null }, { id: "s1", label: "Look for photos", status: null }]);
});

it("an old list with nothing left isn't told, and words that come don't tell anybody", () => {
  const work = createWork();
  const heard = vi.fn();
  work.listen(heard);
  const actions = [list([todos[0]!])];
  work.put([{ actions, status: "streaming" }]);
  expect(work.now()).toMatchObject({ live: true, todos: [{ content: "Door" }] });
  work.put([{ actions, status: "streaming" }]);
  expect(heard).toHaveBeenCalledOnce();
  work.put([{ actions, status: "applied" }, { status: "applied" }]);
  expect(work.now()).toMatchObject({ live: false, todos: null });
});
