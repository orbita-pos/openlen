import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalEvent, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { loadText } from "./text";

const fetcher = vi.fn((url: unknown) => { throw new Error(`Unexpected request: ${String(url)}`); });
const beacon = vi.fn(() => { throw new Error("Unexpected beacon"); });
let root: Root | null = null;
let host: HTMLElement;
let problems: string[] = [];

beforeEach(() => {
  problems = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("XMLHttpRequest", class { constructor() { throw new Error("Unexpected XHR"); } });
  vi.stubGlobal("EventSource", class { constructor() { throw new Error("Unexpected EventSource"); } });
  navigator.sendBeacon = beacon as unknown as typeof navigator.sendBeacon;
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  // jsdom draws nothing: the scene asks which card does.
  HTMLCanvasElement.prototype.getContext = () => null;
  // React's and next-intl's complaints (a missing message, a bad key) are failures here.
  vi.spyOn(console, "error").mockImplementation((...a) => { problems.push(a.map(String).join(" ")); });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fetcher.mockClear();
  beacon.mockClear();
  vi.unstubAllGlobals();
});

async function mount(runtime: LocalRuntime = createFakeRuntime(0), locale = "en") {
  const text = await loadText(locale);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={{ runtime }} text={text} />));
}
const box = () => host.querySelector("textarea")!;
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const labels = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
/** A turn that waits until the test ends it. */
function held() {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const cancel = vi.fn(async () => release());
  const start = vi.fn(() => ({
    events: (async function* (): AsyncGenerator<LocalEvent> {
      yield { kind: "tool", id: "t", label: "read_file", state: "running" };
      yield { kind: "delta", text: "half" };
      await gate;
      yield { kind: "end", reason: "cancelled" };
    })(),
    cancel,
    decide: vi.fn(),
  }));
  return { cancel, start, runtime: { kind: "claude", start } as LocalRuntime };
}

it.each(["en", "es"])("rendersSharedComposer (%s)", async (locale) => {
  await mount(undefined, locale);
  expect(host.querySelector(".nc-composer")).not.toBeNull();
  expect(box().placeholder).not.toBe("");
  // Nothing on screen says Len's page is being edited: another agent is speaking.
  expect(host.textContent + box().placeholder).not.toMatch(/\bLen\b|página|\bpage\b/i);
  expect(problems).toEqual([]);
});

it("offers nothing that needs the server", async () => {
  await mount();
  // The window's own bar has a menu of themes, which live in the app.
  expect(host.querySelector('[data-stage] [aria-haspopup="menu"]')).toBeNull();
  expect(host.querySelector('input[type="file"]')).toBeNull();
  expect(host.querySelector("[data-chat-sidebar-show]")).toBeNull();
  expect(host.querySelector(".nc-composer")!.querySelectorAll("button")).toHaveLength(1);
});

it("localMountMakesZeroWebRequests, nor does a whole turn", async () => {
  vi.useFakeTimers();
  await mount();
  await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60_000); });
  await type("hello /btw");
  await enter();
  await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60_000); });
  expect(host.querySelector("table")).not.toBeNull();
  expect(host.textContent).toContain("What it exercises");
  expect(host.textContent).not.toMatch(/##|\*\*/);
  expect(host.textContent).toContain("read_file");
  expect(labels().join("|")).not.toMatch(/helpful|undo/i);
  expect(fetcher).not.toHaveBeenCalled();
  expect(beacon).not.toHaveBeenCalled();
  expect(problems).toEqual([]);
});

it("sends /btw as text: the side question lives on the server", async () => {
  const { runtime, start } = held();
  await mount(runtime);
  await type("/btw what is this");
  await enter();
  expect(start).toHaveBeenCalledWith(expect.anything(), "/btw what is this", []);
  expect(fetcher).not.toHaveBeenCalled();
});

