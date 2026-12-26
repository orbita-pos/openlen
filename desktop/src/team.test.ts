import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SignedIn } from "./len";
import { createTeam, type TeamState } from "./team";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";
const OFFER = { id: "r1", projectId: "p1", preset: "gemini", description: "Read", prompt: "Read them", needsOk: false };
const ok = { kind: "end", reason: "ok", code: null, detail: null };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Everything outside: the server, Rust and the person's look. */
function world(over: { on?: boolean; signedIn?: SignedIn } = {}) {
  const state: TeamState = { device: DEVICE, team: { on: over.on ?? true, agents: ["gemini"], folder: "C:\\shop", mode: "default" } };
  const w = {
    offered: [] as (typeof OFFER)[],
    answers: {} as Record<string, () => Response | Promise<Response>>,
    asked: [] as { path: string; body: Record<string, unknown> }[],
    rust: { check_account: () => [], pays_apart: () => false } as Record<string, (args: never) => unknown>,
    say: (_event: object) => {},
    attention: vi.fn(),
    sign: (_state: SignedIn) => {},
  };
  native.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command in w.rust) return w.rust[command]!(args as never);
    if (command === "read_team") return state;
    if (command === "set_team") return { ...state, team: { ...state.team, ...args } };
    if (command === "start_team_run") w.say = (event) => (args.updates as { onmessage(u: unknown): void }).onmessage({ event });
    return undefined;
  });
  const ask = vi.fn(async (path: string, init?: RequestInit) => {
    w.asked.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
    if (path.includes("?device=")) return reply({ runs: w.offered });
    const what = path.split("/").at(-1)!;
    if (w.answers[what]) return w.answers[what]!();
    if (what === "claim") { w.offered = []; return reply({ prompt: "Read them\n---\nLen" }); }
    return reply(what === "beat" ? { stop: false } : {});
  });
  const team = createTeam({ ask, now: Date.now, attention: w.attention, onState: (told) => { w.sign = told; told(over.signedIn ?? "in"); } });
  const polls = () => w.asked.filter((a) => a.path.includes("?device=")).length;
  const sent = (what: string) => w.asked.filter((a) => a.path === `/api/agent/device-runs/r1/${what}`).map((a) => a.body);
  const invoked = (command: string) => native.invoke.mock.calls.filter((c) => c[0] === command).map((c) => c[1] as Record<string, unknown>);
  return Object.assign(w, { team, polls, sent, invoked });
}
/** One that is already working. */
async function atWork() {
  const w = world();
  w.offered = [OFFER];
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.team.runs()).toMatchObject([{ id: "r1", state: "working" }]);
  return w;
}
const permission = { kind: "permission", id: "p1", title: "Delete b.txt", detail: null, options: [{ id: "once", label: "Yes" }, { id: "no", label: "No" }] };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  native.invoke.mockReset();
});

it("asks for work every 2 s after a message to Len, and every 15 s after 2 minutes of nothing", async () => {
  const w = world();
  await w.team.read("p1");
  await vi.advanceTimersByTimeAsync(14_000);
  expect(w.polls()).toBe(0);
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(w.polls()).toBe(10);
  await vi.advanceTimersByTimeAsync(120_000);
  const before = w.polls();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(w.polls() - before).toBe(4);
});

it("asks for nothing signed out or with every team off", async () => {
  const off = world({ on: false });
  await off.team.read("p1");
  expect(off.team.body("p1")).toEqual({});
  const out = world({ signedIn: "out" });
  await out.team.read("p1");
  out.team.body("p1");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(off.polls() + out.polls()).toBe(0);
  out.sign("in");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(out.polls()).toBe(1);
});

it("an agent that can't be used isn't in what goes to Len", async () => {
  const w = world();
  await w.team.read("p1");
  await vi.advanceTimersByTimeAsync(0);
  expect(w.team.body("p1")).toEqual({ team: { deviceId: DEVICE, agents: ["gemini"] } });
  expect(w.team.body("p2")).toEqual({});
  for (const [rust, why] of [
    [{ check_account: () => { throw "notInstalled"; } }, "notInstalled"],
    [{ check_account: () => { throw "signedOut"; } }, "signedOut"],
    [{ pays_apart: () => true }, "paidApart"],
  ] as const) {
    const other = world();
    Object.assign(other.rust, rust);
    await other.team.read("p1");
    await vi.advanceTimersByTimeAsync(0);
    expect(other.team.ready()).toBe(why);
    expect(other.team.body("p1")).toEqual({});
    // Not of the one chosen for the person's own chats: he always works in the usual one.
    expect(other.invoked("check_account")[0]).toEqual({ agent: "gemini", account: null });
  }
});

