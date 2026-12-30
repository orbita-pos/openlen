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
type Args = { agent?: Whose; from?: string; of?: Whose; id?: string; title?: string; account?: string | null; mode?: string; files?: string[]; text?: string; before?: string; turn?: string; to?: string; key?: { threadId: string; runId: string }; updates?: Update };
interface Kept { id: string; title: string; active: number; home: string | null }
const WHOSE: readonly Whose[] = ["claude", "codex", "gemini", "opencode"];
const of = ({ agent = "claude" }: Args = {}) => agent;
let threads: Record<Whose, Kept[]>;
let folders: Record<Whose, Map<string, string[]>>;
let says: Record<string, (args: Args) => unknown>;
let runs: Map<string, () => void>;
/** What was said in each since the app opened. */
let told: Map<string, ReturnType<typeof said>[]>;
let reviews: Map<string, { of: Whose; id: string; title: string }>;
/** What each chat goes on from. */
let from: Map<string, { of: Whose; id: string; until: number; back?: boolean }>;
/** Whether there is no plan left. */
let spent: boolean;
/** Whether an agent can copy its own conversation. */
let forks: boolean;
let root: Root | null = null;
let host: HTMLElement;
const HOUR = 3_600_000;
const today = new Date().setHours(12, 0, 0, 0);
const chat = (id: string, title: string, ago: number): Kept => ({ id, title, active: today - ago * HOUR, home: null });
const turnsOf = (who: Whose, id: string) => { const t = threads[who].find((c) => c.id === id); return t ? told.get(id) ?? [said(t.title)] : null; };
function pass(a: Args, who: Whose) {
  const turns = turnsOf(who, a.from!);
  if (!turns) throw "notBegun";
  const at = a.before === undefined ? turns.length : turns.findIndex((t) => t.id === a.before);
  if (at < 0) throw "notBegun";
  if (at === 0) return [];
  from.set(a.id!, { of: who, id: a.from!, until: at, back: a.before !== undefined });
  if (a.before !== undefined && forks && of(a) === who) return [];
  const its = reviews.get(a.from!);
  if (its) reviews.set(a.id!, its);
  return [{ id: `f-${a.id}`, name: "conversation.md", size: 40, image: null }, ...(its ? [{ id: "9", name: "changes.md", size: 40, image: null }] : [])];
}
function parts(id: string): unknown[] {
  const its = from.get(id);
  if (!its) return [];
  const turns = turnsOf(its.of, its.id);
  return [...(turns ? parts(its.id) : []), { of: its.of, turns: turns?.slice(0, its.until) ?? [], gone: !turns, back: its.back }];
}
const said = (text: string, id = `t-${text}`) => ({ id, text, answer: `re: ${text}`, tools: [], changes: text === "Fix the menu" || text === "Video ideas" ? [{ id: "e", edits: [{ path: "C:/w/menu.js", line: 1, old: "a", new: "b", long: false }] }] : [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } });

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
  from = new Map();
  told = new Map();
  const where = (a: Args) => { const [folder, ...more] = folders[of(a)].get(a.id!) ?? []; return { folder: folder ?? "C:\\len", own: folder === undefined, more, begun: threads[of(a)].some((t) => t.id === a.id) }; };
  spent = false;
  forks = true;
  says = {
    read_account_limits: () => ({ plan: null, limits: [{ minutes: 300, of: null, used: spent ? 100 : 4, resets: null }] }),
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => threads[of(a)],
    list_kept_threads: (a) => threads[of(a)],
    read_thread: (a) => { const t = threads[of(a)].find((c) => c.id === a.id); if (!t) throw "stale"; return turnsOf(of(a), a.id!); },
    go_on_chat: (a) => pass(a, a.of!),
    read_earlier: (a) => parts(a.id!),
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
      const had = turnsOf(of(a), threadId) ?? [];
      if (!threads[of(a)].some((t) => t.id === threadId)) threads[of(a)] = [{ id: threadId, title: a.text!, active: today + runs.size + 1, home: null }, ...threads[of(a)]];
      else threads[of(a)] = threads[of(a)].map((t) => (t.id === threadId ? { ...t, active: today + runs.size + 1 } : t));
      told.set(threadId, [...had, said(a.text!, a.key!.runId)]);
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


const lines = () => seen("[data-earlier-line]").map((l) => l.textContent);
/** Everything that is read, in its order. */
const inOrder = (...what: string[]) => { let at = 0; for (const w of what) { const next = host.textContent!.indexOf(w, at); expect(next, w).toBeGreaterThanOrEqual(at); at = next + w.length; } };
const finish = async () => { await act(async () => [...runs.values()].at(-1)!()); await settle(); };
const goOn = async (engine: string, name: string) => { await pick(engine); await isWith(name); };

it("goes on with another agent under what was said, and nothing is sent", async () => {
  await mount();
  await click(seen(".engine-now")[0]);
  expect(seen('[data-engine="chatgpt"]')[0]!.textContent).toContain("Go on with ChatGPT");
  await click(seen('[data-engine="chatgpt"]')[0]);
  await isWith("ChatGPT");
  const id = expect.any(String);
  expect(asked("go_on_chat")).toEqual([{ agent: "codex", of: "claude", from: "c1", id }]);
  for (const command of ["start_run", "sign_in", "choose_account"]) expect(asked(command)).toEqual([]);
  expect(turns()).toHaveLength(1);
  expect(turns()[0]).toContain("re: Fix the menu");
  expect(lines()).toEqual(["From here on, ChatGPT answers"]);
  expect(seen("[data-earlier-note]")[0]!.textContent).toContain("OpenAI, will read this conversation");
  expect(seen("[data-chat-empty]")).toEqual([]);
  expect(box().value).toBe("");
  expect(host.textContent).toContain("conversation.md");
  await send("faster");
  expect(asked("start_run")).toHaveLength(1);
  expect(asked("start_run")[0]).toMatchObject({ agent: "codex", text: "faster", files: [`f-${asked("go_on_chat")[0]!.id}`] });
  expect(seen("[data-earlier-note]")).toEqual([]);
  await finish();
  inOrder("Fix the menu", "re: Fix the menu", "From here on, ChatGPT answers", "faster", "on it");
});

it("what was being written comes along, with its files, and stays there too", async () => {
  await mount();
  await write("half a thought");
  await goOn("chatgpt", "ChatGPT");
  expect(box().value).toBe("half a thought");
  await write("changed here");
  await open("c1");
  expect(box().value).toBe("half a thought");
  expect(lines()).toEqual([]);
});

it("there and back again: both parts, each with who answered it", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await send("faster");
  await finish();
  await goOn("claude", "Claude");
  inOrder("re: Fix the menu", "From here on, ChatGPT answers", "re: faster", "From here on, Claude answers");
  expect(seen("[data-earlier]").map((p) => p.querySelector("b.sr-only")!.textContent)).toEqual(["Claude", "ChatGPT"]);
  await send("thanks");
  await finish();
  expect(asked("start_run").at(-1)).toMatchObject({ text: "thanks" });
  expect(asked("start_run").at(-1)!.key!.threadId).not.toBe("c1");
});

