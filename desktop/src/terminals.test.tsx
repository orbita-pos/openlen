import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createChanges } from "./changes";
import { createFakeRuntime } from "./fake";
import { createTerminals, type Terminals } from "./terminals";
import { loadText } from "./text";

const { invoke, terms } = vi.hoisted(() => ({ invoke: vi.fn(), terms: [] as FakeTerm[] }));
interface FakeTerm { type(text: string): void; readonly wrote: string[]; disposed: boolean; key(e: KeyboardEvent): boolean }
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class { onmessage = () => {}; } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80; rows = 24; options = {}; element?: HTMLElement; wrote: string[] = []; disposed = false;
    type!: (text: string) => void; key!: (e: KeyboardEvent) => boolean;
    constructor() { terms.push(this); }
    loadAddon() {} onResize() {} focus() {} hasSelection() { return false; }
    onData(f: (text: string) => void) { this.type = f; }
    attachCustomKeyEventHandler(f: (e: KeyboardEvent) => boolean) { this.key = f; }
    open(el: HTMLElement) { this.element = el; }
    write(what: Uint8Array | string, done?: () => void) { this.wrote.push(typeof what === "string" ? what : new TextDecoder().decode(what)); done?.(); }
    dispose() { this.disposed = true; }
  },
}));

let root: Root;
let host: HTMLElement;
let terminals: Terminals;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.setItem("len:theme", "none");
  HTMLCanvasElement.prototype.getContext = () => null;
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  terms.length = 0;
  invoke.mockReset().mockResolvedValue(null);
  terminals = createTerminals("it failed");
  terminals.open("a");
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={{ runtime: createFakeRuntime(0), terminals, changes: createChanges() }} text={text} />));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

const button = (name: string) => host.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;
const click = (name: string) => act(async () => button(name).click());
const show = () => act(async () => host.querySelector<HTMLElement>("[data-panel-button]")!.click());
/** From the panel's own page, wherever it is. */
const tool = async (name: string) => {
  if (!host.querySelector("[data-panel-home]")) await (host.querySelector(".panel-back") ? click("Back to the panel") : show());
  if (!host.querySelector("[data-panel-home]")) await click("Back to the panel");
  await act(async () => host.querySelector<HTMLElement>(`[data-tool="${name}"]`)!.click());
};
const panel = () => host.querySelector(".terminal-panel");
const calls = (command: string) => invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Record<string, never>);
const idOf = (n: number) => calls("open_terminal")[n]!.id as string;
const prints = (n: number, text: string) => act(async () => (calls("open_terminal")[n]!.output as { onmessage(b: ArrayBuffer): void }).onmessage(new TextEncoder().encode(text).buffer as ArrayBuffer));

it("opens one for each chat, and out of sight it goes on", async () => {
  expect(panel()).toBeNull();
  await tool("terminal");
  expect(calls("open_terminal")[0]).toMatchObject({ chat: "a", cols: 80, rows: 24 });
  await act(async () => terminals.open("b"));
  expect(panel()).toBeNull();
  await tool("terminal");
  expect(calls("open_terminal")[1]).toMatchObject({ chat: "b" });
  await act(async () => terminals.open("a"));
  await click("Hide the terminal");
  await prints(0, "still going");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Backquote", ctrlKey: true, cancelable: true })));
  expect(panel()).not.toBeNull();
  expect(calls("open_terminal")).toHaveLength(2);
  expect(terms[0]!.wrote).toEqual(["still going"]);
  expect(terms[0]!.key(new KeyboardEvent("keydown", { code: "Backquote", ctrlKey: true }))).toBe(false);
});

it("sends what is typed in its order, and says what it has painted", async () => {
  await tool("terminal");
  let go!: () => void;
  invoke.mockImplementationOnce(() => new Promise<void>((r) => { go = r; }));
  await act(async () => { terms[0]!.type("a"); terms[0]!.type("b"); terms[0]!.type("c"); });
  expect(calls("write_terminal")).toEqual([{ id: idOf(0), text: "a" }]);
  await act(async () => go());
  expect(calls("write_terminal")[1]).toEqual({ id: idOf(0), text: "bc" });
  await prints(0, "x".repeat(60_000));
  expect(calls("painted_terminal")).toEqual([]);
  await prints(0, "x".repeat(60_000));
  expect(calls("painted_terminal")).toEqual([{ id: idOf(0), bytes: 120_000 }]);
});

it("goes when its shell does or when it is ended, and the next one is new", async () => {
  await tool("terminal");
  await prints(0, "");
  expect(panel()).toBeNull();
  expect(terms[0]!.disposed).toBe(true);
  await tool("terminal");
  await click("Close Terminal 1");
  expect(calls("close_terminal")).toEqual([{ id: idOf(1) }]);
  await tool("terminal");
  // The end of the one before is not this one's.
  await prints(1, "");
  expect(panel()).not.toBeNull();
  expect(terms).toHaveLength(3);
});

it("says that it could not be opened", async () => {
  invoke.mockRejectedValueOnce("folderGone");
  await tool("terminal");
  expect(terms[0]!.wrote).toEqual(["it failed"]);
});

it("has several for one chat, and what it shows beside the chat is one thing at a time", async () => {
  await tool("terminal");
  await click("New terminal");
  const tabs = () => [...host.querySelectorAll(".terminal-tab")].map((t) => t.textContent + (t.hasAttribute("data-on") ? "*" : ""));
  expect(tabs()).toEqual(["Terminal 1", "Terminal 2*"]);
  expect(idOf(0)).not.toBe(idOf(1));
  await act(async () => host.querySelector<HTMLElement>(".terminal-tab button")!.click());
  expect(tabs()).toEqual(["Terminal 1*", "Terminal 2"]);
  await click("Close Terminal 1");
  expect(tabs()).toEqual(["Terminal 2*"]);
  await click("New terminal");
  expect(tabs()).toEqual(["Terminal 2", "Terminal 1*"]);
  await tool("changes");
  expect(panel()).toBeNull();
  expect(host.querySelectorAll(".side-panel")).toHaveLength(1);
  await tool("terminal");
  expect(host.querySelectorAll(".side-panel")).toHaveLength(1);
  expect(tabs()).toHaveLength(2);
  await act(async () => terminals.forget("a"));
  expect(calls("close_terminal")).toHaveLength(3);
  expect(terms.every((t) => t.disposed)).toBe(true);
});
