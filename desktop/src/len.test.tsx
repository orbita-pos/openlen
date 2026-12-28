// The chat with Len: the web's panel, whose requests leave through the app.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Piece = ArrayBuffer | Record<string, unknown>;
const { invoke, FakeChannel } = vi.hoisted(() => ({ invoke: vi.fn(), FakeChannel: class { onmessage: (piece: Piece) => void = () => {}; } }));
type FakeChannel = InstanceType<typeof FakeChannel>;
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: FakeChannel }));

import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { bridgeFetch, createLen } from "./len";
import { loadText } from "./text";
import { createUsage } from "./usage";

interface Asked { id: number; method: string; path: string; headers: [string, string][]; body: string; answer: FakeChannel }
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const tick = () => new Promise((r) => setTimeout(r, 0));
const asked = () => invoke.mock.calls.filter(([c]) => c === "ask_len").map(([, a]) => a as Asked);
const json = (a: Asked, value: unknown, status = 200) => {
  a.answer.onmessage({ kind: "head", status, headers: [["content-type", "application/json"]] });
  a.answer.onmessage(bytes(JSON.stringify(value)));
  a.answer.onmessage({ kind: "end", ok: true });
};

let root: Root | null = null;
let host: HTMLElement;
let problems: string[] = [];
let tell: (state: string) => void = () => {};
/** What OpenLen answers, by method and path. */
let web: Record<string, unknown> = {};

beforeEach(() => {
  problems = [];
  web = {};
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  HTMLCanvasElement.prototype.getContext = () => null;
  vi.spyOn(console, "error").mockImplementation((...a) => { problems.push(a.map(String).join(" ")); });
  invoke.mockReset().mockImplementation(async (command: string, args: Asked & { states: FakeChannel }) => {
    if (command === "watch_len") {
      tell = (s) => args.states.onmessage(s as unknown as Piece);
      tell("out");
    }
    if (command === "ask_len" && root) {
      const found = web[`${args.method} ${args.path.split("?")[0]}`];
      json(args, found ?? { error: "unauthorized" }, found ? 200 : 401);
    }
    return null;
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("sends a request of the chat's through the app and streams what comes back", async () => {
  const real = vi.fn<typeof fetch>(async () => new Response());
  const go = bridgeFetch(real);
  await go("https://example.com/x");
  expect(real).toHaveBeenCalledOnce();
  const waiting = go("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":"ñ"}' });
  await tick();
  const [a] = asked();
  expect(a).toMatchObject({ method: "POST", path: "/api/agent" });
  expect(new Map(a!.headers).get("content-type")).toBe("application/json");
  expect(new TextDecoder().decode(Uint8Array.from(atob(a!.body), (c) => c.charCodeAt(0)))).toBe('{"a":"ñ"}');
  a!.answer.onmessage({ kind: "head", status: 200, headers: [["content-type", "text/event-stream"]] });
  const res = await waiting;
  const reader = res.body!.getReader();
  a!.answer.onmessage(bytes("one"));
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("one");
  a!.answer.onmessage({ kind: "end", ok: false });
  // Cut short is not the same as finished.
  await expect(reader.read()).rejects.toThrow(TypeError);
  expect(real).toHaveBeenCalledOnce();
});

it("stops, fails, and forgets a key that is no longer good", async () => {
  const go = bridgeFetch(vi.fn());
  const stop = new AbortController();
  const stopped = go("/api/agent", { method: "POST", body: "{}", signal: stop.signal });
  await tick();
  stop.abort();
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  expect(invoke).toHaveBeenCalledWith("stop_len", { id: asked()[0]!.id });
  const lost = go("/api/projects");
  await tick();
  asked()[1]!.answer.onmessage({ kind: "end", ok: false });
  await expect(lost).rejects.toThrow(TypeError);
  // Some routes only know the web's session: their «no» says nothing of the key.
  for (const [i, path] of ["/api/projects/p/miembros", "/api/projects"].entries()) {
    const no = go(path);
    await tick();
    json(asked()[2 + i]!, {}, 401);
    expect((await no).status).toBe(401);
    expect(invoke.mock.calls.filter(([c]) => c === "forget_len")).toHaveLength(i);
  }
  const empty = go("/api/x", { method: "DELETE" });
  await tick();
  asked()[4]!.answer.onmessage({ kind: "head", status: 204, headers: [] });
  asked()[4]!.answer.onmessage({ kind: "end", ok: true });
  expect((await empty).status).toBe(204);
});

async function mount(more: Partial<Parameters<typeof DesktopApp>[0]> = {}) {
  vi.stubGlobal("fetch", bridgeFetch(async () => { throw new Error("Unexpected request"); }));
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={{ runtime: createFakeRuntime(0) }} text={text} len={createLen()} {...more} />));
}
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await tick(); });
const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name && !b.closest("[hidden]"))!;
const project = (id: string, title: string, html: string) => ({ project: { id, title, rol: "dueno", chatId: null, chatHistory: [], data: { html } } });

