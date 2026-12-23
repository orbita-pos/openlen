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

type Whose = "claude" | "codex" | "gemini";
interface Kept { id: string | null; name: string | null; chosen: boolean }
type Args = { agent?: Whose; id?: string; account?: string | null; name?: string; key?: object; updates?: { onmessage(u: unknown): void } };
let all: Record<Whose, Kept[]>;
let threads: Record<Whose, { id: string; title: string; active: number; home: string | null }[]>;
let says: Record<string, (args: Args) => unknown>;
let root: Root;
let host: HTMLElement;
const of = ({ agent = "claude" }: Args = {}) => agent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const two = (one: string, other: string): Kept[] => [{ id: null, name: one, chosen: true }, { id: "x", name: other, chosen: false }];
  // The same id in both: they are told apart by whose they are.
  all = { claude: two("Mine", "Work"), codex: two("Home", "Studio"), gemini: two("No", "Never") };
  threads = { claude: [], codex: [{ id: "a", title: "Alpha", active: 1, home: null }], gemini: [] };
  says = {
    list_accounts: (a) => all[of(a)],
    list_threads: (a) => threads[of(a)],
    read_thread: () => [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }],
    choose_account: (a) => { all[of(a)] = all[of(a)].map((k) => ({ ...k, chosen: k.id === a.account })); },
    read_account_limits: (a) => ({ plan: "plus", limits: [{ minutes: 300, of: null, used: a.account === null ? 100 : 3, resets: Date.now() / 1000 + 2400 }] }),
    continue_with: () => [{ id: "9", name: "conversation.md", size: 12, image: null }],
    read_earlier: ({ id }) => (id === "a" ? [] : [{ of: "codex", turns: [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }], gone: false }]),
    start_run: ({ key, updates }) => updates!.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "spent", detail: "You've hit your usage limit." } }),
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(engine: "claude" | "chatgpt" | "gemini") {
  localStorage.setItem("len:engine", engine);
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(
    <DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} gemini={createClaude(aboutGemini(text), undefined, "gemini")} text={text} />,
  ));
}
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
/** On screen: the others are there too, hidden. */
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
/** Under the box: which account, and the menu once it is open. */
const now = () => seen("[data-account-now]")[0]?.textContent;
const side = () => seen(".who-pop")[0];
const openAccounts = async () => { await click(seen(".engine-now")[0]); await click(seen("[data-accounts-open]")[0]); };
const button = (name: string) => seen("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const box = () => seen<HTMLTextAreaElement>("textarea")[0]!;
async function send() {
  await type(box(), "go");
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const goTo = async (engine: string) => { await click(seen(".engine-now")[0]); await click(seen(`[data-engine="${engine}"]`)[0]); };

it("each agent has its own accounts", async () => {
  threads.codex = [];
  await mount("chatgpt");
  expect(now()).toBe("Home");
  await openAccounts();
  expect(side()!.querySelector('[data-account=""]')!.textContent).toContain("Plus 100 %");
  expect(asked("read_account_limits").every((a) => a.agent === "codex")).toBe(true);
  await click(side()!.querySelector('[data-account="x"] [role=menuitemradio]'));
  expect(asked("choose_account")).toEqual([{ agent: "codex", account: "x" }]);
  expect(now()).toBe("Studio");
  await goTo("claude");
  expect(now()).toBe("Mine");
  await goTo("chatgpt");
  expect(now()).toBe("Studio");
});

it("adds one of ChatGPT, and speaks of its own program", async () => {
  says.add_account = () => { throw "apiAccount"; };
  await mount("chatgpt");
  await openAccounts();
  await click(button("Add account"));
  await type(side()!.querySelector("input")!, "Other");
  await click(button("Continue in the browser"));
  expect(asked("add_account")).toEqual([{ agent: "codex", name: "Other" }]);
  expect(side()!.querySelector("[role=alert]")!.textContent).toContain("uses an API key");
  await click(button("Cancel"));
  await click(button("Options of Home"));
  expect(side()!.textContent).toContain("the one of your Codex");
  expect(side()!.textContent).not.toContain("Claude");
});

it("a spent ChatGPT goes on in another, and nothing is sent", async () => {
  await mount("chatgpt");
  await send();
  const notice = () => seen("[data-spent]")[0]!;
  expect(notice().textContent).toMatch(/Home reached its limit\. Back \d/);
  expect(asked("start_run")).toHaveLength(1);
  await click(button("Go on with another"));
  await click(notice().querySelector('[data-account="x"] [role=menuitem]'));
  expect(asked("continue_with")).toMatchObject([{ agent: "codex", account: "x" }]);
  expect(box().value).toContain("fix the menu");
  expect(asked("start_run")).toHaveLength(1);
  expect(asked("choose_account")).toEqual([]);
});

it("without isolation it says why nothing was sent, and can be tried again", async () => {
  all.codex = [all.codex[0]!];
  says.list_kept_threads = (a) => threads[of(a)];
  says.list_threads = (a) => { if (of(a) === "codex") throw "noSandbox"; return []; };
  await mount("chatgpt");
  const trouble = seen("[data-trouble]")[0]!;
  expect(seen('[data-chat-session-row="a"]')).toHaveLength(1);
  expect(trouble.getAttribute("data-trouble")).toBe("noSandbox");
  expect(trouble.textContent).toContain("couldn't limit what it touches");
  says.list_threads = () => [];
  await click(trouble.querySelector("button"));
  expect(seen("[data-trouble]")).toEqual([]);
});

it("losing the isolation is said also when it is found out by writing", async () => {
  says.start_run = ({ key, updates }) => updates!.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "noSandbox", detail: null } });
  // In the one that isn't chosen, which the list doesn't ask for.
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "chatgpt", id: "a" }));
  threads.codex = [{ id: "a", title: "Alpha", active: 1, home: "x" }];
  says.check_account = (a) => { if (a.account === "x") throw "noSandbox"; };
  await mount("chatgpt");
  await send();
  expect(seen("[data-trouble]")[0]!.getAttribute("data-trouble")).toBe("noSandbox");
});
