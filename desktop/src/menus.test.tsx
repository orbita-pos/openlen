// The box's `/` and `@` with an agent of this computer.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalEvent, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { LocalAgent } from "./claude";
import { DesktopApp } from "./App";
import { createMenus, type Menus } from "./menus";
import { loadText } from "./text";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

const COMMANDS = [
  { name: "compact", description: "Makes it short" },
  { name: "super:do_It", description: "Of a plugin" },
  { name: "deploy", description: "A skill", insert: "$deploy" },
];
const FILES = ["src/", "a.txt", "src/a.ts", "src/mi carpeta/b c.ts"];
let sent: { text: string; mentions: readonly string[] | undefined; end: () => Promise<void> }[];
const add = vi.fn(async (..._: unknown[]) => false);
let root: Root;
let host: HTMLElement;
let menus: Menus;
let answers: Record<string, () => Promise<unknown>>;

const start: LocalRuntime["start"] = (_key, text, _files, mentions) => {
  let done = () => {};
  const over = new Promise<void>((r) => { done = r; });
  sent.push({ text, mentions, end: () => act(async () => { done(); await new Promise((r) => setTimeout(r, 0)); }) });
  return {
    events: (async function* (): AsyncGenerator<LocalEvent> { await over; yield { kind: "end", reason: "ok" }; })(),
    cancel: async () => done(),
    add,
    decide: async () => {},
  };
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("len:theme", "none");
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  sent = [];
  add.mockClear();
  answers = { list_commands: async () => COMMANDS, list_mentionable: async () => FILES };
  invoke.mockReset().mockImplementation((command: string) => answers[command]?.() ?? Promise.resolve(null));
  const text = await loadText("en");
  menus = createMenus(invoke, text.own.commands);
  const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const };
  const agent: LocalAgent = { runtime: { kind: "claude", start }, history, menus };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={agent} text={text} />));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

const box = () => host.querySelector("textarea")!;
const write = (words: string) => act(async () => {
  box().focus();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
  box().setSelectionRange(words.length, words.length);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
// As a browser does, the key that wrote it is let go: React hears then where the cursor is.
const type = async (words: string) => {
  await write(words);
  await act(async () => void box().dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true })));
};
const press = (key: string) => act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const rows = () => [...host.querySelectorAll('[role="listbox"] [role="option"]')].map((r) => r.textContent);
const asked = (command: string) => invoke.mock.calls.filter(([c]) => c === command).length;

it("offers the agent's commands at the start of a message, and picking one sends nothing", async () => {
  await type("/");
  expect(rows()).toEqual(["/compactMakes it short", "/super:do_ItOf a plugin", "/deployA skill"]);
  expect(host.querySelector('[role="listbox"]')!.getAttribute("aria-label")).toBe("Claude's commands");
  await type("/DO_");
  expect(rows()).toEqual(["/super:do_ItOf a plugin"]);
  await press("Enter");
  expect(box().value).toBe("/super:do_It ");
  await type("/dep");
  await press("Tab");
  expect(box().value).toBe("$deploy ");
  await type("look at /comp");
  expect(rows()).toEqual([]);
  await type("/src/a.ts");
  expect(rows()).toEqual([]);
  expect(sent).toEqual([]);
});

it("one written whole goes with one Enter, and so does one it doesn't know", async () => {
  await type("/compact");
  await press("Enter");
  expect(sent.map((s) => s.text)).toEqual(["/compact"]);
  await sent[0]!.end();
  await type("/mine");
  expect(host.textContent).not.toContain("No skill matches");
  await press("Enter");
  expect(sent[1]!.text).toBe("/mine");
});

it("says that it is looking for them, and has no menu when the agent gives none", async () => {
  let fail = (_: string) => {};
  answers.list_commands = () => new Promise((_, no) => { fail = no; });
  await type("/");
  expect(host.textContent).toContain("Looking for commands…");
  await type("/c");
  expect(asked("list_commands")).toBe(1);
  await act(async () => fail("noCommands"));
  expect(host.textContent).not.toContain("Looking for commands…");
  expect(rows()).toEqual([]);
});

it("points at files and folders: only what is still in the text goes", async () => {
  await type("read @");
  expect(rows()).toEqual(["src/", "a.txt"]);
  await type("read @mi carpeta");
  expect(rows()).toEqual(["src/mi carpeta/b c.ts"]);
  await press("Enter");
  expect(box().value).toBe("read @src/mi carpeta/b c.ts ");
  await type("read @src/mi carpeta/b c.ts and @a.t");
  await press("Enter");
  await press("Enter");
  expect(sent[0]).toMatchObject({ text: "read @src/mi carpeta/b c.ts and @a.txt", mentions: ["src/mi carpeta/b c.ts", "a.txt"] });
  await sent[0]!.end();
  await type("and @a.txt.bak");
  await press("Escape");
  await press("Enter");
  expect(sent[1]!.mentions).toBeUndefined();
});

it("what waits for the end of a turn still says what it points at", async () => {
  await type("go");
  await press("Enter");
  await type("then @a.t");
  await press("Enter");
  await press("Enter");
  expect(add).toHaveBeenCalledWith("then @a.txt", [], ["a.txt"]);
  await sent[0]!.end();
  expect(sent[1]).toMatchObject({ text: "then @a.txt", mentions: ["a.txt"] });
});

it("forgets what it knew of a chat that works somewhere else", async () => {
  menus.at("x", "one");
  let give = (_: unknown) => {};
  answers.list_commands = () => new Promise((yes) => { give = yes; });
  menus.askCommands("x");
  menus.at("x", "two");
  await act(async () => give(COMMANDS));
  expect(menus.commands("x")).toBeUndefined();
  menus.askFiles("x");
  menus.askFiles("x");
  await act(async () => {});
  expect(asked("list_mentionable")).toBe(1);
  expect(menus.files("x")).toEqual(FILES);
  menus.stale("x");
  menus.askFiles("x");
  expect(asked("list_mentionable")).toBe(2);
});
