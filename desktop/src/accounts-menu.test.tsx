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

interface Kept { id: string | null; name: string | null; chosen: boolean }
let all: Kept[];
let threads: { id: string; title: string; active: number; home: string | null }[];
let says: Record<string, (args: never) => unknown>;
let root: Root;
let host: HTMLElement;
const USUAL: Kept = { id: null, name: null, chosen: true };
const WORK: Kept = { id: "w", name: "Work", chosen: false };
const FIGURES = { plan: "pro", limits: [
  { minutes: 300, of: null, used: 12, resets: null },
  { minutes: 10080, of: null, used: 38, resets: null },
  { minutes: 10080, of: "Opus", used: 99, resets: null },
] };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  all = [USUAL, WORK];
  threads = [{ id: "a", title: "Alpha", active: 2, home: null }, { id: "b", title: "Beta", active: 1, home: "w" }];
  says = {
    list_accounts: () => all,
    list_threads: () => threads,
    read_thread: () => [],
    choose_account: ({ account }: { account: string | null }) => { all = all.map((a) => ({ ...a, chosen: a.id === account })); },
    read_account_limits: () => FIGURES,
    count_chats: ({ account }: { account: string }) => threads.filter((t) => t.home === account).length,
    remove_account: ({ account }: { account: string }) => { all = [USUAL]; threads = threads.filter((t) => t.home !== account); },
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
async function mount() {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  // With somebody else to talk to, there is a menu of who answers.
  await act(async () => root.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(text, undefined, "codex")} text={text} />));
}
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const seen = (what: string) => [...host.querySelectorAll<HTMLElement>(what)].filter((e) => !e.closest("[hidden]"));
/** Under the box: which account, and the menu once it is open. */
const now = () => seen("[data-account-now]")[0]?.textContent;
const side = () => seen(".who-pop")[0];
/** Which one new chats begin with: the chat on screen stays in its own. */
const next = async () => { await click(seen(".engine-now")[0]); const name = seen("[data-accounts-open]")[0]?.textContent; await click(seen(".engine-now")[0]); return name; };
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const open = async () => { await click(seen(".engine-now")[0]); const more = seen("[data-accounts-open]")[0]; if (more) await click(more); };
const row = (id: string) => side()!.querySelector<HTMLElement>(`[data-account="${id}"]`)!;
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const write = (text: string) => act(async () => {
  const input = side()!.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const startAdding = async () => { await click(seen(".engine-now")[0]); await click(button("Add account")); };

it("with one account there is nothing new to see but «Add account»", async () => {
  all = [USUAL];
  threads = [threads[0]!];
  await mount();
  expect(now()).toBeUndefined();
  expect(host.querySelector("[data-chat-note]")).toBeNull();
  await startAdding();
  expect(side()!.textContent).toContain("If your browser already has another account open");
  expect(side()!.textContent).toContain("starts clean");
  expect(side()!.textContent).toContain("only accounts of your own");
  await click(button("Cancel"));
  expect(side()!.querySelector("[data-engine]")).not.toBeNull();
  expect(asked("add_account")).toEqual([]);
});

it("says which is chosen, and how much of each is used", async () => {
  await mount();
  expect(now()).toBe("My usual one");
  expect([...host.querySelectorAll("[data-chat-note]")].map((n) => n.textContent)).toEqual(["My usual one", "Work"]);
  await open();
  expect(row("").textContent).toContain("Pro 38 %");
  expect(row("w").querySelector("[role=menuitemradio]")!.getAttribute("aria-checked")).toBe("false");
});

it("one that is spent says when it is back, and one signed out offers to sign in", async () => {
  const resets = new Date(Date.now() + 40 * 60_000).toISOString();
  says.read_account_limits = ({ account }: { account: string | null }) => { if (account) throw "signedOut"; return { plan: "pro", limits: [{ minutes: 300, of: null, used: 100, resets }] }; };
  await mount();
  await open();
  expect(row("").textContent).toMatch(/back .*100 %/);
  await click([...row("w").querySelectorAll("button")].find((b) => b.textContent === "Sign in"));
  expect(asked("sign_in")).toEqual([{ api: false, account: "w" }]);
  expect(asked("choose_account")).toEqual([]);
});

it("chooses with the keyboard, and says what it is for", async () => {
  await mount();
  await open();
  expect(document.activeElement).toBe(row("").querySelector("[role=menuitemradio]"));
  await press("ArrowDown");
  await press("ArrowDown");
  expect(document.activeElement).toBe(row("w").querySelector("[role=menuitemradio]"));
  await click(document.activeElement);
  expect(asked("choose_account")).toEqual([{ account: "w" }]);
  expect(document.body.textContent).toContain("New chats will use Work.");
  expect(now()).toBe("My usual one");
  expect(await next()).toBe("Work");
  await open();
  await press("Escape");
  expect(side()).toBeUndefined();
});

it("adds one: waits for the browser, and can be cancelled", async () => {
  all = [USUAL];
  let end = { ok: () => {}, no: (_: string) => {} };
  says.add_account = () => new Promise<void>((ok, no) => { end = { ok, no }; });
  says.cancel_sign_in = () => end.no("cancelled");
  await mount();
  await startAdding();
  await write("Work");
  await click(button("Continue in the browser"));
  expect(asked("add_account")).toEqual([{ name: "Work" }]);
  // A click elsewhere doesn't undo it.
  await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  expect(side()!.textContent).toContain("Finish signing in in your browser.");
  await click(button("Cancel"));
  expect(asked("cancel_sign_in")).toHaveLength(1);
  expect(side()!.querySelector("[role=alert]")).toBeNull();
  await click(button("Continue in the browser"));
  await act(async () => end.no("sameAccount"));
  expect(side()!.querySelector("[role=alert]")!.textContent).toBe("That account is already added.");
  await click(button("Continue in the browser"));
  all = [{ ...USUAL, chosen: false }, { ...WORK, chosen: true }];
  await act(async () => end.ok());
  expect(now()).toBe("My usual one");
  expect(await next()).toBe("Work");
});

it("removes one only at the second click, and leaves its chat", async () => {
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "claude", id: "b" }));
  await mount();
  expect(host.querySelector('[data-chat-session-row="b"] [aria-current]')).not.toBeNull();
  await open();
  await click(button("Options of Work"));
  await click(button("Remove account"));
  expect(side()!.textContent).toContain("its chat on this computer is deleted");
  expect(asked("remove_account")).toEqual([]);
  await click(button("Remove account"));
  expect(asked("remove_account")).toEqual([{ account: "w" }]);
  expect(host.querySelector('[data-chat-session-row="b"]')).toBeNull();
  expect(host.querySelector('[data-chat-session-row="a"] [aria-current]')).not.toBeNull();
  expect(now()).toBeUndefined();
});

