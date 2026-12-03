/**
 * LEN'S SCHEDULE TOOLS (spec local 2026-10-29-tareas-programadas, §7.2). DeepSeek's four
 * (`deepseek-harness` @ 00d5414, MIT, LICENSES/deepseek-harness.MIT.txt:
 * `packages/schedule/tool-schedule/src/index.ts`): `schedule_create`, `schedule_list`,
 * `schedule_delete` and `schedule_update`, with their parameters, their descriptions, their argument
 * checks and their JSON results, which reach the model as the same text (`tool_result`).
 *
 * What OpenLen changes, and nothing else:
 *   · «in the current session» is «in this project's chat»: a task runs in the project's chat.
 *   · The floor is one hour (`checkOpenLenLimits`), and `schedule_create` says so together with
 *     Claude Code's advice from `CronCreate` on the :00/:30 marks and on giving the user the real time.
 *   · «Delivery can repeat after a crash» is gone: a run here is claimed once (store.ts).
 *   · A view carries `scheduledAtLocal` (view.ts), and two refusals of ours: `plan_required` (the
 *     owner is on Free) and `too_many_schedules` (ten per project).
 *   · «Len que avisa» (spec local 2026-11-03-len-que-avisa): with event tasks on, `schedule_create` takes `on`
 *     instead of a timing parameter (ours, after DeepSeek's event-triggered automation note: time is one source
 *     among several); the four tools see both kinds, which share the ten.
 *
 * Cache effect: with event tasks on, `schedule_create`'s declaration carries `on` and one more sentence, fixed;
 * with them off it is byte for byte DeepSeek's as before.
 */
import { randomUUID } from "node:crypto";

import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import type { AgentDeps, AgentSession, ToolOutcome } from "@/lib/agent/tools";
import type { Plan } from "@/lib/plan";
import {
  MAX_TITLE_LENGTH,
  REQUIRED_TITLE_MESSAGE,
  ScheduleId,
  ScheduleInputError,
  createAfterScheduleRecord,
  createAtScheduleRecord,
  createCronScheduleRecord,
  createDailyScheduleRecord,
  createEveryScheduleRecord,
  createWeeklyScheduleRecord,
  scheduleTitle,
} from "@/lib/scheduled-tasks/deepseek/domain";
import type { AtInput, CronInput, DailyInput, ScheduleRecord, ScheduleTimingChange, WeeklyInput } from "@/lib/scheduled-tasks/deepseek/types";
import { checkOpenLenLimits, MAX_ACTIVE_TASKS_PER_PROJECT, OPENLEN_MIN_INTERVAL_SECONDS, OpenLenScheduleError } from "@/lib/scheduled-tasks/limits";
import type { createTask, deleteTask, listTasks, TaskScope, updateTask } from "@/lib/scheduled-tasks/store";
import { invalidInterval, updateScheduledTask } from "@/lib/scheduled-tasks/update-task";
import { viewForModel } from "@/lib/scheduled-tasks/view";
import { ON_DECLARATION, parseOn } from "@/lib/event-tasks/sources/declarations";
import { eventTaskPatch } from "@/lib/event-tasks/update";
import type { createEventTask, deleteEventTask, EventSourceKind, EventTaskRow, getEventTask, listEventTasks, updateEventTask } from "@/lib/event-tasks/store";

export const SCHEDULE_CREATE = "schedule_create";
export const SCHEDULE_LIST = "schedule_list";
export const SCHEDULE_DELETE = "schedule_delete";
export const SCHEDULE_UPDATE = "schedule_update";
/** In DeepSeek's registration order. */
export const SCHEDULE_TOOL_NAMES = [SCHEDULE_CREATE, SCHEDULE_LIST, SCHEDULE_DELETE, SCHEDULE_UPDATE] as const;

/** What the tools need, injected by the route (fakes in the tests). */
export interface ScheduledTasksDeps {
  /** The plan of the project's OWNER: they pay. */
  ownerPlan(): Promise<Plan>;
  create: typeof createTask;
  list: typeof listTasks;
  update: typeof updateTask;
  remove: typeof deleteTask;
  now(): number;
  /** Event tasks (spec local 2026-11-03-len-que-avisa): present only when they are on. */
  events?: EventTasksToolDeps;
}

