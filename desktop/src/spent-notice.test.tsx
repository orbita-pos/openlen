import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { loadText } from "./text";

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
    read_account_limits: ({ account }: { account: string | null }) => (account === null ? plan(100, soon()) : plan(4)),
    continue_with: () => [{ id: "9", name: "conversation.md", size: 12, image: null }],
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
const row = (id: string) => notice()!.querySelector<HTMLElement>(`[data-account="${id}"]`)!;
const box = () => seen<HTMLTextAreaElement>("textarea")!;
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

async function spent() {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={createClaude(text)} text={text} />));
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

it("the button only opens the list, and the figures are asked for then", async () => {
  await spent();
  expect(asked("read_account_limits")).toEqual([{ account: null }]);
  await click(button("Go on with Work"));
  expect(row("w").textContent).toContain("Pro 4 %");
  expect(notice()!.querySelector('[data-account=""]')).toBeNull();
  expect(notice()!.textContent).toContain("will be able to read it");
  expect(notice()!.textContent).toContain("Nothing is sent until you press Send");
  expect(asked("read_account_limits")).toContainEqual({ account: "w" });
  expect(asked("continue_with")).toEqual([]);
});

it("one that is spent too says so and can still be chosen", async () => {
  all = [...all, { id: "p", name: "Pro 2", chosen: false }];
  says.read_account_limits = ({ account }: { account: string | null }) => plan(account === "w" ? 4 : 100, soon());
  await spent();
  await click(button("Go on with another account"));
  expect(row("p").textContent).toMatch(/back .*100 %/);
  await click(row("p").querySelector("[role=menuitem]"));
  expect(asked("continue_with")).toEqual([{ from: "a", id: expect.any(String), account: "p" }]);
});

it("going on opens the chat and leaves the chosen one as it was", async () => {
  await spent();
  await click(button("Go on with Work"));
  await click(row("w").querySelector("[role=menuitem]"));
  expect(box().value).toBe("Go on from where we left off.\n\nfix the menu");
  expect(host.textContent).toContain("conversation.md");
  expect(notice()!.textContent).toBe("This chat goes on with Work.");
  expect(asked("choose_account")).toEqual([]);
  expect(asked("start_run")).toHaveLength(1);
});

it("a review that goes on takes the changes with it, while there are any", async () => {
  says.read_review = () => ({ of: "codex", id: "x", title: "Review: the menu" });
  says.continue_with = () => [{ id: "9", name: "conversation.md", size: 12, image: null }, { id: "10", name: "changes.md", size: 12, image: null }];
  await spent();
  await click(button("Go on with Work"));
  await click(row("w").querySelector("[role=menuitem]"));
  expect(host.textContent).toContain("conversation.md");
  expect(host.textContent).toContain("changes.md");
  // It says who will read them, as the first one did.
  expect(host.querySelector("[data-review-note]")).not.toBeNull();
  expect(asked("start_run")).toHaveLength(1);
});

it("a review whose chat is gone goes on without them", async () => {
  says.read_review = () => ({ of: "codex", id: "x", title: "Review: the menu" });
  await spent();
  await click(button("Go on with Work"));
  await click(row("w").querySelector("[role=menuitem]"));
  expect(host.textContent).toContain("conversation.md");
  expect(notice()!.textContent).toBe("This chat goes on with Work.");
});

it("two clicks begin one chat", async () => {
  let done = (_: unknown) => {};
  says.continue_with = () => new Promise((r) => { done = r; });
  await spent();
  await click(button("Go on with Work"));
  const go = row("w").querySelector<HTMLElement>("[role=menuitem]")!;
  await act(async () => { go.click(); go.click(); });
  expect(asked("continue_with")).toHaveLength(1);
  await act(async () => done([{ id: "9", name: "conversation.md", size: 12, image: null }]));
});

it("if it can't be prepared it says so and stays", async () => {
  says.continue_with = () => { throw "notAttached"; };
  await spent();
  await click(button("Go on with Work"));
  await click(row("w").querySelector("[role=menuitem]"));
  expect(notice()!.textContent).toContain("couldn't be prepared");
  expect(box().value).toBe("");
  says.continue_with = () => { throw "stale"; };
  await click(row("w").querySelector("[role=menuitem]"));
  expect(notice()!.textContent).toContain("no longer here");
});

it("one that is signed out offers to sign in", async () => {
  says.read_account_limits = ({ account }: { account: string | null }) => { if (account) throw "signedOut"; return plan(100, soon()); };
  await spent();
  await click(button("Go on with Work"));
  await click(button("Sign in"));
  expect(asked("sign_in")).toEqual([{ api: false, account: "w" }]);
  expect(asked("continue_with")).toEqual([]);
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
  all = [...all, { id: "p", name: "Pro 2", chosen: false }];
  await spent();
  await click(button("Go on with another account"));
  expect(document.activeElement!.textContent).toContain("Work");
  await press("ArrowDown");
  expect(document.activeElement!.textContent).toContain("Pro 2");
  await press("Escape");
  expect(notice()!.querySelector("[role=menu]")).toBeNull();
  expect(document.activeElement).toBe(button("Go on with another account"));
});