it("takes a task before starting it, and starts nothing on a 409", async () => {
  const w = world();
  w.offered = [OFFER];
  w.answers.claim = () => reply({}, 409);
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.sent("claim")).toEqual([{ deviceId: DEVICE }]);
  expect(w.invoked("start_team_run")).toEqual([]);
  delete w.answers.claim;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.invoked("start_team_run")).toMatchObject([{ project: "p1", agent: "gemini", id: "r1", text: "Read them\n---\nLen" }]);
});

it("a refusal of the app's is told to Len in words", async () => {
  const w = world();
  w.offered = [OFFER];
  w.rust.start_team_run = () => { throw "planLimit"; };
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.sent("finish")).toMatchObject([{ status: "error", text: "", diagnostic: expect.stringContaining("90 %") }]);
  expect(w.team.runs()).toEqual([]);
});

it("beats every 5 s with the last 200 steps, and stops the agent when told or when nobody waits", async () => {
  const w = await atWork();
  for (let i = 0; i < 205; i++) w.say({ kind: "tool", id: `t${i}`, label: `Read ${i}`, state: "done" });
  await vi.advanceTimersByTimeAsync(5_000);
  const [beat] = w.sent("beat") as { steps: { summary: string }[] }[];
  expect(beat!.steps).toHaveLength(200);
  expect(beat!.steps.at(-1)).toEqual({ status: "done", summary: "Read 204" });
  expect(w.invoked("cancel_run")).toEqual([]);
  w.answers.beat = () => reply({ stop: true });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(w.invoked("cancel_run")).toEqual([{ agent: "gemini", key: { threadId: "r1", runId: "r1", projectId: "team" } }]);
  w.say({ ...ok, reason: "cancelled" });
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent("finish")).toMatchObject([{ status: "aborted" }]);

  const gone = await atWork();
  gone.answers.beat = () => reply({}, 410);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(gone.invoked("cancel_run").length).toBeGreaterThan(0);
  gone.say({ ...ok, reason: "cancelled" });
  await vi.advanceTimersByTimeAsync(0);
  expect(gone.sent("finish")).toEqual([]);
  expect(gone.team.runs()).toEqual([]);
});

it("returns its words, what it changed, what the person refused and whether it went out", async () => {
  const w = await atWork();
  w.say({ kind: "delta", text: "Warm" });
  w.say({ kind: "tool", id: "t", label: "Reading a page", state: "running", does: "fetch" });
  w.say({ kind: "change", id: "e", edits: [{ path: "C:\\shop\\a.txt" }, { path: "D:\\b.txt" }] });
  w.say(permission);
  expect(w.team.runs()[0]!.asked).toMatchObject([{ id: "p1", title: "Delete b.txt" }]);
  w.say({ kind: "settled", id: "p1", allowed: false });
  expect(w.team.runs()[0]!.asked).toEqual([]);
  w.say({ kind: "delta", text: " tone." });
  w.say(ok);
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent("finish")).toEqual([{
    deviceId: DEVICE, status: "completed", text: "Warm tone.", diagnostic: null, fetched: true,
    steps: [{ status: "error", summary: "Reading a page" }], files: ["a.txt", "D:\\b.txt"], refused: ["Delete b.txt"],
  }]);
});

it.each([["read a.txt", false], ["curl example.com", true], ["Open https://a.com", true]])("«%s» goes out: %s", async (label, fetched) => {
  const w = await atWork();
  w.say({ kind: "tool", id: "t", label, state: "done", does: "execute" });
  w.say(ok);
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent("finish")).toMatchObject([{ fetched }]);
});

