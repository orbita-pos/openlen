import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { aboutOpenCode, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Heard = { onmessage(u: unknown): void };
type Args = { agent?: string; key?: object; model?: string; choice?: object; updates?: Heard; steps?: Heard };
const QUIET = "opencode/deepseek";
const LEARNS = "opencode/pickle";
let ready: boolean;
let accepted: string[];
let says: Record<string, (args: Args) => unknown>;
let turn: (tell: (event: object) => void) => void;
let root: Root;
let host: HTMLElement;
const model = (id: string, name: string, more: boolean) => ({ id, name, efforts: [], more, auto: false, credits: false });
const end = (reason = "ok", code: string | null = null, detail: string | null = null) => ({ kind: "end", reason, code, detail });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  [ready, accepted, turn] = [true, [], (tell) => tell(end())];
  says = {
    list_accounts: () => [],
    list_kept_threads: () => [],
    list_threads: (a) => { if (a?.agent === "opencode" && !ready) throw "notInstalled"; return []; },
    read_models: () => ({ models: [model(QUIET, "DeepSeek", false), model(LEARNS, "Pickle", true)], model: QUIET, effort: null }),
    check_model: ({ model: m }) => { if (m !== QUIET && !accepted.includes(m!)) throw "mayTrain"; return null; },
    accept_model: ({ model: m }) => { accepted.push(m!); },
    start_run: ({ key, updates }) => { let seq = 0; turn((event) => updates!.onmessage({ key, seq: seq++, event })); },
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

async function mount(language = "es", engine = "opencode") {
  localStorage.setItem("len:engine", engine);
  const text = await loadText(language);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={createClaude(text)} opencode={createClaude(aboutOpenCode(text), undefined, "opencode")} text={text} />));
}
const asked = (command: string) => native.invoke.mock.calls.filter(([c, a]) => c === command && a?.agent === "opencode").map(([, a]) => a as Args);
/** On screen: Claude's is there too, hidden. */
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const button = (name: string) => seen("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.startsWith(name));
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const card = () => seen("[data-prepare]")[0];
const note = () => seen("[data-note]")[0]?.textContent;
async function send() {
  const box = seen<HTMLTextAreaElement>("textarea")[0]!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "go");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
async function choosePickle() {
  await click(button("Modelo"));
  await click(seen('[data-side="more"]')[0]);
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("Pickle")));
}

it("is one more in the menu, free and with no accounts", async () => {
  await mount();
  await click(seen(".engine-now")[0]);
  expect(seen('[data-engine="opencode"]')[0]!.textContent).toBe("OpenCodeGratis, sin cuenta");
  expect(button("Añadir")).toBeUndefined();
  expect(seen("[data-accounts-open], [data-account-now]")).toEqual([]);
  expect(host.textContent).toContain("OpenCode, en este ordenador, con modelos gratis");
});

it("is set up with one click", async () => {
  ready = false;
  let step: Heard, finish: () => void, fail: (code: string) => void;
  says.prepare_opencode = ({ steps }) => new Promise<void>((yes, no) => { [step, finish, fail] = [steps!, yes, no]; });
  await mount();
  expect(card()!.textContent).toContain("No hace falta cuenta. Se bajan 125 MB.");
  expect(asked("prepare_opencode")).toEqual([]);
  await click(button("Preparar OpenCode"));
  await act(async () => step.onmessage({ done: 50, all: 100 }));
  expect(card()!.textContent).toContain("50 %");
  await click(button("Cancelar"));
  expect(asked("cancel_opencode")).toHaveLength(1);
  await act(async () => fail("cancelled"));
  expect(seen('[role="alert"]')).toEqual([]);
  await click(button("Preparar OpenCode"));
  await act(async () => fail("badDownload"));
  expect(seen('[role="alert"]')[0]!.textContent).toContain("no es el archivo que esperábamos");
  await click(button("Volver a intentar"));
  await act(async () => step.onmessage({ done: 100, all: 100 }));
  expect(card()!.textContent).toContain("Terminando…");
  expect(button("Cancelar")).toBeUndefined();
  ready = true;
  await act(async () => finish());
  expect(card()).toBeUndefined();
  expect(asked("read_models")).toHaveLength(1);
});

it("says that a model may learn before anything is written to it", async () => {
  await mount();
  expect(note()).toBeUndefined();
  await click(button("Modelo"));
  await click(seen('[data-side="more"]')[0]);
  const rows = seen('[role="menuitemradio"]').map((r) => r.textContent);
  expect(rows).toEqual(["DeepSeek", "Pickle"]);
  expect(seen(".model-learn").map((p) => p.textContent)).toEqual(["Pueden usar lo que escribas para mejorar."]);
  await click(seen('[role="menuitemradio"]')[1]);
  expect(note()).toContain("Este modelo puede usar lo que hay en este chat para mejorar");
  await click(button("Usar este modelo"));
  expect(accepted).toEqual([LEARNS]);
  expect(note()).toBeUndefined();
  expect(asked("start_run")).toEqual([]);
});

it("lets go of the question when another is chosen", async () => {
  await mount();
  await choosePickle();
  expect(note()).toBeDefined();
  await click(button("Modelo"));
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("DeepSeek")));
  expect(note()).toBeUndefined();
  expect(accepted).toEqual([]);
});

it("never takes another by itself", async () => {
  says.read_models = () => ({ models: [model(LEARNS, "Pickle", true)], model: null, effort: null });
  await mount();
  expect(note()).toContain("no está disponible ninguno");
  await choosePickle();
  expect(note()).toContain("puede usar lo que hay en este chat");
});

