import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { aboutChatGPT, aboutGemini, aboutOpenCode, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Whose = "claude" | "codex" | "gemini" | "opencode";
type Update = { onmessage(u: unknown): void };
type Args = { agent?: Whose; from?: string; of?: Whose; id?: string; title?: string; account?: string | null; mode?: string; files?: string[]; text?: string; key?: { threadId: string }; updates?: Update };
interface Kept { id: string; title: string; active: number; home: string | null }
const WHOSE: readonly Whose[] = ["claude", "codex", "gemini", "opencode"];
const of = ({ agent = "claude" }: Args = {}) => agent;
let threads: Record<Whose, Kept[]>;
let folders: Record<Whose, Map<string, string[]>>;
let says: Record<string, (args: Args) => unknown>;
let runs: Map<string, () => void>;
let reviews: Map<string, { of: Whose; id: string; title: string }>;
let root: Root | null = null;
let host: HTMLElement;
const HOUR = 3_600_000;
const today = new Date().setHours(12, 0, 0, 0);
const chat = (id: string, title: string, ago: number): Kept => ({ id, title, active: today - ago * HOUR, home: null });
const said = (text: string) => ({ id: `t-${text}`, text, answer: `re: ${text}`, tools: [], changes: text === "Fix the menu" || text === "Video ideas" ? [{ id: "e", edits: [{ path: "C:/w/menu.js", line: 1, old: "a", new: "b", long: false }] }] : [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } });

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
  reviews = new Map();
  const where = (a: Args) => { const [folder, ...more] = folders[of(a)].get(a.id!) ?? []; return { folder: folder ?? "C:\\len", own: folder === undefined, more, begun: threads[of(a)].some((t) => t.id === a.id) }; };
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => threads[of(a)],
    list_kept_threads: (a) => threads[of(a)],
    read_thread: (a) => { const t = threads[of(a)].find((c) => c.id === a.id); if (!t) throw "stale"; return [said(t.title)]; },
    rename_thread: (a) => { threads[of(a)] = threads[of(a)].map((t) => (t.id === a.id ? { ...t, title: a.title! } : t)); },
    delete_thread: (a) => { threads[of(a)] = threads[of(a)].filter((t) => t.id !== a.id); },
    read_folders: where,
    carry_folders: (a) => { const its = folders[a.from as Whose].get(a.id!); folders[a.from as Whose].delete(a.id!); if (its) folders[of(a)].set(a.id!, its); return where(a); },
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    paste_file: () => ({ id: "7", name: "shot.txt", size: 3, image: null }),
    pick_files: () => [{ id: "7", name: "notes.txt", size: 3, image: null }],
    review_chat: (a) => { reviews.set(a.id!, { of: a.of!, id: a.from!, title: a.title! }); return { id: "9", name: "changes.md", size: 40, image: null }; },
    read_review: (a) => reviews.get(a.id!) ?? null,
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
async function mount(language = "en") {
  const text = await loadText(language);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const [chatgpt, gemini, opencode] = [createClaude(aboutChatGPT(text), undefined, "codex"), createClaude(aboutGemini(text), undefined, "gemini"), createClaude(aboutOpenCode(text), undefined, "opencode")];
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={chatgpt} gemini={gemini} opencode={opencode} text={text} />));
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
const newChat = () => click(seen("[data-chat-new]")[0]);
const pick = async (engine: string) => { await click(seen(".engine-now")[0]); await click(seen(`[data-engine="${engine}"]`)[0]); };

const review = async (by: string) => { await click(seen(".engine-now")[0]); await click(seen("[data-to-review]")[0]); await click(seen(`[data-reviewer="${by}"]`)[0]); };
/** Reviewed by ChatGPT, which answers. */
const reviewed = async () => {
  await review("chatgpt");
  await isWith("ChatGPT");
  await press(box(), "Enter");
  await settle();
  await act(async () => [...runs.values()].at(-1)!());
  await settle();
};

it("another agent gets the changes, with the box filled in, and nothing is sent", async () => {
  await mount();
  await review("chatgpt");
  await isWith("ChatGPT");
  expect(asked("review_chat")).toEqual([{ agent: "codex", of: "claude", from: "c1", id: expect.any(String), title: "Review: Fix the menu" }]);
  expect(box().value).toContain("answer only with the problems you find");
  expect(host.textContent).toContain("changes.md");
  expect(host.textContent).toContain("changes no files");
  expect(host.textContent).not.toContain("asks before changing your files");
  expect(seen("[data-review-note]")[0]!.textContent).toContain("OpenAI");
  for (const command of ["start_run", "sign_in", "choose_account"]) expect(asked(command)).toEqual([]);
  await press(box(), "Enter");
  await settle();
  expect(asked("start_run")).toHaveLength(1);
  expect(asked("start_run")[0]).toMatchObject({ agent: "codex", files: ["9"] });
  expect(seen("[data-review-note]")).toEqual([]);
});

it("also from the changed files, and only where there are some and somebody else", async () => {
  await mount();
  await click(seen("[data-panel-button]")[0]);
  await click(seen('[data-tool="changes"]')[0]);
  await click(seen("[data-review]")[0]);
  expect(seen("[data-reviewer]").map((e) => e.dataset.reviewer)).toEqual(["chatgpt", "gemini", "opencode"]);
  await click(seen('[data-reviewer="gemini"]')[0]);
  await isWith("Gemini");
  expect(box().value).not.toBe("");
  await open("c2");
  await click(seen(".engine-now")[0]);
  expect(seen("[data-to-review], [data-review]")).toEqual([]);
});

