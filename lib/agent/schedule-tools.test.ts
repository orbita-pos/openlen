// LEN'S SCHEDULE TOOLS (spec local 2026-10-29-tareas-programadas, §7.2): DeepSeek's four, with
// OpenLen's limits (paid plans, one hour, ten per project) and the next run as a local time.
import { describe, expect, it, vi } from "vitest";

import { buildFunctionDeclarations } from "./catalog";
import { REQUIRED_TITLE_MESSAGE } from "@/lib/scheduled-tasks/deepseek/domain";
import type { ScheduleRecord } from "@/lib/scheduled-tasks/deepseek/types";
import { OpenLenScheduleError } from "@/lib/scheduled-tasks/limits";
import type { TaskRow } from "@/lib/scheduled-tasks/store";
import {
  SCHEDULE_DECLARATIONS,
  SCHEDULE_TOOL_NAMES,
  toolScheduleCreate,
  toolScheduleDelete,
  toolScheduleList,
  toolScheduleUpdate,
  type ScheduledTasksDeps,
} from "./schedule-tools";
import { declaracionesDeSoloLectura } from "./subagente";
import type { AgentDeps, AgentSession, ToolOutcome } from "./tools";

const NOW = Date.parse("2026-11-01T20:00:00Z");
const session = { projectId: "p1", userId: "owner", personId: "member", zonaHoraria: "America/Mexico_City", uiLocale: "es" } as AgentSession;
const WEEKLY = { prompt: "Make the PDF of last week's results", title: "PDF de resultados", weekly: { time: "09:03:00", time_zone: "America/Mexico_City", weekdays: [1] } };

function rowOf(record: ScheduleRecord): TaskRow {
  return {
    id: record.id,
    projectId: "p1",
    createdBy: "member",
    assistantId: null,
    locale: "es",
    timeZone: "America/Mexico_City",
    record,
    scheduledAt: new Date(record.scheduledAt),
    status: "active",
    pausedAt: null,
    lastRunId: null,
    conversationId: null,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
  };
}

function fake(o: { plan?: "free" | "pro"; rows?: TaskRow[] } = {}) {
  const rows = [...(o.rows ?? [])];
  const scheduledTasks: ScheduledTasksDeps = {
    ownerPlan: vi.fn(async () => o.plan ?? "pro"),
    create: vi.fn(async (input) => {
      const row = rowOf(input.record);
      rows.push(row);
      return row;
    }),
    list: vi.fn(async () => rows),
    update: vi.fn(async (_p, id, next) => {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return "not_found" as const;
      rows[i] = rowOf(next);
      return rows[i]!;
    }),
    remove: vi.fn(async (_p, id) => rows.some((r) => r.id === id)),
    now: () => NOW,
  };
  return { deps: { scheduledTasks } as unknown as AgentDeps, scheduledTasks, rows };
}

const result = (out: ToolOutcome) => JSON.parse(String(out.response.tool_result));

// Seen in delivery 3's paid walk: the turn ran out of credits right after scheduling, the cap's closing read «No change
// was applied in this turn» (it counts what the tools say they wrote), and the agent told the person the task wasn't
// made. A task saved, changed or deleted is a write of the turn, like a file's; a refusal or a list is not.
describe("what a schedule tool says it wrote", () => {
  it("🔴 creating, changing and deleting a task are writes of the turn; a refusal and a list are not", async () => {
    const { deps } = fake();
    const created = await toolScheduleCreate(session, deps, WEEKLY);
    expect(created.mutoDurable).toBe(true);
    const id = result(created).id as string;
    expect((await toolScheduleUpdate(session, deps, { id, title: "Otro" })).mutoDurable).toBe(true);
    expect((await toolScheduleList(session, deps, {})).mutoDurable).toBeUndefined();
    expect((await toolScheduleDelete(session, deps, { id })).mutoDurable).toBe(true);
    expect((await toolScheduleDelete(session, deps, { id: "schedule-unknown" })).mutoDurable).toBeUndefined();
    expect((await toolScheduleCreate(session, fake({ plan: "free" }).deps, WEEKLY)).mutoDurable).toBeUndefined();
  });
});

