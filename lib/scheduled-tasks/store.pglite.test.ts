// @vitest-environment node
//
// Scheduled tasks and their runs against real Postgres (PGlite), with the tables exactly as
// `scripts/scheduled-tasks-migrate.ts` creates them.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";

const base = vi.hoisted(() => ({ db: null as unknown, pg: null as unknown }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return {
    schema: s,
    get db() {
      return base.db;
    },
  };
});

const { CREATE_EVENT_TASKS, CREATE_SCHEDULED_TASKS } = await import("@/scripts/scheduled-tasks-migrate-sql");
const { SCHEDULED_TASKS_OF_AN_AGENT } = await import("@/scripts/assistants-migrate-sql");
const { CONVERSATION_COLUMNS } = await import("@/scripts/agent-chats-migrate-sql");
const { ScheduleId, createAtScheduleRecord, createWeeklyScheduleRecord } = await import("./deepseek/domain");
const store = await import("./store");

const NOW = Date.parse("2026-11-01T20:00:00Z");
const weekly = (id: string) =>
  createWeeklyScheduleRecord(ScheduleId(id), "Make the PDF", { time: "09:03:00", time_zone: "America/Mexico_City", weekdays: [1] }, NOW, "PDF de resultados");
const input = (id: string, over: Partial<{ projectId: string; createdBy: string }> = {}) => ({
  projectId: "p1",
  createdBy: "u1",
  locale: "es",
  timeZone: "America/Mexico_City",
  record: weekly(id),
  ...over,
});

beforeEach(async () => {
  const pg = new PGlite();
  await pg.query(`CREATE TABLE "users" ("id" text PRIMARY KEY);`);
  await pg.query(`CREATE TABLE "projects" ("id" text PRIMARY KEY);`);
  await pg.query(`INSERT INTO "users" VALUES ('u1'), ('u2');`);
  await pg.query(`INSERT INTO "projects" VALUES ('p1'), ('p2');`);
  for (const statement of [...CREATE_SCHEDULED_TASKS, ...CREATE_EVENT_TASKS, ...CONVERSATION_COLUMNS]) await pg.query(statement);
  base.pg = pg;
  base.db = drizzle(pg, { schema });
});

describe("createTask / listTasks", () => {
  it("stores the record and lists it", async () => {
    const row = await store.createTask(input("t1"));
    expect(row.id).toBe("t1");
    expect(row.status).toBe("active");
    expect(row.scheduledAt.toISOString()).toBe("2026-11-02T15:03:00.000Z");
    expect((await store.listTasks("p1")).map((t) => t.id)).toEqual(["t1"]);
  });

  it("refuses the 11th active task of a project", async () => {
    for (let i = 0; i < 10; i++) await store.createTask(input(`t${i}`));
    await expect(store.createTask(input("t10"))).rejects.toMatchObject({ code: "too_many_schedules" });
    // Another project is not counted.
    await expect(store.createTask(input("q1", { projectId: "p2" }))).resolves.toMatchObject({ id: "q1" });
  });

  it("shares the ten with the project's event tasks", async () => {
    for (let i = 0; i < 4; i++) {
      await (base.pg as PGlite).query(
        `INSERT INTO "eventTasks" ("id","projectId","createdBy","locale","timeZone","title","prompt","source","params") VALUES ($1,'p1','u1','es','UTC','t','p','form_submissions','{}')`,
        [`e${i}`],
      );
    }
    for (let i = 0; i < 6; i++) await store.createTask(input(`t${i}`));
    await expect(store.createTask(input("t6"))).rejects.toMatchObject({ code: "too_many_schedules" });
  });

  it("leaves inactive tasks out unless asked", async () => {
    await store.createTask(input("t1"));
    await store.deactivateTask("t1");
    expect(await store.listTasks("p1")).toEqual([]);
    expect((await store.listTasks("p1", { includeInactive: true })).map((t) => t.status)).toEqual(["inactive"]);
  });
});