export interface EventTasksToolDeps {
  /** The source's own check (lib/event-tasks/sources): whether it can be watched, and its first state. */
  validate(source: EventSourceKind, projectId: string, params: Record<string, unknown>, ctx: { readonly timeZone: string; readonly ownerId: string }): Promise<{ ok: true; initialState: unknown } | { ok: false; reason: string }>;
  create: typeof createEventTask;
  list: typeof listEventTasks;
  get: typeof getEventTask;
  remove: typeof deleteEventTask;
  update: typeof updateEventTask;
  latestCards(taskId: string, limit: number): Promise<readonly { readonly title: string; readonly status: string; readonly createdAt: Date }[]>;
}

const CREATE_DESCRIPTION =
  "Create a scheduled task in this project's chat. Pass exactly one timing parameter: after_seconds, at, every_seconds, daily, weekly, or cron. " +
  "Nonexistent DST local times are skipped; repeated ones fire once; missed recurring runs deliver only the latest. Minimum interval is 1 hour. " +
  'Avoid the :00 and :30 minute marks unless the user asked for that exact time (pick e.g. 08:57 or 09:03). ' +
  "Report the returned scheduledAtLocal to the user.";

const LIST_DESCRIPTION = "List active scheduled tasks in this project's chat.";

const DELETE_DESCRIPTION = "Delete a scheduled task by id.";

const UPDATE_DESCRIPTION =
  "Update a scheduled task in place (title, prompt, or at most one timing parameter; omitted fields stay unchanged). To change after_seconds, recreate it.";

const CREATE_TITLE_DESCRIPTION =
  `Concise task name in the user's language (max ${MAX_TITLE_LENGTH} chars): core action and subject only — no frequency, dates/times, time zones, status, or parenthetical notes.`;

const ZONE = { type: "STRING", description: "UTC or IANA zone (e.g. America/Mexico_City)." };

/** DeepSeek's `SELECTOR_PARAMETERS`, as JSON Schema. */
const SELECTOR_PARAMETERS = {
  every_seconds: {
    type: "NUMBER",
    description: `Interval in whole seconds (>= ${OPENLEN_MIN_INTERVAL_SECONDS}), aligned to creation/update time.`,
  },
  daily: {
    type: "OBJECT",
    properties: {
      time: { type: "STRING", description: "HH:mm:ss (e.g. 09:03:00)." },
      time_zone: ZONE,
    },
    required: ["time", "time_zone"],
  },
  weekly: {
    type: "OBJECT",
    properties: {
      time: { type: "STRING", description: "HH:mm:ss." },
      time_zone: ZONE,
      weekdays: { type: "ARRAY", description: "Unique ISO weekdays, 1 (Mon) to 7 (Sun).", items: { type: "INTEGER" } },
    },
    required: ["time", "time_zone", "weekdays"],
  },
  cron: {
    type: "OBJECT",
    properties: {
      expression: {
        type: "STRING",
        description: '5-field cron ("min hour dom mon dow").',
      },
      time_zone: ZONE,
    },
    required: ["expression", "time_zone"],
  },
  // DeepSeek declares `at` as a string OR a local {date, time, time_zone}; providers get only the string
  // (no `oneOf` in any of Len's schemas), and the parser still takes both.
  at: {
    type: "STRING",
    description: "RFC 3339 date-time with offset (e.g. 2026-11-02T09:03:00-06:00).",
  },
} as const;

const UPDATE_SELECTOR_PARAMETERS = {
  every_seconds: { type: "NUMBER" },
  daily: { type: "OBJECT", properties: { time: { type: "STRING" }, time_zone: { type: "STRING" } }, required: ["time", "time_zone"] },
  weekly: { type: "OBJECT", properties: { time: { type: "STRING" }, time_zone: { type: "STRING" }, weekdays: { type: "ARRAY", items: { type: "INTEGER" } } }, required: ["time", "time_zone", "weekdays"] },
  cron: { type: "OBJECT", properties: { expression: { type: "STRING" }, time_zone: { type: "STRING" } }, required: ["expression", "time_zone"] },
  at: { type: "STRING" },
} as const;

/** Ours: what `on` adds to `schedule_create`'s description. */
const ON_SENTENCE =
  "Or pass on instead of timing to wake on source changes: a read-only judge (no terminal, reads by key/fields) notifies the owner only when needed, so put comparison criteria in prompt.";