it("shows a tool once, and what is sent while the agent works waits for it", async () => {
  const { runtime, start } = held();
  await mount(runtime);
  await type("one");
  await enter();
  expect(host.querySelectorAll(".nc-work")).toHaveLength(1);
  await type("two");
  await enter();
  // This agent takes nothing in: it waits, nothing is sent to the web, and the button is still the stop.
  expect(host.querySelector("[data-waiting]")!.textContent).toContain("two");
  expect(box().value).toBe("");
  expect(start).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
  expect(host.querySelector(".nc-composer button")!.getAttribute("aria-label")).toBe("Stop");
});

it("stops from the composer and can send again", async () => {
  const { runtime, start, cancel } = held();
  await mount(runtime);
  await type("one");
  await enter();
  await act(async () => { host.querySelector<HTMLButtonElement>(".nc-composer button")!.click(); });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(host.querySelector(".nc-shimmer")).toBeNull();
  await type("two");
  await enter();
  expect(start).toHaveBeenCalledTimes(2);
});

it("unmountCancelsOnce", async () => {
  const { runtime, cancel } = held();
  await mount(runtime);
  await type("one");
  await enter();
  act(() => root!.unmount());
  root = null;
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
});

it("shows the agent's own failure", async () => {
  vi.useFakeTimers();
  await mount();
  await type("please fail");
  await enter();
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(host.textContent).toContain("Simulated failure");
});

it("shows a permission as the agent asked it, and it goes once answered", async () => {
  const command = "rm -rf build";
  let settle!: () => void;
  const answered = new Promise<void>((r) => { settle = r; });
  const decide = vi.fn<(id: string, option: string) => Promise<void>>().mockRejectedValueOnce("stale").mockImplementation(async () => settle());
  await mount({
    kind: "claude",
    start: () => ({
      events: (async function* (): AsyncGenerator<LocalEvent> {
        // A step called like one of Len's tools keeps the agent's name.
        yield { kind: "tool", id: "t", label: "Read", state: "running" };
        yield { kind: "permission", id: "p1", title: command, detail: '{ "why": "clean" }', options: [{ id: "no", label: "No" }, { id: "once", label: "Yes, once" }] };
        await answered;
        yield { kind: "settled", id: "p1" };
        yield { kind: "delta", text: "done" };
        yield { kind: "end", reason: "ok" };
      })(),
      cancel: async () => {},
      decide,
    }),
  });
  await type("clean");
  await enter();
  const card = () => host.querySelector("[data-permission]");
  expect(card()!.textContent).toContain(command);
  expect(card()!.textContent).toContain('"why": "clean"');
  expect(host.textContent).toContain("Claude asks for your permission");
  expect(host.textContent).toContain("Waiting for your approval");
  expect(host.textContent).not.toMatch(/your page/i);
  const buttons = () => [...card()!.querySelectorAll("button")];
  expect(buttons().map((b) => b.textContent)).toEqual(["No", "Yes, once"]);
  // It can still be stopped while it waits.
  expect(labels()).toContain("Stop");
  // Nothing is focused or chosen for the person, and a failed answer can be tried again.
  expect(card()!.contains(document.activeElement)).toBe(false);
  await act(async () => buttons()[1]!.click());
  expect(card()!.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => buttons()[1]!.click());
  expect(decide).toHaveBeenLastCalledWith("p1", "once");
  expect(card()).toBeNull();
  expect(host.textContent).toContain("done");
  expect(problems).toEqual([]);
});

it("both languages have words for every way a turn can end", async () => {
  const [en, es] = [await loadText("en"), await loadText("es")];
  expect(Object.keys(es.own.ends)).toEqual(Object.keys(en.own.ends));
  const rust = import.meta.glob<string>("../src-tauri/src/{runs,branches,history,claude,codex,gemini,opencode,billing,acp}.rs", { query: "?raw", import: "default", eager: true });
  const source = Object.values(rust).join("\n");
  for (const code of Object.keys(en.own.ends).filter((c) => !["unknown", "interrupted", "noneLeft", "usualGone", "tryAnother"].includes(c))) expect(source, code).toContain(`"${code}"`);
});
