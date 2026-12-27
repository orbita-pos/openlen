import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import type { OutsideChat } from "./outside";
import { aboutChatGPT, aboutGemini, aboutLen, aboutOpenCode, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { agent?: string; id?: string; session?: string };
const of = ({ agent = "claude" }: Args = {}) => agent;
let kept: Record<string, { id: string; title: string; active: number; home: null }[]>;
let out: Record<string, OutsideChat[] | string>;
let missing: Set<string>;
let says: Record<string, (args: Args) => unknown>;
let root: Root | null = null;
let host: HTMLElement;
const NOW = Date.now();
const other = (session: string, title: string, ago: number, more: Partial<OutsideChat> = {}): OutsideChat => ({ session, title, folder: `C:\\work\\${session}`, updated: NOW - ago * 86_400_000, gone: false, brought: false, ...more });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  kept = {};
  missing = new Set();
  out = { claude: [other("menu", "Fix the menu", 1), other("old", "", 9, { gone: true }), other("site", "The site", 4, { brought: true })], codex: [other("video", "Vídeo ideas", 2)] };
  const list = (a: Args) => { if (missing.has(of(a))) throw "notInstalled"; return kept[of(a)] ?? []; };
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: list,
    list_kept_threads: (a) => kept[of(a)] ?? [],
    read_thread: (a) => [{ id: "t", text: `asked in ${a.id}`, answer: "done", tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }],
    read_folders: (a) => ({ folder: "C:\\work", own: false, more: [], begun: (kept[of(a)] ?? []).some((t) => t.id === a.id) }),
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    list_outside: (a) => { const its = out[of(a)]; if (!Array.isArray(its)) throw its; return its; },
    bring_chat: (a) => {
      const its = (out[of(a)] as OutsideChat[]).find((o) => o.session === a.session)!;
      kept[of(a)] = [{ id: a.id!, title: its.title, active: its.updated, home: null }, ...(kept[of(a)] ?? [])];
    },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount(locale = "en") {
  const text = await loadText(locale);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} gemini={createClaude(aboutGemini(text), undefined, "gemini")} text={text} />));
  await settle();
}
const seen = <T extends HTMLElement>(what: string) => [...host.querySelectorAll<T>(what)].filter((e) => !e.closest("[hidden]"));
const click = async (e: Element | undefined | null) => { await act(async () => (e as HTMLElement).click()); await settle(); };
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args as Args);
const panel = () => host.querySelector<HTMLElement>(".bring-card");
const openPanel = () => click(seen("[data-chats-bring]")[0]);
const box = (session: string) => host.querySelector<HTMLInputElement>(`[data-outside="${session}"] input`)!;
const go = () => host.querySelector<HTMLButtonElement>("[data-bring]")!;

it("shows those of the terminal, the latest first and none chosen", async () => {
  await mount();
  await openPanel();
  const rows = [...panel()!.querySelectorAll("[data-outside]")];
  expect(rows.map((r) => r.getAttribute("data-outside"))).toEqual(["menu", "video", "site", "old"]);
  expect(rows.some((r) => r.querySelector("input")!.checked)).toBe(false);
  expect(go().disabled).toBe(true);
  // One without its folder couldn't work.
  expect(box("old").disabled).toBe(true);
  expect(rows[3]!.textContent).toContain("Untitled");
  expect(rows[2]!.textContent).toContain("already here");
  // Only of those that can.
  expect(asked("list_outside").map(of)).toEqual(["claude", "codex"]);
  expect(asked("bring_chat")).toEqual([]);
});

it("brings the chosen ones and shows the first, without sending anything", async () => {
  await mount();
  await openPanel();
  await click(box("video"));
  await click(box("menu"));
  expect(go().textContent).toBe("Bring 2 chats");
  await click(go());
  await settle();
  expect(asked("bring_chat").map((a) => [of(a), a.session])).toEqual([["claude", "menu"], ["codex", "video"]]);
  expect(panel()).toBeNull();
  const [first] = asked("bring_chat");
  expect(host.textContent).toContain(`asked in ${first!.id}`);
  expect(seen("[data-chat-session-row]").map((r) => r.getAttribute("data-chat-session-row")).sort()).toEqual(asked("bring_chat").map((a) => a.id).sort());
  expect(asked("start_run")).toEqual([]);
});

it("one that can't come says why, and stays chosen", async () => {
  const bring = says.bring_chat!;
  says.bring_chat = (a) => { if (a.session === "menu") throw "bringFailed"; return bring(a); };
  await mount();
  await openPanel();
  await click(box("menu"));
  await click(box("video"));
  await click(go());
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("Fix the menu");
  expect([box("menu").checked, box("video").checked]).toEqual([true, false]);
  await act(async () => { panel()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(panel()).toBeNull();
});

it("one that isn't installed is passed over, and one signed out says so", async () => {
  out = { claude: "notInstalled", codex: "signedOut" };
  await mount("es");
  await openPanel();
  const says = panel()!.textContent!;
  expect(says).toContain("ChatGPT no tiene la sesión iniciada");
  expect(says).not.toContain("Claude");
  expect(says).toContain("No hay otros chats");
});

it("installs the agent once it is asked, says from where, and goes on", async () => {
  missing.add("claude");
  let end = (_: string | null) => {};
  says.install_agent = () => new Promise<void>((yes, no) => { end = (code) => (code ? no(code) : yes()); });
  await mount();
  const notice = () => seen('[data-trouble="notInstalled"]')[0];
  expect(notice()!.textContent).toContain("claude.ai");
  expect(asked("install_agent")).toEqual([]);
  await click(host.querySelector("[data-install]"));
  expect(notice()!.textContent).toContain("Installing Claude Code");
  await click(notice()!.querySelector("button"));
  expect(asked("cancel_install")).toHaveLength(1);
  await act(async () => end("cancelled"));
  expect(host.querySelector("[data-install]")!.textContent).toBe("Install Claude Code");
  await click(host.querySelector("[data-install]"));
  await act(async () => end("noSpace"));
  expect(notice()!.textContent).toContain("1 GB");
  expect(notice()!.querySelector("a")!.href).toContain("code.claude.com");
  await click(host.querySelector("[data-install]"));
  missing.delete("claude");
  await act(async () => end(null));
  await settle();
  expect(notice()).toBeUndefined();
});

it("every agent has its own words for both", async () => {
  for (const locale of ["en", "es"]) {
    const text = await loadText(locale);
    for (const about of [aboutChatGPT, aboutGemini, aboutOpenCode, aboutLen]) expect(Object.keys(about(text).own.install.why)).toEqual(Object.keys(text.own.install.why));
    expect(aboutChatGPT(text).own.install.title).toContain("{name}");
  }
});