export const SCHEDULE_DECLARATIONS: Record<string, unknown>[] = [
  {
    name: SCHEDULE_CREATE,
    description: CREATE_DESCRIPTION,
    parameters: {
      type: "OBJECT",
      properties: {
        prompt: { type: "STRING", description: "Instructions executed when due." },
        title: { type: "STRING", description: CREATE_TITLE_DESCRIPTION },
        after_seconds: { type: "NUMBER", description: "One-shot delay in whole seconds." },
        ...SELECTOR_PARAMETERS,
      },
      required: ["prompt", "title"],
    },
  },
  { name: SCHEDULE_LIST, description: LIST_DESCRIPTION, parameters: { type: "OBJECT", properties: {} } },
  {
    name: SCHEDULE_DELETE,
    description: DELETE_DESCRIPTION,
    parameters: { type: "OBJECT", properties: { id: { type: "STRING" } }, required: ["id"] },
  },
  {
    name: SCHEDULE_UPDATE,
    description: UPDATE_DESCRIPTION,
    parameters: {
      type: "OBJECT",
      properties: {
        id: { type: "STRING" },
        title: { type: "STRING", description: "New title (same rules as schedule_create)." },
        prompt: { type: "STRING" },
        ...UPDATE_SELECTOR_PARAMETERS,
      },
      required: ["id"],
    },
  },
];

/** The four declarations; with event tasks on, `schedule_create` takes `on` too. */
export function scheduleDeclarations(o: { readonly events: boolean }): Record<string, unknown>[] {
  if (!o.events) return SCHEDULE_DECLARATIONS;
  const [create, ...rest] = SCHEDULE_DECLARATIONS as [{ description: string; parameters: { properties: Record<string, unknown> } }, ...Record<string, unknown>[]];
  return [
    { ...create, description: `${create.description} ${ON_SENTENCE}`, parameters: { ...create.parameters, properties: { ...create.parameters.properties, on: ON_DECLARATION } } },
    ...rest,
  ];
}

type ToolError = { readonly code: string; readonly message: string };

/** The value goes to the model as DeepSeek's `renderValue`: its JSON, as text. */
function answer(value: unknown): ToolOutcome {
  const failed = typeof value === "object" && value !== null && !Array.isArray(value) && "code" in value;
  return { response: { ok: !failed, [CLAVE_TOOL_RESULT]: JSON.stringify(value) } };
}

function internalError(): ToolError {
  return { code: "internal_error", message: "The schedule operation failed." };
}

/** `writes`: a tool that saves, changes or deletes a task. When it succeeds the turn counts it as written, like a file
 *  (`mutoDurable`): a turn cut after it keeps its row and its closing hears the task was made. */
async function guarded(run: () => Promise<unknown>, writes = false): Promise<ToolOutcome> {
  try {
    const out = answer(await run());
    return writes && out.response.ok ? { ...out, mutoDurable: true } : out;
  } catch (error) {
    if (error instanceof ScheduleInputError || error instanceof OpenLenScheduleError) return answer({ code: error.code, message: error.message });
    console.error("[schedule] tool failed", error);
    return answer(internalError());
  }
}

function depsOf(deps: AgentDeps): ScheduledTasksDeps | null {
  return deps.scheduledTasks ?? null;
}

const SELECTORS = ["after_seconds", "at", "every_seconds", "daily", "weekly", "cron"] as const;

/** DeepSeek's `validateCreateArgs`; with event tasks on, `on` counts as the one selector. */
function validateCreateArgs(args: Record<string, unknown>, events = false): ToolError | undefined {
  const keys = Object.keys(args);
  const selectors = SELECTORS.filter((k) => args[k] !== undefined).length + (events && args.on !== undefined ? 1 : 0);
  if (keys.some((k) => k !== "prompt" && k !== "title" && !(events && k === "on") && !(SELECTORS as readonly string[]).includes(k)) || selectors !== 1) {
    return events
      ? { code: "invalid_selector", message: "schedule_create accepts exactly one of after_seconds, at, every_seconds, daily, weekly, cron, or on." }
      : { code: "invalid_selector", message: "schedule_create accepts exactly one of after_seconds, at, every_seconds, daily, weekly, or cron." };
  }
  if (typeof args.prompt !== "string" || args.prompt.trim().length === 0) return { code: "invalid_prompt", message: "prompt must be non-empty after trimming." };
  if (typeof args.title !== "string" || args.title.trim().length === 0) return { code: "invalid_prompt", message: REQUIRED_TITLE_MESSAGE };
  if (args.title.trim().length > MAX_TITLE_LENGTH) return { code: "invalid_prompt", message: `title must be at most ${MAX_TITLE_LENGTH} characters.` };
  if (args.after_seconds !== undefined && (!Number.isSafeInteger(args.after_seconds) || (args.after_seconds as number) <= 0)) {
    return { code: "invalid_rule", message: "after_seconds must be a positive safe integer." };
  }
  return invalidInterval(args.every_seconds);
}

