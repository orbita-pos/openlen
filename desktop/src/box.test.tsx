import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalFile, LocalFiles, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { DesktopApp } from "./App";
import { createFolders, type Folders, type Where } from "./folders";
import { createModels, type Models } from "./models";
import { loadText } from "./text";
import { createUsage, type Limits, type Usage } from "./usage";
import { resetOf } from "./usage-menu";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

const photo: LocalFile = { url: "data:image/png;base64,AA#7", name: "shop.png", size: 9, image: true };
const sheet: LocalFile = { url: "len-file:#8", name: "prices.xlsx", size: 9, image: false };
const model = (id: string, auto: boolean) => ({ id, name: id, efforts: [], more: false, auto, credits: false });
const start = vi.fn<LocalRuntime["start"]>();
let drag: (now: "over" | "out" | readonly LocalFile[]) => void;
let where: Where;
let root: Root;
let host: HTMLElement;
let models: Models;
let folders: Folders;
let usage: Usage;
const limits = vi.fn<() => Promise<Limits>>();

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("len:theme", "none");
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  where = { folder: "C:\\Docs\\Len Desktop", own: true, more: [], begun: false };
  invoke.mockReset().mockImplementation(async (command: string, args: { folder?: string }) => {
    if (command === "pick_folder") where = where.own ? { ...where, folder: "C:\\work\\shop", own: false } : { ...where, more: ["D:\\photos"] };
    if (command === "leave_folder") where = { ...where, more: where.more.filter((f) => f !== args.folder) };
    return where;
  });
  start.mockReset().mockImplementation(() => ({ events: (async function* () { yield { kind: "end" as const, reason: "ok" as const }; })(), cancel: async () => {}, decide: async () => {} }));
  models = createModels(async () => ({ models: [model("big", true), model("small", false)], model: "big", effort: null }));
  const files: LocalFiles = {
    pick: async () => [photo, sheet],
    paste: async (chat, file) => ({ ...photo, url: `${photo.url}-${chat}`, name: file.name }),
    onDrag: (listener) => { drag = listener; return () => {}; },
  };
  folders = createFolders("trust");
  limits.mockReset().mockResolvedValue({ plan: "pro", limits: [{ minutes: 300, of: null, used: 37.6, resets: null }, { minutes: 10080, of: "Fable", used: 91, resets: null }] });
  usage = createUsage(limits);
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const, onOpen: folders.open };
  await act(async () => root.render(<DesktopApp agent={{ runtime: { kind: "claude", start }, history, models, folders, files, usage }} text={text} />));
  await act(async () => models.refresh());
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

const click = (el: Element) => act(async () => (el as HTMLElement).click());
const item = (words: string) => [...host.querySelectorAll('[role^="menuitem"]')].find((b) => b.textContent!.startsWith(words))!;
const plus = () => click(host.querySelector(".nc-tools [aria-haspopup=menu]")!);
const below = () => host.querySelector<HTMLElement>(".below-box")!;
const box = () => host.querySelector("textarea")!;
async function send(words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
}

it("sends the files chosen from the «+», and shows them with the message", async () => {
  await plus();
  await click(item("Add files"));
  expect(host.textContent).toContain("XLSX");
  await send("use these");
  expect(start.mock.calls[0]!.slice(1)).toEqual(["use these", [photo.url, sheet.url]]);
  const bubble = host.querySelector("[data-user-bubble]")!;
  expect(bubble.querySelector("img")!.getAttribute("src")).toBe(photo.url);
  expect(bubble.textContent).toContain("prices.xlsx");
  // It is on their computer: there is no page to open.
  expect(bubble.querySelector("a")).toBeNull();
  await send("and now nothing");
  expect(start.mock.calls[1]![2]).toEqual([]);
});

it("takes what is dropped on the window and what is chosen with the keyboard", async () => {
  await act(async () => drag("over"));
  expect(host.textContent).toContain("Drop to attach");
  await act(async () => drag([sheet]));
  expect(host.textContent).not.toContain("Drop to attach");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", ctrlKey: true, cancelable: true })));
  await send("x");
  expect(start.mock.calls[0]![2]).toEqual([photo.url, sheet.url, sheet.url]);
});

