import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { GEMINIS, stopping } from "./spent";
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
const model = (id: string, name: string) => ({ id, name, efforts: [], more: false, auto: false, credits: false });
const of = ({ agent = "claude" }: Args = {}) => agent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const two = (one: string, other: string): Kept[] => [{ id: null, name: one, chosen: true }, { id: "x", name: other, chosen: false }];
  // The same id in both: they are told apart by whose they are.
  all = { claude: two("Mine", "Work"), codex: two("Home", "Studio"), gemini: two("Home", "Studio") };
  threads = { claude: [], codex: [], gemini: [{ id: "a", title: "Alpha", active: 1, home: null }] };
  says = {
    list_accounts: (a) => all[of(a)],
    list_threads: (a) => threads[of(a)],
    read_thread: () => [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }],
    choose_account: (a) => { all[of(a)] = all[of(a)].map((k) => ({ ...k, chosen: k.id === a.account })); },
    read_models: () => ({ models: [model("gemini-9", "Gemini 9"), model("claude-x", "Claude X")], model: "gemini-9", effort: null }),
    read_account_limits: (a) => ({ plan: "plus", limits: [{ minutes: 300, of: null, used: a.account === null ? 100 : 3, resets: Date.now() / 1000 + 2400 }] }),
    continue_with: () => [{ id: "9", name: "conversation.md", size: 12, image: null }],
    read_earlier: ({ id }) => (id === "a" ? [] : [{ of: "gemini", turns: [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }], gone: false }]),
    start_run: ({ key, updates }) => updates!.onmessage({ key, seq: 0, event: { kind: "end", reason: "ok", code: null, detail: null } }),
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

const THEIRS = "Claude and GPT models";
const limit = (used: number, of: string | null) => ({ minutes: 300, of, used, resets: Date.now() / 1000 + 2400 });
const notice = () => seen("[data-spent]")[0];

it("has its own accounts, and speaks of its own program", async () => {
  says.add_account = () => { throw "notApart"; };
  await mount("gemini");
  expect(now()).toBe("Home");
  await openAccounts();
  expect(asked("read_account_limits").every((a) => a.agent === "gemini")).toBe(true);
  await click(button("Add account"));
  await type(side()!.querySelector("input")!, "Other");
  await click(button("Continue in the browser"));
  expect(asked("add_account")).toEqual([{ agent: "gemini", name: "Other" }]);
  expect(side()!.querySelector("[role=alert]")!.textContent).toContain("Antigravity can't keep accounts apart");
  await click(button("Cancel"));
  await click(button("Options of Studio"));
  await click(button("Remove account"));
  expect(side()!.textContent).toContain("in your Google account");
  expect(side()!.textContent).not.toMatch(/Claude|Codex/);
});

it("a turn that ends well with no plan left says it, and goes on in another without sending", async () => {
  await mount("gemini");
  expect(notice()).toBeUndefined();
  await send();
  expect(notice()!.textContent).toMatch(/Home reached its limit\. Back \d/);
  await click(button("Go on with another"));
  await click(notice()!.querySelector('[data-account="x"] [role=menuitem]'));
  expect(asked("continue_with")).toMatchObject([{ agent: "gemini", account: "x" }]);
  expect(asked("start_run")).toHaveLength(1);
  expect(asked("choose_account")).toEqual([]);
});

it("once there is plan again it says so no more, and figures that can't be read change nothing", async () => {
  await mount("gemini");
  await send();
  says.read_account_limits = () => { throw "startFailed"; };
  await send();
  expect(notice()).toBeDefined();
  says.read_account_limits = () => ({ plan: null, limits: [limit(4, null)] });
  await send();
  expect(notice()).toBeUndefined();
});

it("each plan of Antigravity's stops only its own models", async () => {
  const said = (used: number, theirs: number) => ({ plan: null, limits: [limit(used, null), limit(theirs, THEIRS)] });
  const of = (limits: ReturnType<typeof said>, ...names: string[]) => stopping(limits, names, Date.now(), GEMINIS)?.of;
  expect(of(said(100, 3), "gemini-9", "Gemini 9")).toBeNull();
  expect(of(said(100, 3), "claude-x", "Claude X")).toBeUndefined();
  expect(of(said(3, 100), "claude-x", "Claude X")).toBe(THEIRS);
  expect(of(said(3, 100), "gemini-9")).toBeUndefined();
  // Its model isn't known yet: the one it begins with is Google's.
  expect(of(said(100, 3))).toBeNull();
  says.read_account_limits = () => said(3, 100);
  await mount("gemini");
  await send();
  expect(notice()).toBeUndefined();
});

it("with one account it is asked too, and never of the others' programs", async () => {
  all.gemini = [all.gemini[0]!];
  await mount("gemini");
  await send();
  expect(asked("read_account_limits")).toMatchObject([{ agent: "gemini" }]);
  await goTo("chatgpt");
  await send();
  expect(asked("start_run")).toHaveLength(2);
  // The others look at theirs only once they are told that there is none left.
  expect(asked("read_account_limits").every((a) => a.agent === "gemini")).toBe(true);
});

it("an account that is no longer apart says why nothing was sent", async () => {
  says.list_threads = (a) => { if (of(a) === "gemini") throw "notApart"; return []; };
  says.list_kept_threads = (a) => threads[of(a)];
  await mount("gemini");
  expect(seen("[data-trouble]")[0]!.textContent).toContain("Antigravity can't keep accounts apart");
  expect(seen('[data-chat-session-row="a"]')).toHaveLength(1);
});

it("whichever chat asks, the spent plan is said where it stops", async () => {
  threads.gemini = [...threads.gemini, { id: "b", title: "Beta", active: 0, home: null }];
  says.read_account_limits = () => ({ plan: null, limits: [limit(3, null), limit(100, THEIRS)] });
  const gemini = createClaude(aboutGemini(await loadText("en")), undefined, "gemini");
  let aside: unknown = null;
  gemini.onAside!((now) => { aside = now; });
  await gemini.history!.list();
  gemini.models!.pick("b", { model: "claude-x" });
  gemini.models!.pick("a", { model: "gemini-9" });
  // It ends in the one of Google's model, which has plan left.
  const run = gemini.runtime.start({ threadId: "a", runId: "1", projectId: "local" }, "hi");
  for await (const _ of run.events);
  await new Promise((r) => setTimeout(r, 20));
  gemini.history!.onOpen!("a");
  expect(aside).toBeNull();
  gemini.history!.onOpen!("b");
  expect(aside).toMatchObject({ kind: "spent", account: null, of: THEIRS });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

it("what Len's team sees of the usual one is asked again after a turn", async () => {
  await mount("chatgpt");
  const gemini = createClaude(aboutGemini(await loadText("en")), undefined, "gemini");
  const look = async () => { gemini.usualUsage!.look(); await new Promise((r) => setTimeout(r, 5)); };
  await look();
  await look();
  const usual = () => asked("read_account_limits").filter((a) => of(a) === "gemini" && a.account === null).length;
  expect(usual()).toBe(1);
  const run = gemini.runtime.start({ threadId: "z", runId: "1", projectId: "local" }, "hi");
  for await (const _ of run.events);
  const after = usual();
  await look();
  expect(usual()).toBe(after + 1);
});