/** The record DeepSeek's host builds in `create` (`packages/schedule/schedule/src/index.ts`). */
function recordFrom(args: Record<string, unknown>, now: number): ScheduleRecord {
  const title = scheduleTitle(args.title as string);
  const prompt = args.prompt as string;
  const id = ScheduleId(`schedule-${randomUUID()}`);
  if (args.at !== undefined) return createAtScheduleRecord(id, prompt, args.at as AtInput, now, title);
  if (args.after_seconds !== undefined) return createAfterScheduleRecord(id, prompt, args.after_seconds as number, now, title);
  if (args.every_seconds !== undefined) return createEveryScheduleRecord(id, prompt, args.every_seconds as number, now, title);
  if (args.daily !== undefined) return createDailyScheduleRecord(id, prompt, args.daily as DailyInput, now, title);
  if (args.weekly !== undefined) return createWeeklyScheduleRecord(id, prompt, args.weekly as WeeklyInput, now, title);
  return createCronScheduleRecord(id, prompt, args.cron as CronInput, now, title);
}

const FALLBACK_ZONE = "UTC";

/** Whose tasks this turn reaches (spec local 2026-11-19-agentes-para-todos, §6.4): an agent's turn, only its own; Len's,
 *  only Len's — each conversation has its own tasks, as it has its own memory. */
export function scopeOf(session: AgentSession): TaskScope {
  return { assistantId: session.assistant?.id ?? null };
}

const LEN_ONLY =
  "Watching a source for changes is Len's, not an agent's: tell the person to ask Len in his chat. Nothing was created.";
/** An agent at the cap (final review I4): the ten are counted across its home, and its list shows only its own. */
const SHARED_SLOTS = `The ${MAX_ACTIVE_TASKS_PER_PROJECT} active scheduled tasks of your home are shared with Len and the other agents that live there, and all ${MAX_ACTIVE_TASKS_PER_PROJECT} are taken. schedule_list shows only yours: delete one of yours to make room, or tell the person the rest belong to Len or their other agents, where they can remove one. Nothing was created.`;

export async function toolScheduleCreate(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  return guarded(async () => {
    const sd = depsOf(deps);
    if (!sd) return internalError();
    const invalid = validateCreateArgs(args, sd.events !== undefined);
    if (invalid) return invalid;
    if ((await sd.ownerPlan()) === "free") {
      throw new OpenLenScheduleError(
        "plan_required",
        "Scheduled tasks are part of OpenLen's paid plans (Pro, Max, Ultra), and this project's owner is on Free. Tell the user it needs a paid plan; nothing was scheduled.",
      );
    }
    if (args.on !== undefined && sd.events) {
      if (session.assistant) return { code: "len_only", message: LEN_ONLY };
      return createEventTaskFrom(session, sd, sd.events, args);
    }
    const now = sd.now();
    const record = recordFrom(args, now);
    checkOpenLenLimits(record);
    const row = await sd
      .create({
        projectId: session.projectId,
        createdBy: session.personId ?? session.userId,
        locale: session.uiLocale ?? "en",
        timeZone: session.zonaHoraria ?? FALLBACK_ZONE,
        record,
        assistantId: scopeOf(session).assistantId,
        conversationId: session.conversationId ?? null,
      })
      .catch((error: unknown) => {
        if (session.assistant && error instanceof OpenLenScheduleError && error.code === "too_many_schedules") throw new OpenLenScheduleError("too_many_schedules", SHARED_SLOTS);
        throw error;
      });
    return viewForModel(row.record, now, row.timeZone);
  }, true);
}

