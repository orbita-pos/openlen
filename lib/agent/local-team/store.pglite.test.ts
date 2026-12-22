// @vitest-environment node
//
// The tasks Len gives to the person's computer, against real Postgres (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { CREATE_AGENT_CHATS } from "@/scripts/agent-chats-migrate-sql";

const base = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return { schema: s, get db() { return base.db; } };
});

const { ALTER_SUBAGENT_RUNS, CREATE_SUBAGENTS } = await import("@/scripts/subagents-migrate-sql");
const store = await import("./store");
const runs = await import("@/lib/agent/subagents/store");

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";
const OTHER = "00000000-2a44-4c7e-9d5a-1b2c3d4e5f60";
const LAUNCH = { team: { deviceId: DEVICE, agents: ["gemini"] as const, askRowId: "row1" }, conversationId: "c1", effort: null, locale: "es", timeZone: "Europe/Madrid" };
const RUN = { projectId: "p1", chatRowId: "row1", turnId: "t1", personId: "u1", preset: "gemini", description: "Read the texts", prompt: "Read them", forked: false, planMode: false };
const make = (id: string, more: Partial<Parameters<typeof store.createDeviceRun>[0]> = {}) => store.createDeviceRun({ id, ...RUN, deviceId: DEVICE, needsOk: false, launch: LAUNCH, ...more });
const DONE = { status: "completed" as const, text: "Warm and short.", diagnostic: null, steps: [], outcome: { files: ["a.txt"], refused: [], fetched: false } };
const later = (ms: number) => new Date(Date.now() + ms);
let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  await pg.query(`CREATE TABLE "projects" ("id" text PRIMARY KEY)`);
  await pg.query(`INSERT INTO "projects" VALUES ('p1')`);
  for (const statement of [...CREATE_SUBAGENTS, ...ALTER_SUBAGENT_RUNS, ...ALTER_SUBAGENT_RUNS]) await pg.query(statement);
  await pg.query(`CREATE TABLE "projectChatMessages" ("id" text PRIMARY KEY, "projectId" text NOT NULL, "conversation" text, "transcript" jsonb, "actions" jsonb, "origen" jsonb, "autorId" text)`);
  for (const statement of CREATE_AGENT_CHATS) await pg.query(statement);
  base.db = drizzle(pg, { schema });
});
beforeEach(async () => {
  await pg.query(`TRUNCATE "subagentRuns", "projectChatMessages", "agentChats"`);
  await pg.query(`INSERT INTO "projectChatMessages" ("id", "projectId", "conversation") VALUES ('row1', 'p1', 'c1'), ('row2', 'p1', 'c2')`);
  await pg.query(`INSERT INTO "agentChats" ("id", "projectId") VALUES ('c1', 'p1'), ('c2', 'p1')`);
});

it("only its person and its computer see it and can claim it, once", async () => {
  await make("r1");
  expect(await store.pendingFor("u2", DEVICE)).toEqual([]);
  expect(await store.pendingFor("u1", OTHER)).toEqual([]);
  expect(await store.pendingFor("u1", DEVICE)).toEqual([{ id: "r1", projectId: "p1", preset: "gemini", description: "Read the texts", prompt: "Read them", needsOk: false }]);
  expect(await store.claimRun("r1", "u2", DEVICE)).toBe(false);
  expect(await store.claimRun("r1", "u1", OTHER)).toBe(false);
  expect((await Promise.all([store.claimRun("r1", "u1", DEVICE), store.claimRun("r1", "u1", DEVICE)])).sort()).toEqual([false, true]);
  expect(await store.pendingFor("u1", DEVICE)).toEqual([]);
});

it("one waiting for the person's yes can't be claimed until it is allowed", async () => {
  await make("r1", { needsOk: true });
  expect((await store.pendingFor("u1", DEVICE))[0]?.needsOk).toBe(true);
  expect(await store.claimRun("r1", "u1", DEVICE)).toBe(false);
  expect(await store.allowRun("r1", "u2", DEVICE)).toBe(false);
  expect(await store.allowRun("r1", "u1", DEVICE)).toBe(true);
  expect(await store.allowRun("r1", "u1", DEVICE)).toBe(false);
  expect(await store.claimRun("r1", "u1", DEVICE)).toBe(true);
});