// AGENTS FOR EVERYONE (spec local 2026-11-19-agentes-para-todos, §6.4, delivery 3): a task knows the agent that asked
// for it; each conversation — Len's (null) or an agent's — sees only its own.
describe("an agent's tasks", () => {
  const LEN = { assistantId: null };
  const A1 = { assistantId: "a1" };

  async function withAgents() {
    const pg = base.pg as PGlite;
    await pg.query(`CREATE TABLE "assistants" ("id" text PRIMARY KEY);`);
    await pg.query(`INSERT INTO "assistants" VALUES ('a1'), ('a2');`);
    // As the deploy does: the assistants migration runs after the tasks' and adds the link between them.
    for (const statement of SCHEDULED_TASKS_OF_AN_AGENT) await pg.query(statement);
  }

  // Delivery 3's deferred minor M3: with OPENLEN_ASSISTANT=0 the route refuses an agent's turn, so its task failed every run.
  it("🔴 with assistants off, what is due leaves agents' tasks where they are", async () => {
    await withAgents();
    await store.createTask(input("t-len"));
    await store.createTask({ ...input("t-a1"), assistantId: "a1" });
    const at = new Date("2026-11-02T15:03:00Z");
    expect((await store.dueTasks(at, 20)).map((t) => t.id).sort()).toEqual(["t-a1", "t-len"]);
    expect((await store.dueTasks(at, 20, { agents: false })).map((t) => t.id)).toEqual(["t-len"]);
  });

  it("🔴 stores the agent, and each conversation lists only its own", async () => {
    await withAgents();
    await store.createTask(input("t-len"));
    await store.createTask({ ...input("t-a1"), assistantId: "a1" });
    await store.createTask({ ...input("t-a2"), assistantId: "a2" });
    expect((await store.getTask("p1", "t-a1"))?.assistantId).toBe("a1");
    expect((await store.listTasks("p1", { scope: A1 })).map((t) => t.id)).toEqual(["t-a1"]);
    expect((await store.listTasks("p1", { scope: LEN })).map((t) => t.id)).toEqual(["t-len"]);
    expect((await store.listTasks("p1")).map((t) => t.id).sort()).toEqual(["t-a1", "t-a2", "t-len"]);
  });

  it("🔴 another conversation's task is not found, and stays untouched", async () => {
    await withAgents();
    await store.createTask({ ...input("t-a1"), assistantId: "a1" });
    expect(await store.getTask("p1", "t-a1", LEN)).toBeNull();
    expect(await store.deleteTask("p1", "t-a1", LEN)).toBe(false);
    expect(await store.deleteTask("p1", "t-a1", { assistantId: "a2" })).toBe(false);
    expect(await store.updateTask("p1", "t-a1", weekly("t-a1"), undefined, LEN)).toBe("not_found");
    expect(await store.getTask("p1", "t-a1")).not.toBeNull();
    expect(await store.deleteTask("p1", "t-a1", A1)).toBe(true);
  });

  // Final review I2: the phone's «Resueltas» names a run by its agent.
  it("🔴 a finished run carries its task's agent", async () => {
    await withAgents();
    const task = await store.createTask({ ...input("t-a1"), assistantId: "a1" });
    await store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: "2026-11-09T15:03:00.000Z", runId: "r-a1", processStartedAt: new Date(NOW) });
    await store.markRun("r-a1", { finishedAt: new Date("2026-11-02T15:04:00Z"), outcome: "done" });
    expect(await store.runsSince(["p1"], new Date("2026-11-01T00:00:00Z"))).toEqual([expect.objectContaining({ id: "r-a1", assistantId: "a1" })]);
  });

  it("🔴 an agent that is deleted takes its tasks with it", async () => {
    await withAgents();
    await store.createTask({ ...input("t-a1"), assistantId: "a1" });
    await (base.pg as PGlite).query(`DELETE FROM "assistants" WHERE "id" = 'a1';`);
    expect(await store.getTask("p1", "t-a1")).toBeNull();
  });
});