it("the first one goes on by itself, and nothing of that is seen in the other", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await send("faster");
  await finish();
  const its = current()[0]!;
  await open("c1");
  await send("only for Claude");
  await finish();
  close();
  await mount();
  await open(its);
  await isWith("ChatGPT");
  expect(turns().join()).not.toContain("only for Claude");
  inOrder("re: Fix the menu", "From here on, ChatGPT answers", "re: faster");
});

it("without the chat it came from it says so, and works the same", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await send("faster");
  await finish();
  const its = current()[0]!;
  threads.claude = threads.claude.filter((t) => t.id !== "c1");
  close();
  await mount();
  await open(its);
  await isWith("ChatGPT");
  expect(seen("[data-earlier-gone]")[0]!.textContent).toContain("no longer here");
  expect(turns()).toHaveLength(1);
  await send("more");
  expect(asked("start_run").at(-1)).toMatchObject({ key: { threadId: its }, text: "more" });
});

it("if what came before can't be read the chat opens all the same", async () => {
  says.read_earlier = () => { throw "unreadable"; };
  await mount();
  expect(turns()).toHaveLength(1);
});

it("not while it works", async () => {
  await mount();
  await send("more");
  await click(seen(".engine-now")[0]);
  const other = seen<HTMLButtonElement>('[data-engine="chatgpt"]')[0]!;
  expect(other.disabled).toBe(true);
  expect(other.closest("[role=menu]")!.textContent).toContain("Claude is still at work");
  await click(other);
  expect(asked("go_on_chat")).toEqual([]);
});

it("the last click wins", async () => {
  await mount();
  let done = () => {};
  const pass = says.go_on_chat!;
  says.go_on_chat = (a) => new Promise((r) => { done = () => r(pass(a)); });
  await pick("chatgpt");
  await open("m1");
  await isWith("Gemini");
  await act(async () => done());
  await settle();
  expect(who()).toBe("Gemini");
  expect(current()).toEqual(["m1"]);
});

