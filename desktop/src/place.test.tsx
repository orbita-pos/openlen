import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import type { Left } from "./copies";
import type { Where } from "./folders";
import { aboutChatGPT, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { agent?: string; id?: string; text?: string; place?: unknown; copy?: boolean; files?: string[]; key?: { threadId: string }; updates?: { onmessage(u: unknown): void } };
const SHOP = "C:\\work\\shop";
let where: Record<string, Partial<Where>>;
let threads: { id: string; title: string; active: number; home: null }[];
let copy: Left | null;
let says: Record<string, (args: Args) => unknown>;
let turn: Args;
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  where = {};
  threads = [];
  copy = null;
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a?: Args) => (a?.agent ? [] : threads),
    list_kept_threads: (a?: Args) => (a?.agent ? [] : threads),
    read_thread: () => [{ id: "t", text: "hello", answer: "done", tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }],
    delete_thread: (a) => { threads = threads.filter((t) => t.id !== a.id); },
    read_folders: (a) => ({ folder: SHOP, own: false, branch: "main", more: [], begun: threads.some((t) => t.id === a.id), choosable: !threads.some((t) => t.id === a.id), copy: null, shared: false, ...where[a.id!], ...where.all }),
    list_branches: () => [{ name: "main", elsewhere: false }, { name: "prices", elsewhere: false }, { name: "menu", elsewhere: true }],
    read_copy: () => copy,
    pick_files: () => [{ id: "7", name: "notes.txt", size: 3, image: null }],
    start_run: (a) => { turn = a; },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
