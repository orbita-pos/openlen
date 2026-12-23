import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import type { LenLink } from "./len";
import { aboutChatGPT, aboutGemini, aboutOpenCode, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Whose = "claude" | "codex" | "gemini" | "opencode";
type Update = { onmessage(u: unknown): void };
type Args = { agent?: Whose; from?: Whose; id?: string; title?: string; account?: string | null; mode?: string; files?: string[]; text?: string; key?: { threadId: string }; updates?: Update };
interface Kept { id: string; title: string; active: number; home: string | null }
const WHOSE: readonly Whose[] = ["claude", "codex", "gemini", "opencode"];
const of = ({ agent = "claude" }: Args = {}) => agent;
let threads: Record<Whose, Kept[]>;
let folders: Record<Whose, Map<string, string[]>>;
let says: Record<string, (args: Args) => unknown>;
let runs: Map<string, () => void>;
let root: Root | null = null;
let host: HTMLElement;
const HOUR = 3_600_000;
const today = new Date().setHours(12, 0, 0, 0);
const chat = (id: string, title: string, ago: number): Kept => ({ id, title, active: today - ago * HOUR, home: null });
const said = (text: string) => ({ id: `t-${text}`, text, answer: `re: ${text}`, tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  threads = {
    claude: [chat("c1", "Fix the menu", 0), chat("c2", "Old script", 24)],
    codex: [chat("g1", "Video ideas", 1)],
    gemini: [chat("m1", "The PDF", 2)],
    opencode: [chat("o1", "Backups", 25)],
  };
  folders = { claude: new Map(), codex: new Map(), gemini: new Map(), opencode: new Map() };
  runs = new Map();
  const where = (a: Args) => { const [folder, ...more] = folders[of(a)].get(a.id!) ?? []; return { folder: folder ?? "C:\\len", own: folder === undefined, more, begun: threads[of(a)].some((t) => t.id === a.id) }; };
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => threads[of(a)],
    list_kept_threads: (a) => threads[of(a)],
    read_thread: (a) => { const t = threads[of(a)].find((c) => c.id === a.id); if (!t) throw "stale"; return [said(t.title)]; },
    rename_thread: (a) => { threads[of(a)] = threads[of(a)].map((t) => (t.id === a.id ? { ...t, title: a.title! } : t)); },
    delete_thread: (a) => { threads[of(a)] = threads[of(a)].filter((t) => t.id !== a.id); },
    read_folders: where,
    carry_folders: (a) => { const its = folders[a.from!].get(a.id!); folders[a.from!].delete(a.id!); if (its) folders[of(a)].set(a.id!, its); return where(a); },
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    paste_file: () => ({ id: "7", name: "shot.txt", size: 3, image: null }),
    pick_files: () => [{ id: "7", name: "notes.txt", size: 3, image: null }],
    start_run: (a) => {
      const { threadId } = a.key!;
      if (!threads[of(a)].some((t) => t.id === threadId)) threads[of(a)] = [{ id: threadId, title: a.text!, active: today + runs.size + 1, home: null }, ...threads[of(a)]];
      a.updates!.onmessage({ key: a.key, seq: 0, event: { kind: "delta", text: "on it" } });
      runs.set(a.text!, () => a.updates!.onmessage({ key: a.key, seq: 1, event: { kind: "end", reason: "ok", code: null, detail: null } }));
    },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
const close = () => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(() => { close(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount(len?: LenLink) {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const [chatgpt, gemini, opencode] = [createClaude(aboutChatGPT(text), undefined, "codex"), createClaude(aboutGemini(text), undefined, "gemini"), createClaude(aboutOpenCode(text), undefined, "opencode")];
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={chatgpt} gemini={gemini} opencode={opencode} text={text} {...(len ? { len } : {})} />));
  await settle();
}
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Args);
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const click = async (e: Element | null | undefined) => { await act(async () => (e as HTMLElement).click()); await settle(); };
/** The first time an agent is opened it takes a little more. */
const isWith = async (name: string) => { for (let i = 0; i < 25 && who() !== name; i++) await settle(); expect(who()).toBe(name); };
const rows = () => seen("[data-chat-session-row]").map((r) => r.textContent);
const row = (id: string) => seen(`[data-chat-session-row="${id}"]`)[0]!;
const open = (id: string) => click(row(id).querySelector("[data-chat-open]"));
const current = () => seen("[data-chat-session-row] [aria-current]").map((e) => e.closest("[data-chat-session-row]")!.getAttribute("data-chat-session-row"));
const who = () => seen(".engine-now")[0]!.getAttribute("title");
const turns = () => seen(".nc-turn").map((t) => t.textContent);
const box = () => seen<HTMLTextAreaElement>("textarea")[0]!;
const write = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (e: Element, key: string) => act(async () => { e.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const send = async (text: string) => { await write(text); await press(box(), "Enter"); await settle(); };
const LEN = { onState: (l: (s: "out") => void) => { l("out"); return () => {}; }, signIn: async () => {}, cancel: async () => {}, signOut: async () => {}, forget: async () => {}, open: async () => {} } as unknown as LenLink;
const newChat = () => click(seen("[data-chat-new]")[0]);
const pick = async (engine: string) => { await click(seen(".engine-now")[0]); await click(seen(`[data-engine="${engine}"]`)[0]); };
const remove = async (id: string) => { for (const what of ["more", "delete", "delete-confirm"]) await click(row(id).querySelector(`[data-chat-${what}]`)); };

it("has every agent's chats by day, each with its face, and starts nobody for it", async () => {
  await mount();
  expect(seen("[data-chat-day], [data-chat-session-row]").map((e) => e.textContent)).toEqual(["Today", "Fix the menu", "Video ideas", "The PDF", "Yesterday", "Old script", "Backups"]);
  expect(seen('[data-chat-session-row] [role="img"]').map((f) => f.getAttribute("aria-label"))).toEqual(["Claude", "ChatGPT", "Gemini", "Claude", "OpenCode"]);
  expect(row("g1").querySelector("[data-chat-open]")!.getAttribute("title")).toContain("Video ideas · ChatGPT");
  expect(asked("list_threads").map(of)).toEqual(["claude"]);
});

it("one click opens another agent's chat", async () => {
  await mount();
  await open("g1");
  await isWith("ChatGPT");
  expect(current()).toEqual(["g1"]);
  expect(turns()[0]).toContain("re: Video ideas");
  expect(box().placeholder).toContain("ChatGPT");
  await open("c2");
  expect(who()).toBe("Claude");
  expect(turns()[0]).toContain("re: Old script");
  for (const command of ["start_run", "sign_in", "choose_account"]) expect(asked(command)).toEqual([]);
});

it("the last click wins, whichever takes longer, and one that never answers stops nothing", async () => {
  await mount();
  const read = says.read_thread!;
  let late = () => {};
  says.read_thread = (a) => (a.id === "g1" ? new Promise((yes) => { late = () => yes(read(a)); }) : read(a));
  await open("g1");
  expect(who()).toBe("Claude");
  await open("m1");
  await isWith("Gemini");
  await act(async () => late());
  await settle();
  expect(who()).toBe("Gemini");
  expect(current()).toEqual(["m1"]);
});

it("one that can't be read leaves the person where they were", async () => {
  await mount();
  const read = says.read_thread!;
  says.read_thread = (a) => { if (a.id === "g1") throw "unreadable"; return read(a); };
  await open("g1");
  expect(who()).toBe("Claude");
  expect(current()).toEqual(["c1"]);
});

it("the one at work goes on, with its dot, and is whole on coming back", async () => {
  await mount();
  await newChat();
  await send("slow");
  await open("g1");
  expect(rows()[0]).toBe("slow");
  const mine = threads.claude[0]!.id;
  expect(row(mine).querySelector("[data-chat-working]")).not.toBeNull();
  await open(mine);
  expect(who()).toBe("Claude");
  expect(turns()).toHaveLength(1);
  expect(turns()[0]).toContain("on it");
  await open("g1");
  await act(async () => runs.get("slow")!());
  await settle();
  expect(row(mine).querySelector("[data-chat-working]")).toBeNull();
  expect(asked("cancel_run")).toEqual([]);
});

it("a new name reaches the agent whose chat it is", async () => {
  await mount();
  await click(row("o1").querySelector("[data-chat-more]"));
  await click(row("o1").querySelector("[data-chat-rename]"));
  const field = row("o1").querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Copies"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(field, "Enter");
  await settle();
  expect(asked("rename_thread")).toEqual([{ agent: "opencode", id: "o1", title: "Copies" }]);
  expect(rows()).toContain("Copies");
  expect(who()).toBe("Claude");
});

it("removing the open one opens the next of the list, whoever's it is, and asks in that agent's words", async () => {
  await mount();
  await click(row("g1").querySelector("[data-chat-more]"));
  await click(row("g1").querySelector("[data-chat-delete]"));
  expect(row("g1").textContent).toContain("Codex");
  expect(row("g1").textContent).not.toContain("Claude");
  await remove("c1");
  expect(asked("delete_thread")).toEqual([{ id: "c1" }]);
  expect(who()).toBe("ChatGPT");
  expect(current()).toEqual(["g1"]);
  // From another's, one that its own view had open.
  await remove("c2");
  expect(who()).toBe("ChatGPT");
  expect(rows()).toEqual(["Video ideas", "The PDF", "Backups"]);
});

it("from the bar too", async () => {
  await mount();
  await click(document.querySelector(".chat-name"));
  await click([...document.querySelectorAll('.title-bar [role="menuitem"]')].at(-1));
  await click([...document.querySelectorAll(".title-bar button")].filter((b) => b.textContent === "Delete").at(-1));
  expect(asked("delete_thread")).toEqual([{ id: "c1" }]);
  expect(current()).toEqual(["g1"]);
});

it("one at work isn't removed, from wherever it is asked", async () => {
  await mount();
  await newChat();
  await send("slow");
  const mine = threads.claude[0]!.id;
  await open("g1");
  await remove(mine);
  expect(asked("delete_thread")).toEqual([]);
  expect(row(mine).textContent).toContain("Claude is working");
});

it("looks for a chat in all of them", async () => {
  await mount();
  await click(seen(".side-row").find((b) => b.textContent === "Search chats"));
  const field = seen<HTMLInputElement>("[data-searching] input")[0]!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "pdf"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rows()).toEqual(["The PDF"]);
  await open("m1");
  await isWith("Gemini");
});

it("signed out or missing, its chats are read, its notice is there, and the others go on", async () => {
  const list = says.list_threads!;
  says.list_threads = (a) => { if (of(a) === "codex") throw "signedOut"; if (of(a) === "gemini") throw "notInstalled"; return list(a); };
  await mount();
  await open("g1");
  expect(turns()[0]).toContain("re: Video ideas");
  expect(seen("[data-trouble]")[0]!.textContent).toContain("Codex isn't signed in");
  await open("m1");
  expect(turns()[0]).toContain("re: The PDF");
  expect(rows()).toHaveLength(5);
  await open("c1");
  expect(seen("[data-trouble]")).toEqual([]);
});

it("one whose list fails doesn't hide the others", async () => {
  says.list_kept_threads = (a) => { if (of(a) === "gemini") throw "unreadable"; return threads[of(a)]; };
  await mount();
  expect(rows()).toEqual(["Fix the menu", "Video ideas", "Old script", "Backups"]);
});

it("begins where it was left", async () => {
  await mount();
  await open("o1");
  close();
  native.invoke.mockClear();
  await mount();
  expect(who()).toBe("OpenCode");
  expect(current()).toEqual(["o1"]);
  expect(asked("read_thread").filter((a) => of(a) === "opencode").map((a) => a.id)).toEqual(["o1"]);
});

it("without any chat there is a new one, and nothing in the list", async () => {
  for (const whose of WHOSE) threads[whose] = [];
  await mount();
  expect(rows()).toEqual([]);
  expect(turns()).toEqual([]);
  expect(box()).toBeDefined();
});

it("the keyboard stays in the list after opening one", async () => {
  await mount();
  const one = row("g1").querySelector<HTMLElement>("[data-chat-open]")!;
  one.focus();
  await click(one);
  expect(document.activeElement).toBe(row("g1").querySelector("[data-chat-open]"));
});

it("a chat that hasn't begun is given to another with its text, its file and its folders, and nothing is sent", async () => {
  await mount();
  await newChat();
  const id = asked("read_folders").at(-1)!.id!;
  folders.claude.set(id, ["C:\\work", "C:\\more"]);
  await write("half a thought");
  await click(seen('[aria-label="Add photos, files and more"], .nc-composer [aria-haspopup]')[0]);
  await click(seen('[role^="menuitem"]').find((b) => /file/i.test(b.textContent!)));
  expect(host.textContent).toContain("notes.txt");
  await pick("chatgpt");
  await isWith("ChatGPT");
  expect(turns()).toEqual([]);
  expect(box().value).toBe("half a thought");
  expect(seen("[data-stage]")[0]!.textContent).toContain("notes.txt");
  expect(seen(".below-box")[0]!.textContent).toContain("work");
  expect(document.activeElement).toBe(box());
  // There and back.
  await pick("claude");
  expect(who()).toBe("Claude");
  expect(box().value).toBe("half a thought");
  expect(seen("[data-stage]")[0]!.textContent).toContain("notes.txt");
  expect(seen(".below-box")[0]!.textContent).toContain("work");
  expect(asked("start_run")).toEqual([]);
  await press(box(), "Enter");
  await settle();
  expect(asked("start_run")).toHaveLength(1);
  expect(asked("start_run")[0]).toMatchObject({ key: { threadId: id }, text: "half a thought" });
});

it("only a file, with nothing written, goes along too", async () => {
  await mount();
  await newChat();
  await click(seen('.nc-composer [aria-haspopup]')[0]);
  await click(seen('[role^="menuitem"]').find((b) => /file/i.test(b.textContent!)));
  await pick("opencode");
  await isWith("OpenCode");
  expect(box().value).toBe("");
  expect(seen("[data-stage]")[0]!.textContent).toContain("notes.txt");
});

it("two agents never have the same chat", async () => {
  await mount();
  await newChat();
  await write("for ChatGPT");
  await pick("chatgpt");
  await press(box(), "Enter");
  await settle();
  await pick("claude");
  await send("for Claude");
  const [one, two] = asked("start_run");
  expect([of(one), of(two)]).toEqual(["codex", "claude"]);
  expect(one!.key!.threadId).not.toBe(two!.key!.threadId);
});

it("a chat that has begun stays with its agent: another gets a new one", async () => {
  await mount();
  await write("not sent");
  await click(seen(".engine-now")[0]);
  const menu = seen(".who-pop")[0]!;
  expect(menu.querySelector("h3")!.textContent).toBe("This chat is with Claude");
  expect(menu.querySelector('[data-engine="gemini"]')!.textContent).toContain("New chat with Gemini");
  await click(menu.querySelector('[data-engine="gemini"]'));
  await isWith("Gemini");
  expect(turns()).toEqual([]);
  expect(box().value).toBe("");
  expect(current()).toEqual([]);
  expect(asked("carry_folders")).toEqual([]);
  // What was half written is where it was.
  await click(seen(".engine-now")[0]);
  await click(seen('[data-engine="claude"]')[0]);
  await open("c1");
  expect(turns()[0]).toContain("re: Fix the menu");
  expect(box().value).toBe("not sent");
});

it("how much it asks goes back to Manual with another agent, also on coming back", async () => {
  await mount();
  await newChat();
  await click(seen('.nc-composer [aria-haspopup]')[0]);
  const more = seen('[role^="menuitem"]').find((b) => /mode/i.test(b.textContent!));
  if (more) await click(more);
  await click(seen('[role="menuitemradio"]').find((b) => /^Accept edits|edits/i.test(b.textContent!)));
  expect(seen("[data-mode]")[0]!.getAttribute("data-mode")).toBe("acceptEdits");
  await pick("chatgpt");
  expect(seen("[data-mode]")).toEqual([]);
  await pick("claude");
  expect(seen("[data-mode]")).toEqual([]);
});

it("the menu is used with the keyboard, and Escape gives the focus back", async () => {
  await mount();
  const button = seen(".engine-now")[0]!;
  await click(button);
  expect(document.activeElement!.getAttribute("data-engine")).toBe("claude");
  await press(document.activeElement!, "ArrowDown");
  expect(document.activeElement!.getAttribute("data-engine")).toBe("chatgpt");
  await press(document.activeElement!, "Escape");
  expect(seen(".who-pop")).toEqual([]);
  expect(document.activeElement).toBe(seen(".engine-now")[0]);
});

it("Len is a row under the list, and its way back goes to the chat there was", async () => {
  await mount(LEN);
  expect(seen("[data-to-len]")[0]!.textContent).toBe("Len · your pages");
  await open("g1");
  await click(seen("[data-to-len]")[0]);
  expect(seen('[data-len-sign-in="out"]')).toHaveLength(1);
  await click(seen("[data-to-chats]")[0]);
  expect(who()).toBe("ChatGPT");
  expect(current()).toEqual(["g1"]);
  // Closed while in Len's place, the way back is to the same one.
  await click(seen("[data-to-len]")[0]);
  close();
  await mount(LEN);
  expect(seen('[data-len-sign-in="out"]')).toHaveLength(1);
  await click(seen("[data-to-chats]")[0]);
  expect(who()).toBe("ChatGPT");
  expect(current()).toEqual(["g1"]);
});

it("going to Len while a chat is being opened, it isn't taken from there", async () => {
  await mount(LEN);
  const read = says.read_thread!;
  let late = () => {};
  says.read_thread = (a) => (a.id === "g1" ? new Promise((yes) => { late = () => yes(read(a)); }) : read(a));
  await open("g1");
  await click(seen("[data-to-len]")[0]);
  await act(async () => late());
  await settle();
  expect(seen('[data-len-sign-in="out"]')).toHaveLength(1);
});

it("a new chat from the bar while another is being opened: the new one stays", async () => {
  await mount();
  const read = says.read_thread!;
  let late = () => {};
  says.read_thread = (a) => (a.id === "g1" ? new Promise((yes) => { late = () => yes(read(a)); }) : read(a));
  await open("g1");
  // The bar has it while the list is hidden.
  await click(document.querySelector('.title-bar [aria-label="Chats"]'));
  await click(document.querySelector('.title-bar [aria-label="New chat"]'));
  await act(async () => late());
  await settle();
  expect(who()).toBe("Claude");
  expect(turns()).toEqual([]);
  // Whether it is hidden is kept.
  await click(document.querySelector('.title-bar [aria-label="Chats"]'));
});

/** The folders take their time to go. */
const slowCarry = () => { let done = () => {}; const carry = says.carry_folders!; says.carry_folders = (a) => new Promise((yes) => { done = () => yes(carry(a)); }); return async () => { await act(async () => done()); await settle(); }; };

it("another chat opened while one is being given: that one stays", async () => {
  await mount();
  await newChat();
  const carried = slowCarry();
  await pick("chatgpt");
  await open("m1");
  await carried();
  expect(who()).toBe("Gemini");
  expect(current()).toEqual(["m1"]);
});

it("sent while it was being given, it stays with who got it, and the other begins a new one", async () => {
  await mount();
  await newChat();
  const carried = slowCarry();
  await pick("chatgpt");
  await send("too late");
  await carried();
  await isWith("ChatGPT");
  expect(turns()).toEqual([]);
  await send("other");
  const [one, two] = asked("start_run");
  expect([of(one), of(two)]).toEqual(["claude", "codex"]);
  expect(one!.key!.threadId).not.toBe(two!.key!.threadId);
});

it("a chat that was given with something written isn't lost by asking for a new one, as with any other", async () => {
  await mount();
  await newChat();
  await write("half a thought");
  await pick("chatgpt");
  await isWith("ChatGPT");
  await newChat();
  expect(who()).toBe("ChatGPT");
  expect(box().value).toBe("half a thought");
});

it("a picture goes along too, there and back", async () => {
  says.pick_files = () => [{ id: "9", name: "shot.png", size: 3, image: "data:image/png;base64,AA==" }];
  await mount();
  await newChat();
  await click(seen('.nc-composer [aria-haspopup]')[0]);
  await click(seen('[role^="menuitem"]').find((b) => /file/i.test(b.textContent!)));
  expect(seen(".nc-composer img")).toHaveLength(1);
  await pick("chatgpt");
  await isWith("ChatGPT");
  expect(seen(".nc-composer img")).toHaveLength(1);
  await pick("claude");
  await isWith("Claude");
  expect(seen(".nc-composer img")).toHaveLength(1);
  await send("look");
  expect(asked("start_run")[0]!.files).toEqual(["9"]);
});

it("what was being written in a new chat is there on coming back to its agent", async () => {
  await mount();
  await newChat();
  await write("first thought");
  await open("g1");
  await isWith("ChatGPT");
  await newChat();
  await pick("claude");
  await isWith("Claude");
  expect(box().value).toBe("first thought");
  // Also after reading one of the same agent.
  await open("c2");
  expect(box().value).toBe("");
  await newChat();
  expect(box().value).toBe("first thought");
});

it("a removed chat leaves the screen at once, however long its agent takes to list", async () => {
  await mount();
  says.list_threads = () => new Promise(() => {});
  threads.codex = threads.gemini = [];
  await open("c2");
  await remove("c2");
  expect(turns()[0]).toContain("re: Fix the menu");
  await remove("c1");
  await settle();
  for (const t of turns()) expect(t).not.toContain("Fix the menu");
});

it("signed in with another account since: the chat of the one before doesn't stay open", async () => {
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "claude", id: "c1" }));
  threads.claude.push(chat("n1", "Mine", 3));
  let list = (_: Kept[]) => {};
  says.list_threads = (a) => (of(a) === "claude" ? new Promise((yes) => { list = yes; }) : threads[of(a)].filter((t) => t.id !== "g1"));
  await mount();
  await act(async () => list([chat("n1", "Mine", 3)]));
  await settle();
  expect(current()).toEqual(["n1"]);
  expect(turns()[0] ?? "").not.toContain("Fix the menu");
  // Nor one of an agent that hadn't been opened.
  const read = says.read_thread!;
  let late = () => {};
  says.read_thread = (a) => (a.id === "g1" ? new Promise((yes) => { late = () => yes(read(a)); }) : a.id === "n1" ? [said("Mine")] : read(a));
  await open("g1");
  await act(async () => late());
  await settle();
  expect(turns().join()).not.toContain("Video ideas");
});

it("those of all four are there before the first one's account is known", async () => {
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "claude", id: "c1" }));
  says.list_threads = () => new Promise(() => {});
  await mount();
  expect(rows()).toHaveLength(5);
});