it("one that can't be passed on says why and stays where it was", async () => {
  says.go_on_chat = () => { throw "stale"; };
  await mount();
  await write("mine");
  await pick("chatgpt");
  expect(document.body.textContent).toContain("couldn't be passed on");
  expect(document.body.textContent).toContain("no longer here");
  expect([who(), box().value]).toEqual(["Claude", "mine"]);
});

it("one that wasn't sent goes to a third with only its own file, or back to where it was", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await write("and the footer");
  await goOn("gemini", "Gemini");
  expect(asked("go_on_chat").at(-1)).toMatchObject({ agent: "gemini", of: "claude", from: "c1" });
  expect(lines()).toEqual(["From here on, Gemini answers"]);
  expect(box().value).toBe("and the footer");
  expect(host.textContent!.split("conversation.md").length - 1).toBe(1);
  await goOn("claude", "Claude");
  expect(current()).toEqual(["c1"]);
  expect(box().value).toBe("and the footer");
  expect(asked("go_on_chat")).toHaveLength(2);
  expect(asked("start_run")).toEqual([]);
});

it("a review goes on as one, and never with who did the work", async () => {
  await mount();
  await click(seen(".engine-now")[0]);
  await click(seen("[data-to-review]")[0]);
  await click(seen('[data-reviewer="chatgpt"]')[0]);
  await isWith("ChatGPT");
  await press(box(), "Enter");
  await settle();
  await finish();
  await click(seen(".engine-now")[0]);
  expect(seen('[data-engine="claude"]')).toEqual([]);
  await click(seen('[data-engine="gemini"]')[0]);
  await isWith("Gemini");
  expect(host.textContent).toContain("conversation.md");
  expect(host.textContent).toContain("changes.md");
  expect(seen("[data-reads]")).toHaveLength(1);
  expect(seen("[data-review-note]")).toEqual([]);
  expect(seen("[data-earlier-note]")).toHaveLength(1);
});

it("what was changed before the line counts, also where two agents called a step the same", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await click(seen("[data-panel-button]")[0]);
  await click(seen('[data-tool="changes"]')[0]);
  expect(host.textContent).toContain("menu.js");
  // It can't be reviewed until it has begun.
  await click(seen(".engine-now")[0]);
  expect(seen("[data-to-review]")).toEqual([]);
  await press(seen(".engine-now")[0]!, "Escape");
  await send("Video ideas");
  await finish();
  await goOn("gemini", "Gemini");
  await click(seen("[data-panel-button]")[0]);
  await click(seen('[data-tool="changes"]')[0]);
  expect(host.textContent).toContain("+2");
});

it("what came before can only be read", async () => {
  told.set("c1", [{ ...said("Fix the menu"), end: { reason: "failed", code: "exited", detail: null } } as never]);
  await mount();
  await goOn("chatgpt", "ChatGPT");
  const part = seen("[data-earlier]")[0]!;
  expect(part.textContent).toContain("Claude Code closed before finishing");
  expect([...part.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Retry");
});

it("in Spanish", async () => {
  await mount("es");
  await click(seen(".engine-now")[0]);
  expect(seen('[data-engine="chatgpt"]')[0]!.textContent).toContain("Seguir con ChatGPT");
  await click(seen('[data-engine="chatgpt"]')[0]);
  await isWith("ChatGPT");
  expect(lines()).toEqual(["Desde aquí contesta ChatGPT"]);
  expect(seen("[data-earlier-note]")[0]!.textContent).toBe("ChatGPT, de OpenAI, leerá esta conversación al enviar.");
});

/** Claude, with no plan left: its last message went unanswered. */
const outOfPlan = async () => {
  spent = true;
  const start = says.start_run!;
  says.start_run = (a) => { start(a); a.updates!.onmessage({ key: a.key, seq: 1, event: { kind: "end", reason: "failed", code: "spent", detail: "You've hit your limit" } }); };
  await send("the footer too");
  says.start_run = start;
};
const notice = () => seen("[data-spent]")[0];

it("with no plan left the others can go on, with the last message in the box and nothing sent", async () => {
  await mount();
  await outOfPlan();
  expect(notice()!.textContent).toContain("reached its limit");
  await click(notice()!.querySelector("button"));
  expect([...notice()!.querySelectorAll("[data-go-on]")].map((b) => b.textContent)).toEqual(["ChatGPT", "Gemini", "OpenCode"]);
  await click(notice()!.querySelector('[data-go-on="gemini"]'));
  await isWith("Gemini");
  expect(box().value).toBe("Go on from where we left off.\n\nthe footer too");
  expect(asked("start_run")).toHaveLength(1);
  expect(notice()).toBeUndefined();
  inOrder("re: Fix the menu", "the footer too", "From here on, Gemini answers");
});

it("with one other agent the button says which; with nobody else there is none", async () => {
  const text = await loadText("en");
  const mountWith = async (more: object) => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<DesktopApp agent={createClaude(text)} text={text} {...more} />));
    await settle();
    await outOfPlan();
  };
  await mountWith({ chatgpt: createClaude(aboutChatGPT(text), undefined, "codex") });
  expect(notice()!.querySelector("button")!.textContent).toBe("Go on with ChatGPT");
  close();
  await mountWith({});
  expect(notice()).toBeUndefined();
});

