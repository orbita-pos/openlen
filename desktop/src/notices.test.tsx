import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { createNotices, herOf, type Notices } from "./notices";
import { aboutChatGPT, loadText, type DesktopText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Hears = { onmessage(u: unknown): void };
type Args = { agent?: string; id?: string; title?: string; body?: string; quiet?: boolean; key?: { threadId: string }; updates?: Hears };
const thread = (id: string, title: string, active: number) => ({ id, title, active, home: null });
let threads: ReturnType<typeof thread>[];
let theirs: ReturnType<typeof thread>[];
let can: boolean;
let turn: Args;
let press: Hears;
let focused: boolean;
let text: DesktopText;
let notices: Notices;
let root: Root | null = null;
let host: HTMLElement;
const flash = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  threads = [thread("a", "Prices", 3), thread("b", "Menu", 2)];
  theirs = [thread("c", "Photos", 1)];
  [can, focused] = [true, false];
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  flash.mockReset();
  const says: Record<string, (args: Args) => unknown> = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => (a?.agent ? theirs : threads),
    list_kept_threads: (a) => (a?.agent ? theirs : threads),
    read_thread: () => [{ id: "t", text: "hello", answer: "done", tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }],
    delete_thread: (a) => { threads = threads.filter((t) => t.id !== a.id); },
    start_run: (a) => { turn = a; },
    show_notice: () => can,
    watch_notices: (a) => { press = a.updates!; },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const pause = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function mount(language = "en") {
  text = await loadText(language);
  notices = createNotices(flash);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text, undefined, "claude", notices)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex", notices)} text={text} notices={notices} />));
  await pause();
}
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const row = (title: string) => seen(".side li button").find((b) => b.textContent!.includes(title))!;
const go = async (title: string) => { await act(async () => row(title).click()); await pause(); };
const current = () => seen(".side [aria-current]")[0]?.textContent ?? "";
async function send(words: string) {
  const box = seen<HTMLTextAreaElement>("textarea")[0]!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await pause();
}
const hear = async (seq: number, event: object, of = turn) => { await act(async () => of.updates!.onmessage({ key: of.key, seq, event })); await pause(); };
const asks = (id: string, title: string) => ({ kind: "permission", id, title, detail: null, options: [{ id: "yes", label: "Yes" }], openlen: null });
const ends = (reason: string, code: string | null = null) => ({ kind: "end", reason, code, detail: null });
const said = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Args);
const shown = () => said("show_notice").map(({ title, body, quiet }) => [title, body, quiet]);
const focus = async (on: boolean) => { focused = on; if (on) await act(async () => { window.dispatchEvent(new Event("focus")); }); await pause(); };

it("tells what is asked, with sound, and takes it back when it no longer waits", async () => {
  await mount();
  await go("Prices");
  await send("run them");
  await hear(0, asks("p1", "npm test $& now"));
  expect(shown()).toEqual([["Prices", "Claude wants permission: npm test $& now", false]]);
  await hear(1, asks("p2", ""));
  expect(shown().at(-1)).toEqual(["Prices", "Claude wants your permission", false]);
  // The other still waits.
  await hear(2, { kind: "settled", id: "p2", allowed: null });
  expect(shown().at(-1)![1]).toContain("npm test");
  expect(said("drop_notice")).toHaveLength(0);
  await hear(3, { kind: "settled", id: "p1", allowed: true });
  expect(said("drop_notice")).toEqual([{ id: "claude:a" }]);
});

it("tells that it finished, without sound, and why it stopped, with it", async () => {
  await mount("es");
  await go("Prices");
  await send("uno");
  await hear(0, ends("ok"));
  expect(shown()).toHaveLength(0);
  await pause(1_100);
  expect(shown()).toEqual([["Prices", "Claude terminó", true]]);
  await send("dos");
  // Writing to it again leaves nothing to say.
  expect(said("drop_notice")).toHaveLength(1);
  await hear(0, ends("failed", "exited"));
  expect(shown().at(-1)).toEqual(["Prices", `Claude se paró: ${text.own.ends.exited}`, false]);
});

it("says nothing of what the person stopped, nor when something goes out right after", async () => {
  await mount();
  await go("Prices");
  await send("one");
  await hear(0, ends("cancelled"));
  await send("two");
  await hear(0, ends("ok"));
  await send("three");
  await pause(1_100);
  expect(shown()).toHaveLength(0);
});