describe("schedule_create", () => {
  it("refuses on Free and saves nothing", async () => {
    const { deps, scheduledTasks } = fake({ plan: "free" });
    const out = result(await toolScheduleCreate(session, deps, WEEKLY));
    expect(out.code).toBe("plan_required");
    expect(out.message).toMatch(/paid plans \(Pro, Max, Ultra\)/);
    expect(scheduledTasks.create).not.toHaveBeenCalled();
  });

  it("saves the task as the person who asked, in the turn's zone, and answers with the local next run", async () => {
    const { deps, scheduledTasks } = fake();
    const out = result(await toolScheduleCreate(session, deps, WEEKLY));
    expect(scheduledTasks.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", createdBy: "member", timeZone: "America/Mexico_City", locale: "es" }));
    expect(out).toMatchObject({ kind: "weekly", title: "PDF de resultados", state: "scheduled", scheduledAtLocal: "2026-11-02T09:03:00-06:00[America/Mexico_City]" });
    expect(out.id).toMatch(/^schedule-[0-9a-f-]{36}$/);
  });

  it("the owner talking is the person who asked", async () => {
    const { deps, scheduledTasks } = fake();
    await toolScheduleCreate({ ...session, personId: undefined } as AgentSession, deps, WEEKLY);
    expect(scheduledTasks.create).toHaveBeenCalledWith(expect.objectContaining({ createdBy: "owner" }));
  });

  it("refuses anything more often than once an hour", async () => {
    const { deps } = fake();
    expect(result(await toolScheduleCreate(session, deps, { prompt: "p", title: "T", every_seconds: 1800 })).code).toBe("frequency_too_high");
    expect(result(await toolScheduleCreate(session, deps, { prompt: "p", title: "T", cron: { expression: "*/30 * * * *", time_zone: "UTC" } })).code).toBe("invalid_rule");
  });

  it("needs a title, DeepSeek's message", async () => {
    const { deps } = fake();
    const out = result(await toolScheduleCreate(session, deps, { prompt: "p", every_seconds: 3600 }));
    expect(out).toEqual({ code: "invalid_prompt", message: REQUIRED_TITLE_MESSAGE });
  });

  it("answers the store's limit as a code", async () => {
    const { deps, scheduledTasks } = fake();
    vi.mocked(scheduledTasks.create).mockRejectedValueOnce(new OpenLenScheduleError("too_many_schedules", "This project already has 10 active scheduled tasks."));
    expect(result(await toolScheduleCreate(session, deps, WEEKLY)).code).toBe("too_many_schedules");
  });
});

describe("schedule_list / schedule_update / schedule_delete", () => {
  it("lists the project's active tasks as views", async () => {
    const { deps } = fake();
    await toolScheduleCreate(session, deps, WEEKLY);
    const out = result(await toolScheduleList(session, deps, {}));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "PDF de resultados", scheduledAtLocal: "2026-11-02T09:03:00-06:00[America/Mexico_City]" });
  });

  it("moves a task to another time and keeps its id", async () => {
    const { deps, scheduledTasks } = fake();
    const created = result(await toolScheduleCreate(session, deps, WEEKLY));
    const out = result(await toolScheduleUpdate(session, deps, { id: created.id, weekly: { time: "08:00:00", time_zone: "America/Mexico_City", weekdays: [1] } }));
    expect(out).toMatchObject({ id: created.id, scheduledAtLocal: "2026-11-02T08:00:00-06:00[America/Mexico_City]" });
    // Within Len's tasks: a turn of Len's reaches only his (delivery 3).
    expect(scheduledTasks.update).toHaveBeenCalledWith("p1", created.id, expect.objectContaining({ time: "08:00:00.000" }), expect.any(Date), { assistantId: null });
  });

  it("an update below one hour is refused like a create", async () => {
    const { deps } = fake();
    const created = result(await toolScheduleCreate(session, deps, WEEKLY));
    expect(result(await toolScheduleUpdate(session, deps, { id: created.id, every_seconds: 600 })).code).toBe("frequency_too_high");
  });

  it("updating an unknown id is DeepSeek's miss", async () => {
    const { deps } = fake();
    expect(result(await toolScheduleUpdate(session, deps, { id: "schedule-x", title: "T" }))).toEqual({ id: "schedule-x", updated: false, code: "schedule_not_found" });
  });

  it("deletes, and an unknown id is not found", async () => {
    const { deps } = fake();
    const created = result(await toolScheduleCreate(session, deps, WEEKLY));
    expect(result(await toolScheduleDelete(session, deps, { id: created.id }))).toEqual({ id: created.id, deleted: true });
    expect(result(await toolScheduleDelete(session, deps, { id: "schedule-x" }))).toEqual({ id: "schedule-x", deleted: false, code: "schedule_not_found" });
  });
});