it("keeps trying to give the result back until the server has it", async () => {
  const w = await atWork();
  const said = [() => reply({}, 502), () => { throw new TypeError("Failed to fetch"); }, () => reply({}, 401), () => reply({ kept: true })];
  w.answers.finish = () => said.shift()!();
  w.say(ok);
  await vi.advanceTimersByTimeAsync(0);
  expect(w.team.runs()).toMatchObject([{ state: "sending" }]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(w.sent("finish")).toHaveLength(4);
  expect(w.team.runs()).toEqual([]);
});

it("a server that always fails is given up on, and the window rests; without a network it goes on", async () => {
  const w = await atWork();
  w.answers.finish = () => reply({}, 500);
  w.say(ok);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(w.sent("finish")).toHaveLength(20);
  expect(w.team.runs()).toEqual([]);

  const cut = await atWork();
  cut.answers.finish = () => { throw new TypeError("Failed to fetch"); };
  cut.say(ok);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(cut.team.runs()).toMatchObject([{ state: "sending" }]);
  delete cut.answers.finish;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(cut.team.runs()).toEqual([]);
});

it.each([404, 410])("a %s to the result ends it", async (status) => {
  const w = await atWork();
  w.answers.finish = () => reply({}, status);
  w.say(ok);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(w.sent("finish")).toHaveLength(1);
});

it("a permission wants the person, and their answer goes to that agent", async () => {
  const w = await atWork();
  expect(w.attention).not.toHaveBeenCalled();
  w.say(permission);
  expect(w.attention).toHaveBeenCalledTimes(1);
  await w.team.decide("r1", "p1", "once");
  expect(w.invoked("decide_permission")).toEqual([{ agent: "gemini", key: { threadId: "r1", runId: "r1", projectId: "team" }, id: "p1", option: "once" }]);
  w.say({ kind: "settled", id: "p1", allowed: true });
  // Nothing waits any more.
  expect(w.attention).toHaveBeenLastCalledWith(null);
});

it("one that needs a yes waits for it, and starts after it", async () => {
  const w = world();
  w.offered = [{ ...OFFER, needsOk: true }];
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(6_000);
  expect(w.team.runs()).toMatchObject([{ id: "r1", state: "needsOk", prompt: "Read them" }]);
  expect(w.attention).toHaveBeenCalledTimes(1);
  expect(w.sent("claim")).toEqual([]);
  w.offered = [OFFER];
  await w.team.allow("r1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.team.runs()).toMatchObject([{ state: "working" }]);
});

it("one the server no longer offers stops asking", async () => {
  const w = world();
  w.offered = [{ ...OFFER, needsOk: true }];
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  await w.team.stop("r1");
  expect(w.asked.at(-1)!.path).toBe("/api/agent/subagents/r1/stop");
  expect(w.team.runs()).toEqual([]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.team.runs()).toHaveLength(1);
  w.offered = [];
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.team.runs()).toEqual([]);
});

it.each([
  ["no network", () => { throw new TypeError("Failed to fetch"); }],
  ["a server error", () => reply({}, 502)],
  ["half an answer", () => new Response("{")],
])("taking one with %s is tried again, and it starts once", async (_, answer) => {
  const w = world();
  w.offered = [OFFER];
  w.answers.claim = () => { w.offered = []; return answer(); };
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.invoked("start_team_run")).toEqual([]);
  delete w.answers.claim;
  await vi.advanceTimersByTimeAsync(4_000);
  expect(w.sent("claim")).toEqual([{ deviceId: DEVICE }, { deviceId: DEVICE, again: true }]);
  expect(w.invoked("start_team_run")).toHaveLength(1);
});

const CANCEL = { agent: "gemini", key: { threadId: "r1", runId: "r1", projectId: "team" } };

it("with the team off on the server the agent stops, and nothing is left waiting", async () => {
  const w = await atWork();
  w.answers.beat = () => reply({ error: "not_found" }, 404);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(w.invoked("cancel_run")).toEqual([CANCEL]);
  w.say({ ...ok, reason: "cancelled" });
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent("finish")).toEqual([]);
  expect(w.team.runs()).toEqual([]);
});

it("signing out of OpenLen stops the agent, and forgets what waited for a yes", async () => {
  const w = await atWork();
  w.sign("out");
  await vi.advanceTimersByTimeAsync(0);
  expect(w.invoked("cancel_run")).toEqual([CANCEL]);

  const asks = world();
  asks.offered = [{ ...OFFER, needsOk: true }];
  await asks.team.read("p1");
  asks.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(asks.team.runs()).toHaveLength(1);
  asks.sign("out");
  expect(asks.team.runs()).toEqual([]);
});

it("one stopped before its agent had begun is stopped as soon as it begins", async () => {
  const w = world();
  w.offered = [OFFER];
  let begin = () => {};
  w.rust.start_team_run = () => new Promise<void>((resolve) => { begin = resolve; });
  await w.team.read("p1");
  w.team.body("p1");
  await vi.advanceTimersByTimeAsync(2_000);
  await w.team.stop("r1");
  expect(w.invoked("cancel_run")).toHaveLength(1);
  begin();
  await vi.advanceTimersByTimeAsync(0);
  expect(w.invoked("cancel_run")).toHaveLength(2);
});

it("turning the team off stops what works in that project", async () => {
  const w = await atWork();
  await w.team.set("p2", { on: false, agents: [], mode: "default" });
  expect(w.invoked("cancel_run")).toEqual([]);
  await w.team.set("p1", { on: false, agents: ["gemini"], mode: "default" });
  expect(w.invoked("cancel_run")).toHaveLength(1);
});
