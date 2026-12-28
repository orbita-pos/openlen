import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import type { LenLink, SignedIn } from "./len";
import { aboutChatGPT, aboutLen, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Heard = { onmessage(u: unknown): void };
type Args = { agent?: string; id?: string; key?: { threadId: string; runId: string }; choice?: object; option?: string; updates?: Heard; from?: string; of?: string };
let state: SignedIn;
let hears: Set<(s: SignedIn) => void>;
let opened: string[];
let signing: string[];
/** Why OpenLen says no, or null. */
let no: string | null;
let balance: number;
let says: Record<string, (args: Args) => unknown>;
let turn: (tell: (event: object) => void) => void;
let root: Root | undefined;
let host: HTMLElement;
const model = (id: string, name: string) => ({ id, name, efforts: [], more: false, auto: false, credits: false });
const end = (reason = "ok", code: string | null = null, detail: string | null = null) => ({ kind: "end", reason, code, detail });
const goes = (to: SignedIn) => act(async () => { state = to; for (const h of [...hears]) h(to); });
const link: LenLink = {
  onState(told) { hears.add(told); told(state); return () => void hears.delete(told); },
  async signIn(locale) { signing.push(locale); },
  async cancel() { await goes("out"); },
  async signOut() {},
  async open(path) { opened.push(path); },
  async outside() {},
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  [state, hears, opened, signing, no, balance, turn] = ["in", new Set(), [], [], null, 123_450, (tell) => tell(end())];
  const mine = (a: Args) => a?.agent === "len";
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_kept_threads: () => [],
    list_threads: (a) => { if (mine(a) && state !== "in") throw "signedOut"; return []; },
    read_models: (a) => {
      if (!mine(a)) return { models: [], model: null, effort: null };
      if (state !== "in") throw "signedOut";
      if (no) throw no;
      return { models: [model("len", "Len"), model("mini", "Len Spark"), model("dynamis", "Len Odyssey")], model: "len", effort: null };
    },
    read_limits: (a) => (mine(a) ? { plan: null, limits: [], credits: { balance, allotment: 800_000 } } : { plan: null, limits: [] }),
    start_run: ({ key, updates }) => { let seq = 0; turn((event) => updates!.onmessage({ key, seq: seq++, event })); },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
  localStorage.setItem("len:folder-told", "true");
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(language = "es", engine = "lenLocal") {
  localStorage.setItem("len:engine", engine);
  const text = await loadText(language);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} lenLocal={createClaude(aboutLen(text), undefined, "len", undefined, link)} len={link} text={text} />));
}
const asked = (command: string) => native.invoke.mock.calls.filter(([c, a]) => c === command && a?.agent === "len").map(([, a]) => a as Args);
/** On screen: the others are there too, hidden. */
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const button = (name: string) => seen("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.startsWith(name));
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const note = () => seen("[data-note]")[0]?.textContent;
const box = () => seen<HTMLTextAreaElement>("textarea")[0]!;
async function write(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function send(text = "arregla la portada") {
  await write(text);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
}
const engines = async () => {
  await click(seen(".engine-now")[0]);
  const all = seen("[data-engine]").map((e) => [e.dataset.engine, e.textContent]);
  await click(seen(".engine-now")[0]);
  return all;
};

it("is one more under the box, with the person's credits, and the one of the pages stays where it was", async () => {
  await mount();
  expect(await engines()).toContainEqual(["lenLocal", "LenCon tus créditos de OpenLen"]);
  expect(host.textContent).toContain("Len, en tu carpeta, con tus créditos de OpenLen");
  expect(seen("[data-to-len]")[0]!.textContent).toBe("Len · tus páginas");
  await click(seen(".engine-now")[0]);
  expect(button("Añadir")).toBeUndefined();
  expect(seen("[data-accounts-open], [data-account-now]")).toEqual([]);
});

it("offers its models and three ways of asking", async () => {
  await mount();
  await click(button("Modelo: Len"));
  expect(seen(".model-row").map((r) => r.querySelector("span")!.textContent)).toEqual(["Len", "Len Spark", "Len Odyssey"]);
  await click(seen(".model-row")[1]);
  await click(seen(".nc-tools [aria-haspopup=menu]")[0]);
  await click(seen('[role="menuitem"]').find((r) => r.textContent!.startsWith("Modo de permisos")));
  expect(seen(".mode-row").map((r) => r.querySelector("span span")!.textContent)).toEqual(["Manual", "Aceptar ediciones", "Planificación"]);
  await click(seen('[role="menuitemradio"]').find((r) => r.textContent!.startsWith("Planificación")));
  await send();
  expect(asked("start_run")[0]!.choice).toEqual({ model: "mini", mode: "plan" });
});

it("without a session it asks for OpenLen's, in the browser, and then works", async () => {
  state = "out";
  await mount();
  expect(seen('[data-trouble="signedOut"]')[0]!.textContent).toContain("Len necesita tu cuenta de OpenLen");
  await click(button("Entrar en OpenLen"));
  expect(signing).toEqual(["es"]);
  await goes("waiting");
  expect(seen("[data-trouble]")[0]!.textContent).toContain("Termina de iniciar sesión en tu navegador");
  await goes("in");
  await settle();
  expect(seen("[data-trouble]")).toEqual([]);
  expect(button("Modelo: Len")).toBeDefined();
});

it("left without signing in, or if it goes wrong, it can be tried again", async () => {
  state = "out";
  await mount();
  await click(button("Entrar en OpenLen"));
  await goes("waiting");
  await click(button("Cancelar"));
  await settle();
  expect(button("Entrar en OpenLen")).toBeDefined();
  expect(seen("[data-trouble]")[0]!.textContent).toContain("Len necesita tu cuenta");
  await click(button("Entrar en OpenLen"));
  await goes("waiting");
  await goes("failed");
  await settle();
  expect(seen("[data-trouble]")[0]!.textContent).toContain("No se pudo iniciar sesión");
});

it("whoever OpenLen doesn't give it to isn't offered it, nor the next time", async () => {
  no = "lenOff";
  await mount("es", "claude");
  await settle();
  expect((await engines()).map(([e]) => e)).toEqual(["claude", "chatgpt"]);
  expect(localStorage.getItem("len:folder-off")).toBe("true");
  expect(seen("[data-to-len]")).toHaveLength(1);
  // Given since.
  act(() => root!.unmount());
  no = null;
  await mount("es", "claude");
  await settle();
  expect((await engines()).map(([e]) => e)).toContain("lenLocal");
});

it("says why it can't work, and that stays while its chats are listed", async () => {
  no = "lenOff";
  await mount();
  await settle();
  expect(note()).toBe("Len todavía no puede trabajar en tus carpetas con esta cuenta.");
  act(() => root!.unmount());
  no = "updateApp";
  await mount();
  await settle();
  expect(note()).toContain("Actualiza la app");
  expect((await engines()).map(([e]) => e)).toContain("lenLocal");
});

it("says once where what it reads goes", async () => {
  localStorage.removeItem("len:folder-told");
  await mount();
  expect(note()).toContain("pasa por OpenLen y va a DeepInfra o Fireworks");
  await click(button("Entendido"));
  expect(note()).toBeUndefined();
  act(() => root!.unmount());
  await mount();
  expect(note()).toBeUndefined();
});

it("shows what the chat has spent and what is left", async () => {
  turn = (tell) => { tell({ kind: "spent", spent: 118, balance: 123_332 }); tell({ kind: "spent", spent: 250, balance: 123_200 }); tell({ kind: "delta", text: "Hecho" }); balance = 123_200; tell(end()); };
  await mount();
  await send();
  await send("otra cosa");
  await click(button("Uso"));
  await settle();
  const said = seen("[data-credits]")[0]!.textContent;
  expect(said).toContain("Te quedan1232");
  expect(said).toContain("Gastado en este chat5");
});

it("with no credits left it says so, loses nothing, and looks again when they come back", async () => {
  turn = (tell) => { balance = 0; tell(end("failed", "spent")); };
  await mount();
  await send("arregla la portada");
  expect(host.textContent).toContain("arregla la portada");
  expect(note()).toContain("No te quedan créditos de OpenLen. Lo hecho en la carpeta se queda.");
  await write("y el pie");
  await click(button("Ver planes"));
  expect(opened).toEqual(["/es/pricing"]);
  balance = 5000;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await settle();
  expect(note()).toBeUndefined();
  expect(box().value).toBe("y el pie");
});

it("asks in the reader's words, and answers with its own names", async () => {
  turn = (tell) => tell({ kind: "permission", id: "p1", title: "Go ahead with this plan?", detail: null, options: [{ id: "plan_edits", label: "Yes, and allow edits in the folder" }, { id: "plan_ask", label: "x" }, { id: "plan_no", label: "y" }] });
  await mount();
  await send();
  expect(host.textContent).toContain("¿Seguir adelante con este plan?");
  expect(button("Sí, y pregúntame cada cambio")).toBeDefined();
  await click(button("Seguir planificando"));
  expect(asked("decide_permission")[0]!.option).toBe("plan_no");
});

it("its own answers to a question stay as they are", async () => {
  turn = (tell) => tell({ kind: "permission", id: "p1", title: "¿De qué color?", detail: null, options: [{ id: "answer_0", label: "Azul" }, { id: "answer_1", label: "Rojo" }, { id: "other", label: "Something else" }] });
  await mount();
  await send();
  expect(host.textContent).toContain("¿De qué color?");
  expect(["Azul", "Rojo", "Otra cosa"].every((o) => button(o))).toBe(true);
});

it("a chat of another goes on with it, and one of its own with another", async () => {
  says.go_on_chat = () => [];
  says.read_earlier = () => [];
  await mount();
  await send();
  await click(seen(".engine-now")[0]);
  await click(seen('[data-engine="chatgpt"]')[0]);
  await settle();
  expect(native.invoke.mock.calls.find(([c]) => c === "go_on_chat")![1]).toMatchObject({ of: "len", agent: "codex" });
  act(() => root!.unmount());
  localStorage.setItem("len:folder-told", "true");
  native.invoke.mockClear();
  await mount("es", "chatgpt");
  await send();
  await click(seen(".engine-now")[0]);
  await click(seen('[data-engine="lenLocal"]')[0]);
  await settle();
  expect(asked("go_on_chat")[0]).toMatchObject({ of: "codex" });
});

it("speaks of nobody else, nor of the plan of another", async () => {
  for (const language of ["es", "en"]) {
    const { own, messages } = aboutLen(await loadText(language));
    const { ends, modes, disclaimer, subtitle, placeholder, asks, plus, signIn, folderLen, notices, later, commands } = own;
    const { notInstalled: _a, unknownAccount: _b, paidApart: _c, noSandbox: _d, notApart: _e, mayTrain: _f, noneLeft: _g, usualGone: _h, ...said } = ends;
    const { trust, ...rest } = plus;
    const { title, start } = signIn;
    const { deleteConfirm, busy } = (messages.panelsChat as { chats: Record<string, string> }).chats;
    expect(trust).toContain("CLAUDE.md");
    expect(JSON.stringify({ said, modes: [modes.default, modes.acceptEdits, modes.plan], disclaimer, subtitle, placeholder, asks, rest, title, start, folderLen, notices, later, commands, deleteConfirm, busy })).not.toMatch(/Claude|Codex|plan de Claude/);
  }
});
