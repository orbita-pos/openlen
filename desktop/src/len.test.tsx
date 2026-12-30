// The chat with Len: the web's panel, whose requests leave through the app.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Piece = ArrayBuffer | Record<string, unknown>;
const { invoke, FakeChannel } = vi.hoisted(() => ({ invoke: vi.fn(), FakeChannel: class { onmessage: (piece: Piece) => void = () => {}; } }));
type FakeChannel = InstanceType<typeof FakeChannel>;
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: FakeChannel }));

import { DESKTOP_CONTRACT } from "@/lib/movil/desktop-contract";
import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { createFiles } from "./files";
import { bridgeFetch, createLen } from "./len";
import { loadText } from "./text";
import { createUpdates, type Update } from "./updates";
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
/** That one waits for the test to answer. */
const HOLD = Symbol("hold");
/** How the account is when the window opens. */
let first = "out";

beforeEach(() => {
  problems = [];
  web = {};
  first = "out";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  HTMLCanvasElement.prototype.getContext = () => null;
  vi.spyOn(console, "error").mockImplementation((...a) => { problems.push(a.map(String).join(" ")); });
  invoke.mockReset().mockImplementation(async (command: string, args: Asked & { states: FakeChannel }) => {
    if (command === "watch_len") {
      tell = (s) => args.states.onmessage(s as unknown as Piece);
      tell(first);
    }
    if (command === "ask_len" && root) {
      const found = web[`${args.method} ${args.path.split("?")[0]}`];
      if (found !== HOLD) json(args, found ?? { error: "unauthorized" }, found ? 200 : 401);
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
  expect(button("Panel").getAttribute("aria-pressed")).toBe("true");
  expect(button("Changed files")).toBeUndefined();
  await act(async () => button("Panel").click());
  expect(host.querySelector("iframe")).toBeNull();
  await act(async () => button("Panel").click());
  await act(async () => button("Back to the panel").click());
  const tools = () => [...host.querySelectorAll<HTMLElement>("[data-tool]")].map((r) => r.dataset.tool);
  expect(tools()).toEqual(["project"]);

  await act(async () => button("Your projects").click());
  expect([...host.querySelectorAll('[role="menuitemradio"]')].map((b) => b.textContent)).toEqual(["Bakery", "Shop"]);
  await act(async () => ([...host.querySelectorAll('[role="menuitemradio"]')][1] as HTMLElement).click());
  await settle();
  expect(host.querySelector('[data-len-project="p2"]')).not.toBeNull();
  // Nothing to look at yet.
  expect(tools()).toEqual([]);
  expect(host.querySelector("[data-panel-home]")!.textContent).toContain("will show up here");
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

const ACCOUNT = { balance: 1250, paid: false, kinds: { unified: true, game: true, tool: true } };
const blankOne = { "GET /api/projects": { projects: [] }, "POST /api/projects": { id: "b" }, "GET /api/projects/b": project("b", "Untitled page", ""), "GET /api/chats": { sessions: [] } };
const under = () => host.querySelector<HTMLElement>("[data-under-len]");
const choices = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
const write = async (text: string) => {
  const box = host.querySelector<HTMLTextAreaElement>('[data-stage="len"] textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await settle();
};

it("a new project is born as what was chosen, and only while it is blank", async () => {
  localStorage.setItem("len:engine", "len");
  web = { ...blankOne, "GET /api/movil/account": ACCOUNT };
  await mount();
  await act(async () => tell("in"));
  await settle();
  await act(async () => button("What do you want to make? Web").click());
  expect(choices().map((c) => c.querySelector("b")!.textContent)).toEqual(["Web", "Game", "Tool"]);
  // Tools are for paid plans.
  expect(choices().map((c) => c.disabled)).toEqual([false, false, true]);
  await act(async () => choices()[1]!.click());
  expect(host.querySelector('[data-stage="len"]')!.textContent).toContain("What do you want to play?");
  expect(host.querySelector<HTMLTextAreaElement>('[data-stage="len"] textarea')!.placeholder).toBe("A spaceship that dodges asteroids…");
  await write("a snake");
  const sent = asked().filter((a) => a.path === "/api/agent");
  expect(sent).toHaveLength(1);
  expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(sent[0]!.body), (c) => c.charCodeAt(0))))).toMatchObject({ naceComo: "game", idioma: "en" });

  web["POST /api/projects"] = { id: "c" };
  web["GET /api/projects/c"] = project("c", "Untitled page", "");
  await act(async () => button("Your projects").click());
  await act(async () => button("New project").click());
  await settle();
  // Another blank one begins as a page.
  expect(button("What do you want to make? Web")).toBeDefined();
  expect(button("What do you want to make? Game")).toBeUndefined();
});

it("the credits that are left are under the box, and lead to the plans", async () => {
  localStorage.setItem("len:engine", "len");
  web = { "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] }, "GET /api/projects/p1": project("p1", "Bakery", ""), "GET /api/chats": { sessions: [] }, "GET /api/movil/account": ACCOUNT };
  await mount();
  await act(async () => tell("in"));
  await settle();
  // It is something already: there is nothing to choose.
  expect(under()!.textContent).toBe("12.5 credits left");
  await act(async () => button("12.5 credits left").click());
  expect(invoke).toHaveBeenCalledWith("open_len", { path: "/en/pricing" });
  web["GET /api/movil/account"] = { ...ACCOUNT, balance: 100 };
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await settle();
  expect(under()!.textContent).toBe("1 credits left");
});

describe("an app that OpenLen has left behind", () => {
  const start = async (desktop: number, first?: Partial<Update>) => {
    localStorage.setItem("len:engine", "len");
    web = { ...blankOne, "GET /api/movil/account": { ...ACCOUNT, desktop } };
    let news: { onmessage(update: Update): void } | undefined;
    const call = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === "watch_updates") news = args!.news as typeof news;
      return command === "read_going_on" ? { working: true, terminal: false } : undefined;
    });
    await mount(first ? { updates: createUpdates((await loadText("en")).own.updates, call as never) } : {});
    const say = (now: Partial<Update>) => act(async () => news!.onmessage({ able: true, version: "0.2.0", on: true, state: "still", next: null, looked: false, trouble: null, ...now }));
    if (first) await say(first);
    await act(async () => tell("in"));
    await settle();
    return { call, say };
  };
  const old = () => host.querySelector<HTMLElement>("[data-old-version]");

  it("isn't told while it is in step", async () => {
    await start(DESKTOP_CONTRACT);
    expect(under()).not.toBeNull();
    expect(old()).toBeNull();
  });

  it("brings the new one from there, and says first what would be lost", async () => {
    const { call, say } = await start(DESKTOP_CONTRACT + 1, {});
    expect(old()!.textContent).toContain("too old");
    await act(async () => button("Check for updates", old()!).click());
    expect(call).toHaveBeenCalledWith("look_for_update");
    await say({ state: "bringing", next: "0.3.0" });
    expect(old()!.textContent).toContain("Downloading version 0.3.0");
    await say({ state: "ready", next: "0.3.0", looked: true });
    await act(async () => button("Restart", old()!).click());
    expect(old()!.querySelector("[data-losses]")!.textContent).toContain("stops halfway");
    expect(call).not.toHaveBeenCalledWith("put_update");
    await act(async () => button("Restart anyway", old()!).click());
    expect(call).toHaveBeenCalledWith("put_update");
  });

  it("leads to where it is when it can't bring it", async () => {
    await start(DESKTOP_CONTRACT + 1);
    await act(async () => button("Get the new one", old()!).click());
    expect(invoke).toHaveBeenCalledWith("open_outside", { url: "https://github.com/orbita-pos/openlen/releases" });
  });
});

