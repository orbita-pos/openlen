import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { createFamily } from "./family";
import { createNotices } from "./notices";
import { createResumes, isSoon, type Resume } from "./resumes";
import { loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Hears = { onmessage(u: unknown): void };
type Args = { on?: boolean; id?: string; news?: Hears; key?: { threadId: string }; updates?: Hears };
const HOUR = 3_600_000;
const back = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const plan = (used: number, resets: string | null) => ({ plan: "pro", limits: [{ minutes: 300, of: null, used, resets }] });
const wait = (more: Partial<Resume> = {}): Resume => ({ chat: { of: "claude", id: "a" }, title: "Alpha", at: Date.now() + HOUR, state: "waiting", pick: {}, ...more });
let says: Record<string, (args: Args) => unknown>;
let tell: (all: readonly Resume[]) => void;
let send: (one: unknown) => void;
let turn: Args;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  says = {
    list_accounts: () => [{ id: null, name: "Personal", chosen: true }],
    list_threads: () => [{ id: "a", title: "Alpha", active: 2, home: null }],
    read_thread: () => [{ id: "1", text: "fix the menu", answer: "", tools: [], started: 1, ended: 2, end: { reason: "failed", code: "spent", detail: null } }],
    read_models: () => ({ models: [{ id: "opus", name: "Opus 5.6", efforts: [], more: false, auto: true }, { id: "haiku", name: "Haiku", efforts: [], more: false, auto: false }], model: "opus", effort: null }),
    read_account_limits: () => plan(100, back(1)),
    watch_resumes: ({ news }) => { tell = (all) => news!.onmessage(all); },
    watch_family: ({ news }) => { send = (one) => news!.onmessage(one); },
    show_notice: () => true,
    start_run: (args) => { turn = args; args.updates!.onmessage({ key: args.key, seq: 0, event: { kind: "end", reason: "failed", code: "spent", detail: "You've hit your limit" } }); },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ""; localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const seen = (what: string) => [...host.querySelectorAll<HTMLElement>(what)].find((e) => !e.closest("[hidden]")) ?? null;
const tick = () => seen("[data-spent]")?.querySelector<HTMLInputElement>("input[type=checkbox]") ?? null;
const notice = () => seen("[data-resume]");
const button = (name: string) => [...notice()!.querySelectorAll("button")].find((b) => b.textContent === name)!;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const click = (e: HTMLElement) => act(async () => e.click());

async function open(locale: "en" | "es" = "en", write = true) {
  const text = await loadText(locale);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const notices = createNotices(() => {});
  const claude = createClaude(text, undefined, "claude", notices);
  const resumes = createResumes(text.own.resume, notices);
  await act(async () => root.render(<DesktopApp agent={claude} text={text} notices={notices} family={createFamily()} resumes={resumes} />));
  await settle();
  if (write) {
    const box = seen("textarea") as HTMLTextAreaElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "go"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
  }
  return claude;
}

it("is off until it is ticked, even with nobody else to go on with", async () => {
  await open();
  expect(tick()!.checked).toBe(false);
  expect(asked("wait_for_plan")).toEqual([]);
  await click(tick()!);
  expect(asked("wait_for_plan")).toEqual([{ agent: "claude", id: "a", on: true, choice: expect.anything(), names: ["opus", "Opus 5.6"] }]);
  await act(async () => tell([wait()]));
  expect(tick()).toBeNull();
  expect(notice()!.textContent).toMatch(/goes on by itself.*back: .*Leave the app open/);
  await click(button("Cancel"));
  expect(asked("wait_for_plan").at(-1)).toEqual({ agent: "claude", id: "a", on: false });
  await act(async () => tell([]));
  expect(tick()).not.toBeNull();
});

it("isn't offered without a near time, nor when it is paid apart", async () => {
  expect([isSoon(null), isSoon(back(-1)), isSoon(back(23)), isSoon(back(25)), isSoon(Date.now() / 1000 + 60)]).toEqual([false, false, true, false, true]);
  says.read_account_limits = () => plan(100, back(72));
  await open();
  expect(tick()).toBeNull();
  act(() => root.unmount());
  document.body.innerHTML = "";
  says.read_account_limits = () => plan(100, back(1));
  says.pays_apart = () => true;
  await open();
  expect(tick()).toBeNull();
});

it("says so when it can't wait", async () => {
  says.wait_for_plan = () => { throw "tooFar"; };
  await open();
  await click(tick()!);
  expect(seen("[data-spent]")!.textContent).toContain("more than a day away");
  expect(tick()!.checked).toBe(false);
});

it("one that didn't go on says why and asks, here and through Windows once", async () => {
  await open("en", false);
  await act(async () => tell([wait({ state: "late" })]));
  expect(notice()!.textContent).toContain("asleep");
  await act(async () => tell([wait({ state: "late" })]));
  await settle();
  expect(asked("show_notice")).toEqual([{ id: "claude:a", title: "Alpha", body: expect.stringContaining("asleep"), quiet: false }]);
  says.resume_now = () => { throw "busy"; };
  await click(button("Go on now"));
  expect(notice()!.textContent).toContain("couldn't be done");
  await click(button("Not now"));
  expect(asked("wait_for_plan")).toEqual([{ agent: "claude", id: "a", on: false }]);
});

it("changing how it answers calls it off", async () => {
  const claude = await open("en", false);
  await act(async () => tell([wait({ pick: { model: null, effort: null, mode: null } })]));
  expect(asked("wait_for_plan")).toEqual([]);
  await act(async () => claude.models!.setMode("a", "plan"));
  expect(asked("wait_for_plan")).toEqual([{ agent: "claude", id: "a", on: false }]);
});

it("what the app sends is said in the person's language", async () => {
  says.start_run = (args) => { turn = args; };
  await open("es", false);
  await act(async () => send({ kind: "send", id: "d1", chat: { of: "claude", id: "a" } }));
  await settle();
  expect(asked("start_run")).toEqual([expect.objectContaining({ delivery: "d1", text: "" })]);
  await act(async () => turn.updates!.onmessage({ key: turn.key, seq: 0, event: { kind: "from", peers: [{ of: "claude", id: "plan", title: "Len Desktop", kind: "app", text: "Continue where you left off." }], pick: {} } }));
  await settle();
  expect(host.textContent).toContain("Volvió el plan. Continúa donde lo dejaste.");
});

const goOn = () => seen("[data-cut]")?.querySelector("button") ?? null;
const cut = (more: object = {}) => ({ id: "1", text: "fix the menu", answer: "I had just", tools: [], started: 1, ended: null, end: null, ...more });

it("a turn that was cut short goes on with a click, as the chat is now", async () => {
  says.read_thread = () => [cut()];
  says.was_cut = () => true;
  const claude = await open("es", false);
  await act(async () => claude.models!.setMode("a", "plan"));
  expect(host.textContent).toContain("Lo que llevaba escrito está aquí.");
  expect(goOn()!.textContent).toBe("Seguir");
  // Nothing goes until it is pressed.
  expect(asked("go_on")).toEqual([]);
  says.go_on = () => { throw "busy"; };
  await click(goOn()!);
  await settle();
  expect(seen("[data-cut]")!.textContent).toContain("No se pudo hacer");
  says.go_on = () => null;
  says.start_run = (args) => { turn = args; };
  await click(goOn()!);
  expect(asked("go_on").at(-1)).toEqual({ id: "a", choice: expect.objectContaining({ mode: "plan" }) });
  await act(async () => send({ kind: "send", id: "d1", chat: { of: "claude", id: "a" } }));
  await settle();
  expect(asked("start_run")).toEqual([expect.objectContaining({ delivery: "d1", text: "" })]);
  await act(async () => turn.updates!.onmessage({ key: turn.key, seq: 0, event: { kind: "from", peers: [{ of: "claude", id: "cut", title: "Len Desktop", kind: "app", text: "Continue where you left off." }], pick: {} } }));
  await settle();
  expect(host.textContent).toContain("Continúa desde donde se cortó.");
  // It is at work.
  expect(goOn()).toBeNull();
});

it("going on isn't offered when it can't, nor asked about a turn that ended well", async () => {
  says.read_thread = () => [cut()];
  says.was_cut = () => false;
  await open("en", false);
  expect(asked("was_cut")).toHaveLength(1);
  expect(goOn()).toBeNull();
  act(() => root.unmount());
  document.body.innerHTML = "";
  native.invoke.mockClear();
  says.read_thread = () => [cut({ ended: 2, end: { reason: "ok", code: null, detail: null } })];
  says.was_cut = () => true;
  await open("en", false);
  expect(asked("was_cut")).toEqual([]);
  expect(goOn()).toBeNull();
});