export async function toolScheduleList(session: AgentSession, deps: AgentDeps, _args: Record<string, unknown>): Promise<ToolOutcome> {
  return guarded(async () => {
    const sd = depsOf(deps);
    if (!sd) return internalError();
    const now = sd.now();
    const timed = (await sd.list(session.projectId, { scope: scopeOf(session) })).map((row) => viewForModel(row.record, now, row.timeZone, { pausedAt: row.pausedAt }));
    if (!sd.events || !isOwner(session) || session.assistant) return timed;
    const events = sd.events;
    const watched = await Promise.all((await events.list(session.projectId)).map(async (row) => eventView(row, await events.latestCards(row.id, 3))));
    return [...timed, ...watched];
  });
}

/** Whether the person talking is the project's owner: event tasks read what the site's visitors send, which only
 *  the owner sees (lib/projects/acceso.ts; final review I8). */
const isOwner = (session: AgentSession) => !session.personId || session.personId === session.userId;
const OWNER_ONLY =
  "Only the project's owner can create an event task: it reads what the site's visitors send, which only the owner sees. Tell the user to ask the owner; nothing was created.";

/** An event task as the model reads it (ours). */
function eventView(row: EventTaskRow, cards: readonly { readonly title: string; readonly status: string; readonly createdAt: Date }[]) {
  return {
    id: row.id,
    kind: "event",
    title: row.title,
    prompt: row.prompt,
    source: row.source,
    params: row.params,
    state: row.pausedAt ? "paused" : "watching",
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    latestNotices: cards.map((c) => ({ title: c.title, status: c.status, at: c.createdAt.toISOString() })),
  };
}

async function createEventTaskFrom(session: AgentSession, sd: ScheduledTasksDeps, events: EventTasksToolDeps, args: Record<string, unknown>) {
  if (!isOwner(session)) return { code: "owner_only", message: OWNER_ONLY };
  const on = parseOn(args.on);
  if (!on.ok) return { code: "invalid_source", message: on.message };
  // The source is told the creator's zone (a day is local) and the owner, whose accounts it may use.
  const checked = await events.validate(on.source, session.projectId, on.params, { timeZone: session.zonaHoraria ?? FALLBACK_ZONE, ownerId: session.userId });
  if (!checked.ok) return { code: "invalid_source", message: checked.reason };
  const row = await events.create({
    projectId: session.projectId,
    createdBy: session.personId ?? session.userId,
    locale: session.uiLocale ?? "en",
    timeZone: session.zonaHoraria ?? FALLBACK_ZONE,
    title: scheduleTitle(args.title as string),
    prompt: args.prompt as string,
    source: on.source,
    params: on.params,
    state: checked.initialState as Record<string, unknown>,
    now: new Date(sd.now()),
    conversationId: session.conversationId ?? null,
  });
  return { ...eventView(row, []), ...(on.source === "form_submissions" ? { note: FORM_EMAIL_NOTE } : {}) };
}

/** Ours: a form task doesn't replace the email of each submission (spec §7.6). */
const FORM_EMAIL_NOTE = "The owner still gets an email for each submission of this form.";

export async function toolScheduleDelete(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  return guarded(async () => {
    if (typeof args.id !== "string" || args.id.length === 0 || args.id.trim() !== args.id) {
      return { code: "invalid_rule", message: "schedule_delete id must be non-empty without surrounding whitespace." };
    }
    const sd = depsOf(deps);
    if (!sd) return internalError();
    if (await sd.remove(session.projectId, args.id, scopeOf(session))) return { id: args.id, deleted: true };
    if (sd.events && isOwner(session) && !session.assistant && (await sd.events.remove(session.projectId, args.id))) return { id: args.id, deleted: true };
    return { id: args.id, deleted: false, code: "schedule_not_found" };
  }, true);
}

export async function toolScheduleUpdate(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  return guarded(async () => {
    const sd = depsOf(deps);
    if (!sd) return internalError();
    const event = sd.events && isOwner(session) && !session.assistant && typeof args.id === "string" ? await sd.events.get(session.projectId, args.id) : null;
    if (event && sd.events) {
      const change = eventTaskPatch(args);
      if (!change.ok) return change.error;
      const row = await sd.events.update(session.projectId, event.id, change.patch, new Date(sd.now()));
      return row ? eventView(row, await sd.events.latestCards(row.id, 3)) : { id: args.id, code: "schedule_not_found", message: "No such schedule." };
    }
    return updateScheduledTask(session.projectId, args, sd, scopeOf(session));
  }, true);
}
