import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { createShelf, type Old } from "./shelf";
import { aboutChatGPT, loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { agent?: string; id?: string; seen?: string; lose?: boolean };
let there: Old[];
let refuses: Record<string, string>;
let chats: { id: string; title: string; active: number; home: null }[];
let root: Root | null = null;
let host: HTMLElement;
const old = (name: string, more: Partial<Old> = {}): Old => ({
  id: `${name}-1`, name, of: "C:\\work\\shop", folder: `C:\\work\\shop\\.len\\worktrees\\${name}`, branch: `len/${name}`, chats: [], active: Date.now() - 41 * 86_400_000 - 1000,
  size: 1_200_000_000, whole: true, stays: null, unsaved: false, changes: [], changed: 0, ignored: [], all: 0, commits: 0, seen: `seen-${name}`, ...more,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  refuses = {};
  chats = [{ id: "menu", title: "Fix the menu", active: Date.now(), home: null }];
  there = [
    old("quiet-river", { ignored: ["node_modules/", ".env"], all: 5, commits: 2 }),
    old("brave-otter", { chats: [{ of: "codex", id: "menu" }, { of: "codex", id: "b" }], whole: false }),
    old("warm-lark", { unsaved: true, changes: ["a.txt", "b.txt"], changed: 2 }),
    old("calm-pine", { stays: "working", chats: [{ of: "claude", id: "gone" }], ignored: ["x"], all: 1 }),
  ];
  const says: Record<string, (args: Args) => unknown> = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: (a) => (a.agent === "codex" ? chats : []),
    list_kept_threads: (a) => (a.agent === "codex" ? chats : []),
    read_thread: () => [],
    read_folders: () => ({ folder: "C:\\work", own: false, more: [], begun: true }),
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    any_copies: () => there.length > 0,
    list_copies: () => there,
    clear_copy: (a) => {
      if (refuses[a.id!]) throw refuses[a.id!];
      there = there.filter((o) => o.id !== a.id);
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
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} chatgpt={createClaude(aboutChatGPT(text), undefined, "codex")} text={text} shelf={createShelf()} />));
  await settle();
}
const button = () => [...host.querySelectorAll<HTMLElement>("[data-copies]")].find((e) => !e.closest("[hidden]"));
const click = async (e: Element | undefined | null) => { await act(async () => (e as HTMLElement).click()); await settle(); };
const cleared = () => native.invoke.mock.calls.filter(([c]) => c === "clear_copy").map(([, a]) => a as Args);
const card = () => host.querySelector<HTMLElement>(".bring-card");
const row = (name: string) => card()!.querySelector<HTMLElement>(`[data-copy="${name}"]`);
const tick = (name: string) => row(name)!.querySelector<HTMLInputElement>("input")!;
const go = () => card()!.querySelector<HTMLButtonElement>("[data-clear]")!;

it("there is no button without copies", async () => {
  there = [];
  await mount();
  expect(button()).toBeUndefined();
});

it("they are reached also when no chat is left", async () => {
  chats = [];
  await mount();
  expect(button()!.textContent).toContain("Copies of folders");
});

it("says of each what it holds, and none is chosen", async () => {
  await mount();
  await click(button());
  expect(card()!.querySelectorAll("input:checked")).toHaveLength(0);
  expect(go().disabled).toBe(true);
  const quiet = row("quiet-river")!.textContent!;
  for (const said of ["shop", "no chat", "41 days ago", "1.2 GB", "node_modules/, .env and 3 more", "2 commits are only in its branch, len/quiet-river"]) expect(quiet).toContain(said);
  const brave = row("brave-otter")!.textContent!;
  expect(brave).toContain("«Fix the menu» and 1 more");
  expect(brave).toContain("over 1.2 GB");
  const calm = row("calm-pine")!.textContent!;
  expect(calm).toContain("A chat is working in it now.");
  expect(calm).toContain("a chat that isn't in the list");
  // What would go with one that doesn't go.
  expect(calm).not.toContain("It would go too");
  expect([tick("calm-pine").disabled, tick("warm-lark").disabled, tick("quiet-river").disabled]).toEqual([true, true, false]);
  expect(cleared()).toEqual([]);
});

it("deletes the ones that are ticked, as they were shown", async () => {
  await mount();
  await click(button());
  await click(tick("quiet-river"));
  await click(tick("brave-otter"));
  expect(go().textContent).toBe("Delete 2 copies");
  await click(go());
  expect(cleared()).toEqual([{ id: "quiet-river-1", seen: "seen-quiet-river", lose: false }, { id: "brave-otter-1", seen: "seen-brave-otter", lose: false }]);
  expect(row("quiet-river")).toBeNull();
  expect(card()!.textContent).toContain("2 copies deleted.");
  expect(row("warm-lark")).not.toBeNull();
});

it("one with changes goes by itself, and asked twice", async () => {
  await mount("es");
  await click(button());
  expect(row("warm-lark")!.textContent).toContain("se perdería: a.txt, b.txt");
  await click(row("warm-lark")!.querySelector("[data-ask]"));
  expect(cleared()).toEqual([]);
  expect(row("warm-lark")!.textContent).toContain("no se podrán recuperar");
  await click(row("warm-lark")!.querySelector("button"));
  expect(row("warm-lark")!.querySelector("[data-lose]")).toBeNull();
  await click(row("warm-lark")!.querySelector("[data-ask]"));
  await click(row("warm-lark")!.querySelector("[data-lose]"));
  expect(cleared()).toEqual([{ id: "warm-lark-1", seen: "seen-warm-lark", lose: true }]);
  expect(card()!.textContent).toContain("1 copia borrada.");
});

it("one that couldn't go says why and stays, and nothing is left ticked", async () => {
  refuses = { "quiet-river-1": "moved", "brave-otter-1": "who knows" };
  await mount();
  await click(button());
  await click(tick("quiet-river"));
  await click(tick("brave-otter"));
  await click(go());
  const said = [...card()!.querySelectorAll('[role="alert"]')].map((e) => e.textContent);
  expect(said).toEqual(["quiet-river wasn't deleted: it has changed since it was shown. This is how it is now.", "brave-otter couldn't be deleted. Try again."]);
  expect(card()!.querySelectorAll("input:checked")).toHaveLength(0);
});

it("the button goes with the last one", async () => {
  there = [old("quiet-river")];
  await mount();
  await click(button());
  await click(tick("quiet-river"));
  await click(go());
  expect(card()!.textContent).toContain("There are no copies left.");
  await act(async () => { card()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect(card()).toBeNull();
  expect(button()).toBeUndefined();
});