it("chooses where Claude works, and which folders besides", async () => {
  expect(below().textContent).toContain("Len Desktop");
  await plus();
  await click(item("Add folder"));
  expect(below().textContent).toContain("shop");
  await plus();
  await click(item("Add folder"));
  expect(below().textContent).toContain("photos");
  await click(below().querySelector('[aria-label="Remove photos"]')!);
  expect(below().textContent).not.toContain("photos");
  expect(invoke).toHaveBeenLastCalledWith("leave_folder", expect.objectContaining({ folder: "D:\\photos" }));
});

it("says how much it asks only when it isn't everything, and offers automatic with the models that have it", async () => {
  const mode = () => below().querySelector("[data-mode]")?.textContent;
  expect(mode()).toBeUndefined();
  await plus();
  await click(item("Permission mode"));
  await click(item("Automatic"));
  expect(mode()).toBe("Automatic");
  await act(async () => models.pick(null, { model: "small" }));
  const chat = (invoke.mock.calls.find(([c]) => c === "read_folders")![1] as { id: string }).id;
  await act(async () => models.pick(chat, { model: "small" }));
  expect(mode()).toBeUndefined();
  await plus();
  await click(item("Permission mode"));
  expect(item("Automatic")).toBeUndefined();
  await click(item("Accept edits"));
  expect(mode()).toBe("Accept edits");
  // Only in this chat: a new one asks again.
  expect(models.pickOf(chat)).toEqual({ model: "small", mode: "acceptEdits" });
  expect(models.pickOf("another").mode).toBeUndefined();
});

it("offers with the folder what can be done with it, and another one means another chat once this has begun", async () => {
  const menu = () => click(below().querySelector('[aria-label^="Folder:"]')!);
  const asked = () => invoke.mock.calls.filter(([c]) => c === "pick_folder").map(([, a]) => a as { id: string; instead?: boolean });
  await menu();
  await click(item("Change folder"));
  expect(asked()).toEqual([expect.objectContaining({ instead: true })]);
  expect(below().textContent).toContain("shop");
  await send("hello");
  where = { ...where, begun: true };
  await act(async () => folders.look());
  await menu();
  expect(item("Remove")).toBeUndefined();
  await click(item("Change folder"));
  await act(async () => {});
  expect(asked()).toHaveLength(2);
  expect(asked()[1]!.id).not.toBe(asked()[0]!.id);
});

it("shows how full the chat is and how much of the plan is used, and leaves /compact in the box", async () => {
  const button = () => below().querySelector<HTMLElement>(".usage-btn")!;
  await click(button());
  expect(limits).toHaveBeenCalledTimes(1);
  expect(below().textContent).toContain("after the next answer");
  expect(below().textContent).toContain("Plan limits · Pro");
  expect([...below().querySelectorAll('[role="progressbar"]')].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-valuenow")])).toEqual([["5-hour limit", "38"], ["Weekly limit · Fable", "91"]]);
  await act(async () => usage.set(folders.shown()!, { used: 570, size: 1000 }));
  expect(button().getAttribute("aria-label")).toBe("Usage: 57 %");
  await click([...below().querySelectorAll("button")].find((b) => b.textContent === "Compact the chat")!);
  expect(box().value).toBe("/compact");
  // What was just read still holds.
  await click(button());
  expect(limits).toHaveBeenCalledTimes(1);
});

it("says when a limit begins again: the hour today, and the day any other", () => {
  const now = new Date(2026, 11, 22, 12, 0);
  expect(resetOf(new Date(2026, 11, 22, 15, 50).getTime() / 1000, "en", now)).toMatch(/^3:50/);
  expect(resetOf(new Date(2026, 11, 24, 15, 0).toISOString(), "en", now)).toMatch(/Thu.*3:00/);
  expect(resetOf(new Date(2026, 11, 22, 11, 0).toISOString(), "en", now)).toBeNull();
  expect(resetOf(null, "en", now)).toBeNull();
});
