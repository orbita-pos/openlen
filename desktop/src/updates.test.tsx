import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { loadText } from "./text";
import { createUpdates, type Update } from "./updates";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const NOW: Update = { able: true, version: "0.2.0", on: true, state: "still", next: null, looked: false, trouble: null };
const READY: Partial<Update> = { state: "ready", next: "0.3.0", looked: true };
let root: Root;
let host: HTMLElement;
let goes: { working: boolean; terminal: boolean };
let puts: () => unknown;
let news: { onmessage(update: Update): void };
const call = vi.fn(async (command: string, args?: Record<string, unknown>) => {
  if (command === "watch_updates") { news = args!.news as typeof news; return; }
  if (command === "read_going_on") return goes;
  if (command === "put_update") return puts();
});
const called = (name: string) => call.mock.calls.filter(([c]) => c === name);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected request"); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  goes = { working: false, terminal: false };
  puts = () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function mount(first: Partial<Update> = {}, language = "en") {
  const text = await loadText(language);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const };
  const updates = createUpdates(text.own.updates, call as never);
  await act(async () => root.render(<DesktopApp agent={{ runtime: createFakeRuntime(0), history }} text={text} updates={updates} />));
  await tell(first);
}
const tell = (now: Partial<Update>) => act(async () => news.onmessage({ ...NOW, ...now }));
const foot = () => host.querySelector(".side-version")!;
const panel = () => foot().querySelector<HTMLElement>('[role="dialog"]');
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const button = (label: string, within: Element = panel()!) => [...within.querySelectorAll("button")].find((b) => b.textContent === label);
const restart = () => foot().querySelector("[data-restart]");
async function write(words: string) {
  const box = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("says which version it is, and only speaks up when a new one is here", async () => {
  await mount();
  expect(foot().textContent).toBe("Len Desktop 0.2.0");
  await tell({ state: "bringing", next: "0.3.0" });
  expect(foot().textContent).toBe("Len Desktop 0.2.0");
  await tell(READY);
  expect(foot().textContent).toBe("New versionRestart");
});

it("with nothing to lose, one click goes on with it", async () => {
  await mount(READY);
  await click(restart());
  expect(called("put_update")).toHaveLength(1);
  expect(panel()).toBeNull();
});

it("first says what would be lost, and restarts only if they still want to", async () => {
  await mount(READY);
  goes = { working: true, terminal: true };
  await write("half a message");
  await click(restart());
  expect(called("put_update")).toHaveLength(0);
  expect([...panel()!.querySelectorAll("li")].map((l) => l.textContent)).toEqual([
    "What is being worked on: it stops halfway.",
    "The terminals that are open.",
    "What you wrote or attached and haven't sent.",
  ]);
  await click(button("Later"));
  expect(panel()).toBeNull();
  await click(restart());
  await click(button("Restart anyway"));
  expect(called("put_update")).toHaveLength(1);
});

it("what was written and deleted isn't lost", async () => {
  await mount(READY);
  await write("half a message");
  await write("");
  await click(restart());
  expect(called("put_update")).toHaveLength(1);
});

it("says why it couldn't be put, or what is going on couldn't be known", async () => {
  await mount(READY);
  puts = () => Promise.reject("notPut");
  await click(restart());
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toBe("Couldn't install it. You still have the version you had.");
  await click(button("Later"));
  call.mockImplementationOnce(async () => { throw "else"; });
  await click(restart());
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toBe("It couldn't be done. Try again.");
  expect(called("put_update")).toHaveLength(1);
});

it("looks when asked, and can stop looking by itself", async () => {
  await mount();
  await click(foot().querySelector("button"));
  expect(panel()!.querySelector('[role="status"]')).toBeNull();
  await click(button("Check for updates"));
  expect(called("look_for_update")).toHaveLength(1);
  await tell({ state: "looking" });
  expect(button("Check for updates")!.disabled).toBe(true);
  await tell({ looked: true });
  expect(panel()!.querySelector('[role="status"]')!.textContent).toContain("You have the latest version.");
  await tell({ looked: true, trouble: "offline" });
  expect(panel()!.querySelector('[role="status"]')).toBeNull();
  expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("Couldn't check.");
  const auto = panel()!.querySelector<HTMLElement>('[role="switch"]')!;
  expect(auto.getAttribute("aria-checked")).toBe("true");
  await click(auto);
  expect(call).toHaveBeenLastCalledWith("turn_updates", { on: false });
});

it("what is kept in its box isn't lost, unless it couldn't be kept", async () => {
  const words = (await loadText("en")).own.updates;
  const settle = vi.fn(async () => true);
  await mount();
  expect(await createUpdates(words, call as never, settle).losses()).toEqual([]);
  settle.mockResolvedValue(false);
  expect(await createUpdates(words, call as never, settle).losses()).toEqual(["unsent"]);
});

it("a copy that isn't published says so, and offers nothing", async () => {
  await mount({ able: false }, "es");
  await click(foot().querySelector("button"));
  expect(panel()!.textContent).toBe("Len Desktop 0.2.0Esta copia no se actualiza sola. ");
  expect(panel()!.querySelectorAll("button")).toHaveLength(0);
});

it("both languages have words for every code of updates.rs", async () => {
  const [en, es] = [await loadText("en"), await loadText("es")];
  const source = Object.values(import.meta.glob<string>("../src-tauri/src/updates.rs", { query: "?raw", import: "default", eager: true })).join("");
  for (const own of [en.own, es.own]) for (const code of ["offline", "badUpdate", "notPut", "notSaved"]) {
    expect(source).toContain(`"${code}"`);
    expect(own.updates.why).toHaveProperty(code);
  }
});