describe("updateTask / deleteTask", () => {
  it("replaces the record and its next run, and reports a stale write", async () => {
    const row = await store.createTask(input("t1"));
    const next = { ...row.record, title: "Otro", scheduledAt: "2026-11-09T15:03:00.000Z" } as typeof row.record;
    const updated = await store.updateTask("p1", "t1", next, row.updatedAt);
    expect(updated).toMatchObject({ id: "t1" });
    expect(updated !== "conflict" && updated !== "not_found" && updated.scheduledAt.toISOString()).toBe("2026-11-09T15:03:00.000Z");
    expect(await store.updateTask("p1", "t1", next, new Date(0))).toBe("conflict");
    expect(await store.updateTask("p2", "t1", next)).toBe("not_found");
  });

  it("finds a task by its id alone", async () => {
    await store.createTask(input("t1"));
    expect((await store.getTaskById("t1"))?.projectId).toBe("p1");
    expect(await store.getTaskById("nope")).toBeNull();
  });

  it("deletes only within its project", async () => {
    await store.createTask(input("t1"));
    expect(await store.deleteTask("p2", "t1")).toBe(false);
    expect(await store.deleteTask("p1", "t1")).toBe(true);
    expect(await store.listTasks("p1")).toEqual([]);
  });

  it("deleteTasksByCreator removes only that person's tasks in that project", async () => {
    await store.createTask(input("a"));
    await store.createTask(input("b", { createdBy: "u2" }));
    await store.createTask(input("c", { projectId: "p2" }));
    expect(await store.deleteTasksByCreator("p1", "u1")).toBe(1);
    expect((await store.listTasks("p1")).map((t) => t.id)).toEqual(["b"]);
    expect((await store.listTasks("p2")).map((t) => t.id)).toEqual(["c"]);
  });
});

describe("dueTasks / claimDue", () => {
  const claim = (task: Awaited<ReturnType<typeof store.createTask>>, runId: string, next: string | null) =>
    store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: next, runId, processStartedAt: new Date(NOW) });

  it("finds what is due", async () => {
    await store.createTask(input("t1"));
    expect(await store.dueTasks(new Date("2026-11-02T15:02:59Z"), 20)).toEqual([]);
    expect((await store.dueTasks(new Date("2026-11-02T15:03:00Z"), 20)).map((t) => t.id)).toEqual(["t1"]);
  });

  it("claims an occurrence once, even when two passes read the same row", async () => {
    const task = await store.createTask(input("t1"));
    const first = await claim(task, "run-1", "2026-11-09T15:03:00.000Z");
    const second = await claim(task, "run-2", "2026-11-09T15:03:00.000Z");
    expect(first).toMatchObject({ id: "run-1", taskId: "t1", projectId: "p1" });
    expect(second).toBeNull();
    const runs = await (base.pg as PGlite).query(`SELECT id FROM "scheduledTaskRuns"`);
    expect(runs.rows).toEqual([{ id: "run-1" }]);
    const [after] = await store.listTasks("p1");
    expect(after?.scheduledAt.toISOString()).toBe("2026-11-09T15:03:00.000Z");
    expect(after?.record.scheduledAt).toBe("2026-11-09T15:03:00.000Z");
    expect(after?.lastRunId).toBe("run-1");
  });

  it("claims a task whose time was written with microseconds (by SQL, not by JS)", async () => {
    await store.createTask(input("t1"));
    await (base.pg as PGlite).query(`UPDATE "scheduledTasks" SET "scheduledAt" = '2026-11-02 15:03:00.862681+00'`);
    const [task] = await store.dueTasks(new Date("2026-11-02T15:04:00Z"), 20);
    expect(await claim(task!, "run-us", "2026-11-09T15:03:00.000Z")).toMatchObject({ id: "run-us" });
    expect(await claim(task!, "run-us-2", "2026-11-09T15:03:00.000Z")).toBeNull();
  });

  it("a one-shot claim leaves the task inactive", async () => {
    const at = createAtScheduleRecord(ScheduleId("o1"), "p", "2026-11-02T09:03:00-06:00", NOW, "Una vez");
    const task = await store.createTask({ ...input("o1"), record: at });
    await claim(task, "run-o", null);
    expect(await store.listTasks("p1")).toEqual([]);
  });

  it("markRun and unfinishedRuns follow a run to its end", async () => {
    const task = await store.createTask(input("t1"));
    await claim(task, "run-1", "2026-11-09T15:03:00.000Z");
    expect((await store.unfinishedRuns()).map((r) => r.id)).toEqual(["run-1"]);
    await store.markRun("run-1", { startedAt: new Date(NOW), reply: "Listo" });
    await store.markRun("run-1", { finishedAt: new Date(NOW), outcome: "done" });
    expect(await store.unfinishedRuns()).toEqual([]);
    expect((await store.getRun("run-1"))?.reply).toBe("Listo");
  });
});