describe("the catalog", () => {
  it("declares the four right after the goal's, and none with OPENLEN_SCHEDULE=0", () => {
    const names = buildFunctionDeclarations().map((d) => d.name);
    const at = names.indexOf("update_goal");
    expect(names.slice(at + 1, at + 5)).toEqual([...SCHEDULE_TOOL_NAMES]);
    const off = buildFunctionDeclarations({ OPENLEN_SCHEDULE: "0" }).map((d) => d.name);
    for (const n of SCHEDULE_TOOL_NAMES) expect(off).not.toContain(n);
  });

  it("a read-only subagent never gets them", () => {
    const names = declaracionesDeSoloLectura(buildFunctionDeclarations()).map((d) => d.name);
    for (const n of SCHEDULE_TOOL_NAMES) expect(names).not.toContain(n);
  });

  it("the schemas use only what Len's other tools already send the providers (no oneOf/anyOf/additionalProperties)", () => {
    // These four are always loaded: a construct a provider rejects would break every turn.
    expect(JSON.stringify(SCHEDULE_DECLARATIONS)).not.toMatch(/"(oneOf|anyOf|allOf|additionalProperties)"/);
  });

  it("schedule_create carries Claude Code's minute advice and the one-hour floor", () => {
    const create = SCHEDULE_DECLARATIONS.find((d) => d.name === "schedule_create")!;
    expect(String(create.description)).toMatch(/Minimum interval is 1 hour\./);
    expect(String(create.description)).toMatch(/Avoid the :00 and :30 minute marks/);
    expect(String(create.description)).toMatch(/scheduledAtLocal/);
  });
});

