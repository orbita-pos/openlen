import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { createFamily, type Card } from "./family";
import { aboutChatGPT, aboutGemini, aboutOpenCode, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Whose = "claude" | "codex" | "gemini" | "opencode";
type Hears = { onmessage(u: unknown): void };
type Args = { agent?: Whose; id?: string; open?: boolean; copy?: boolean; delivery?: string; text?: string; key?: { threadId: string; runId: string }; updates?: Hears; news?: Hears };
interface Kept { id: string; title: string; active: number; home: null; parent?: { of: Whose; id: string } | null; state?: "working" | "done" | "stopped" | null }
const of = ({ agent = "claude" }: Args = {}) => agent;
const NOW = new Date().setHours(12, 0, 0, 0);
const HOUR = 3_600_000;
const chat = (id: string, title: string, ago: number, more: Partial<Kept> = {}): Kept => ({ id, title, active: NOW - ago * HOUR, home: null, ...more });
const said = (text: string) => ({ id: `t-${text}`, text, answer: `re: ${text}`, tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } });
const PARENT = { of: "claude", id: "c1" } as const;
const CARD: Card = { id: "p1", from: PARENT, run: "t-The shop", title: "Shipping page", message: "Write the shipping page.", background: "It is a shop.", agent: "codex", agents: ["claude", "codex", "gemini"], git: true, made: 1, state: "waiting", child: null, trouble: null };
let threads: Record<Whose, Kept[]>;
let says: Record<string, (args: Args) => unknown>;
let news: (one: unknown) => void;
let turns: Map<string, (event: object) => void>;
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  threads = { claude: [chat("c1", "The shop", 0), chat("c2", "Old script", 3)], codex: [chat("g1", "Video ideas", 1)], gemini: [], opencode: [] };
  turns = new Map();
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => threads[of(a)],
    list_kept_threads: (a) => threads[of(a)],
    read_thread: (a) => { const t = threads[of(a)].find((c) => c.id === a.id); if (!t) throw "stale"; return [said(t.title)]; },
    read_folders: (a) => ({ folder: "C:\\len", own: false, more: [], begun: threads[of(a)].some((t) => t.id === a.id) }),
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    see_child: (a) => { threads[of(a)] = threads[of(a)].map((t) => (t.id === a.id ? { ...t, state: null } : t)); },
    watch_family: (a) => { news = (one) => a.news!.onmessage(one); },
    start_run: (a) => {
      let seq = 0;
      turns.set(a.key!.threadId, (event) => a.updates!.onmessage({ key: a.key, seq: seq++, event }));
    },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount(locale: "en" | "es" = "en") {
  const text = await loadText(locale);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const [chatgpt, gemini, opencode] = [createClaude(aboutChatGPT(text), undefined, "codex"), createClaude(aboutGemini(text), undefined, "gemini"), createClaude(aboutOpenCode(text), undefined, "opencode")];
  const family = createFamily();
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={chatgpt} gemini={gemini} opencode={opencode} text={text} family={family} />));
  await settle();
}
const tell = async (one: unknown) => { await act(async () => news(one)); await settle(); };
const show = (card: Partial<Card> = {}) => tell({ kind: "card", card: { ...CARD, ...card } });
const event = async (id: string, ...events: object[]) => { await act(async () => { for (const e of events) turns.get(id)!(e); }); await settle(); };
const END = { kind: "end", reason: "ok", code: null, detail: null };
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Args);
const until = async (ok: () => boolean) => { for (let i = 0; i < 40 && !ok(); i++) await settle(); expect(ok()).toBe(true); };
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const click = async (e: Element | null | undefined) => { await act(async () => (e as HTMLElement).click()); await settle(); };
const button = (label: string) => seen("button").find((b) => b.textContent === label);
const card = () => seen("[data-chat-proposal]")[0];
const who = () => seen(".engine-now")[0]!.getAttribute("title");
const box = () => seen<HTMLTextAreaElement>("textarea")[0]!;
const current = () => seen("[data-chat-session-row] [aria-current]").map((e) => e.closest("[data-chat-session-row]")!.getAttribute("data-chat-session-row"));
const write = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const brief = { kind: "from", peers: [{ of: "claude", id: "c1", title: "The shop", kind: "brief", text: "Write the shipping page." }], pick: { model: null, effort: null, mode: "acceptEdits" } };
/** The child ChatGPT answers, begun by its card. */
const begin = () => tell({ kind: "send", id: "n1", chat: { of: "codex", id: "k1" } });

