import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBoard } from "./board";
import { createClaudeHistory } from "./claude-runtime";
import { byFolder } from "./grouping";
import { Sidebar, type AllChats } from "./sidebar";
import { loadText } from "./text";
import { createUnsent } from "./unsent";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("./engine", () => ({ BackToChats: () => null, ToLen: () => null }));
vi.mock("next-intl", () => ({ useLocale: () => "es", useTranslations: () => (key: string) => key }));

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
const close = () => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(() => { close(); localStorage.clear(); vi.unstubAllGlobals(); });

const now = Date.now();
const chat = (id: string, ago: number, folder?: string, more: object = {}) => ({ id, title: `Chat ${id}`, lastActiveAt: new Date(now - ago * 60_000).toISOString(), working: false, ...(folder ? { folder } : {}), ...more });
const SHOP = "C:\\work\\shop";

async function mount(current: string | null = null) {
  const board = createBoard({});
  board.heard("claude", [chat("a", 1, SHOP), chat("b", 5), chat("c", 6, "C:\\work\\site", { working: true })]);
  board.heard("gemini", [chat("d", 3, "c:/work/shop/"), chat("e", 2, "C:\\work\\site", { parentId: "a" })]);
  const all: AllChats = { board, owners: {}, open: vi.fn(), fresh() {}, rename: async () => {}, remove: async () => "ok", place: { top: 0, focus: false } };
  const { own } = await loadText("es");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const its = { all, words: own.window, sessions: null, current, onOpen() {}, onCreate() {}, onRename: async () => {}, onDelete: async () => "ok" as const, onHide() {}, relativeTime: () => "" };
  await act(async () => root!.render(<><Sidebar {...its} /><Sidebar {...its} /></>));
}
const sides = () => [...host.querySelectorAll("nav")];
const list = (side = sides()[0]!) => [...side.querySelectorAll<HTMLElement>("li")].map((l) => l.dataset.chatSessionRow ?? (l.dataset.chatGroup === undefined ? "day" : l.textContent));
const group = (name: string) => [...sides()[0]!.querySelectorAll<HTMLElement>("[data-chat-group] button")].find((b) => b.textContent === name)!;
const click = (e: Element) => act(async () => (e as HTMLElement).click());

it("everybody's chats are under their folder, the last used first, and a child with the one that opened it", async () => {
  await mount();
  expect(list()).toEqual(["shop", "a", "e", "d", "Sin carpeta", "b", "site", "c"]);
  expect(group("shop").title).toBe(SHOP);
});

it("a folder folds in every view and stays so; folded, it says that something works in it", async () => {
  await mount("c");
  await click(group("site"));
  expect(group("site").getAttribute("aria-expanded")).toBe("false");
  expect(group("site").querySelector("[data-chat-working]")).not.toBeNull();
  for (const side of sides()) expect(list(side)).toEqual(["shop", "a", "e", "d", "Sin carpeta", "b", "site"]);
  close();
  await mount();
  expect(list()).not.toContain("c");
  // Looking for one finds it all the same.
  await click([...sides()[0]!.querySelectorAll(".side-row")].at(-1)!);
  const input = sides()[0]!.querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "chat c"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(list()).toEqual(["site", "c"]);
});

it("by day, as it was, when the person wants it, and it is remembered", async () => {
  await mount();
  await click(sides()[0]!.querySelector("[data-chats-by]")!);
  expect(list()[0]).toBe("day");
  close();
  await mount();
  expect(list()[0]).toBe("day");
  expect(sides()[0]!.querySelector("[data-chats-by]")!.getAttribute("aria-label")).toBe("Agrupar por carpeta");
});

it("what was kept may be anything", async () => {
  localStorage.setItem("len:chats-by", '{"by":7,"closed":"x"}');
  await mount();
  expect(list()[0]).toBe("shop");
});

it("two of the same name say what they are in; elsewhere than Windows, case tells them apart", () => {
  const none = { isClosed: () => false, toggle() {} };
  const at = (...folders: string[]) => { const all = folders.map((f, i) => chat(String(i), i, f)); const { of } = byFolder(all, "-", none); return all.map(of); };
  expect(at("C:\\ana\\web", "C:\\sol\\web", "C:\\sol\\shop").map((g) => g.name)).toEqual(["web · ana", "web · sol", "shop"]);
  const [one, two] = at("/home/Web", "/home/web");
  expect(one!.key).not.toBe(two!.key);
});

it("the folder comes from Rust, and one that hasn't gone out has its own", async () => {
  const call = (async () => [{ id: "a", title: "A", active: 1, folder: SHOP }, { id: "b", title: "B", active: 1, folder: null }]) as never;
  const words = (await loadText("es")).own.ends;
  const kept = await createClaudeHistory(words, "", undefined, undefined, undefined, call).list();
  expect(kept.map((c) => c.folder)).toEqual([SHOP, undefined]);
  const unsent = createUnsent(() => {});
  unsent.add("n", "Hello", SHOP);
  expect(unsent.with(kept)[0]).toMatchObject({ id: "n", folder: SHOP });
});