describe("pauseTask / resumeTask", () => {
  it("a paused task is not due and cannot be claimed", async () => {
    const task = await store.createTask(input("t1"));
    const paused = await store.pauseTask("p1", "t1", new Date(NOW));
    expect(paused !== "not_found" && paused !== "one_shot" && paused.pausedAt?.getTime()).toBe(NOW);
    expect(await store.dueTasks(new Date("2026-11-03T00:00:00Z"), 10)).toEqual([]);
    const claimed = await store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: "2026-11-09T15:03:00.000Z", runId: "r", processStartedAt: new Date(NOW) });
    expect(claimed).toBeNull();
  });

  it("refuses to pause a one-shot task", async () => {
    const at = createAtScheduleRecord(ScheduleId("o1"), "p", "2026-11-02T09:03:00-06:00", NOW, "Una vez");
    await store.createTask({ ...input("o1"), record: at });
    expect(await store.pauseTask("p1", "o1", new Date(NOW))).toBe("one_shot");
    expect(await store.pauseTask("p1", "missing", new Date(NOW))).toBe("not_found");
  });

  it("stays listed and counted while paused", async () => {
    await store.createTask(input("t1"));
    await store.pauseTask("p1", "t1", new Date(NOW));
    expect((await store.listTasks("p1")).map((t) => t.id)).toEqual(["t1"]);
  });

  it("editing a paused task keeps it paused", async () => {
    const row = await store.createTask(input("t1"));
    await store.pauseTask("p1", "t1", new Date(NOW));
    const updated = await store.updateTask("p1", "t1", { ...row.record, title: "Otro" } as typeof row.record);
    expect(updated !== "conflict" && updated !== "not_found" && updated.pausedAt?.getTime()).toBe(NOW);
  });

  // A one-shot can't be paused (nor resumed: both screens hide the button), so it can't stay paused.
  it("editing a paused task into a one-shot unpauses it, and it runs at its time", async () => {
    await store.createTask(input("t1"));
    await store.pauseTask("p1", "t1", new Date(NOW));
    const at = createAtScheduleRecord(ScheduleId("t1"), "p", "2026-11-02T09:03:00-06:00", NOW, "Una vez");
    const updated = await store.updateTask("p1", "t1", at);
    expect(updated !== "conflict" && updated !== "not_found" && updated.pausedAt).toBeNull();
    expect((await store.dueTasks(new Date("2026-11-02T15:04:00Z"), 10)).map((t) => t.id)).toEqual(["t1"]);
  });

  it("resuming three weeks later skips what was missed and goes to the next future run", async () => {
    await store.createTask(input("t1"));
    await store.pauseTask("p1", "t1", new Date(NOW));
    const resumeAt = new Date("2026-11-23T18:00:00Z");
    const resumed = await store.resumeTask("p1", "t1", resumeAt);
    expect(resumed !== "not_found" && resumed.pausedAt).toBeNull();
    expect(resumed !== "not_found" && resumed.scheduledAt.toISOString()).toBe("2026-11-30T15:03:00.000Z");
    expect(resumed !== "not_found" && resumed.record.scheduledAt).toBe("2026-11-30T15:03:00.000Z");
    expect(await store.dueTasks(resumeAt, 10)).toEqual([]);
    expect(await store.resumeTask("p1", "missing", resumeAt)).toBe("not_found");
  });

  // Found in the browser: pause, then resume before Monday → 500 (DeepSeek's resolver refuses a time
  // before the saved run).
  it("resuming before the next run keeps that run", async () => {
    const created = await store.createTask(input("t1"));
    await store.pauseTask("p1", "t1", new Date(NOW));
    const resumed = await store.resumeTask("p1", "t1", new Date(NOW + 60 * 60_000));
    expect(resumed !== "not_found" && resumed.pausedAt).toBeNull();
    expect(resumed !== "not_found" && resumed.scheduledAt.toISOString()).toBe(created.scheduledAt.toISOString());
    expect(resumed !== "not_found" && resumed.record.scheduledAt).toBe(created.record.scheduledAt);
  });
});