it("finishing twice gives the row only the first time, and never to another", async () => {
  await make("r1");
  expect(await store.finishRun("r1", "u1", DEVICE, DONE)).toBeNull(); // nobody took it
  await store.claimRun("r1", "u1", DEVICE);
  expect(await store.finishRun("r1", "u2", DEVICE, DONE)).toBeNull();
  expect(await store.finishRun("r1", "u1", OTHER, DONE)).toBeNull();
  expect(await store.finishRun("r1", "u1", DEVICE, DONE)).toMatchObject({ status: "completed", finalText: "Warm and short.", outcome: DONE.outcome, launch: LAUNCH });
  expect(await store.finishRun("r1", "u1", DEVICE, { ...DONE, text: "again" })).toBeNull();
  expect((await runs.runById("r1"))?.finalText).toBe("Warm and short.");
});

it("nobody took it in 60 s", async () => {
  await make("r1");
  expect(await store.expireRuns(later(59_000))).toBe(0);
  expect(await store.expireRuns(later(61_000))).toBe(1);
  expect(await runs.runById("r1")).toMatchObject({ status: "aborted", diagnostic: store.NOT_CLAIMED });
});

it("no yes in 30 minutes, and the 60 s begin with the yes", async () => {
  await make("r1", { needsOk: true });
  await make("r2", { needsOk: true });
  expect(await store.expireRuns(later(29 * 60_000))).toBe(0);
  await store.allowRun("r2", "u1", DEVICE);
  expect(await store.expireRuns(later(59_000))).toBe(0);
  expect(await store.expireRuns(later(31 * 60_000))).toBe(2);
  expect((await runs.runById("r1"))?.diagnostic).toBe(store.NOT_APPROVED);
  expect((await runs.runById("r2"))?.diagnostic).toBe(store.NOT_CLAIMED);
});

it("no beat in 2 minutes: interrupted; a beat or a late result brings it back only while Len hasn't read it", async () => {
  await make("r1");
  await make("r2");
  for (const id of ["r1", "r2"]) await store.claimRun(id, "u1", DEVICE);
  expect(await store.expireRuns(later(119_000))).toBe(0);
  expect(await store.expireRuns(later(121_000))).toBe(2);
  expect((await runs.runById("r1"))?.diagnostic).toBe(store.COMPUTER_GONE);
  expect(await store.beat("r1", "u1", DEVICE, [])).toBe("ok");
  expect(await runs.runById("r1")).toMatchObject({ status: "running", diagnostic: null, settledAt: null });
  expect((await store.finishRun("r2", "u1", DEVICE, DONE))?.status).toBe("completed");
  await store.expireRuns(later(500_000));
  await runs.markNoticeDelivered("r1");
  expect(await store.finishRun("r1", "u1", DEVICE, DONE)).toBeNull();
  expect(await store.beat("r1", "u1", DEVICE, [])).toBe("gone");
});

it("leaves the server's own runs alone", async () => {
  await runs.createRun({ id: "s1", ...RUN, preset: "Explore" });
  expect(await store.expireRuns(later(9_999_999))).toBe(0);
  expect(await store.claimRun("s1", "u1", DEVICE)).toBe(false);
  expect(await store.finishRun("s1", "u1", DEVICE, DONE)).toBeNull();
  expect(await store.requestStop("s1")).toBe("no");
  expect(await store.hasRunningDeviceRun(DEVICE)).toBe(false);
});

it("a beat keeps the steps, says to stop, and says gone when its chat was deleted", async () => {
  await make("r1");
  await store.claimRun("r1", "u1", DEVICE);
  const steps = [{ tool: "device_step" as const, status: "done" as const, summary: "Read a.txt" }];
  expect(await store.beat("r1", "u1", DEVICE, steps)).toBe("ok");
  expect(await runs.runById("r1")).toMatchObject({ actions: steps, toolUses: 1 });
  expect(await store.beat("r1", "u2", DEVICE, steps)).toBe("gone");
  expect(await store.requestStop("r1")).toBe("asked");
  expect(await store.beat("r1", "u1", DEVICE, steps)).toBe("stop");
  await pg.query(`UPDATE "agentChats" SET "deletedAt" = now()`);
  expect(await store.beat("r1", "u1", DEVICE, steps)).toBe("gone");
});

it("stopping one nobody took ends it there", async () => {
  await make("r1");
  expect(await store.requestStop("r1")).toBe("stopped");
  expect(await store.requestStop("r1")).toBe("no");
  expect(await store.claimRun("r1", "u1", DEVICE)).toBe(false);
});

