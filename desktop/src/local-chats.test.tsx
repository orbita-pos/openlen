import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalEvent, LocalHistory, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { StoredChatTurn } from "@/lib/projects/types";
import { DesktopApp } from "./App";
import type { LocalAgent } from "./claude";
import { loadText } from "./text";

const turn = (id: string, userText: string, assistantReasoning: string): StoredChatTurn => ({ id, userText, assistantReasoning, status: "applied", noDocChange: true, appliedAt: 1 });
/** A host that remembers, as Rust does: a chat is there from its first message. */
function memory(...first: [string, StoredChatTurn[]][]) {
  const kept = new Map(first);
  const history = {
    list: vi.fn(async () => [...kept].map(([id, t]) => ({ id, title: t[0]!.userText, lastActiveAt: new Date(1).toISOString() })).reverse()),
    read: vi.fn(async (id: string) => kept.get(id) ?? Promise.reject(new Error("stale"))),
    rename: vi.fn(async () => {}),
    remove: vi.fn(async (id: string) => (kept.delete(id) ? ("ok" as const) : ("error" as const))),
  } satisfies LocalHistory;
  const gates = new Map<string, () => void>();
  const cancel = vi.fn(async () => {});
  const start = vi.fn((key: { threadId: string; runId: string }, text: string) => {
    kept.set(key.threadId, [...(kept.get(key.threadId) ?? []), turn(key.runId, text, `re: ${text}`)]);
    const gate = new Promise<void>((r) => gates.set(text, r));
    return {
      events: (async function* (): AsyncGenerator<LocalEvent> {
        yield { kind: "delta", text: "re: " };
        await gate;
        yield { kind: "delta", text };
        yield { kind: "end", reason: "ok" };
      })(),
      cancel,
      decide: vi.fn(),
    };
  });
  return { history, start, cancel, finish: (text: string) => act(async () => gates.get(text)!()), runtime: { kind: "claude", start } as unknown as LocalRuntime };
}

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
const close = () => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; };
afterEach(() => {
  close();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
async function mount(agent: LocalAgent) {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={agent} text={text} />));
}
/** What is on screen: a chat at work in the background is in the page, hidden. */
const shown = () => [...host.querySelectorAll<HTMLElement>(".h-full")].find((e) => e.querySelector("textarea") && !e.closest("[hidden]"))!;
const rows = () => [...shown().querySelectorAll<HTMLElement>("[data-chat-session-row]")];
const row = (title: string) => rows().find((r) => r.textContent!.includes(title))!;
const click = (e: Element) => act(async () => (e as HTMLElement).click());
async function send(text: string) {
  const box = shown().querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}
const turns = () => [...shown().querySelectorAll(".nc-turn")].map((t) => t.textContent!);

it("opens with the latest chat, and goes on in it", async () => {
  const m = memory(["old", [turn("1", "first", "one")]], ["new", [turn("2", "second", "two")]]);
  await mount(m);
  expect(rows().map((r) => r.textContent)).toEqual(["second", "first"]);
  expect(turns()).toHaveLength(1);
  expect(turns()[0]).toContain("two");
  await send("third");
  await m.finish("third");
  expect(m.start).toHaveBeenCalledWith(expect.objectContaining({ threadId: "new" }), "third", []);
  // What was kept, once, and the new turn after it.
  expect(turns()).toHaveLength(2);
});

it("opened again it comes back to the chat that was open; once that is gone, to the latest", async () => {
  const m = memory(["old", [turn("1", "first", "one")]], ["new", [turn("2", "second", "two")]]);
  await mount(m);
  await click(row("first").querySelector("[data-chat-open]")!);
  expect(turns()[0]).toContain("one");
  close();
  await mount(m);
  expect(turns()[0]).toContain("one");
  close();
  await m.history.remove("old");
  await mount(m);
  expect(turns()[0]).toContain("two");
});

it("a chat goes on while another is open, and is there whole on the way back", async () => {
  const m = memory();
  await mount(m);
  expect(rows()).toHaveLength(0);
  await send("slow");
  await click(shown().querySelector("[data-chat-new]")!);
  expect(turns()).toHaveLength(0);
  expect(row("slow").querySelector("[data-chat-working]")).not.toBeNull();
  await send("quick");
  await m.finish("quick");
  expect(m.start.mock.calls[0]![0].threadId).not.toBe(m.start.mock.calls[1]![0].threadId);
  expect(m.cancel).not.toHaveBeenCalled();
  // Back while it works: the same live turn. After it ends out of sight: what was kept.
  await click(row("slow").querySelector("[data-chat-open]")!);
  expect(turns()).toHaveLength(1);
  await click(row("quick").querySelector("[data-chat-open]")!);
  await m.finish("slow");
  expect(row("slow").querySelector("[data-chat-working]")).toBeNull();
  await click(row("slow").querySelector("[data-chat-open]")!);
  expect(turns()).toHaveLength(1);
  expect(turns()[0]).toContain("re: slow");
  expect(host.querySelectorAll("[hidden]")).toHaveLength(0);
  expect(m.cancel).not.toHaveBeenCalled();
});

it("deleting the open chat opens the next; one at work isn't deleted", async () => {
  const m = memory(["old", [turn("1", "first", "one")]], ["new", [turn("2", "second", "two")]]);
  await mount(m);
  const remove = async (title: string) => {
    await click(row(title).querySelector("[data-chat-more]")!);
    await click(row(title).querySelector("[data-chat-delete]")!);
    expect(row(title).textContent).toContain("Claude Code keeps its own copy");
    await click(row(title).querySelector("[data-chat-delete-confirm]")!);
  };
  await remove("second");
  expect(turns()[0]).toContain("one");
  await send("more");
  await remove("first");
  expect(row("first").textContent).toContain("Claude is working");
  expect(m.history.remove).toHaveBeenCalledTimes(1);
});