it("shows the whole assignment and whose plan it spends, and sends nothing until it is pressed", async () => {
  await mount();
  await show();
  for (const part of ["Shipping page", "Write the shipping page.", "It is a shop.", "It uses your ChatGPT plan.", "OpenAI will read this assignment.", "goes on by itself"]) expect(card()!.textContent).toContain(part);
  expect(card()!.querySelector('[aria-checked="true"]')!.getAttribute("data-card-agent")).toBe("chatgpt");
  expect(card()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  expect(asked("press_card")).toEqual([]);
  expect(asked("start_run")).toEqual([]);
});

it("opens with the agent and the copy that were chosen, and once however it is pressed", async () => {
  await mount();
  await show();
  await click(card()!.querySelector('[data-card-agent="gemini"]'));
  await click(card()!.querySelector('input[type="checkbox"]'));
  expect(card()!.textContent).toContain("starts from the last commit");
  let done = (_: Card) => {};
  says.press_card = () => new Promise<Card>((yes) => { done = yes; });
  await act(async () => { button("Open chat")!.click(); button("Open chat")!.click(); });
  expect(asked("press_card")).toEqual([{ id: "p1", open: true, agent: "gemini", copy: true }]);
  await act(async () => done({ ...CARD, state: "opened", agent: "gemini", child: { of: "gemini", id: "k1" } }));
  expect(card()!.dataset.chatProposal).toBe("opened");
  expect(who()).toBe("Claude");
});

it("says why one couldn't open, and one that isn't wanted opens nothing", async () => {
  await mount();
  await show();
  says.press_card = () => { throw "planLimit"; };
  await click(button("Open chat"));
  expect(card()!.textContent).toContain("almost used up");
  says.press_card = (a) => ({ ...CARD, state: a.open ? "opened" : "dismissed" });
  await click(button("Not now"));
  expect(asked("press_card").at(-1)).toEqual({ id: "p1", open: false });
  expect(card()!.dataset.chatProposal).toBe("dismissed");
  await show({ trouble: "signedOut" });
  expect(card()!.textContent).toContain("Sign in to that agent first");
});

it("opens them all with one button when there are several", async () => {
  await mount();
  await show();
  expect(button("Open all 2")).toBeUndefined();
  await show({ id: "p2", title: "Contact page", made: 2 });
  says.press_card = (a) => ({ ...CARD, id: a.id!, state: "opened", child: { of: "codex", id: `k-${a.id}` } });
  await click(button("Open all 2"));
  expect(asked("press_card").map((a) => a.id)).toEqual(["p1", "p2"]);
});

it("a child starts out of sight, under its parent, and what was being written stays", async () => {
  await mount();
  await write("half a mess");
  threads.codex = [chat("k1", "Shipping page", 0, { parent: PARENT, state: "working" }), ...threads.codex];
  const read = says.read_thread!;
  says.read_thread = (a) => { if (a.id === "k1") throw "stale"; return read(a); };
  await begin();
  await until(() => turns.has("k1"));
  const [run] = asked("start_run");
  expect([of(run), run!.delivery, run!.text]).toEqual(["codex", "n1", ""]);
  await event("k1", brief, { kind: "delta", text: "On it" });
  expect([who(), current(), box().value]).toEqual(["Claude", ["c1"], "half a mess"]);
  const ids = seen("[data-chat-session-row]").map((r) => r.getAttribute("data-chat-session-row"));
  expect(ids.slice(0, 2)).toEqual(["c1", "k1"]);

  await click(seen('[data-chat-session-row="k1"] [data-chat-open]')[0]);
  await until(() => who() === "ChatGPT");
  expect(seen("[data-peer-message-bubble]")[0]!.textContent).toContain("Write the shipping page.");
  expect(seen("[data-user-bubble]")).toEqual([]);
  expect(host.textContent).toContain("On it");
  await click(seen("[data-chat-opened-from]")[0]);
  await until(() => who() === "Claude");
  expect(current()).toEqual(["c1"]);
  expect(box().value).toBe("half a mess");
  expect(asked("start_run")).toHaveLength(1);
});

it("the parent goes on with the result, painted as the child's words", async () => {
  await mount();
  await write("half a mess");
  await tell({ kind: "send", id: "n2", chat: PARENT });
  await until(() => turns.has("c1"));
  await event("c1", { ...brief, peers: [{ of: "codex", id: "g1", title: "Shipping page", kind: "report", text: "The page is done." }] }, { kind: "delta", text: "Then I link it." }, END);
  expect(seen("[data-peer-message-bubble]")[0]!.textContent).toContain("The page is done.");
  expect(host.textContent).toContain("Then I link it.");
  expect(box().value).toBe("half a mess");
  await click(seen("[data-peer-message-bubble] button")[0]);
  await until(() => who() === "ChatGPT");
  expect(current()).toEqual(["g1"]);
});

it("one that is no longer to be sent leaves nothing behind", async () => {
  await mount();
  const before = seen(".nc-turn").length;
  says.start_run = () => { throw "stale"; };
  await tell({ kind: "send", id: "n3", chat: PARENT });
  await until(() => asked("start_run").length === 1);
  expect(seen(".nc-turn")).toHaveLength(before);
  expect(box().disabled).toBe(false);
});

it("what came of a child is said until it is opened, and not of the one on screen", async () => {
  threads.codex = [chat("k1", "Shipping page", 0.1, { parent: PARENT, state: "done" })];
  await mount();
  const state = () => seen('[data-chat-session-row="k1"]')[0]!.querySelector("[data-chat-state]")?.getAttribute("data-chat-state");
  expect(state()).toBe("done");
  expect(asked("see_child")).toEqual([]);
  await click(seen('[data-chat-session-row="k1"] [data-chat-open]')[0]);
  await until(() => who() === "ChatGPT" && state() === undefined);
  expect(asked("see_child")).toEqual([{ agent: "codex", id: "k1" }]);
});

it("without its parent a child is one more chat", async () => {
  threads.codex = [chat("k1", "Shipping page", 0, { parent: { of: "claude", id: "gone" } })];
  await mount();
  await click(seen('[data-chat-session-row="k1"] [data-chat-open]')[0]);
  await until(() => who() === "ChatGPT");
  expect(seen("[data-chat-opened-from]")).toEqual([]);
});

it("names its two tools however each agent says them", async () => {
  const { own } = await loadText("es");
  const { sayStep } = await import("./openlen");
  for (const label of ["mcp__len_desktop__start_chat", "len_desktop: start_chat", "len_desktop_start_chat", "len_desktop/start_chat"]) expect(sayStep(own.openlen, label)).toBe("Proponer un chat");
  expect(sayStep(own.openlen, "start_chat.ts")).toBe("start_chat.ts");
});
