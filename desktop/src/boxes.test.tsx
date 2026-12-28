import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import type { Left } from "./boxes";
import { createClaude } from "./claude";
import { LocalView } from "./local-view";
import { loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { id: string; text: string; files: string[]; more: Left["more"]; key: { threadId: string }; updates: { onmessage(u: unknown): void } };
const NOTES = { id: "7", name: "notes.txt", size: 3, image: null };
const SHOT = { id: "8", name: "shot.png", size: 3, image: "data:image/png;base64,AA" };
/** What Rust has on the disk. */
let kept: Map<string, Left>;
let threads: { id: string; title: string; active: number; home: null }[];
let begun: Set<string>;
let says: Record<string, (args: Args) => unknown>;
let end: () => Promise<void>;
let root: Root | null = null;
let host: HTMLElement;
let agent: ReturnType<typeof createClaude>;
const saidIn = (id: string) => (threads.some((t) => t.id === id) ? [{ id: `t-${id}`, text: `asked ${id}`, answer: "done", tools: [], changes: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }] : null);
const calls = (name: string) => native.invoke.mock.calls.filter(([c]) => c === name).map(([, a]) => a as Args);
const left = (id: string, more: Partial<Left> = {}): Left => ({ id, text: "", files: [], more: null, active: 5, begun: false, review: null, home: null, folder: null, ...more });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  kept = new Map();
  threads = [{ id: "c1", title: "Menu", active: 20, home: null }, { id: "c2", title: "Script", active: 10, home: null }];
  begun = new Set(["c1", "c2"]);
  says = {
    read_account_limits: () => ({ plan: null, limits: [] }),
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: () => threads,
    list_kept_threads: () => threads,
    read_thread: ({ id }) => { const said = saidIn(id); if (!said) throw "stale"; return said; },
    read_earlier: () => [],
    read_folders: ({ id }) => ({ folder: "C:\\len", own: true, more: [], begun: begun.has(id) }),
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    pick_files: () => [NOTES, SHOT],
    read_boxes: () => [...kept.values()],
    keep_box: ({ id, text, files, more }) => {
      if (!text.trim() && files.length === 0 && more === null) kept.delete(id);
      else kept.set(id, left(id, { text, files: [NOTES, SHOT].filter((f) => files.includes(f.id)), more, begun: begun.has(id) }));
    },
    start_run: ({ key, text, updates }) => {
      threads = [{ id: key.threadId, title: text, active: 30, home: null }, ...threads.filter((t) => t.id !== key.threadId)];
      begun.add(key.threadId);
      updates.onmessage({ key, seq: 0, event: { kind: "delta", text: "on it" } });
      end = () => act(async () => updates.onmessage({ key, seq: 1, event: { kind: "end", reason: "ok", code: null, detail: null } }));
    },
    delete_thread: ({ id }) => { threads = threads.filter((t) => t.id !== id); },
  };
  native.invoke.mockReset().mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
const close = () => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(() => { close(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

/** The app opens, with nothing in memory of the last time. */
async function open() {
  close();
  const text = await loadText("en");
  agent = createClaude(text);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={agent} text={text} />));
  await act(async () => {});
}
const settle = () => act(async () => void (await agent.settle!()));
const shown = () => [...host.querySelectorAll<HTMLElement>(".h-full")].find((e) => e.querySelector("textarea") && !e.closest("[hidden]"))!;
const box = () => shown().querySelector("textarea")!;
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-chat-session-row]")];
const row = (title: string) => rows().find((r) => r.textContent!.includes(title))!;
const click = (e: Element) => act(async () => (e as HTMLElement).click());
async function write(words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

it("what was written in a chat is in its box the next time, and isn't sent", async () => {
  await open();
  await write("and the footer?");
  await settle();
  expect(kept.get("c1")).toMatchObject({ text: "and the footer?", begun: true });
  await open();
  expect(box().value).toBe("and the footer?");
  expect(shown().textContent).toContain("asked c1");
  await settle();
  expect(kept.get("c1")!.text).toBe("and the footer?");
  expect(calls("start_run")).toHaveLength(0);
});

it("one that isn't the one on screen has it when it is opened, and not before", async () => {
  kept.set("c2", left("c2", { text: "later", begun: true, files: [NOTES, SHOT] }));
  await open();
  expect(box().value).toBe("");
  await settle();
  expect(kept.has("c2")).toBe(true);
  await click(row("Script").querySelector("button")!);
  expect(box().value).toBe("later");
  expect(shown().textContent).toContain("notes.txt");
  expect(shown().querySelector('img[src^="data:image/png"]')).not.toBeNull();
  // Leaving it again keeps it.
  await click(row("Menu").querySelector("button")!);
  await settle();
  expect(kept.get("c2")).toMatchObject({ text: "later" });
  expect(kept.get("c2")!.files.map((f) => f.id)).toEqual(["7", "8"]);
});

it("a new chat that wasn't sent is in the list and opens as it was left", async () => {
  await open();
  await act(async () => void (await agent.history!.list()));
  kept.set("n", left("n", { text: "Make me a shop\nwith a cart" }));
  localStorage.setItem("len:last-chat", JSON.stringify({ engine: "claude", id: "n" }));
  await open();
  expect(row("Make me a shop")).toBeDefined();
  expect(box().value).toBe("Make me a shop\nwith a cart");
  // Emptied, nobody is taken anywhere else.
  await write("");
  await settle();
  expect(kept.size).toBe(0);
  await act(async () => void (await agent.history!.list()));
  expect(box().value).toBe("");
  await write("A shop");
  await enter();
  await settle();
  expect(calls("start_run").at(-1)).toMatchObject({ key: { threadId: "n" }, text: "A shop" });
  expect(kept.size).toBe(0);
  await end();
  expect(rows().filter((r) => r.textContent!.includes("A shop"))).toHaveLength(1);
});

it("what waited for the turn to end comes back before what was being written", async () => {
  await open();
  await write("first");
  await enter();
  await write("second");
  await enter();
  await write("third");
  await settle();
  expect(kept.get("c1")!.text).toBe("second\n\nthird");
});

it("an older one that takes long doesn't bring back what was sent", async () => {
  await open();
  const keep = says.keep_box!;
  let go = () => {};
  says.keep_box = (a) => (a.text ? new Promise<void>((done) => { go = () => { keep(a); done(); }; }) : keep(a));
  await write("hello");
  const all = agent.settle!();
  await act(async () => {});
  await enter();
  await act(async () => { go(); await all; });
  await settle();
  expect(kept.size).toBe(0);
});

it("what goes to the box of a chat that wasn't opened goes after what it had", async () => {
  kept.set("c2", left("c2", { text: "later", begun: true, files: [NOTES] }));
  const text = await loadText("en");
  agent = createClaude(text);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const go = { n: 1, to: { open: "c2", add: "and this" } };
  await act(async () => root!.render(<LocalView agent={agent} text={text} shown theme={null as never} frame={{} as never} tools={null} go={go} />));
  await act(async () => {});
  expect(box().value).toBe("later\n\nand this");
  expect(shown().textContent).toContain("notes.txt");
  await settle();
  expect(kept.get("c2")!.text).toBe("later\n\nand this");
});

it("what the app wrote in a box isn't kept until the person changes it", async () => {
  says.review_chat = () => ({ id: "7", name: "changes.md", size: 3, image: null });
  await open();
  const words = (await loadText("en")).own.review.draft;
  const { id, draft, files } = await agent.review!("codex", "g1", "Review", words);
  agent.history!.keepBox!(id, { draft, files, images: [] });
  await settle();
  expect(kept.size).toBe(0);
  agent.history!.keepBox!(id, { draft: `${draft} And the colours.`, files, images: [] });
  await settle();
  expect(kept.get(id)!.text).toContain("colours");
});

it("deleting one that wasn't sent forgets it", async () => {
  kept.set("n", left("n", { text: "Make me a shop" }));
  await open();
  expect(await agent.history!.remove("n")).toBe("ok");
  await settle();
  expect(kept.size).toBe(0);
  expect(calls("delete_thread")).toHaveLength(0);
});

it("a review and where a chat goes on from are again what they were", async () => {
  kept.set("r", left("r", { text: "Look at the menu", files: [{ ...NOTES, name: "changes.md" }], review: { of: "codex", id: "g1", title: "Review of Menu" } }));
  kept.set("g", left("g", { text: "go on", more: { source: { of: "gemini", id: "m1", draft: "go on" }, notes: [], place: { folder: "C:\\w", copy: true } }, home: ["a1"] }));
  await open();
  await act(async () => {});
  expect(agent.reviews!.waits("r")).toBe(true);
  expect(row("Review of Menu")).toBeDefined();
  expect(agent.earlier!.of("g")).toMatchObject({ of: "gemini", id: "m1" });
  expect(agent.accounts!.of("g")).toBe("a1");
});

it("says when it couldn't be kept, and tries again", async () => {
  await open();
  const keep = says.keep_box!;
  says.keep_box = () => { throw "notKept"; };
  await write("hello");
  let could = true;
  await act(async () => { could = await agent.settle!(); });
  expect(could).toBe(false);
  says.keep_box = keep;
  await act(async () => { could = await agent.settle!(); });
  expect(could).toBe(true);
  expect(kept.get("c1")!.text).toBe("hello");
});

it("keeps the notes on the lines that changed", async () => {
  await open();
  const note = { path: "a.ts", line: 3, sign: "+", code: "x", says: "why?" } as const;
  await act(async () => agent.notes!.write("c1", note));
  await settle();
  expect(kept.get("c1")).toMatchObject({ text: "", more: { notes: [note] } });
  await open();
  expect(agent.notes!.of("c1")).toEqual([note]);
});