const close = () => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(() => { close(); localStorage.clear(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount() {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} text={text} />));
  await settle();
}
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const click = async (e: Element | null | undefined) => { await act(async () => (e as HTMLElement).click()); await settle(); };
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Args);
const branch = () => seen("[data-branch]")[0]!;
const box = () => seen('[role="checkbox"]')[0];
const note = () => seen(".below-note")[0]?.textContent;
const text = () => seen<HTMLTextAreaElement>("textarea")[0]!;
const type = (field: HTMLElement, words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (e: Element, key: string) => act(async () => { e.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const send = async (words: string) => { await type(text(), words); await press(text(), "Enter"); await settle(); };
const rows = () => seen('.branch-rows [role="menuitemradio"]');
const choose = async (name: string) => { await click(branch()); await click(rows().find((r) => r.title === name)); };
const hear = async (event: object, seq = 0) => { await act(async () => turn.updates!.onmessage({ key: turn.key, seq, event })); await settle(); };
const fails = (code: string) => hear({ kind: "end", reason: "failed", code, detail: null });

it("without anything chosen, a message goes as always", async () => {
  await mount();
  expect(branch().textContent).toBe("main");
  expect(box()!.getAttribute("aria-checked")).toBe("false");
  await send("hello");
  expect(asked("start_run")[0]).not.toHaveProperty("place");
  // Looking at a folder doesn't ask for its branches.
  expect(asked("list_branches")).toEqual([]);
});

it("chooses the branch, and nothing happens until the message is sent", async () => {
  await mount();
  await click(branch());
  expect(rows().map((r) => r.textContent)).toEqual(["main", "prices", "menuopen in another folder"]);
  expect(rows().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect((rows()[2] as HTMLButtonElement).disabled).toBe(true);
  await click(rows()[1]);
  expect(rows()).toEqual([]);
  expect(branch().textContent).toBe("prices");
  expect(asked("start_run")).toEqual([]);
  await send("hello");
  expect(asked("start_run")[0]!.place).toEqual({ branch: "prices", copy: false });
  // On its way it is no longer chosen.
  expect(branch().tagName).toBe("SPAN");
  expect(box()).toBeUndefined();
  threads = [{ id: turn.key!.threadId, title: "hello", active: 2, home: null }];
  where.all = { branch: "prices" };
  await hear({ kind: "delta", text: "on it" });
  expect([branch().tagName, branch().textContent]).toEqual(["SPAN", "prices"]);
});

it("the one it is on is no choice", async () => {
  await mount();
  await choose("prices");
  await choose("main");
  await send("hello");
  expect(asked("start_run")[0]).not.toHaveProperty("place");
});

it("a copy can start from any branch, and says what it lacks", async () => {
  await mount();
  await click(box());
  expect(note()).toContain("uncommitted changes");
  await choose("menu");
  await send("hello");
  expect(asked("start_run")[0]!.place).toEqual({ branch: "menu", copy: true });
  threads = [{ id: turn.key!.threadId, title: "hello", active: 2, home: null }];
  where.all = { folder: "C:\\work\\shop\\.len\\worktrees\\calm-pine-01ab", copy: SHOP, branch: "len/calm-pine-01ab" };
  await hear({ kind: "delta", text: "on it" });
  expect(branch().textContent).toBe("len/calm-pine-01abcopy");
  // It is known by the folder it is a copy of.
  expect(seen('[aria-label="Folder: shop"]')).toHaveLength(1);
  expect(note()).toBeUndefined();
});

it("the copy is remembered for that folder and no other", async () => {
  await mount();
  await click(box());
  close();
  await mount();
  expect(box()!.getAttribute("aria-checked")).toBe("true");
  close();
  where.all = { folder: "C:\\work\\other" };
  await mount();
  expect(box()!.getAttribute("aria-checked")).toBe("false");
});

it("looks for a branch where there are many", async () => {
  says.list_branches = () => ["main", ...Array.from({ length: 20 }, (_, i) => `fix-${i}`), "Prices"].map((name) => ({ name, elsewhere: false }));
  await mount();
  await click(branch());
  const field = seen<HTMLInputElement>(".branch-search")[0]!;
  expect(document.activeElement).toBe(field);
  await type(field, "zzz");
  expect(seen(".branch-none")).toHaveLength(1);
  await type(field, "pric");
  await press(field, "Enter");
  expect(branch().textContent).toBe("Prices");
});

it("offers a copy when another chat is at work there", async () => {
  where.all = { shared: true };
  await mount();
  expect(note()).toContain("Another chat is working in this folder");
  await click(seen(".below-note button")[0]);
  expect(box()!.getAttribute("aria-checked")).toBe("true");
});

it("what couldn't go there goes back to the box, with its files", async () => {
  await mount();
  await click(seen(".nc-tools [aria-haspopup=menu]")[0]);
  await click(seen('[role^="menuitem"]').find((b) => b.textContent!.startsWith("Add files")));
  await choose("prices");
  await send("change the prices");
  await fails("changesInTheWay");
  expect(host.textContent).toContain("uncommitted changes that don't fit");
  expect(text().value).toBe("change the prices");
  expect(branch().tagName).toBe("BUTTON");
  await click(box());
  await press(text(), "Enter");
  await settle();
  const again = asked("start_run")[1]!;
  expect([again.text, again.files, again.place]).toEqual(["change the prices", ["7"], { branch: "prices", copy: true }]);
  expect(again.key!.threadId).toBe(asked("start_run")[0]!.key!.threadId);
});

it("what they were writing meanwhile isn't touched", async () => {
  await mount();
  await choose("prices");
  await send("change the prices");
  await type(text(), "something else");
  await fails("branchBusy");
  expect(text().value).toBe("something else");
});

it("failing out of sight brings nobody back, and the message waits in its own box", async () => {
  const theirs = [{ id: "g1", title: "Video ideas", active: 1, home: null }];
  for (const command of ["list_threads", "list_kept_threads"]) says[command] = (a?: Args) => (a?.agent ? theirs : threads);
  await mount();
  await choose("prices");
  await send("change the prices");
  const mine = turn.key!.threadId;
  const open = (id: string) => click(seen(`[data-chat-session-row="${id}"] [data-chat-open]`)[0]);
  const who = () => seen(".engine-now")[0]!.getAttribute("title");
  await open("g1");
  for (let i = 0; i < 25 && who() !== "ChatGPT"; i++) await settle();
  await fails("branchBusy");
  expect(who()).toBe("ChatGPT");
  expect(text().value).toBe("");
  await open(mine);
  for (let i = 0; i < 25 && who() !== "Claude"; i++) await settle();
  expect(who()).toBe("Claude");
  expect(text().value).toBe("change the prices");
});

it("while its copy is made it is in the list, and neither it nor its message is lost", async () => {
  threads = [{ id: "c1", title: "Menu", active: Date.now() - 1000, home: null }];
  await mount();
  await click(seen("[data-chat-new]")[0]);
  await click(box());
  await send("change the prices");
  const mine = turn.key!.threadId;
  const row = () => seen(`[data-chat-session-row="${mine}"]`)[0];
  expect(row()!.textContent).toContain("change the prices");
  expect(row()!.querySelector("[data-chat-working]")).not.toBeNull();
  await click(seen('[data-chat-session-row="c1"] [data-chat-open]')[0]);
  expect(text().value).toBe("");
  await fails("notCopied");
  expect(seen("[data-chat-session-row] [aria-current]").map((e) => e.closest("[data-chat-session-row]")?.getAttribute("data-chat-session-row"))).toEqual(["c1"]);
  await click(row()!.querySelector("[data-chat-open]"));
  expect(text().value).toBe("change the prices");
  // It is only here: Rust has nothing to delete.
  for (const what of ["more", "delete", "delete-confirm"]) await click(row()!.querySelector(`[data-chat-${what}]`));
  expect(row()).toBeUndefined();
  expect(asked("delete_thread")).toEqual([]);
});

it("one that is stopped or that begins is no longer kept apart", async () => {
  await mount();
  await choose("prices");
  await send("hello");
  await hear({ kind: "end", reason: "cancelled", code: null, detail: null });
  expect(seen("[data-chat-session-row]")).toEqual([]);
});

it("says what git complained of after what happened", async () => {
  await mount();
  await choose("prices");
  await send("hello");
  await hear({ kind: "end", reason: "failed", code: "notSwitched", detail: "fatal: a merge is under way" });
  expect(host.textContent).toContain("so nothing was sent.");
  expect(host.textContent).toContain("fatal: a merge is under way");
});

it("a chat that hasn't begun takes it along to another agent", async () => {
  await mount();
  await choose("prices");
  await type(text(), "hello");
  await click(seen(".engine-now")[0]);
  await click(seen('[data-engine="chatgpt"]')[0]);
  for (let i = 0; i < 25 && !branch(); i++) await settle();
  expect(seen(".engine-now")[0]!.getAttribute("title")).toBe("ChatGPT");
  expect(branch().textContent).toBe("prices");
});

const inCopy = () => {
  threads = [{ id: "c1", title: "Prices", active: Date.now(), home: null }, { id: "c2", title: "Menu", active: Date.now() - 1000, home: null }];
  copy = { folder: "C:\\work\\shop\\.len\\worktrees\\calm-pine-01ab", branch: "len/calm-pine-01ab", stays: null, ignored: [".env", "node_modules/"], all: 5 };
};
const row = () => seen('[data-chat-session-row="c1"]')[0]!;
const ask = async () => { for (const what of ["more", "delete"]) await click(row().querySelector(`[data-chat-${what}]`)); };
const yes = () => click(row().querySelector("[data-chat-delete-confirm]"));

it("deleting a chat leaves its copy unless they tick it, and says what would go", async () => {
  inCopy();
  await mount();
  await ask();
  expect(row().textContent).toContain(".env, node_modules/ and 3 more");
  expect(row().textContent).toContain("stays in the branch len/calm-pine-01ab");
  await click(row().querySelector("input"));
  // Changed their mind: the next time it isn't ticked.
  await click([...row().querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
  await ask();
  expect(row().querySelector("input")!.checked).toBe(false);
  await yes();
  expect(asked("delete_thread")).toEqual([{ id: "c1" }]);
});

it("deletes the copy with it, and if it can't, neither", async () => {
  inCopy();
  await mount();
  const remove = says.delete_thread!;
  says.delete_thread = () => { throw "copyOpen"; };
  await ask();
  await click(row().querySelector("input"));
  await yes();
  expect(asked("delete_thread")).toEqual([{ id: "c1", copy: true }]);
  expect(row().textContent).toContain("neither the copy nor the chat was deleted");
  says.delete_thread = remove;
  await yes();
  expect(seen('[data-chat-session-row="c1"]')).toEqual([]);
});

it("says why a copy stays, also from the bar", async () => {
  inCopy();
  copy = { ...copy!, stays: "changes", ignored: [], all: 0 };
  await mount();
  await click(document.querySelector(".chat-name"));
  await click([...document.querySelectorAll('.title-bar [role="menuitem"]')].at(-1));
  const bar = document.querySelector(".title-bar")!;
  expect(bar.textContent).toContain("changes that aren't committed: C:\\work\\shop\\.len");
  expect(bar.querySelector("input")).toBeNull();
});
