// @vitest-environment node
//
// A task from Len's hand to his ear: the server's own code over real Postgres (PGlite), this window's, and an agent
// that does what the test says.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { CREATE_AGENT_CHATS } from "@/scripts/agent-chats-migrate-sql";
import { ALTER_SUBAGENT_RUNS, CREATE_SUBAGENTS } from "@/scripts/subagents-migrate-sql";

const fake = vi.hoisted(() => ({ db: null as unknown, invoke: vi.fn(), wake: vi.fn(), chatIsLive: false, Channel: class { onmessage: (update: unknown) => void = () => {}; } }));
vi.mock("server-only", () => ({}));
vi.mock("@tauri-apps/api/core", () => fake);
vi.mock("@/lib/db", async () => ({ schema: await import("@/lib/db/schema"), get db() { return fake.db; } }));
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: async () => "u1" }));
vi.mock("@/lib/agent/direcciones", () => ({ hayTurnoVivoEnElChat: () => fake.chatIsLive }));
vi.mock("@/lib/agent/turnos-desde-el-servidor", () => ({ launchSubagentNoticeTurn: fake.wake }));
vi.mock("@/lib/agent/local-team/enabled", async (real) => ({ ...(await real<object>()), localTeamEnabled: () => true }));

import { GET } from "@/app/api/agent/device-runs/route";
import { POST as allow } from "@/app/api/agent/device-runs/[id]/allow/route";
import { POST as beat } from "@/app/api/agent/device-runs/[id]/beat/route";
import { POST as claim } from "@/app/api/agent/device-runs/[id]/claim/route";
import { POST as finish } from "@/app/api/agent/device-runs/[id]/finish/route";
import { deliverAfterRestart, queueOwed } from "@/lib/agent/local-team/deliver";
import { createDeviceLauncher } from "@/lib/agent/local-team/launcher";
import * as store from "@/lib/agent/local-team/store";
import { takeNotices } from "@/lib/agent/subagents/registry";
import { runById, runsOfRow } from "@/lib/agent/subagents/store";
import { createTeam } from "./team";

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";
const routes = { allow, beat, claim, finish } as Record<string, typeof claim>;
const KEY = "p1:c1";
let pg: PGlite;
let say: (event: object) => void;
let lost = 0;

beforeAll(async () => {
  pg = new PGlite();
  await pg.query(`CREATE TABLE "projects" ("id" text PRIMARY KEY)`);
  await pg.query(`INSERT INTO "projects" VALUES ('p1')`);
  for (const statement of [...CREATE_SUBAGENTS, ...ALTER_SUBAGENT_RUNS]) await pg.query(statement);
  await pg.query(`CREATE TABLE "projectChatMessages" ("id" text PRIMARY KEY, "projectId" text NOT NULL, "conversation" text, "transcript" jsonb, "actions" jsonb, "origen" jsonb)`);
  for (const statement of CREATE_AGENT_CHATS) await pg.query(statement);
  fake.db = drizzle(pg, { schema });
}, 60_000);
beforeEach(async () => {
  await pg.query(`TRUNCATE "subagentRuns", "projectChatMessages", "agentChats"`);
  await pg.query(`INSERT INTO "projectChatMessages" ("id", "projectId", "conversation") VALUES ('row1', 'p1', 'c1')`);
  await pg.query(`INSERT INTO "agentChats" ("id", "projectId") VALUES ('c1', 'p1')`);
  takeNotices(KEY);
  lost = 0;
  fake.chatIsLive = false;
  fake.wake.mockReset();
  fake.invoke.mockReset().mockImplementation(async (command: string, args: { updates: { onmessage(u: unknown): void } }) => {
    if (command === "read_team") return { device: DEVICE, team: { on: true, agents: ["gemini"], folder: "C:\\shop", mode: "default" } };
    if (command === "start_team_run") say = (event) => args.updates.onmessage({ event });
    return command === "list_threads" ? [] : false;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"] });
});
afterEach(() => vi.useRealTimers());

/** The window's requests, to the server's routes. `lost` answers never arrive. */
const ask = async (path: string, init?: RequestInit) => {
  const req = new Request(`http://localhost${path}`, init);
  const [, id, what] = /device-runs\/([^/]+)\/(\w+)$/.exec(path) ?? [];
  const res = what ? await routes[what]!(req, { params: Promise.resolve({ id: id! }) }) : await GET(req);
  if (what === "finish" && lost-- > 0) throw new TypeError("Failed to fetch");
  return res;
};
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 500) {
    await vi.advanceTimersByTimeAsync(500);
    await new Promise((r) => setImmediate(r));
    await pg.query("SELECT 1");
  }
};
async function until(done: () => boolean) {
  for (let i = 0; i < 60 && !done(); i++) await pass(500);
  expect(done()).toBe(true);
}
async function window() {
  const team = createTeam({ ask, now: () => performance.now(), attention: () => {}, onState: (told) => told("in") });
  await team.read("p1");
  team.body("p1");
  return team;
}
async function give(foreign = false) {
  const launcher = createDeviceLauncher({
    projectId: "p1", chatRowId: "row1", turnId: "t1", personId: "u1", foreign: async () => foreign,
    launch: { team: { deviceId: DEVICE, agents: ["gemini"], askRowId: "row1" }, conversationId: "c1", effort: null, locale: "en", timeZone: "UTC" },
  }, { store, newId: () => "r1" });
  expect(await launcher.launch({ preset: "gemini", description: "Tone", prompt: "Read them", planMode: false })).toEqual({ ok: true, id: "r1" });
}
const OK = { kind: "end", reason: "ok", code: null, detail: null };
/** What the turn that was woken tells Len. */
const told = () => fake.wake.mock.calls.flatMap(([p]) => (p as { takeNotices(): { text: string }[] }).takeNotices()).map((n) => n.text);