it("not while the chat is at work, and it says so", async () => {
  await mount();
  await send("more");
  await click(seen(".engine-now")[0]);
  expect(seen<HTMLButtonElement>("[data-to-review]")[0]!.disabled).toBe(true);
  await act(async () => runs.get("more")!());
  await settle();
  expect(seen<HTMLButtonElement>("[data-to-review]")[0]!.disabled).toBe(false);
});

it("one that can't be prepared says why and stays where it was", async () => {
  await mount();
  says.review_chat = () => { throw "nothingToReview"; };
  await review("chatgpt");
  expect(document.body.textContent).toContain("hasn't changed any files");
  expect(who()).toBe("Claude");
  expect(current()).toEqual(["c1"]);
});

it("the last click wins over a review being prepared", async () => {
  await mount();
  let late = () => {};
  says.review_chat = () => new Promise((yes) => { late = () => yes({ id: "9", name: "changes.md", size: 40, image: null }); });
  await review("chatgpt");
  await open("m1");
  await isWith("Gemini");
  await act(async () => late());
  await settle();
  expect(who()).toBe("Gemini");
  expect(current()).toEqual(["m1"]);
});

it("a review only reads: there is no mode to choose, also after opening the app again", async () => {
  await mount();
  await reviewed();
  const its = async () => {
    expect(seen("[data-reads]")[0]!.textContent).toBe("Read only");
    expect(seen("[data-mode]")).toEqual([]);
    await click(seen(".nc-tools [aria-haspopup=menu]")[0]);
    expect(host.textContent).not.toContain("Permission mode");
  };
  await its();
  close();
  await mount();
  await isWith("ChatGPT");
  await its();
  expect(seen("[data-give-back]")).toHaveLength(1);
  expect(seen("[data-review-note]")).toEqual([]);
  await open("c1");
  expect(seen("[data-reads], [data-give-back]")).toEqual([]);
});

it("goes back to who did the work, after what was being written there, and nothing is sent", async () => {
  await mount();
  await write("half a thought");
  await reviewed();
  expect(seen("[data-give-back]")[0]!.textContent).toBe("Give it to Claude");
  await click(seen("[data-give-back]")[0]);
  await isWith("Claude");
  expect(current()).toEqual(["c1"]);
  expect(box().value).toBe("half a thought\n\nChatGPT reviewed your changes and says this. Check each point before changing anything: it may be wrong.\n\n> on it");
  expect(asked("start_run")).toHaveLength(1);
  // It is the person's from now on: once, and gone when they erase it.
  await write("");
  await open("g1");
  await open("c1");
  expect(box().value).toBe("");
});

it("the files that were in that box stay", async () => {
  await mount();
  await click(seen(".nc-tools [aria-haspopup=menu]")[0]);
  await click(seen('[role="menuitem"]').find((e) => e.textContent!.includes("Add files"))!);
  expect(host.textContent).toContain("notes.txt");
  await reviewed();
  await click(seen("[data-give-back]")[0]);
  await isWith("Claude");
  await press(box(), "Enter");
  await settle();
  expect(asked("start_run").at(-1)).toMatchObject({ files: ["7"] });
});

it("not while it answers, nor to one at work, nor to one that is gone", async () => {
  await mount();
  await review("chatgpt");
  await isWith("ChatGPT");
  await press(box(), "Enter");
  await settle();
  expect(seen("[data-give-back]")).toEqual([]);
  await act(async () => [...runs.values()].at(-1)!());
  await settle();
  const mine = threads.codex[0]!.id;
  await open("c1");
  await send("more");
  await open(mine);
  expect(seen<HTMLButtonElement>("[data-give-back]")[0]!.disabled).toBe(true);
  await act(async () => runs.get("more")!());
  await settle();
  expect(seen<HTMLButtonElement>("[data-give-back]")[0]!.disabled).toBe(false);
  for (const what of ["more", "delete", "delete-confirm"]) await click(row("c1").querySelector(`[data-chat-${what}]`));
  expect(seen("[data-give-back]")).toEqual([]);
  expect(seen("[data-review-gone]")).toHaveLength(1);
});

it("given to a third one before it is sent, it is still a review; to who did the work, a new chat", async () => {
  await mount();
  await review("chatgpt");
  await isWith("ChatGPT");
  await write("look at the prices");
  await pick("gemini");
  await isWith("Gemini");
  expect(asked("review_chat").at(-1)).toMatchObject({ agent: "gemini", of: "claude", from: "c1" });
  expect(box().value).toBe("look at the prices");
  expect(seen("[data-reads]")).toHaveLength(1);
  expect(asked("carry_folders")).toEqual([]);
  await pick("claude");
  await isWith("Claude");
  expect(box().value).toBe("");
  expect(seen("[data-reads]")).toEqual([]);
});

it("a new chat can be opened over a review that hasn't been sent", async () => {
  await mount();
  await review("chatgpt");
  await isWith("ChatGPT");
  await newChat();
  expect(who()).toBe("ChatGPT");
  expect(box().value).toBe("");
  expect(seen("*").filter((e) => e.textContent === "changes.md")).toEqual([]);
  expect(seen("[data-review-note]")).toEqual([]);
  await send("something else");
  expect(asked("review_chat")).toHaveLength(1);
  expect(asked("start_run").at(-1)).toMatchObject({ agent: "codex", text: "something else" });
});

it("in Spanish", async () => {
  await mount("es");
  await reviewed();
  expect(seen("[data-reads]")[0]!.textContent).toBe("Sólo lee");
  await click(seen("[data-give-back]")[0]);
  await isWith("Claude");
  expect(box().value).toContain("ChatGPT revisó tus cambios");
});
