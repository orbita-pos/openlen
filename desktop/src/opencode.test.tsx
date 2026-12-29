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
const PLAN = "opencode-go/glm";
const BALANCE = "opencode/gpt";
/** `null` when it works. */
let missing: "notInstalled" | "signedOut" | null;
let accepted: string[];
let says: Record<string, (args: Args) => unknown>;
let turn: (tell: (event: object) => void) => void;
let root: Root;
let host: HTMLElement;
const model = (id: string, name: string, balance: boolean) => ({ id, name, efforts: [], more: balance, auto: false, credits: balance });
const end = (reason = "ok", code: string | null = null, detail: string | null = null) => ({ kind: "end", reason, code, detail });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  [missing, accepted, turn] = [null, [], (tell) => tell(end())];
  says = {
    list_accounts: () => [],
    list_kept_threads: () => [],
    list_threads: (a) => { if (a?.agent === "opencode" && missing) throw missing; return []; },
    read_models: () => { if (missing) throw missing; return { models: [model(PLAN, "GLM", false), model(BALANCE, "GPT", true)], model: PLAN, effort: null }; },
    check_model: ({ model: m }) => { if (m !== PLAN && !accepted.includes(m!)) throw "usesBalance"; return null; },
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
const card = () => seen("[data-connect]")[0];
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
async function chooseBalance() {
  await click(button("Modelo"));
  await click(seen('[data-side="more"]')[0]);
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("GPT")));
}

it("is one more in the menu, with the person's account", async () => {
  await mount();
  await click(seen(".engine-now")[0]);
  expect(seen('[data-engine="opencode"]')[0]!.textContent).toBe("OpenCodeCon tu cuenta de OpenCode");
  expect(button("Añadir")).toBeUndefined();
  expect(seen("[data-accounts-open], [data-account-now]")).toEqual([]);
  expect(host.textContent).toContain("Es OpenCode quien te cobra");
});

it("🔴 says who charges before anything comes, and connects with the code of the browser", async () => {
  missing = "notInstalled";
  let step: Heard, finish: () => void, fail: (code: string) => void;
  says.connect_opencode = ({ steps }) => new Promise<void>((yes, no) => { [step, finish, fail] = [steps!, yes, no]; });
  await mount();
  expect(card()!.textContent).toContain("OpenCode te cobra a ti, no a Len Desktop");
  expect(card()!.textContent).toContain("Se bajan 125 MB.");
  expect(card()!.querySelector("a")!.href).toBe("https://opencode.ai/console/go");
  expect(asked("connect_opencode")).toEqual([]);
  await click(button("Conectar"));
  await act(async () => step.onmessage({ done: 50, all: 100 }));
  expect(card()!.textContent).toContain("50 %");
  await click(button("Cancelar"));
  expect(asked("cancel_opencode")).toHaveLength(1);
  await act(async () => fail("cancelled"));
  expect(seen('[role="alert"]')).toEqual([]);
  await click(button("Conectar"));
  await act(async () => fail("badDownload"));
  expect(seen('[role="alert"]')[0]!.textContent).toContain("no es el archivo que esperábamos");
  await click(button("Volver a intentar"));
  await act(async () => step.onmessage({ done: 100, all: 100 }));
  expect(card()!.textContent).toContain("Un momento…");
  await act(async () => step.onmessage({ code: "ABCD-1234" }));
  expect(card()!.textContent).toContain("Termina en tu navegador");
  expect(card()!.textContent).toContain("ABCD-1234");
  expect(button("Conectar")).toBeUndefined();
  await click(button("Abrir otra vez"));
  expect(asked("reopen_opencode")).toEqual([{ agent: "opencode" }]);
  missing = null;
  await act(async () => finish());
  expect(card()).toBeUndefined();
  expect(asked("read_models")).toHaveLength(1);
  expect(asked("start_run")).toEqual([]);
});

it("with its program here it doesn't speak of downloading, and says when it wasn't connected", async () => {
  missing = "signedOut";
  says.connect_opencode = () => { throw "signInFailed"; };
  await mount();
  expect(card()!.textContent).not.toContain("125 MB");
  await click(button("Conectar"));
  expect(seen('[role="alert"]')[0]!.textContent).toBe("No se conectó la cuenta. Inténtalo otra vez.");
});

it("signed out it offers no models, not even the ones of before", async () => {
  missing = "signedOut";
  localStorage.setItem("len:offer:opencode", JSON.stringify({ models: [model("opencode/pickle", "Pickle", false)], model: "opencode/pickle", effort: null }));
  await mount();
  expect(card()).toBeDefined();
  expect(button("Modelo")).toBeUndefined();
});

it("shows the plan's first and apart what the balance pays", async () => {
  await mount();
  expect(note()).toBeUndefined();
  await click(button("Modelo"));
  expect(seen(".model-head").map((p) => p.textContent)).toEqual(["Con tu plan Go"]);
  expect(seen('[data-side="more"]')[0]!.textContent).toBe("Se cobra de tu saldo");
  await click(seen('[data-side="more"]')[0]);
  expect(seen('[role="menuitemradio"]').map((r) => [r.textContent, !!r.querySelector("[data-credits]")])).toEqual([["GLM", false], ["GPT", true]]);
  expect(seen<HTMLAnchorElement>("a.model-row")[0]!.href).toBe("https://opencode.ai/console");
});

