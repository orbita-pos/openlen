import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalEvent, LocalFile, LocalFiles, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { LocalAgent } from "./claude";
import { DesktopApp } from "./App";
import { createFolders, type Where } from "./folders";
import { createModels } from "./models";
import { aboutGemini, loadText } from "./text";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

const photo: LocalFile = { url: "data:image/png;base64,AA#7", name: "shop.png", size: 9, image: true };
/** The agent's turns: each waits for what the test makes it say. */
let turns: { text: string; files: readonly string[]; say: (event: LocalEvent) => Promise<void> }[];
const add = vi.fn<(text: string, files: readonly string[]) => Promise<boolean>>();
let where: Where;
let root: Root;
let host: HTMLElement;

const start: LocalRuntime["start"] = (_key, text, files = []) => {
  const queue: LocalEvent[] = [];
  let wake = () => {};
  turns.push({ text, files, say: (event) => act(async () => { queue.push(event); wake(); await new Promise((r) => setTimeout(r, 0)); }) });
  return {
    events: (async function* () {
      for (;;) {
        const event = queue.shift();
        if (event) yield event;
        if (event?.kind === "end") return;
        if (!event) await new Promise<void>((r) => { wake = r; });
      }
    })(),
    cancel: async () => { queue.push({ kind: "end", reason: "cancelled" }); wake(); },
    add,
    decide: async () => {},
  };
};

async function open(kind: LocalRuntime["kind"] = "claude") {
  const text = await loadText("en");
  const folders = createFolders("trust");
  const files: LocalFiles = { pick: async () => [photo], paste: async () => photo, onDrag: () => () => {} };
  const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const, onOpen: folders.open };
  const models = createModels(async () => ({ models: [], model: null, effort: null }));
  const agent: LocalAgent = { runtime: { kind, start }, history, models, folders, files };
  await act(async () => root.render(<DesktopApp agent={agent} text={kind === "gemini" ? aboutGemini(text) : text} />));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("len:theme", "none");
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  turns = [];
  add.mockReset().mockResolvedValue(true);
  where = { folder: "C:\\work\\shop", own: false, branch: "feat/menu", more: [], begun: false };
  invoke.mockReset().mockImplementation(async () => where);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

const box = () => host.querySelector("textarea")!;
const type = (words: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
  box().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
const send = async (words: string) => { await type(words); await enter(); };
const button = (name: string) => host.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
const click = (el: Element) => act(async () => (el as HTMLElement).click());
const waiting = () => host.querySelector("[data-waiting]");
const end = (reason: "ok" | "failed" = "ok") => turns.at(-1)!.say(reason === "ok" ? { kind: "end", reason } : { kind: "end", reason, message: "broke" });
const attach = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", ctrlKey: true, cancelable: true })));

it("corrects it while it works, in the same turn and with its files", async () => {
  await open();
  await send("paint the door");
  await turns[0]!.say({ kind: "delta", text: "Red it is" });
  await click(host.querySelector(".nc-tools [aria-haspopup=menu]")!);
  await click([...host.querySelectorAll('[role^="menuitem"]')].find((b) => b.textContent!.startsWith("Add files"))!);
  await type("blue, like this");
  await click(button("Steer")!);
  expect(add.mock.calls).toEqual([["blue, like this", [photo.url]]]);
  expect(turns).toHaveLength(1);
  expect(box().value).toBe("");
  expect(host.textContent).toContain("blue, like this");
  expect(host.querySelectorAll(`img[src="${photo.url}"]`)).toHaveLength(1);
  expect(waiting()).toBeNull();
  await end();
  await send("thanks");
  expect(turns[1]).toMatchObject({ text: "thanks", files: [] });
});

it("keeps what it can't take in for when it finishes, and what is being written stays", async () => {
  add.mockResolvedValue(false);
  await open();
  await send("paint the door");
  await attach();
  await send("then the window");
  await send("and the roof");
  expect(waiting()!.textContent).toContain("It will be sent when Claude finishes");
  expect(waiting()!.textContent).toContain("then the window");
  await type("not yet");
  await end();
  expect(turns.map((t) => t.text)).toEqual(["paint the door", "then the window\n\nand the roof"]);
  expect(turns[1]!.files).toEqual([photo.url]);
  expect(waiting()).toBeNull();
  expect(box().value).toBe("not yet");
});

it.each(["stopped", "failed"])("sends nothing after a turn that was %s: it is back in the box", async (how) => {
  add.mockResolvedValue(false);
  await open();
  await send("paint the door");
  await send("then the window");
  await type("wait");
  if (how === "failed") await end("failed");
  else {
    await type("");
    await click(button("Stop")!);
  }
  expect(turns).toHaveLength(1);
  expect(waiting()).toBeNull();
  expect(box().value).toBe(how === "failed" ? "then the window\n\nwait" : "then the window");
});

it("gives back what waits", async () => {
  add.mockResolvedValue(false);
  await open();
  await send("paint the door");
  await send("then the window");
  await click([...waiting()!.querySelectorAll("button")].at(-1)!);
  expect(waiting()).toBeNull();
  expect(box().value).toBe("then the window");
  await end();
  expect(turns).toHaveLength(1);
});

it("loses nothing when the agent doesn't answer, and never adds it twice", async () => {
  let fail = (_: unknown) => {};
  add.mockImplementation(() => new Promise((_, no) => { fail = no; }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await open();
  await send("paint the door");
  await send("blue");
  await enter();
  expect(add).toHaveBeenCalledTimes(1);
  await act(async () => fail("notAdded"));
  expect(box().value).toBe("blue");
  expect(waiting()).toBeNull();
});

it("says beforehand that Gemini can't be corrected", async () => {
  add.mockResolvedValue(false);
  await open("gemini");
  await send("paint the door");
  expect(box().placeholder).toBe("Write what comes next: it goes when Gemini finishes…");
  await type("then the window");
  expect(button("Steer")).toBeNull();
  await click(button("Send after")!);
  expect(waiting()!.textContent).toContain("when Gemini finishes");
});

it("shows its list of things to do as it goes", async () => {
  await open();
  await send("paint the house");
  await turns[0]!.say({ kind: "tasks", tasks: [{ content: "Door", status: "in_progress" }, { content: "Roof", status: "pending" }] });
  const list = () => [...host.querySelectorAll('[data-testid="todo-list"] li')].map((li) => `${li.getAttribute("data-state")} ${li.textContent}`);
  expect(list()).toEqual(["active Door", "pending Roof"]);
  await turns[0]!.say({ kind: "tool", id: "1", label: "Edit", state: "done" });
  await turns[0]!.say({ kind: "tasks", tasks: [{ content: "Door", status: "completed" }, { content: "Roof", status: "completed" }] });
  expect(list()).toEqual(["done Door", "done Roof"]);
  await turns[0]!.say({ kind: "tasks", tasks: [] });
  expect(list()).toEqual([]);
});

it("shows the branch beside the folder, and looks again when the window is back", async () => {
  await open();
  const branch = () => host.querySelector("[data-branch]")?.textContent;
  expect(branch()).toBe("feat/menu");
  where = { ...where, branch: "master" };
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(branch()).toBe("master");
  where = { ...where, branch: null };
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(branch()).toBeUndefined();
});