// «LEN QUE AVISA» (spec local 2026-11-03-len-que-avisa, §7.1, §7.8, §7.10): `on` instead of a timing parameter.
describe("event tasks through the schedule tools", () => {
  // Event tasks read what the site's visitors send: the owner's, like the submissions (final review I8).
  const owner = { ...session, personId: undefined } as AgentSession;
  const ROWS_ON = { prompt: "Avísame si una reserva choca con otra: misma fecha, hora y mesa.", title: "Reservas que chocan", on: { source: "app_rows", table: "reservas", created_column: "created_at" } };

  function withEvents(o: { plan?: "free" | "pro"; reason?: string; active?: number } = {}) {
    const base = fake({ plan: o.plan });
    const tasks: Record<string, unknown>[] = [];
    const events: NonNullable<ScheduledTasksDeps["events"]> = {
      validate: vi.fn(async (_source: string, _projectId: string, _params: unknown) => (o.reason ? { ok: false as const, reason: o.reason } : { ok: true as const, initialState: { cursor: { at: "-infinity", key: "" }, key_column: "id" } })),
      create: vi.fn(async (input) => {
        if ((o.active ?? 0) >= 10) throw new OpenLenScheduleError("too_many_schedules", "This project already has 10 active scheduled tasks. Delete one before creating another.");
        const row = { ...input, id: "e1", status: "active", pausedAt: null, lastCheckedAt: null };
        tasks.push(row);
        return row as never;
      }),
      list: vi.fn(async () => tasks as never),
      get: vi.fn(async (_p, id) => (tasks.find((t) => t.id === id) ?? null) as never),
      remove: vi.fn(async (_p, id) => tasks.some((t) => t.id === id)),
      update: vi.fn(async (_p, id, patch) => ({ ...(tasks.find((t) => t.id === id) ?? {}), ...patch }) as never),
      latestCards: vi.fn(async () => [{ title: "Choca la mesa 4", status: "dismissed", createdAt: new Date(NOW) }] as never),
    };
    base.scheduledTasks.events = events;
    return { ...base, events, tasks };
  }

  it("create with on and a timing parameter is refused: exactly one of them", async () => {
    const { deps, events } = withEvents();
    const out = result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, daily: { time: "09:03:00", time_zone: "UTC" } }));
    expect(out.code).toBe("invalid_selector");
    expect(out.message).toContain("or on");
    expect(events.create).not.toHaveBeenCalled();
  });

  it("create on a table without a creation column returns the source's reason", async () => {
    const { deps, events } = withEvents({ reason: 'Table "reservas" has no timestamp or date column "created_at"' });
    const out = result(await toolScheduleCreate(owner, deps, ROWS_ON));
    expect(out).toEqual({ code: "invalid_source", message: expect.stringContaining('no timestamp or date column "created_at"') });
    expect(events.create).not.toHaveBeenCalled();
  });

  it("validate receives the turn's time zone and the owner", async () => {
    const { deps, events } = withEvents();
    await toolScheduleCreate(owner, deps, ROWS_ON);
    expect(events.validate).toHaveBeenCalledWith("app_rows", "p1", { table: "reservas", created_column: "created_at" }, { timeZone: "America/Mexico_City", ownerId: "owner" });
  });

  it("saves the task with its source, params and first state, as the owner who asked", async () => {
    const { deps, events } = withEvents();
    const out = result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { ...ROWS_ON.on, conditions: [{ field: "estado", op: "eq", value: "confirmada" }] } }));
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "p1",
        createdBy: "owner",
        locale: "es",
        source: "app_rows",
        params: { table: "reservas", created_column: "created_at", conditions: [{ field: "estado", op: "eq", value: "confirmada" }] },
        state: { cursor: { at: "-infinity", key: "" }, key_column: "id" },
      }),
    );
    expect(out).toMatchObject({ id: "e1", kind: "event", source: "app_rows", title: "Reservas que chocan" });
  });

  it("create on a form says the per-lead email keeps coming", async () => {
    const { deps } = withEvents();
    const out = result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "form_submissions", form: "fab12" } }));
    expect(out.note).toBe("The owner still gets an email for each submission of this form.");
  });

  it("schedule_create takes on.source visitor_chat", async () => {
    const { deps, events } = withEvents();
    const out = result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "visitor_chat", watch: "messages" } }));
    expect(out).toMatchObject({ kind: "event", source: "visitor_chat" });
    expect(events.validate).toHaveBeenCalledWith("visitor_chat", "p1", { watch: "messages" }, expect.anything());
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "visitor_chat", watch: "everything" } })).code).toBe("invalid_source");
  });

  it("schedule_create takes on.source app_users", async () => {
    const { deps, events } = withEvents();
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "app_users" } }))).toMatchObject({ kind: "event", source: "app_users" });
    expect(events.validate).toHaveBeenCalledWith("app_users", "p1", {}, expect.anything());
  });

  it("after_hours outside 1–720 is refused by schedule_create", async () => {
    const { deps } = withEvents();
    const on = (after_hours: number) => ({ ...ROWS_ON, on: { ...ROWS_ON.on, after_hours } });
    expect(result(await toolScheduleCreate(owner, deps, on(0))).code).toBe("invalid_source");
    expect(result(await toolScheduleCreate(owner, deps, on(721))).code).toBe("invalid_source");
    expect(result(await toolScheduleCreate(owner, deps, on(24)))).toMatchObject({ kind: "event", params: expect.objectContaining({ after_hours: 24 }) });
  });

  it("schedule_create takes on.source traffic, and refuses a threshold under 5 %", async () => {
    const { deps } = withEvents();
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "traffic", change_percent: 40, direction: "down" } }))).toMatchObject({ kind: "event", source: "traffic" });
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "traffic", change_percent: 1 } })).code).toBe("invalid_source");
  });

  it("schedule_create takes on.source github", async () => {
    const { deps, events } = withEvents();
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "github" } }))).toMatchObject({ kind: "event", source: "github" });
    expect(events.validate).toHaveBeenCalledWith("github", "p1", {}, { timeZone: "America/Mexico_City", ownerId: "owner" });
  });

  it("an unknown source or bad params are refused", async () => {
    const { deps } = withEvents();
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "stripe" } })).code).toBe("invalid_source");
    expect(result(await toolScheduleCreate(owner, deps, { ...ROWS_ON, on: { source: "app_rows" } })).code).toBe("invalid_source");
  });

  it("the eleventh active task of either kind is refused with too_many_schedules", async () => {
    const { deps } = withEvents({ active: 10 });
    expect(result(await toolScheduleCreate(owner, deps, ROWS_ON)).code).toBe("too_many_schedules");
  });

  it("on Free, create with on is plan_required", async () => {
    const { deps, events } = withEvents({ plan: "free" });
    expect(result(await toolScheduleCreate(owner, deps, ROWS_ON)).code).toBe("plan_required");
    expect(events.validate).not.toHaveBeenCalled();
  });

  it("list shows an event task with its source, params and latest cards", async () => {
    const { deps } = withEvents();
    await toolScheduleCreate(owner, deps, ROWS_ON);
    const out = result(await toolScheduleList(owner, deps, {}));
    expect(out).toContainEqual(
      expect.objectContaining({ id: "e1", kind: "event", source: "app_rows", params: { table: "reservas", created_column: "created_at" }, latestNotices: [{ title: "Choca la mesa 4", status: "dismissed", at: new Date(NOW).toISOString() }] }),
    );
  });

  it("update of an event task changes its title and prompt, and refuses a timing parameter", async () => {
    const { deps, events } = withEvents();
    await toolScheduleCreate(owner, deps, ROWS_ON);
    expect(result(await toolScheduleUpdate(owner, deps, { id: "e1", every_seconds: 7200 })).code).toBe("invalid_selector");
    expect(result(await toolScheduleUpdate(owner, deps, { id: "e1", title: "Choques de reservas" }))).toMatchObject({ id: "e1", title: "Choques de reservas" });
    expect(events.update).toHaveBeenCalledWith("p1", "e1", { title: "Choques de reservas" }, expect.any(Date));
  });

  it("a member can't create an event task, and their list and changes leave event tasks out (review I8)", async () => {
    const { deps, events } = withEvents();
    const refused = result(await toolScheduleCreate(session, deps, ROWS_ON));
    expect(refused.code).toBe("owner_only");
    expect(refused.message).toContain("owner");
    expect(events.validate).not.toHaveBeenCalled();
    await toolScheduleCreate(owner, deps, ROWS_ON);
    expect(JSON.stringify(result(await toolScheduleList(session, deps, {})))).not.toContain("Reservas que chocan");
    expect(result(await toolScheduleUpdate(session, deps, { id: "e1", title: "x" })).code).toBe("schedule_not_found");
    expect(result(await toolScheduleDelete(session, deps, { id: "e1" }))).toMatchObject({ deleted: false });
    expect(events.update).not.toHaveBeenCalled();
    expect(events.remove).not.toHaveBeenCalled();
  });

  it("delete finds an event task too", async () => {
    const { deps } = withEvents();
    await toolScheduleCreate(owner, deps, ROWS_ON);
    expect(result(await toolScheduleDelete(owner, deps, { id: "e1" }))).toEqual({ id: "e1", deleted: true });
  });

  it("with OPENLEN_EVENT_TASKS=0, schedule_create declares no on and refuses one", async () => {
    const create = (env: Record<string, string>) => buildFunctionDeclarations(env, {}).find((d) => d.name === "schedule_create") as { parameters: { properties: Record<string, unknown> } };
    expect(create({}).parameters.properties.on).toBeDefined();
    expect(create({ OPENLEN_EVENT_TASKS: "0" }).parameters.properties.on).toBeUndefined();
    const { deps } = fake();
    expect(result(await toolScheduleCreate(owner, deps, ROWS_ON)).code).toBe("invalid_selector");
  });
});