it("counts what one message started, and what is owed to each chat", async () => {
  await make("r1");
  await make("r2", { chatRowId: "row2", launch: { ...LAUNCH, conversationId: "c2" } });
  await make("r3", { launch: { ...LAUNCH, team: { ...LAUNCH.team, askRowId: "other" } } });
  expect(await store.countForAsk("p1", "row1")).toBe(2);
  expect(await store.hasRunningDeviceRun(DEVICE)).toBe(true);
  expect(await store.hasRunningDeviceRun(OTHER)).toBe(false);
  await store.expireRuns(later(61_000));
  expect((await store.undeliveredOfChat("p1", "c1")).map((r) => r.id).sort()).toEqual(["r1", "r3"]);
  await runs.markNoticeDelivered("r1");
  expect((await store.undeliveredOfChat("p1", "c1")).map((r) => r.id)).toEqual(["r3"]);
});

it("a text that is too long keeps its beginning and its end", async () => {
  await make("r1");
  await store.claimRun("r1", "u1", DEVICE);
  const r = await store.finishRun("r1", "u1", DEVICE, { ...DONE, text: `START${"x".repeat(50_000)}END` });
  expect(r!.finalText!.length).toBeLessThanOrEqual(30_000);
  expect(r!.finalText).toMatch(/^START[\s\S]*END$/);
});

it("knows whether a chat, its children or its agents read strangers' words", async () => {
  const has = () => store.chatHasForeignText("p1", "c1", "u1");
  const search = { mensajes: [{ role: "assistant", content: "", functionCalls: [{ name: "web_search", args: { query: "x" } }] }] };
  expect(await has()).toBe(false);
  await pg.query(`UPDATE "projectChatMessages" SET "transcript" = $1 WHERE "id" = 'row2'`, [JSON.stringify(search)]);
  expect(await has()).toBe(false); // another chat
  await pg.query(`UPDATE "projectChatMessages" SET "transcript" = $1 WHERE "id" = 'row1'`, [JSON.stringify(search)]);
  expect(await has()).toBe(true);
  await pg.query(`UPDATE "projectChatMessages" SET "transcript" = null, "actions" = '[{"tool":"web_fetch","status":"done","summary":""}]' WHERE "id" = 'row1'`);
  expect(await has()).toBe(true);
  await pg.query(`UPDATE "projectChatMessages" SET "actions" = null, "origen" = '{"kind":"event_task"}' WHERE "id" = 'row1'`);
  expect(await has()).toBe(true);
  await pg.query(`UPDATE "projectChatMessages" SET "origen" = '{"kind":"subagents","ids":[]}' WHERE "id" = 'row1'`);
  expect(await has()).toBe(false);
  // Another member's words are a stranger's to this computer; the person's own aren't.
  await pg.query(`UPDATE "projectChatMessages" SET "autorId" = 'u2' WHERE "id" = 'row1'`);
  expect(await has()).toBe(true);
  await pg.query(`UPDATE "projectChatMessages" SET "autorId" = 'u1' WHERE "id" = 'row1'`);
  expect(await has()).toBe(false);
  await runs.createRun({ id: "s1", ...RUN, preset: "Explore" });
  await runs.saveProgress("s1", { transcript: null, actions: [{ tool: "web_fetch", status: "done", summary: "" }], toolUses: 1, durationMs: 1 });
  expect(await has()).toBe(true);
  await pg.query(`TRUNCATE "subagentRuns"`);
  await make("r1");
  await store.claimRun("r1", "u1", DEVICE);
  await store.finishRun("r1", "u1", DEVICE, { ...DONE, outcome: { files: [], refused: [], fetched: true } });
  expect(await has()).toBe(true);
});

it("with the team off on the server, what was left ends at once, and a late beat doesn't bring it back", async () => {
  await make("r1");
  await store.claimRun("r1", "u1", DEVICE);
  await runs.createRun({ id: "s1", ...RUN, preset: "Explore" });
  expect(await store.closeAll()).toBe(1);
  expect(await runs.runById("r1")).toMatchObject({ status: "aborted", diagnostic: store.TURNED_OFF });
  expect(await runs.runById("s1")).toMatchObject({ status: "running" });
  expect(await store.beat("r1", "u1", DEVICE, [])).toBe("gone");
  expect(await store.closeAll()).toBe(0);
});

it("a computer that never heard it had taken one can take it again, until it begins", async () => {
  await make("r1");
  expect(await store.claimRun("r1", "u1", DEVICE)).toBe(true);
  expect(await store.claimRun("r1", "u1", DEVICE)).toBe(false);
  expect(await store.claimRun("r1", "u1", OTHER, true)).toBe(false);
  expect(await store.claimRun("r1", "u1", DEVICE, true)).toBe(true);
  await store.beat("r1", "u1", DEVICE, []);
  expect(await store.claimRun("r1", "u1", DEVICE, true)).toBe(false);
});