it("the usual one has a name but isn't removed from here", async () => {
  await mount();
  await open();
  await click(button("Options of My usual one"));
  expect(button("Remove account")).toBeUndefined();
  await write("Home");
  await press("Home");
  await click(button("Save"));
  expect(asked("rename_account")).toEqual([{ account: null, name: "Home" }]);
});

it("offers no more than five", async () => {
  all = [USUAL, ...["1", "2", "3", "4"].map((id) => ({ ...WORK, id }))];
  await mount();
  await open();
  expect(button("Add account")).toBeUndefined();
  expect(side()!.textContent).toContain("up to 5 accounts");
});

it("says how many chats go as they are on disk, also those that aren't listed", async () => {
  says.count_chats = () => 7;
  await mount();
  await open();
  await click(button("Options of Work"));
  await click(button("Remove account"));
  expect(side()!.textContent).toContain("its 7 chats on this computer are deleted");
  // Not knowing is no reason to say there are none.
  await click(button("Cancel"));
  says.count_chats = () => { throw "stale"; };
  await click(button("Remove account"));
  expect(side()!.querySelector("[role=alertdialog]")).toBeNull();
});

it("another person signing in there is said where they pressed", async () => {
  says.list_threads = () => { throw "signedOut"; };
  says.list_kept_threads = () => threads;
  says.sign_in = () => { throw "anotherAccount"; };
  await mount();
  await click(button("Sign in to Claude Code"));
  expect(host.querySelector("[data-trouble]")!.textContent).toContain("is a different account");
});

it("back in the list the keyboard goes on", async () => {
  await mount();
  await open();
  await click(button("Options of Work"));
  await click(side()!.querySelector(".accounts-back"));
  expect(document.activeElement).toBe(row("").querySelector("[role=menuitemradio]"));
  await press("Escape");
  expect(side()).toBeUndefined();
});

it("what went wrong adding is said even if its form was closed", async () => {
  let no = (_: string) => {};
  says.add_account = () => new Promise<void>((_, reject) => { no = reject; });
  await mount();
  await open();
  await click(button("Add account"));
  await write("Other");
  await click(button("Continue in the browser"));
  await open();
  await act(async () => no("sameAccount"));
  expect(document.body.textContent).toContain("That account is already added.");
});