// AGENTS FOR EVERYONE (spec local 2026-11-19-agentes-para-todos, §6.4, delivery 3): each conversation has its own tasks.
// In an agent's turn the tools create, list, change and delete only that agent's; in Len's, only Len's.
describe("an agent's turn", () => {
  const AGENT = { ...session, personId: undefined, assistant: { id: "a1", name: "Mr. Smith" } } as unknown as AgentSession;
  const LEN_TURN = { ...session, personId: undefined } as AgentSession;
  const WATCH = { prompt: "Avísame si llega una reserva nueva.", title: "Reservas", on: { source: "app_rows", table: "reservas", created_column: "created_at" } };

  it("🔴 schedule_create saves the task as the agent's", async () => {
    const { deps, scheduledTasks } = fake();
    await toolScheduleCreate(AGENT, deps, WEEKLY);
    expect(scheduledTasks.create).toHaveBeenCalledWith(expect.objectContaining({ assistantId: "a1" }));
    await toolScheduleCreate(LEN_TURN, deps, WEEKLY);
    expect(scheduledTasks.create).toHaveBeenLastCalledWith(expect.objectContaining({ assistantId: null }));
  });

  it("🔴 list, delete and update reach only that conversation's tasks", async () => {
    const { deps, scheduledTasks } = fake();
    await toolScheduleList(AGENT, deps, {});
    expect(scheduledTasks.list).toHaveBeenLastCalledWith("p1", expect.objectContaining({ scope: { assistantId: "a1" } }));
    await toolScheduleList(LEN_TURN, deps, {});
    expect(scheduledTasks.list).toHaveBeenLastCalledWith("p1", expect.objectContaining({ scope: { assistantId: null } }));
    await toolScheduleDelete(AGENT, deps, { id: "schedule-x" });
    expect(scheduledTasks.remove).toHaveBeenLastCalledWith("p1", "schedule-x", { assistantId: "a1" });
    await toolScheduleUpdate(AGENT, deps, { id: "schedule-x", title: "Otra" });
    expect(scheduledTasks.list).toHaveBeenLastCalledWith("p1", expect.objectContaining({ includeInactive: true, scope: { assistantId: "a1" } }));
  });

  // Final review I4: the ten are counted across its home, but its list shows only its own.
  it("🔴 an agent at the cap hears the ten are shared, and what it can do; Len hears it as before", async () => {
    const full = () => new OpenLenScheduleError("too_many_schedules", "This project already has 10 active scheduled tasks. Delete one before creating another.");
    const { deps, scheduledTasks } = fake();
    vi.mocked(scheduledTasks.create).mockRejectedValueOnce(full()).mockRejectedValueOnce(full());
    const agent = result(await toolScheduleCreate(AGENT, deps, WEEKLY));
    expect(agent.code).toBe("too_many_schedules");
    expect(agent.message).toMatch(/shared/);
    expect(agent.message).toMatch(/schedule_list/);
    expect(agent.message).toMatch(/Nothing was created/);
    expect(result(await toolScheduleCreate(LEN_TURN, deps, WEEKLY)).message).toBe("This project already has 10 active scheduled tasks. Delete one before creating another.");
  });

  it("🔴 an agent doesn't watch sources: that is Len's, and nothing is created", async () => {
    const { deps } = fake();
    const events = { validate: vi.fn(), create: vi.fn(), list: vi.fn(async () => []), get: vi.fn(), remove: vi.fn(), update: vi.fn(), latestCards: vi.fn() };
    (deps as unknown as { scheduledTasks: { events: unknown } }).scheduledTasks.events = events;
    const out = result(await toolScheduleCreate(AGENT, deps, WATCH));
    expect(out.code).toBe("len_only");
    expect(out.message).toMatch(/Len/);
    // Delivery 3's deferred minor M5: an assistant of before lives on a page, where Len is the page's chat, not «their
    // space»; the line says where Len is for both.
    expect(out.message).not.toMatch(/space/);
    expect(events.create).not.toHaveBeenCalled();
    // Nor does it see Len's event tasks in its list.
    await toolScheduleList(AGENT, deps, {});
    expect(events.list).not.toHaveBeenCalled();
  });
});