it("a server that doesn't say it shows neither, and in somebody else's project not the credits", async () => {
  localStorage.setItem("len:engine", "len");
  web = blankOne;
  await mount();
  await act(async () => tell("in"));
  await settle();
  expect(host.querySelector('[data-stage="len"] textarea')).not.toBeNull();
  expect(under()).toBeNull();
  act(() => root!.unmount());
  const theirs = project("s", "Shop", "");
  web = { "GET /api/projects": { projects: [], shared: [{ id: "s", title: "Shop" }] }, "GET /api/projects/s": { project: { ...theirs.project, rol: "editor" } }, "GET /api/chats": { sessions: [] }, "GET /api/movil/account": ACCOUNT };
  await mount();
  await act(async () => tell("in"));
  await settle();
  expect(under()!.textContent).toBe("");
});

it("the project's notices are over the chat; what isn't done here opens the web", async () => {
  localStorage.setItem("len:engine", "len");
  const p1 = "/api/projects/p1";
  web = {
    "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] },
    [`GET ${p1}`]: project("p1", "Bakery", "<h1>Hi</h1>"),
    "GET /api/chats": { sessions: [] },
    "POST /api/movil/canvas": { url: "https://lienzo-x.openlen.app/", desktop: true },
    "GET /api/ab": { available: true },
    [`GET ${p1}/len-watch`]: { enabled: true, isOwner: true, settings: {}, incident: null, pendingFix: { incidentId: "i1", branch: "fix" } },
    [`POST ${p1}/len-watch/bring`]: { status: "brought" },
    [`GET ${p1}/event-cards`]: { repliesTo: null, cards: [{ id: "c1", taskId: "e1", taskTitle: "Bookings", title: "Two bookings at once", summary: "Ana and Luis", proposedAction: "Write to Luis", status: "pending", acceptedRowId: null, createdAt: "2026-12-28T10:00:00.000Z", actions: null, dismissNote: null, subjectKey: null, lookedAgain: null }] },
    [`POST ${p1}/event-cards/c1`]: { status: "dismissed" },
    [`GET ${p1}/assistant-requests`]: { cards: [{ id: "r1", assistantId: "a1", assistantName: "Lucía", projectId: "p1", title: "Home delivery", visitors: 5, status: "pending", failure: null, acceptedRowId: null, createdAt: "2026-12-28T10:00:00.000Z", lastAt: "2026-12-28T10:00:00.000Z", decidedAt: null }] },
    [`GET ${p1}/ab`]: { enabled: true, experiments: [{ id: "ab_1", projectId: "p1", name: "Bigger button", hypothesis: "", targetPath: "/", status: "draft", decisionStatus: "none", bringState: null, winnerVariant: null, endedAt: null, metrics: null }] },
  };
  await mount();
  await act(async () => tell("in"));
  await settle();
  const over = host.querySelector<HTMLElement>('[data-stage="len"] [data-chat-notices]')!;
  for (const text of ["Two bookings at once", "Home delivery", "Bigger button"]) expect(over.textContent).toContain(text);

  const sent = () => asked().filter((a) => a.method === "POST").map((a) => a.path);
  await act(async () => over.querySelector<HTMLButtonElement>('[data-len-watch-banner="bring"] button')!.click());
  await settle();
  expect(sent()).toContain(`${p1}/len-watch/bring`);
  // The page changed on the server, without a turn: the picture beside is asked for again.
  await act(async () => void (await new Promise((r) => setTimeout(r, 1000))));
  expect(sent().filter((path) => path === "/api/movil/canvas").length).toBeGreaterThan(1);

  await act(async () => over.querySelector<HTMLButtonElement>("[data-ab-open-compare]")!.click());
  expect(invoke).toHaveBeenCalledWith("open_len", { path: "/en/new?project=p1" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("what is dropped on the window goes up to Len, only while he is in it", async () => {
  localStorage.setItem("len:engine", "len");
  web = { "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] }, "GET /api/projects/p1": project("p1", "Bakery", ""), "GET /api/chats": { sessions: [] }, "POST /api/upload": { url: "https://images.openlen.com/menu.pdf", size: 4 } };
  let drag: (d: unknown) => void = () => {};
  const plain = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, args: never) => {
    if (command === "watch_drags") drag = (d) => (args as { updates: FakeChannel }).updates.onmessage(d as Piece);
    if (command === "read_file") {
      if ((args as { id: string }).id === "2") throw "fileGone";
      return bytes("%PDF");
    }
    return plain(command, args);
  });
  const files = createFiles();
  await mount({ len: createLen(files) });
  await act(async () => tell("in"));
  await settle();
  const stage = () => host.querySelector('[data-stage="len"]')!.textContent;
  await act(async () => drag({ kind: "over" }));
  expect(stage()).toContain("Drop");
  const some = [{ id: "1", name: "menu.pdf", size: 4, image: null }, { id: "2", name: "gone.pdf", size: 4, image: null }, { id: "3", name: "film.mp4", size: 60 * 1024 * 1024, image: null }];
  await act(async () => drag({ kind: "dropped", files: some }));
  await settle();
  await settle();
  // The long one isn't even read.
  expect(invoke.mock.calls.filter(([c]) => c === "read_file").map(([, a]) => (a as { id: string }).id)).toEqual(["1", "2"]);
  expect(asked().filter((a) => a.path === "/api/upload")).toHaveLength(1);
  expect(stage()).toContain("menu.pdf");
  expect(document.body.textContent).toContain("gone.pdf");
  expect(document.body.textContent).toContain("film.mp4");
  // With another chat in front it is for that one.
  await act(async () => host.querySelector<HTMLElement>("[data-to-chats]")!.click());
  await act(async () => drag({ kind: "dropped", files: [some[0]!] }));
  await settle();
  expect(invoke.mock.calls.filter(([c]) => c === "read_file")).toHaveLength(2);
});

it("the logos of the pages Len looked at come through the app, once each; one that has none is its initial", async () => {
  localStorage.setItem("len:engine", "len");
  URL.createObjectURL = vi.fn((b: Blob) => `blob:${b.type}/${b.size}`);
  const sources = [{ url: "https://a.example/one", title: "One" }, { url: "https://b.example/", title: "Two" }];
  const turn = { id: "r1", userText: "Look", assistantReasoning: "Here", status: "applied", appliedAt: 1, actions: [{ tool: "web_search", status: "done", summary: "", sources }] };
  const { project: shop } = project("p1", "Shop", "<h1>x</h1>");
  web = { "GET /api/projects": { projects: [{ id: "p1", title: "Shop" }] }, "GET /api/projects/p1": { project: { ...shop, chatHistory: [turn] } } };
  const answers = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, args: Asked) => {
    if (command !== "ask_len" || !args.path.startsWith("/api/site-logo")) return answers(command, args);
    const found = args.path.endsWith("a.example");
    args.answer.onmessage({ kind: "head", status: found ? 200 : 404, headers: found ? [["content-type", "image/png"]] : [] });
    if (found) args.answer.onmessage(new Uint8Array(3).buffer);
    args.answer.onmessage({ kind: "end", ok: true });
    return null;
  });
  await mount();
  await act(async () => tell("in"));
  await settle();
  const logo = (site: string) => [...host.querySelectorAll<HTMLElement>(`[data-site-logo="${site}"]`)];
  expect(logo("a.example").length).toBeGreaterThan(0);
  for (const l of logo("a.example")) expect(l.querySelector("img")?.getAttribute("src")).toBe("blob:image/png/3");
  for (const l of logo("b.example")) expect([l.querySelector("img"), l.textContent]).toEqual([null, "B"]);
  expect(asked().filter((a) => a.path.startsWith("/api/site-logo")).map((a) => a.path)).toEqual(["/api/site-logo?host=a.example", "/api/site-logo?host=b.example"]);
});

describe("the person's own assistants", () => {
  const look = { v: 1, shape: "round", eyes: "dot", eyewear: "none", accessory: "none", color: "#f59e0b" };
  const lucia = { id: "a1", name: "Lucía", slug: "lucia", look, color: "#f59e0b", tone: "friendly", projectId: "home", projectIds: ["p1"] };
  const HERS = {
    "GET /api/assistants": { assistants: [lucia] },
    "GET /api/assistants/a1/chat": { chatId: "c1", chatHistory: [] },
    "GET /api/chats": { sessions: [{ id: "c1", title: "Hours", lastActiveAt: "2026-12-29T10:00:00.000Z", working: false }] },
    "GET /api/movil/account": ACCOUNT,
  };
  const toHer = () => [...host.querySelectorAll<HTMLElement>('[data-to-her="a1"]')].find((b) => !b.closest("[hidden]"));
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-her="a1"] textarea')!;

  it("🔴 are under the chats once signed in; hers opens beside them and what is sent is for her", async () => {
    web = HERS;
    const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const };
    await mount({ agent: { history, runtime: createFakeRuntime(0) } });
    await settle();
    expect(asked()).toEqual([]);
    expect(toHer()).toBeUndefined();
    await act(async () => tell("in"));
    await settle();
    expect(toHer()!.textContent).toBe("Lucía");
    await act(async () => toHer()!.click());
    await settle();
    expect(box().closest("[hidden]")).toBeNull();
    expect(host.querySelector('[data-her="a1"] [data-assistant-header]')!.textContent).toContain("Lucía");
    expect(toHer()!.getAttribute("aria-current")).toBe("true");
    // Her chats are at the side, and her chat's name on the bar.
    expect(host.querySelector("nav.side")!.textContent).toContain("Hours");
    expect(host.querySelector(".title-bar")!.textContent).toContain("Hours");
    // Nothing of the projects was asked for: with none, it would have made one.
    expect(asked().some((a) => a.path.startsWith("/api/projects") && !a.path.startsWith("/api/projects/home"))).toBe(false);
    expect([localStorage.getItem("len:engine"), localStorage.getItem("len:her")]).toEqual(["len", "a1"]);

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "Hi");
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await settle();
    const sent = asked().filter((a) => a.path === "/api/agent");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(sent[0]!.body), (c) => c.charCodeAt(0))))).toMatchObject({ assistantId: "a1", projectId: "home", prompt: "Hi" });

    await act(async () => host.querySelector<HTMLElement>("[data-her-web]")!.click());
    expect(invoke).toHaveBeenCalledWith("open_len", { path: "/en/assistant/lucia" });
    await act(async () => host.querySelector<HTMLElement>("[data-to-chats]")!.click());
    expect(box().closest("[hidden]")).not.toBeNull();
    expect(localStorage.getItem("len:her")).toBeNull();
    expect(problems).toEqual([]);
  });

  it("🔴 the first message of hers waits in the box, and nothing is sent", async () => {
    localStorage.setItem("len:engine", "len");
    localStorage.setItem("len:her", "a1");
    web = { ...HERS, "GET /api/assistants/a1/chat": { chatId: null, chatHistory: [], startsWith: "Introduce yourself" }, "GET /api/chats": { sessions: [] } };
    first = "in";
    await mount();
    await settle();
    expect(box().closest("[hidden]")).toBeNull();
    expect(box().value).toBe("Introduce yourself");
    expect(asked().some((a) => a.path === "/api/agent")).toBe(false);
  });

  it("goes to Len when she is no longer theirs, and when they sign out", async () => {
    localStorage.setItem("len:engine", "len");
    localStorage.setItem("len:her", "gone");
    web = { ...HERS, "GET /api/projects": { projects: [{ id: "p1", title: "Bakery" }] }, "GET /api/projects/p1": project("p1", "Bakery", "") };
    first = "in";
    await mount();
    await settle();
    expect(host.querySelector('[data-len-project="p1"]')!.closest("[hidden]")).toBeNull();
    await act(async () => toHer()!.click());
    await settle();
    expect(box().closest("[hidden]")).toBeNull();
    await act(async () => tell("out"));
    await settle();
    expect(host.querySelector("[data-her]")).toBeNull();
    expect(host.querySelector('[data-len-sign-in="out"]')!.closest("[hidden]")).toBeNull();
  });

  describe("when there are several", () => {
    const named = (n: number, name: string) => ({ ...lucia, id: `a${n}`, name, slug: `s${n}` });
    const several = (...names: string[]) => ({ ...HERS, "GET /api/assistants": { assistants: names.map((name, i) => named(i + 1, name)) } });
    const seen = <E extends HTMLElement = HTMLElement>(what: string) => [...host.querySelectorAll<E>(what)].filter((e) => !e.closest("[hidden]"));
    const row = () => seen("[data-hers]")[0]!;
    const names = () => seen("[data-to-her]").map((b) => b.textContent);
    const history = { list: async () => [], read: async () => [], rename: async () => {}, remove: async () => "ok" as const };
    const local = async () => { await mount({ agent: { history, runtime: createFakeRuntime(0) } }); await settle(); await act(async () => tell("in")); await settle(); };

    it("🔴 however many they are it is one row, and its menu has them all", async () => {
      web = several("Lucía", "Teacher", "Carlos", "Marta", "Pablo");
      await local();
      expect([seen("[data-hers]").length, names()]).toEqual([1, []]);
      expect(row().textContent).toBe("Your assistants5");
      expect(row().querySelectorAll("[data-assistant-figure]")).toHaveLength(3);
      await act(async () => row().click());
      expect(names()).toEqual(["Lucía", "Teacher", "Carlos", "Marta", "Pablo"]);
      // So few aren't searched.
      expect(seen(".hers-find")).toEqual([]);
      expect(document.activeElement?.textContent).toBe("Lucía");
      await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(document.activeElement?.textContent).toBe("Teacher");
      await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect([names(), document.activeElement === row()]).toEqual([[], true]);
      expect(asked().some((a) => a.path.includes("/chat"))).toBe(false);
    });

    it("with one on screen the row is hers, and another is one press away", async () => {
      web = { ...several("Lucía", "Teacher"), "GET /api/assistants/a2/chat": { chatId: null, chatHistory: [] } };
      await local();
      await act(async () => row().click());
      await act(async () => toHer()!.click());
      await settle();
      expect([row().textContent, row().getAttribute("aria-current"), row().getAttribute("aria-label")]).toEqual(["Lucía2", "true", "Your assistants: Lucía"]);
      await act(async () => row().click());
      expect(seen("[data-to-her]").map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
      await act(async () => seen('[data-to-her="a2"]')[0]!.click());
      await settle();
      expect(host.querySelector('[data-her="a2"]')!.closest("[hidden]")).toBeNull();
      expect(row().textContent).toBe("Teacher2");
    });

    it("one that answers is marked, also from other chats, until she ends", async () => {
      web = { ...several("Lucía", "Teacher"), "POST /api/agent": HOLD };
      await local();
      await act(async () => row().click());
      await act(async () => toHer()!.click());
      await settle();
      expect(seen("[data-her-working]")).toEqual([]);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "Hi");
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await act(async () => seen("[data-to-chats]")[0]!.click());
      expect(row().querySelector("[data-her-working]")).not.toBeNull();
      await act(async () => row().click());
      expect(seen("[data-to-her]").map((b) => b.querySelector("[data-her-working]") !== null)).toEqual([true, false]);
      const { answer } = asked().find((a) => a.path === "/api/agent")!;
      await act(async () => {
        answer.onmessage({ kind: "head", status: 200, headers: [["content-type", "text/event-stream"]] });
        answer.onmessage(bytes(`event: done\ndata: ${JSON.stringify({ text: "Hello" })}\n\n`));
        answer.onmessage({ kind: "end", ok: true });
      });
      await settle();
      expect(seen("[data-her-working]")).toEqual([]);
    });

    it("many are searched, without minding the accents", async () => {
      web = several("Lucía", ...Array.from({ length: 11 }, (_, i) => `Shop ${i + 1}`));
      await local();
      await act(async () => row().click());
      const find = seen<HTMLInputElement>(".hers-find input")[0]!;
      expect(document.activeElement).toBe(find);
      const type = (says: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(find, says);
        find.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await type("zzz");
      expect([names(), seen(".hers-none")[0]!.textContent]).toEqual([[], "None has that name."]);
      await type("lucia");
      expect(names()).toEqual(["Lucía"]);
      await act(async () => void find.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await settle();
      expect(host.querySelector('[data-her="a1"]')!.closest("[hidden]")).toBeNull();
    });
  });

  it("without OpenLen it says so, tries again and lets go back", async () => {
    localStorage.setItem("len:engine", "len");
    localStorage.setItem("len:her", "a1");
    first = "in";
    await mount();
    await settle();
    const wait = () => host.querySelector<HTMLElement>("[data-her-wait]")!;
    expect(wait().textContent).toContain("can't be reached");
    expect(wait().querySelector("[data-to-chats]")).not.toBeNull();
    web = HERS;
    await act(async () => button("Try again", wait()).click());
    await settle();
    expect(box().closest("[hidden]")).toBeNull();
  });
});