it("🔴 waits for a yes before spending the balance", async () => {
  await mount();
  await chooseBalance();
  expect(note()).toContain("Este modelo gasta tu saldo");
  expect(note()).toContain("cada mensaje a GPT de tu saldo, no del plan Go. Todavía no se ha enviado nada.");
  await click(button("Usar mi saldo"));
  expect(accepted).toEqual([BALANCE]);
  expect(note()).toBeUndefined();
  expect(asked("start_run")).toEqual([]);
});

it("lets go of the question when another is chosen", async () => {
  await mount();
  await chooseBalance();
  await click(button("Elegir otro modelo"));
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("GLM")));
  expect(note()).toBeUndefined();
  expect(accepted).toEqual([]);
});

it("never takes by itself one that spends the balance, nor stays with one that is gone", async () => {
  says.read_models = () => ({ models: [model(BALANCE, "GPT", true)], model: null, effort: null });
  await mount();
  expect(note()).toContain("Elige un modelo debajo de la caja");
  await chooseBalance();
  expect(note()).toContain("Este modelo gasta tu saldo");
  act(() => root.unmount());
  localStorage.setItem("len:picks:opencode", JSON.stringify({ last: { model: "opencode/pickle" }, chats: {} }));
  await mount();
  expect(note()).toContain("Elige un modelo debajo de la caja");
  expect(button("Modelo")!.textContent).not.toContain("pickle");
});

it("disconnects from the menu, and says so when it couldn't", async () => {
  says.disconnect_opencode = () => { throw "startFailed"; };
  await mount();
  await click(button("Modelo"));
  await click(button("Desconectar la cuenta"));
  expect(seen('[role="alert"]')[0]!.textContent).toContain("No se pudo desconectar");
  expect(card()).toBeUndefined();
  says.disconnect_opencode = () => { missing = "signedOut"; };
  await click(button("Desconectar la cuenta"));
  expect(card()!.textContent).toContain("Conecta tu cuenta de OpenCode");
  expect(button("Modelo")).toBeUndefined();
});

it("notices that it was signed out from elsewhere", async () => {
  turn = (tell) => { missing = "signedOut"; tell(end("failed", "agent", "Reconnect OpenCode Console to continue.")); };
  await mount();
  await send();
  expect(card()!.textContent).toContain("Conecta tu cuenta de OpenCode");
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
  turn = (tell) => tell(end("failed", "agent", "Provider is busy"));
  await mount();
  await send();
  expect(host.textContent).toContain("Provider is busy");
  expect(host.textContent).toContain("Puedes probar otro modelo debajo de la caja.");
});

it("speaks of nobody else, nor of anything free", async () => {
  for (const language of ["es", "en"]) {
    const { own } = aboutOpenCode(await loadText(language));
    const { ends, modes, connect, disclaimer, subtitle, placeholder, asks, plus, models } = own;
    const { updateApp: _1, lenOff: _2, lenBusy: _3, modelPlan: _4, offline: _5, tooLong: _6, unknownAccount: _a, paidApart: _b, otherAccount: _c, notApart: _d, noSandbox: _e, ...said } = ends;
    const all = JSON.stringify({ said, modes: [modes.default, modes.acceptEdits], connect, disclaimer, subtitle, placeholder, asks, plus, models });
    expect(all).not.toMatch(/Claude|Codex|\bfree\b(?! on this)|gratis/i);
  }
});

it("asks for the yes also when it is the turn that finds out", async () => {
  const really = says.check_model!;
  says.check_model = () => null;
  says.read_models = () => ({ models: [model(PLAN, "GLM", false), model(BALANCE, "GPT", true)], model: BALANCE, effort: null });
  turn = (tell) => { says.check_model = really; tell(end("failed", "usesBalance")); };
  await mount();
  await send();
  expect(note()).toContain("Este modelo gasta tu saldo");
});

it("asks for no account of a terminal: it is only this app's", async () => {
  await mount();
  await send();
  expect(asked("pays_apart")).toEqual([]);
  expect(asked("start_run")).toHaveLength(1);
});

it("goes on connecting when another chat is opened", async () => {
  missing = "notInstalled";
  let step: Heard, finish: () => void;
  says.connect_opencode = ({ steps }) => new Promise<void>((yes) => { [step, finish] = [steps!, yes]; });
  says.list_kept_threads = () => [{ id: "a", title: "Uno de antes", active: Date.now(), working: false }];
  says.read_thread = () => [];
  await mount();
  await click(button("Conectar"));
  await act(async () => step.onmessage({ done: 40, all: 100 }));
  const before = card();
  await click(button("Chat nuevo"));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(card()).not.toBe(before);
  expect(card()!.textContent).toContain("40 %");
  expect(button("Cancelar")).toBeDefined();
  missing = null;
  await act(async () => finish());
  expect(card()).toBeUndefined();
  expect(asked("read_models")).toHaveLength(1);
});

it("lists the chats that are kept also without the program", async () => {
  missing = "notInstalled";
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
  await chooseBalance();
  expect(note()).toContain("Este modelo gasta tu saldo");
  await act(async () => { tell(end()); await new Promise((r) => setTimeout(r, 20)); });
  expect(note()).toContain("Este modelo gasta tu saldo");
});