it("with other accounts it still says when it is back, and offers none of them", async () => {
  says.list_accounts = () => [{ id: null, name: "Personal", chosen: true }, { id: "w", name: "Work", chosen: false }];
  await mount();
  await outOfPlan();
  expect(notice()!.textContent).toContain("Personal reached its limit");
  await click(notice()!.querySelector("button"));
  expect([...notice()!.querySelectorAll("[role=menuitem]")].map((b) => b.textContent)).toEqual(["ChatGPT", "Gemini", "OpenCode"]);
  expect(notice()!.textContent).not.toContain("Work");
});

it("a chat that already went on in another account is still painted under what was said", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await send("faster");
  await finish();
  const its = current()[0]!;
  pass({ agent: "codex", from: its, id: "x1" }, "codex");
  threads.codex = [chat("x1", "In Work", 0), ...threads.codex];
  told.set("x1", [said("and smaller", "r9")]);
  close();
  await mount();
  await open("x1");
  expect(lines()).toEqual(["From here on, ChatGPT answers", "From here on, with another account"]);
  inOrder("re: Fix the menu", "re: faster", "re: and smaller");
});

/** Nobody is signed in there: the message doesn't get to be kept. */
const refused = (a: Args) => a.updates!.onmessage({ key: a.key, seq: 0, event: { kind: "end", reason: "failed", code: "signedOut", detail: null } });

it("one whose agent couldn't even start goes to another with its message", async () => {
  await mount();
  await newChat();
  says.start_run = refused;
  await send("Make a menu");
  expect(box().value).toBe("");
  await goOn("gemini", "Gemini");
  expect(box().value).toBe("Make a menu");
  expect(host.textContent).not.toContain("couldn't be passed on");
  expect(asked("start_run")).toHaveLength(1);
});

it("passed on to one that couldn't start, it still goes on from where it came", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  says.start_run = refused;
  await send("faster");
  await goOn("gemini", "Gemini");
  expect(asked("go_on_chat").at(-1)).toMatchObject({ agent: "gemini", of: "claude", from: "c1" });
  expect(box().value).toBe("faster");
  expect(lines()).toEqual(["From here on, Gemini answers"]);
  expect(host.textContent!.split("conversation.md").length - 1).toBe(1);
});

it("a last message that wasn't answered comes along", async () => {
  await mount();
  says.start_run = refused;
  await send("the footer too");
  await goOn("chatgpt", "ChatGPT");
  expect(box().value).toBe("the footer too");
  await goOn("claude", "Claude");
  expect(box().value).toBe("the footer too");
});

it("back where it was, what was changed takes the place of what there was, with its files", async () => {
  await mount();
  await write("half a thought");
  await goOn("chatgpt", "ChatGPT");
  await write("half a thought, and more");
  await click(seen('.nc-composer [aria-haspopup]')[0]);
  await click(seen('[role^="menuitem"]').find((b) => /file/i.test(b.textContent!)));
  await goOn("claude", "Claude");
  expect(current()).toEqual(["c1"]);
  expect(box().value).toBe("half a thought, and more");
  expect(host.textContent).toContain("notes.txt");
  expect(host.textContent).not.toContain("conversation.md");
});

it("left without being sent, asking for it again brings it back as it was", async () => {
  await mount();
  await goOn("chatgpt", "ChatGPT");
  await write("a long message");
  await open("m1");
  await isWith("Gemini");
  await open("c1");
  await isWith("Claude");
  await goOn("chatgpt", "ChatGPT");
  expect(box().value).toBe("a long message");
  expect(asked("go_on_chat")).toHaveLength(1);
  // But not once the first one went on: that conversation would be the old one.
  await open("c1");
  await isWith("Claude");
  await send("something new");
  await finish();
  await goOn("chatgpt", "ChatGPT");
  expect(asked("go_on_chat")).toHaveLength(2);
  expect(turns().join()).toContain("something new");
});

