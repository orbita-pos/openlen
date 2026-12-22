import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import type { About, Draft } from "./openlen";
import { sayAbout, sayStep } from "./openlen";
import { loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const PICTURE = "data:image/png;base64,iVBORw0=";
const draft = (more: Partial<Draft>): Draft => ({ id: "p1", title: "Bakery", editor: "https://openlen.com/new?project=p1", state: "open", capture: null, note: null, link: null, ...more });
let root: Root;
let host: HTMLElement;
let link: (state: string) => void;
let events: { key: { threadId: string }; send: (event: object) => Promise<void> }[];
let kept: Record<string, unknown>;
const threads = [{ id: "old", title: "old", active: 1, working: false }];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { throw new Error(`Unexpected request: ${String(u)}`); }));
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  events = [];
  kept = {};
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: never) => {
    const { key, updates, states, id } = args ?? ({} as { key: { threadId: string }; updates: { onmessage(u: unknown): void }; states: { onmessage: typeof link }; id: string });
    if (command === "watch_openlen") link = (state) => (states as { onmessage: typeof link }).onmessage(state);
    if (command === "list_threads") return threads;
    if (command === "read_thread") return [];
    if (command === "read_project") return kept[id as string] ?? null;
    if (command === "start_run") {
      let seq = 0;
      events.push({ key, send: (event) => act(async () => (updates as { onmessage(u: unknown): void }).onmessage({ key, seq: seq++, event })) });
    }
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
async function mount() {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<DesktopApp agent={createClaude(text)} text={text} />));
}
const pane = () => host.querySelector<HTMLElement>("[data-project]");
const box = () => [...host.querySelectorAll("textarea")].find((t) => !t.closest("[hidden]"))!;
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name);
async function send(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  return events.at(-1)!;
}

it("shows the draft beside the chat as OpenLen's tools say it is", async () => {
  await mount();
  expect(pane()).toBeNull();
  const turn = await send("hi");
  await turn.send({ kind: "delta", text: "It is published!" });
  expect(pane()).toBeNull();
  await turn.send({ kind: "project", draft: draft({ state: "seen", capture: PICTURE, note: "No contrast problems." }) });
  expect(pane()!.querySelector("img")!.getAttribute("src")).toBe(PICTURE);
  expect(pane()!.textContent).toContain("not the published site");
  expect(pane()!.querySelector("a")!.href).toBe("https://openlen.com/new?project=p1");
  // A change makes that picture old.
  await turn.send({ kind: "project", draft: draft({ state: "saved" }) });
  expect(pane()!.querySelector("img")).toBeNull();
  await turn.send({ kind: "project", draft: draft({ state: "conflict" }) });
  expect(pane()!.textContent).toContain("nothing was overwritten");
  await turn.send({ kind: "project", draft: draft({ state: "approval", link: "https://openlen.com/approve/a" }) });
  expect(pane()!.textContent).toContain("Nothing has changed on the web yet");
  expect(pane()!.textContent).not.toContain("It is published");
});

it("asks to look again in the box, for the person to send", async () => {
  await mount();
  const turn = await send("hi");
  await turn.send({ kind: "project", draft: draft({ state: "unknown", title: "$& Bakery" }) });
  await turn.send({ kind: "end", reason: "cancelled", code: null, detail: null });
  await click(button("See how it looks"));
  expect(box().value).toContain("«$& Bakery»");
  expect(events).toHaveLength(1);
});

it("each chat has its project, and one kept from before has no picture", async () => {
  kept.old = { id: "p2", title: "Shop", editor: null };
  await mount();
  expect(pane()!.textContent).toContain("Shop");
  expect(pane()!.textContent).toContain("no picture");
  await click(host.querySelector("[data-chat-new]"));
  const turn = await send("hi");
  expect(pane()).toBeNull();
  await turn.send({ kind: "project", draft: draft({}) });
  expect(pane()!.textContent).toContain("Bakery");
  // What the first chat is told meanwhile isn't shown over this one.
  await click([...host.querySelectorAll("button")].find((b) => b.textContent === "old"));
  await turn.send({ kind: "project", draft: draft({ state: "saved" }) });
  expect(pane()!.textContent).toContain("Shop");
});

it("offers to connect OpenLen, and opens nothing by itself", async () => {
  await mount();
  await act(async () => link("signIn"));
  expect(native.invoke).not.toHaveBeenCalledWith("connect_openlen");
  await click(button("Connect"));
  expect(native.invoke).toHaveBeenCalledWith("connect_openlen");
  await act(async () => link("waiting"));
  expect(host.querySelector("[data-openlen]")!.textContent).toContain("in your browser");
  await click(button("Not now"));
  expect(native.invoke).toHaveBeenCalledWith("skip_openlen");
  await act(async () => link("none"));
  expect(host.querySelector("[data-openlen]")).toBeNull();
});

it("a permission says which project and what changes", async () => {
  await mount();
  const turn = await send("hi");
  const openlen: About = { tool: "edit_file", title: "Other", path: "/index.html", before: "<title>Old</title>", after: "<title>New</title>", other: true };
  await turn.send({ kind: "permission", id: "p1", title: "openlen: edit_file", detail: "{}", options: [{ id: "once", label: "Yes" }], openlen });
  const card = host.querySelector("[data-permission]")!.textContent!;
  for (const words of ["Change the draft: «Other» · /index.html", "This is not the project of this chat.", "<title>Old</title>", "<title>New</title>"]) expect(card).toContain(words);
});

it("names every tool of OpenLen's in both languages, and leaves the others alone", async () => {
  const names = Object.keys(import.meta.glob("../../lib/mcp/tools/*.ts", { eager: false })).length;
  expect(names).toBeGreaterThan(0);
  const sources = Object.values(import.meta.glob<string>("../../lib/mcp/tools/*.ts", { eager: true, query: "?raw", import: "default" }));
  const tools = sources.flatMap((s) => [...s.matchAll(/defineTool\(\{\s+name: "(\w+)"/g)].map((m) => m[1]!)).filter((t) => t !== "x");
  expect(tools.length).toBeGreaterThanOrEqual(13);
  for (const locale of ["en", "es"]) {
    const words = (await loadText(locale)).own.openlen;
    for (const tool of tools) expect(sayStep(words, `openlen: ${tool}`), tool).not.toContain("openlen: ");
    expect(sayStep(words, "Read a.txt")).toBe("Read a.txt");
    expect(sayAbout(words, { tool: "create_project", title: "Shop", path: null, before: null, after: null, other: false }).detail).toBeNull();
  }
  await mount();
});
