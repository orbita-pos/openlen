import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { aboutChatGPT, aboutGemini, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const soon = () => new Date(Date.now() + 40 * 60_000).toISOString();
const plan = (used: number, resets: string | null = null) => ({ plan: "pro", limits: [{ minutes: 300, of: null, used, resets }] });
let all: { id: string | null; name: string | null; chosen: boolean }[];
let threads: { id: string; title: string; active: number; home: string | null }[];
let says: Record<string, (args: never) => unknown>;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  all = [{ id: null, name: "Personal", chosen: true }, { id: "w", name: "Work", chosen: false }];
  threads = [{ id: "a", title: "Alpha", active: 2, home: null }];
  says = {
    list_accounts: () => all,
    list_threads: () => threads,
    read_thread: () => [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }],
    read_account_limits: () => plan(100, soon()),
    read_earlier: ({ id }: { id: string }) => (id === "a" ? [] : [{ of: "claude", turns: [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }], gone: false }]),
    start_run: ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) =>
      updates.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "spent", detail: "You've hit your limit" } }),
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: never) => says[command]?.(args));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
/** Of the chat on screen: the one that was left is still there, hidden. */
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].find((e) => !e.closest("[hidden]")) ?? null;
const notice = () => seen("[data-spent]");
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const button = (name: string) => [...(notice()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name);
const OTHER = "Go on with another";
const choices = () => [...notice()!.querySelectorAll<HTMLElement>("[data-go-on]")];
const box = () => seen<HTMLTextAreaElement>("textarea")!;
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

/** Claude, with no plan left. `more`: ChatGPT and Gemini are there too. */
async function spent(more = false) {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const others = more ? { chatgpt: createClaude(aboutChatGPT(text), undefined, "codex"), gemini: createClaude(aboutGemini(text), undefined, "gemini") } : {};
  await act(async () => root.render(<DesktopApp agent={createClaude(text)} text={text} {...others} />));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "go");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

it("says which is spent and when it is back", async () => {
  await spent();
  expect(notice()!.textContent).toMatch(/Personal reached its limit\. Back \d.*\./);
});

it("without a known hour says only that it is spent", async () => {
  says.read_account_limits = () => plan(100);
  await spent();
  expect(notice()!.textContent).toContain("Personal reached its limit.");
  expect(notice()!.textContent).not.toContain("Back");
});

it("with other accounts it offers none of them, nor asks for their figures", async () => {
  await spent();
  expect(notice()!.querySelector("button")).toBeNull();
  expect(notice()!.textContent).not.toContain("Work");
  expect(asked("read_account_limits")).toEqual([{ account: null }]);
});

it("the button only opens the list of the other agents", async () => {
  await spent(true);
  await click(button(OTHER));
  expect(choices().map((b) => b.textContent)).toEqual(["ChatGPT", "Gemini"]);
  expect(notice()!.textContent).toContain("will be able to read it");
  expect(notice()!.textContent).toContain("Nothing is sent until you press Send");
  expect(asked("go_on_chat")).toEqual([]);
});

it("two clicks begin one chat", async () => {
  let done = (_: unknown) => {};
  says.go_on_chat = () => new Promise((r) => { done = r; });
  await spent(true);
  await click(button(OTHER));
  await act(async () => { choices()[0]!.click(); choices()[0]!.click(); });
  expect(asked("go_on_chat")).toHaveLength(1);
  await act(async () => done([{ id: "9", name: "conversation.md", size: 12, image: null }]));
});

it("if it can't be prepared it says so and stays", async () => {
  says.go_on_chat = () => { throw "notAttached"; };
  await spent(true);
  await click(button(OTHER));
  await click(choices()[0]);
  expect(notice()!.textContent).toContain("couldn't be prepared");
  expect(box().value).toBe("");
});

it("what there is to solve comes first", async () => {
  await spent();
  says.start_run = ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) =>
    updates.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "signedOut", detail: null } });
  says.list_threads = () => { throw "signedOut"; };
  says.list_kept_threads = () => threads;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "again");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(host.querySelector("[data-trouble]")).not.toBeNull();
  expect(notice()).toBeNull();
});

it("goes with the keyboard", async () => {
  await spent(true);
  await click(button(OTHER));
  expect(document.activeElement!.textContent).toContain("ChatGPT");
  await press("ArrowDown");
  expect(document.activeElement!.textContent).toContain("Gemini");
  await press("Escape");
  expect(notice()!.querySelector("[role=menu]")).toBeNull();
  expect(document.activeElement).toBe(button(OTHER));
});