const note = () => seen("[data-rewind-note]").map((n) => n.textContent).join();
const card = () => seen(".rewind-card")[0];
const PLAN = { cant: null, files: [{ path: "a.ts", gone: false, stays: null }, { path: "new.ts", gone: true, stays: null }, { path: "mine.ts", gone: false, stays: "changed" }] };
async function talk() {
  await mount();
  await open("c1");
  await send("second");
  await finish();
  await send("third");
  await finish();
}
const rewind = (i: number) => click(seen("[data-rewind]")[i]);
const goBack = () => click(seen("[data-rewind-go]")[0]);
const idOf = (i: number) => told.get("c1")![i]!.id;
const lastBack = () => asked("go_on_chat").at(-1)!;

it("goes back to before a message in a new chat, and sends nothing", async () => {
  says.plan_return = () => PLAN;
  await talk();
  await rewind(2);
  await goBack();
  expect(asked("return_files")).toEqual([]);
  expect(lastBack()).toMatchObject({ of: "claude", from: "c1", before: idOf(2) });
  expect(box().value).toBe("third");
  inOrder("Fix the menu", "second", "You went back here");
  expect(host.textContent).not.toContain("re: third");
  expect(note()).toContain("remembers what came before");
  expect(asked("start_run")).toHaveLength(2);
  expect(rows().join()).toContain("Fix the menu");
  await send("third, better");
  expect(asked("start_run").at(-1)).toMatchObject({ text: "third, better" });
  expect(asked("start_run").at(-1)!.key!.threadId).toBe(lastBack().id);
  expect(note()).toBe("");
});

it("an agent that can't copy it reads it, and the first message begins from nothing", async () => {
  says.plan_return = () => ({ cant: null, files: [] });
  forks = false;
  await talk();
  await rewind(1);
  expect(card()!.textContent).toContain("No file has changed");
  expect(card()!.querySelectorAll<HTMLInputElement>("input[type=radio]")[1]!.disabled).toBe(true);
  await goBack();
  expect(note()).toContain("conversation.md");
  await open("c1");
  await rewind(0);
  await goBack();
  expect(note()).toContain("starts from nothing");
  expect(box().value).toBe("Fix the menu");
  expect(turns()).toEqual([]);
});

it("the files go back only when it is chosen, one by one, and it can be undone from both chats", async () => {
  says.plan_return = () => PLAN;
  says.return_files = (a) => ({ done: a.files, left: [] });
  let left = ["a.ts"];
  says.undo_return = () => ({ done: [], left });
  await talk();
  await rewind(1);
  expect(card()!.textContent).toContain("somebody else changed it");
  const boxes = () => [...card()!.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  expect(boxes().map((b) => b.disabled)).toEqual([true, true]);
  await click(card()!.querySelectorAll("input[type=radio]")[1]);
  await click(boxes()[1]);
  await goBack();
  const to = lastBack().id;
  expect(asked("return_files")).toEqual([{ id: "c1", turn: idOf(1), to, files: ["a.ts"] }]);
  expect(note()).toContain("1 file is as it was");
  await open("c1");
  expect(note()).toContain("1 file is as it was");
  await click(seen("[data-rewind-undo]")[0]);
  expect(asked("undo_return")).toEqual([{ id: to }]);
  expect(note()).toContain("couldn't be undone: a.ts");
  left = [];
  await click(seen("[data-rewind-undo]")[0]);
  expect(note()).toBe("");
});

it("when the files can't be touched it stays there and says why", async () => {
  says.plan_return = () => PLAN;
  says.return_files = () => { throw "noUndo"; };
  await talk();
  await rewind(1);
  await click(card()!.querySelectorAll("input[type=radio]")[1]);
  await goBack();
  expect(card()!.textContent).toContain("The files weren't touched");
  expect(current()).toEqual(["c1"]);
  says.plan_return = () => ({ cant: "otherBranch", files: [] });
  await press(card()!, "Escape");
  await rewind(1);
  expect(card()!.textContent).toContain("on another branch");
});

it("given to another agent before it is sent, it is still from before that message", async () => {
  says.plan_return = () => PLAN;
  await talk();
  await rewind(1);
  await goBack();
  await goOn("chatgpt", "ChatGPT");
  expect(lastBack()).toMatchObject({ agent: "codex", of: "claude", from: "c1", before: idOf(1) });
  expect(box().value).toBe("second");
  await goOn("claude", "Claude");
  expect(lastBack()).toMatchObject({ of: "claude", from: "c1", before: idOf(1) });
  expect(current()).toEqual([]);
  expect(box().value).toBe("second");
});

it("it isn't offered while the agent works", async () => {
  await mount();
  await open("c1");
  expect(seen("[data-rewind]")).toHaveLength(1);
  await send("second");
  expect(seen("[data-rewind]")).toHaveLength(0);
});