describe("across projects (the phone's «Tareas»)", () => {
  it("listTasksOfProjects lists the active tasks of the asked projects", async () => {
    await store.createTask(input("t1"));
    await store.createTask(input("q1", { projectId: "p2" }));
    await store.createTask(input("t2"));
    await store.deactivateTask("t2");
    expect((await store.listTasksOfProjects(["p1", "p2"])).map((t) => t.id).sort()).toEqual(["q1", "t1"]);
    expect(await store.listTasksOfProjects([])).toEqual([]);
  });

  it("runsSince gives the finished runs since a date, with their task's title and creator", async () => {
    const task = await store.createTask(input("t1"));
    await store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: "2026-11-09T15:03:00.000Z", runId: "r1", processStartedAt: new Date(NOW) });
    await store.markRun("r1", { finishedAt: new Date("2026-11-02T15:04:00Z"), outcome: "done" });
    const runs = await store.runsSince(["p1"], new Date("2026-11-01T00:00:00Z"));
    expect(runs).toEqual([expect.objectContaining({ id: "r1", outcome: "done", title: "PDF de resultados", createdBy: "u1", projectId: "p1" })]);
    expect(await store.runsSince(["p1"], new Date("2026-11-03T00:00:00Z"))).toEqual([]);
    expect(await store.runsSince([], new Date(0))).toEqual([]);
  });
});

describe("cascades and purge", () => {
  it("deleting the project deletes its tasks and runs", async () => {
    const task = await store.createTask(input("t1"));
    await store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: null, runId: "r", processStartedAt: new Date(NOW) });
    await (base.pg as PGlite).query(`DELETE FROM "projects" WHERE id = 'p1'`);
    const left = await (base.pg as PGlite).query(`SELECT (SELECT count(*) FROM "scheduledTasks")::int AS t, (SELECT count(*) FROM "scheduledTaskRuns")::int AS r`);
    expect(left.rows).toEqual([{ t: 0, r: 0 }]);
  });

  it("purges tasks inactive for 30 days and runs older than 90", async () => {
    const task = await store.createTask(input("t1"));
    await store.claimDue(task, { occurrenceAt: task.scheduledAt.toISOString(), nextScheduledAt: null, runId: "r", processStartedAt: new Date(NOW) });
    await store.createTask(input("t2"));
    const day = 86_400_000;
    await store.purgeOld(new Date(Date.now() + 29 * day));
    expect((await store.listTasks("p1", { includeInactive: true })).map((t) => t.id).sort()).toEqual(["t1", "t2"]);
    await store.purgeOld(new Date(Date.now() + 31 * day));
    expect((await store.listTasks("p1", { includeInactive: true })).map((t) => t.id)).toEqual(["t2"]);
    // A recurring task keeps going; only its old runs go.
    const [t2] = await store.listTasks("p1");
    await store.claimDue(t2!, { occurrenceAt: t2!.scheduledAt.toISOString(), nextScheduledAt: "2026-11-09T15:03:00.000Z", runId: "r2", processStartedAt: new Date(NOW) });
    await store.purgeOld(new Date(Date.now() + 89 * day));
    expect(await store.getRun("r2")).not.toBeNull();
    await store.purgeOld(new Date(Date.now() + 91 * day));
    expect(await store.getRun("r2")).toBeNull();
    expect((await store.listTasks("p1")).map((t) => t.id)).toEqual(["t2"]);
  });
});