it("says nothing of the chat they are looking at, and does of another one", async () => {
  await mount();
  await go("Prices");
  await focus(true);
  await send("one");
  const first = turn;
  await hear(0, asks("p1", "npm test"));
  expect(shown()).toHaveLength(0);
  await go("Photos");
  await hear(1, asks("p2", "git push"), first);
  expect(shown()).toEqual([["Prices", "Claude wants permission: git push", false]]);
  // Going there is enough.
  await go("Prices");
  expect(said("drop_notice")).toEqual([{ id: "claude:a" }]);
});

it("coming back to the window takes back only that of the chat in front", async () => {
  await mount();
  await go("Prices");
  await send("one");
  const first = turn;
  await go("Photos");
  await send("two");
  expect(turn.agent).toBe("codex");
  await hear(0, asks("p1", "one"), first);
  await hear(0, asks("p1", "two"));
  expect(shown().map(([t, b]) => [t, b])).toEqual([["Prices", "Claude wants permission: one"], ["Photos", "ChatGPT wants permission: two"]]);
  await focus(true);
  expect(said("drop_notice")).toEqual([{ id: "codex:c" }]);
});

it("pressing one opens its chat, and one of a chat that is gone opens nothing", async () => {
  await mount();
  await go("Prices");
  await send("one");
  await go("Photos");
  await hear(0, asks("p1", "npm test"));
  await act(async () => press.onmessage("claude:a"));
  await pause();
  expect(current()).toContain("Prices");
  await act(async () => { press.onmessage("claude:gone"); press.onmessage("nobody"); });
  await pause();
  expect(current()).toContain("Prices");
});

it("where Windows doesn't show them, only what waits for the person asks for attention", async () => {
  can = false;
  await mount();
  await go("Prices");
  await send("one");
  await hear(0, asks("p1", "npm test"));
  expect(flash).toHaveBeenCalledTimes(1);
  await hear(1, ends("ok"));
  await pause(1_100);
  expect(shown()).toHaveLength(2);
  expect(flash).toHaveBeenCalledTimes(1);
});

it("Len's own turn is told when it ends, and never to whoever is looking at it", async () => {
  let seen = false;
  const open = vi.fn();
  const { own } = await loadText("en");
  const some = createNotices(flash);
  some.watch({ sees: () => seen, titleOf: () => undefined, open });
  some.lenTurn("began", "Bakery", own.notices);
  some.lenTurn("done", "Bakery", own.notices);
  // Another one follows right away: it hasn't finished.
  some.lenTurn("began", "Bakery", own.notices);
  await pause(1_100);
  expect(shown()).toEqual([]);
  some.lenTurn("done", "Bakery", own.notices);
  await pause(1_100);
  some.lenTurn("began", "Bakery", own.notices);
  some.lenTurn("failed", "Bakery", own.notices);
  await pause();
  expect(shown()).toEqual([["Bakery", "Len finished", true], ["Bakery", "Len stopped before finishing", false]]);
  press.onmessage("len:turn");
  expect(open).toHaveBeenCalledWith({ kind: null, chat: "turn" });
  seen = true;
  some.lenTurn("done", "Bakery", own.notices);
  await pause(1_100);
  expect(shown()).toHaveLength(2);
});

it("an assistant's turn is told with her name, and pressing it goes to her", async () => {
  const open = vi.fn();
  let seen = false;
  const { own } = await loadText("en");
  const some = createNotices(flash);
  some.watch({ sees: (whose) => seen && herOf(whose) === "a1", titleOf: () => undefined, open });
  const lucia = { id: "a1", name: "Lucía" };
  some.herTurn("began", lucia, own.notices);
  some.herTurn("done", lucia, own.notices);
  some.herTurn("failed", { id: "a2", name: "Max" }, own.notices);
  await pause(1_100);
  // Each has a notice of its own.
  expect(shown()).toEqual([["Max", "Max stopped before finishing", false], ["Lucía", "Lucía finished", true]]);
  press.onmessage("len:her:a1");
  expect(herOf(open.mock.calls[0]![0])).toBe("a1");
  seen = true;
  some.herTurn("done", lucia, own.notices);
  await pause(1_100);
  expect(shown()).toHaveLength(2);
});

it("what Len's team waits for is told, and pressing it goes to Len", async () => {
  const [open, sees] = [vi.fn(), vi.fn(() => false)];
  const { own } = await loadText("en");
  const some = createNotices(flash);
  some.watch({ sees, titleOf: () => undefined, open });
  some.len("Look for prices", own.notices);
  await pause();
  expect(shown()).toEqual([["Look for prices", "Len needs your permission", false]]);
  press.onmessage("len:team");
  expect(open).toHaveBeenCalledWith({ kind: null, chat: "team" });
  some.len("Again", own.notices);
  some.len(null, own.notices);
  await pause();
  expect(said("drop_notice")).toEqual([{ id: "len:team" }]);
});