it("goes from Claude to Len and back, and shows the person's project", async () => {
  localStorage.setItem("len:engine", "len");
  web = {
    "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }, { id: "p2", title: "Shop" }, { id: "b", title: "Untitled page", isBlank: true }], shared: [] },
    "GET /api/projects/p1": project("p1", "Bakery", "<h1>Hi</h1>"),
    "GET /api/projects/p2": project("p2", "Shop", ""),
    "GET /api/chats": { sessions: [] },
    "POST /api/movil/canvas": { url: "https://lienzo-x.openlen.app/", desktop: true },
  };
  await mount();
  await settle();
  // Signed out: nothing is asked of OpenLen.
  expect(asked()).toEqual([]);
  expect(host.querySelector('[data-len-sign-in="out"]')).not.toBeNull();
  await act(async () => button("Sign in to OpenLen").click());
  expect(invoke).toHaveBeenCalledWith("sign_in_len", { locale: "en" });
  await act(async () => tell("waiting"));
  expect(host.textContent).toContain("Finish signing in");
  await act(async () => tell("in"));
  await settle();
  expect(host.querySelector('[data-len-project="p1"]')).not.toBeNull();
  expect(host.querySelector("iframe")!.src).toBe("https://lienzo-x.openlen.app/");
  // Claude's computer has nothing to do with Len's projects.
  expect(button("Project page").getAttribute("aria-pressed")).toBe("true");
  expect(button("Changed files")).toBeUndefined();
  await act(async () => button("Project page").click());
  expect(host.querySelector("iframe")).toBeNull();

  await act(async () => button("Your projects").click());
  expect([...host.querySelectorAll('[role="menuitemradio"]')].map((b) => b.textContent)).toEqual(["Bakery", "Shop"]);
  await act(async () => ([...host.querySelectorAll('[role="menuitemradio"]')][1] as HTMLElement).click());
  await settle();
  expect(host.querySelector('[data-len-project="p2"]')).not.toBeNull();
  // Nothing to look at yet.
  expect(button("Project page")).toBeUndefined();
  expect(localStorage.getItem("len:project")).toBe("p2");

  await act(async () => host.querySelector<HTMLElement>("[data-to-chats]")!.click());
  expect(host.querySelector("[data-len-project]")!.closest("[hidden]")).not.toBeNull();
  expect(localStorage.getItem("len:engine")).toBe("claude");
  expect(problems).toEqual([]);
});

it("offers the browser when the server doesn't let this window show the page", async () => {
  localStorage.setItem("len:engine", "len");
  web = {
    "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] },
    "GET /api/projects/p1": project("p1", "Bakery", "<h1>Hi</h1>"),
    "GET /api/chats": { sessions: [] },
    "POST /api/movil/canvas": { url: "https://lienzo-x.openlen.app/" },
  };
  await mount();
  await act(async () => tell("in"));
  await settle();
  expect(host.querySelector("iframe")).toBeNull();
  await act(async () => button("Open in the browser").click());
  expect(invoke).toHaveBeenCalledWith("open_len", { path: "/en/new?project=p1" });
});

it("without OpenLen it says so and lets go back to the chats", async () => {
  localStorage.setItem("len:engine", "len");
  web = {};
  await mount();
  await act(async () => tell("in"));
  await settle();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("can't be reached");
  await act(async () => button("All chats").click());
  expect(host.querySelector("[data-stage]")!.closest("[hidden]")).toBeNull();
});