it("given, taken, asked about, done and told once", async () => {
  await give();
  const team = await window();
  await until(() => team.runs()[0]?.state === "working" && say !== undefined);
  say({ kind: "tool", id: "t", label: "Read a.txt", state: "done" });
  say({ kind: "permission", id: "a", title: "Write b.txt", options: [{ id: "no", label: "No" }] });
  await until(() => team.runs()[0]!.asked.length === 1);
  await pass(6_000);
  expect(await runById("r1")).toMatchObject({ status: "running", toolUses: 1 });
  // What its card is painted with.
  expect(await runsOfRow("p1", "row1")).toMatchObject([{ executor: "device", prompt: "Read them", actions: [{ tool: "device_step", summary: "Read a.txt" }] }]);
  say({ kind: "settled", id: "a", allowed: false });
  say({ kind: "delta", text: "Warm and short." });
  say(OK);
  await until(() => team.runs().length === 0);
  expect(await runById("r1")).toMatchObject({ status: "completed", finalText: "Warm and short.", outcome: { files: [], refused: ["Write b.txt"], fetched: false } });
  const [notice, ...more] = told();
  expect(more).toEqual([]);
  expect(notice).toContain("Warm and short.");
  expect(notice).toContain("Write b.txt");
});

it("an answer that got lost is sent again and told once", async () => {
  await give();
  const team = await window();
  await until(() => team.runs()[0]?.state === "working");
  lost = 2;
  say({ kind: "delta", text: "Warm." });
  say(OK);
  await until(() => team.runs().length === 0);
  expect(fake.wake).toHaveBeenCalledTimes(1);
  expect(told()).toHaveLength(1);
});

it("a server that restarts before telling it tells it once", async () => {
  fake.chatIsLive = true;
  await give();
  const team = await window();
  await until(() => team.runs()[0]?.state === "working");
  say({ kind: "delta", text: "Warm." });
  say(OK);
  await until(() => team.runs().length === 0);
  // The queue was that process's.
  takeNotices(KEY);
  fake.chatIsLive = false;
  await deliverAfterRestart();
  await deliverAfterRestart();
  expect(told()).toHaveLength(1);
  await until(() => true);
  await deliverAfterRestart();
  expect(fake.wake).toHaveBeenCalledTimes(1);
});

it("a window closed halfway: it is closed, Len isn't woken and hears of it with the next message", async () => {
  await give();
  await store.claimRun("r1", "u1", DEVICE);
  expect(await store.expireRuns(new Date(Date.now() + 121_000))).toBe(1);
  await deliverAfterRestart();
  expect(fake.wake).not.toHaveBeenCalled();
  await queueOwed("p1", "c1", KEY, []);
  await queueOwed("p1", "c1", KEY, []);
  expect(takeNotices(KEY).map((n) => n.text)).toEqual([expect.stringContaining("stopped answering")]);
});

it("where others wrote, nothing starts until the person says yes", async () => {
  await give(true);
  const team = await window();
  await until(() => team.runs()[0]?.state === "needsOk");
  await pass(4_000);
  expect(fake.invoke.mock.calls.map(([c]) => c)).not.toContain("start_team_run");
  await team.allow("r1");
  await until(() => team.runs()[0]?.state === "working");
});
