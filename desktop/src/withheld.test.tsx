import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { WITHHELD } from "./board";
import { createClaude } from "./claude";
import { aboutChatGPT, aboutOpenCode, loadText } from "./text";
import rust from "../src-tauri/src/opencode.rs?raw";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { agent?: string; id?: string };
let threads: Record<string, unknown[]>;
let root: Root | null = null;
let host: HTMLElement;
const chat = (id: string, title: string, minutes: number) => ({ id, title, active: Date.now() - minutes * 60_000, working: false });

const said = (text: string) => ({ id: `t-${text}`, text, answer: `re: ${text}`, tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  threads = { claude: [chat("c1", "The shop", 5)], opencode: [chat("o1", "Backups", 1)] };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args?: Args) => {
    const of = args?.agent ?? "claude";
    if (of === "opencode" && ["list_threads", "read_models", "start_run"].includes(command)) throw "notOffered";
    if (command === "list_threads" || command === "list_kept_threads") return threads[of] ?? [];
    if (command === "list_accounts") return [];
    if (command === "read_thread") return [said("Backups")];
    if (command === "delete_thread") { threads[of] = []; return null; }
    if (command === "read_models") return { models: [], model: null, effort: null };
    return undefined;
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const still = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function mount() {
  const text = await loadText("es");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} opencode={createClaude(aboutOpenCode(text), undefined, "opencode")} withheld={WITHHELD} text={text} />));
  await still();
}
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const click = async (e: Element | null | undefined) => { await act(async () => (e as HTMLElement).click()); await still(); };
const who = () => seen(".engine-now .who-name")[0]?.textContent;
const offered = () => seen("[data-engine]").map((e) => e.dataset.engine);
const row = (id: string) => seen(`[data-chat-session-row="${id}"]`)[0]!;
/** The first time an agent is opened it takes a little more. */
const isWith = async (name: string) => { for (let i = 0; i < 25 && who() !== name; i++) await still(); expect(who()).toBe(name); };
async function openOld() {
  await click(row("o1").querySelector("[data-chat-open]"));
  await isWith("OpenCode");
  await still();
}

it("says in the window what Rust does", () => {
  expect(WITHHELD.includes("opencode")).toBe(rust.includes("pub const OFFERED: bool = false;"));
});

it("isn't offered, not even to who had it last", async () => {
  localStorage.setItem("len:engine", "opencode");
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "opencode", id: "o1" }));
  await mount();
  expect(who()).toBe("Claude");
  await click(seen(".engine-now")[0]);
  expect(offered()).toEqual(["claude", "chatgpt"]);
  expect(host.textContent).not.toMatch(/gratis/i);
});

it("lets its chats be read, says how it is, and offers the others", async () => {
  await mount();
  await openOld();
  expect(host.textContent).toContain("re: Backups");
  expect(seen("[data-rewind]")).toEqual([]);
  expect(seen("[data-note]")[0]!.textContent).toContain("Por ahora OpenCode no se ofrece en Len Desktop");
  expect(seen("[data-connect]")).toEqual([]);
  expect(host.textContent).not.toMatch(/modelos gratis/i);
  await click(seen(".engine-now")[0]);
  expect(offered()).toEqual(["claude", "chatgpt"]);
});

it("begins a new chat with one that answers", async () => {
  await mount();
  await openOld();
  await click(seen("[data-chat-new]")[0]);
  await isWith("Claude");
});

it("doesn't leave the person in it once its last chat is deleted", async () => {
  threads.claude = [];
  await mount();
  await openOld();
  for (const what of ["more", "delete", "delete-confirm"]) await click(row("o1").querySelector(`[data-chat-${what}]`));
  await isWith("Claude");
});