it.each([["chatgpt", "ChatGPT", "codex"], ["gemini", "Gemini", "gemini"]] as const)("talks to %s with its own words and its own chats, and leaves Claude's as they were", async (engine, name, kind) => {
  vi.stubGlobal("fetch", bridgeFetch(async () => { throw new Error("Unexpected request"); }));
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const };
  const other = { history, runtime: { ...createFakeRuntime(0), kind } };
  await act(async () => root!.render(<DesktopApp agent={{ history, runtime: createFakeRuntime(0) }} {...{ [engine]: other }} text={text} />));
  await settle();
  await act(async () => button("Who you talk to: Claude").click());
  expect([...host.querySelectorAll("[data-engine]")].map((b) => b.getAttribute("data-engine"))).toEqual(["claude", engine]);
  await act(async () => host.querySelector<HTMLElement>(`[data-engine="${engine}"]`)!.click());
  await settle();
  const views = [...host.querySelectorAll<HTMLElement>("[data-view]")];
  expect(views.map((v) => v.hidden)).toEqual([true, false]);
  expect(views[1]!.textContent).not.toContain("Claude");
  expect(views[1]!.querySelector("textarea")!.placeholder).toContain(name);
  expect(views[0]!.querySelector("textarea")!.placeholder).toContain("Claude");
  expect(localStorage.getItem("len:engine")).toBe(engine);
});

it("the team is offered only in a project of the person's whose server has it", async () => {
  localStorage.setItem("len:engine", "len");
  const mine = project("p1", "Bakery", "");
  web = {
    "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }, { id: "p2", title: "Shop" }] },
    "GET /api/projects/p1": { project: { ...mine.project, localTeam: true, shared: true } },
    "GET /api/projects/p2": project("p2", "Shop", ""),
    "GET /api/chats": { sessions: [] },
  };
  const state = { device: "d", team: { on: false, agents: [], folder: null, mode: "default" as const } };
  const read = vi.fn(async () => state);
  const team = { read, of: () => state, set: async () => state, pickFolder: async () => state, ready: () => "ok", look: async () => {}, body: () => ({}), subscribe: () => () => {}, runs: () => NONE, allow: async () => {}, decide: async () => {}, stop: async () => {}, stopAll: async () => {} };
  await mount({ team, gemini: { runtime: { ...createFakeRuntime(0), kind: "gemini" }, usage: createUsage(async () => ({ plan: null, limits: [] })) } });
  await act(async () => tell("in"));
  await settle();
  expect(read).toHaveBeenCalledWith("p1");
  await act(async () => button("Team").click());
  expect(host.querySelector("[data-team-shared]")).not.toBeNull();
  await act(async () => button("Your projects").click());
  await act(async () => ([...host.querySelectorAll('[role="menuitemradio"]')][1] as HTMLElement).click());
  await settle();
  expect(host.querySelector('[data-len-project="p2"]')).not.toBeNull();
  expect(button("Team")).toBeUndefined();
  expect(problems).toEqual([]);
});
const NONE: readonly never[] = [];

it("the chat with Len offers what works here: OpenLen's photos, uploading one, and no side question", async () => {
  localStorage.setItem("len:engine", "len");
  web = {
    "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] },
    "GET /api/projects/p1": project("p1", "Bakery", ""),
    "GET /api/projects/p1/skills": { skills: [{ name: "schedule", description: "Tasks", scope: "bundled" }] },
    "GET /api/chats": { sessions: [] },
  };
  await mount();
  await act(async () => tell("in"));
  await settle();
  const box = host.querySelector<HTMLTextAreaElement>('[data-stage="len"] textarea')!;
  await act(async () => {
    box.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "/");
    box.setSelectionRange(1, 1);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void box.dispatchEvent(new KeyboardEvent("keyup", { key: "/", bubbles: true })));
  await settle();
  expect(document.body.textContent).toContain("schedule");
  expect(document.body.textContent).not.toContain("btw");

  const { default: list } = await import("../../public/openlen-images/manifest.json");
  const got = await (await fetch("/openlen-images/manifest.json")).json();
  expect(got.images).toHaveLength(list.images.length);
  // The window's policy only lets pictures of these hosts in.
  expect(got.images.every((i: { src: Record<string, string> }) => Object.values(i.src).every((u) => u.startsWith("https://images.openlen.com/")))).toBe(true);
});