it("signs in from the window, then asks for the chats", async () => {
  const m = memory(["a", [turn("1", "first", "one")]]);
  let tell: (code: string | null) => void = () => {};
  let out = true;
  const list = m.history.list.getMockImplementation()!;
  m.history.list.mockImplementation(async () => {
    await null;
    tell(out ? "signedOut" : null);
    if (out) throw "signedOut";
    return list();
  });
  let settle!: { ok: () => void; no: (code: string) => void };
  const signIn = vi.fn(() => new Promise<void>((ok, no) => { settle = { ok, no }; }));
  const cancelSignIn = vi.fn(async () => settle.no("cancelled"));
  await mount({ ...m, onTrouble: (l) => { tell = l; return () => {}; }, signIn, cancelSignIn });
  const notice = () => host.querySelector("[data-trouble]");
  const press = (label: string) => click([...notice()!.querySelectorAll("button")].find((b) => b.textContent === label)!);
  expect(notice()!.textContent).toContain("isn't signed in");
  expect(notice()!.textContent).not.toMatch(/terminal|auth login/);
  await press("Sign in to Claude Code");
  expect(notice()!.textContent).toContain("in your browser");
  await press("Cancel");
  expect(cancelSignIn).toHaveBeenCalledOnce();
  await press("Sign in to Claude Code");
  await act(async () => settle.no("signInFailed"));
  expect(notice()!.textContent).toContain("Couldn't sign in");
  await press("Sign in to Claude Code");
  out = false;
  await act(async () => settle.ok());
  expect(notice()).toBeNull();
  expect(rows().map((r) => r.textContent)).toEqual(["first"]);
});

it("signs in with the API, and uses it only once the person says yes", async () => {
  const m = memory(["a", [turn("1", "first", "one")]]);
  let tell: (code: string | null) => void = () => {};
  let hear: (apart: boolean) => void = () => {};
  let code: string | null = "signedOut";
  const list = m.history.list.getMockImplementation()!;
  m.history.list.mockImplementation(async () => {
    await null;
    tell(code);
    if (code) throw code;
    hear(true);
    return list();
  });
  const signIn = vi.fn(async () => { code = "paidApart"; throw "paidApart"; });
  const acceptBilling = vi.fn(async () => { code = null; });
  await mount({
    ...m, signIn, acceptBilling, cancelSignIn: async () => {},
    onTrouble: (l) => { tell = l; return () => {}; },
    onApart: (l) => { hear = l; return () => {}; },
  });
  const notice = () => host.querySelector("[data-trouble]");
  const press = (label: string) => click([...notice()!.querySelectorAll("button")].find((b) => b.textContent === label)!);
  await press("Use Anthropic's API (paid apart)");
  expect(signIn).toHaveBeenCalledWith(true);
  expect(notice()!.textContent).toContain("charged apart");
  expect(host.textContent).not.toContain("What you use may be charged apart");
  expect(acceptBilling).not.toHaveBeenCalled();
  await press("Use it");
  expect(acceptBilling).toHaveBeenCalledOnce();
  expect(notice()).toBeNull();
  expect(host.textContent).toContain("What you use may be charged apart");
  expect(rows().map((r) => r.textContent)).toEqual(["first"]);
});

const start = { id: "next", draft: "Go on.\n\nlast words", files: [{ url: "len-file:#9", name: "conversation.md", size: 12 }] };
/** An agent whose first chat is spent, and that goes on in «Work». */
const goesOn = (m: ReturnType<typeof memory>) => {
  const accounts = {
    subscribe: () => () => {}, version: () => 0, adding: () => false, of: () => null, look() {}, limits: () => null,
    list: () => [{ id: null, name: null, chosen: true }, { id: "w", name: "Work", chosen: false }],
  };
  return {
    ...m,
    accounts, signInTo: async () => {}, continueWith: async () => start, shown: () => "a",
    onAside: (l: (aside: unknown) => void) => { l({ kind: "spent", account: null, of: null, resets: null }); return () => {}; },
  } as unknown as LocalAgent;
};
const goOn = async () => {
  await click([...shown().querySelectorAll("button")].find((b) => b.textContent === "Go on with Work")!);
  await click(shown().querySelector('[data-account="w"] [role="menuitem"]')!);
};
const boxText = () => shown().querySelector("textarea")!.value;
const write = (text: string) => act(async () => {
  const box = shown().querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

it("the host begins a chat with its box filled in, and nothing is sent", async () => {
  const m = memory(["a", [turn("1", "first", "one")]]);
  await mount(goesOn(m));
  await goOn();
  expect(turns()).toHaveLength(0);
  expect(boxText()).toBe(start.draft);
  expect(shown().textContent).toContain("conversation.md");
  expect(document.activeElement).toBe(shown().querySelector("textarea"));
  expect(m.start).not.toHaveBeenCalled();
  // As the person leaves it.
  await send("changed");
  expect(m.start).toHaveBeenCalledWith(expect.objectContaining({ threadId: "next" }), "changed", [expect.stringContaining("#9")]);
});

it("what was being written in the other chat is still there", async () => {
  const m = memory(["a", [turn("1", "first", "one")]]);
  await mount(goesOn(m));
  await write("half a thought");
  await goOn();
  expect(boxText()).toBe(start.draft);
  await click(row("first").querySelector("[data-chat-open]")!);
  expect(boxText()).toBe("half a thought");
  expect(turns()).toHaveLength(1);
});

it("a normal new chat can be opened over one that was prepared", async () => {
  await mount(goesOn(memory(["a", [turn("1", "first", "one")]])));
  await goOn();
  await click(shown().querySelector("[data-chat-new]")!);
  expect(boxText()).toBe("");
});