it("has three ways of asking", async () => {
  await mount();
  await click(seen(".nc-tools [aria-haspopup=menu]")[0]);
  await click(seen('[role="menuitem"]').find((r) => r.textContent!.startsWith("Modo de permisos")));
  const rows = seen(".mode-row").map((r) => r.textContent!);
  expect(rows).toHaveLength(3);
  expect(rows.join()).not.toMatch(/Automático/);
});

it("says when a busy model is asked again, until it goes on", async () => {
  let tell: (event: object) => void = () => {};
  turn = (t) => { tell = t; };
  await mount();
  await send();
  const at = new Date(Date.now() + 60_000);
  await act(async () => tell({ kind: "retry", waiting: true, at: at.getTime() }));
  const hour = new Intl.DateTimeFormat("es", { hour: "numeric", minute: "2-digit" }).format(at);
  expect(note()).toContain(`Lo reintenta a las`);
  if (at.toDateString() === new Date().toDateString()) expect(note()).toContain(hour);
  await act(async () => tell({ kind: "retry", waiting: true, at: null }));
  expect(note()).toBe("El modelo está ocupado. Lo vuelve a intentar solo.");
  await act(async () => tell({ kind: "retry", waiting: false, at: null }));
  expect(note()).toBeUndefined();
  await act(async () => tell({ kind: "retry", waiting: true, at: null }));
  await act(async () => { tell(end()); await new Promise((r) => setTimeout(r, 20)); });
  expect(note()).toBeUndefined();
});

it("keeps the agent's words and says what else to try", async () => {
  turn = (tell) => tell(end("failed", "agent", "Free usage exceeded"));
  await mount();
  await send();
  expect(host.textContent).toContain("Free usage exceeded");
  expect(host.textContent).toContain("Puedes probar otro modelo gratis debajo de la caja.");
});

it("speaks of nobody else, nor of accounts and plans", async () => {
  for (const language of ["es", "en"]) {
    const { own } = aboutOpenCode(await loadText(language));
    const { ends, modes, prepare, disclaimer, subtitle, placeholder, asks, plus, models } = own;
    const { updateApp: _1, lenOff: _2, lenBusy: _3, modelPlan: _4, offline: _5, tooLong: _6, unknownAccount: _a, paidApart: _b, otherAccount: _c, notApart: _d, noSandbox: _e, ...said } = ends;
    const all = JSON.stringify({ said, modes: [modes.default, modes.acceptEdits], prepare, disclaimer, subtitle, placeholder, asks, plus, models });
    expect(all).not.toMatch(/Claude|Codex|\bplan\b|cuenta de|Your account|your account|sesión iniciada|signed in/);
  }
});

it("asks for the yes also when it is the turn that finds out", async () => {
  const really = says.check_model!;
  says.check_model = () => null;
  says.read_models = () => ({ models: [model(QUIET, "DeepSeek", false), model(LEARNS, "Pickle", true)], model: LEARNS, effort: null });
  turn = (tell) => { says.check_model = really; tell(end("failed", "mayTrain")); };
  await mount();
  await send();
  expect(note()).toContain("puede usar lo que hay en este chat");
});

it("asks nothing of who pays: nobody does", async () => {
  await mount();
  await send();
  expect(asked("pays_apart")).toEqual([]);
  expect(asked("start_run")).toHaveLength(1);
});

it("says that another keeps nothing either when only the usual one is gone", async () => {
  says.read_models = () => ({ models: [model("opencode/hy4", "Hy4", false), model(LEARNS, "Pickle", true)], model: null, effort: null });
  says.check_model = ({ model: m }) => { if (m === LEARNS) throw "mayTrain"; return null; };
  await mount();
  expect(note()).toContain("El modelo de siempre no está disponible");
  expect(note()).not.toContain("ninguno");
  await click(button("Modelo"));
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("Hy4")));
  expect(note()).toBeUndefined();
});

it("goes on being set up when another chat is opened", async () => {
  ready = false;
  let step: Heard, finish: () => void;
  says.prepare_opencode = ({ steps }) => new Promise<void>((yes) => { [step, finish] = [steps!, yes]; });
  says.list_kept_threads = () => [{ id: "a", title: "Uno de antes", active: Date.now(), working: false }];
  says.read_thread = () => [];
  await mount();
  await click(button("Preparar OpenCode"));
  await act(async () => step.onmessage({ done: 40, all: 100 }));
  const before = card();
  await click(button("Chat nuevo"));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(card()).not.toBe(before);
  expect(card()!.textContent).toContain("40 %");
  expect(button("Cancelar")).toBeDefined();
  ready = true;
  await act(async () => finish());
  expect(card()).toBeUndefined();
  expect(asked("read_models")).toHaveLength(1);
});

it("lists the chats that are kept also without the program", async () => {
  ready = false;
  says.list_kept_threads = () => [{ id: "a", title: "Uno de antes", active: Date.now(), working: false }];
  await mount();
  expect(host.textContent).toContain("Uno de antes");
  expect(card()).toBeDefined();
});

it("doesn't let go of what is said of a chat when another one ends", async () => {
  let tell: (event: object) => void = () => {};
  turn = (t) => { tell = t; };
  await mount();
  await send();
  await click(button("Chat nuevo"));
  await choosePickle();
  expect(note()).toContain("puede usar lo que hay en este chat");
  await act(async () => { tell(end()); await new Promise((r) => setTimeout(r, 20)); });
  expect(note()).toContain("puede usar lo que hay en este chat");
});
