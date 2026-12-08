"use client";
// THE CLOCK IN THE CHAT'S HEADER (spec local 2026-10-29-tareas-programadas, §7.8; mockups 1 and 2),
// DeepSeek's reloj in the conversation header: only when the project has tasks. Each one with its rule,
// its next run in the reader's clock and how the last run went; edit (name, prompt, when) sends ONE
// update, the same one Len's `schedule_update` makes; delete asks first. Creating stays with Len.
// Event tasks (spec local 2026-11-03-len-que-avisa, §8) sit in the same list: their source read-only (to watch
// something else, Len creates a new task), name and prompt editable, and their «Registros».
import { useState } from "react";
import { useTranslations } from "next-intl";

import { sourceLabel } from "@/lib/event-tasks/source-label";
import type { EventSourceKind } from "@/lib/event-tasks/store";
import { AlarmClock, Bell, Pause, Pencil, Play, Trash2 } from "lucide-react";

import { useMandoDesplegable } from "../use-mando-desplegable";

import { editFromTask, hhmm, timingBody, zoneOf, type Freq } from "./scheduled-format";

/** One task as GET /api/projects/[id]/scheduled-tasks gives it. */
export interface ClockTask {
  readonly id: string;
  readonly kind: "after" | "at" | "every" | "daily" | "weekly" | "cron";
  readonly title: string;
  readonly prompt: string;
  readonly scheduledAt: string;
  readonly scheduledAtLocal: string;
  readonly state: "scheduled" | "overdue";
  readonly time?: string;
  readonly timeZone?: string;
  readonly weekdays?: readonly number[];
  readonly everySeconds?: number;
  readonly expression?: string;
  readonly createdBy: string;
  readonly lastRun: { readonly at: string; readonly outcome: string | null; readonly reason: string | null } | null;
  /** Paused by a person (spec local 2026-10-31-len-movil, §5.5). */
  readonly paused?: true;
  /** Its latest runs, newest first: each ran in a chat of its own (absent from an older server). */
  readonly runs?: readonly ClockRun[];
}

/** One run of a scheduled task, with the chat it ran in (null: a run from before runs kept their chat). */
export interface ClockRun {
  readonly id: string;
  readonly at: string;
  readonly outcome: string | null;
  readonly finished: boolean;
  readonly conversationId: string | null;
}

/** One record of an event task: a look at its source and what came of it. */
export interface ClockEventRecord {
  readonly id: string;
  readonly kind: "delivered" | "filtered" | "failed" | "applied" | "sent";
  readonly reason: string | null;
  readonly count: number;
  readonly notified: boolean | null;
  readonly at: string;
}

/** One event task as GET /api/projects/[id]/scheduled-tasks gives it (`events`). */
export interface ClockEventTask {
  readonly id: string;
  readonly kind: "event";
  readonly title: string;
  readonly prompt: string;
  readonly source: EventSourceKind;
  readonly params: {
    readonly table?: string;
    readonly created_column?: string;
    readonly form?: string;
    readonly watch?: string;
    readonly after_hours?: number;
    readonly page?: string;
    readonly conditions?: readonly { readonly field: string; readonly op: string; readonly value?: string | number }[];
  };
  readonly lastCheckedAt: string | null;
  readonly createdBy: string;
  readonly records: readonly ClockEventRecord[];
  readonly paused?: true;
}

export interface ScheduledTasks {
  readonly tasks: readonly ClockTask[];
  /** The project's event tasks: absent when they are off. */
  readonly events?: readonly ClockEventTask[];
  update(id: string, body: Record<string, unknown>): Promise<{ ok: boolean; code?: string; message?: string }>;
  remove(id: string): Promise<boolean>;
  /** «Pausar» / «Reanudar»: only recurring tasks. */
  setPaused(id: string, paused: boolean): Promise<boolean>;
}

const city = (zone: string) => (zone.split("/").pop() ?? zone).replace(/_/g, " ");
const lang = () => (typeof document !== "undefined" && document.documentElement.lang) || undefined;
/** ISO weekday 1–7 → its short name in the interface's language (2026-11-02 is a Monday). */
const weekdayName = (d: number) => new Intl.DateTimeFormat(lang(), { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + d)));
const when = (iso: string) => new Intl.DateTimeFormat(lang(), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function Rule({ task }: { task: ClockTask }) {
  const t = useTranslations("panelsChat");
  const zone = city(zoneOf(task));
  const rule =
    task.kind === "weekly"
      ? `${(task.weekdays ?? []).map(weekdayName).join(", ")} · ${hhmm(task.time)}`
      : task.kind === "daily"
        ? `${t("scheduled.freqDaily")} · ${hhmm(task.time)}`
        : task.kind === "every"
          ? t("scheduled.every", { n: Math.round((task.everySeconds ?? 3600) / 3600) })
          : task.kind === "cron"
            ? `cron ${task.expression ?? ""}`
            : t("scheduled.freqOnce");
  return <small className="block text-[13px] leading-snug fg-muted">{`${rule} · ${zone}`}</small>;
}

function Editor({ task, onDone, update }: { task: ClockTask; onDone: () => void; update: ScheduledTasks["update"] }) {
  const t = useTranslations("panelsChat");
  const [initial] = useState(() => editFromTask(task));
  const [title, setTitle] = useState(initial.title);
  const [prompt, setPrompt] = useState(initial.prompt);
  const [freq, setFreq] = useState<Freq>(initial.freq);
  const [time, setTime] = useState(initial.time);
  const [days, setDays] = useState<number[]>([...initial.days]);
  const [hours, setHours] = useState(initial.hours);
  const [expression, setExpression] = useState(initial.expression);
  const [date, setDate] = useState(initial.date);
  const [zone, setZone] = useState(initial.zone);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timing = timingBody({ title, prompt, freq, time, days, hours, expression, date, zone });
  const field = "nc-input !px-3 !py-2";
  return (
    <div className="space-y-2.5 p-2.5 text-[13px]">
      <label className="block fg-muted">
        {t("scheduled.fieldName")}
        <input data-field="title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block fg-muted">
        {t("scheduled.fieldPrompt")}
        <textarea data-field="prompt" className={`${field} min-h-[56px]`} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5 fg-muted">
        {t("scheduled.fieldWhen")}
        <select className={`${field} !w-auto max-w-full`} value={freq} onChange={(e) => setFreq(e.target.value as Freq)}>
          {(["once", "daily", "weekly", "hours", "cron"] as const).map((f) => (
            <option key={f} value={f}>
              {t(`scheduled.freq${f[0]!.toUpperCase()}${f.slice(1)}`)}
            </option>
          ))}
        </select>
        {freq === "once" && <input type="date" className={`${field} !w-auto max-w-full`} value={date} onChange={(e) => setDate(e.target.value)} />}
        {freq === "hours" ? (
          <input data-field="hours" type="number" min={1} className={`${field} !w-20`} value={hours} onChange={(e) => setHours(e.target.value)} />
        ) : freq === "cron" ? (
          <input data-field="expression" className={`${field} !w-36 font-mono`} value={expression} onChange={(e) => setExpression(e.target.value)} />
        ) : (
          <input data-field="time" type="time" className={`${field} !w-auto max-w-full`} value={time} onChange={(e) => setTime(e.target.value)} />
        )}
      </div>
      {freq === "weekly" && (
        <div className="flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}
              className={`nc-btn nc-btn-sm max-md:!min-h-[34px] ${days.includes(d) ? "nc-btn-primary" : ""}`}
            >
              {weekdayName(d)}
            </button>
          ))}
        </div>
      )}
      {freq !== "hours" && (
        <label className="block fg-muted">
          {t("scheduled.fieldZone")}
          <input data-field="zone" className={field} value={zone} onChange={(e) => setZone(e.target.value)} />
        </label>
      )}
      {error && <p className="nc-state !text-[13px]" data-tone="bad">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onDone} className="nc-btn">
          {t("scheduled.cancel")}
        </button>
        <button
          type="button"
          data-scheduled-save=""
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await update(task.id, { title, prompt, ...timing });
            setBusy(false);
            if (r.ok) onDone();
            else setError(r.message ?? r.code ?? "error");
          }}
          className="nc-btn nc-btn-primary"
        >
          {t("scheduled.save")}
        </button>
      </div>
    </div>
  );
}

function EventEditor({ task, onDone, update }: { task: ClockEventTask; onDone: () => void; update: ScheduledTasks["update"] }) {
  const t = useTranslations("panelsChat");
  const [title, setTitle] = useState(task.title);
  const [prompt, setPrompt] = useState(task.prompt);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = "nc-input !px-3 !py-2";
  return (
    <div className="space-y-2.5 p-2.5 text-[13px]">
      <label className="block fg-muted">
        {t("scheduled.fieldName")}
        <input data-field="title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block fg-muted">
        {t("scheduled.fieldPrompt")}
        <textarea data-field="prompt" className={`${field} min-h-[56px]`} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <SourceLine task={task} />
      {error && <p className="nc-state !text-[13px]" data-tone="bad">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onDone} className="nc-btn">
          {t("scheduled.cancel")}
        </button>
        <button
          type="button"
          data-scheduled-save=""
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await update(task.id, { title, prompt });
            setBusy(false);
            if (r.ok) onDone();
            else setError(r.message ?? r.code ?? "error");
          }}
          className="nc-btn nc-btn-primary"
        >
          {t("scheduled.save")}
        </button>
      </div>
    </div>
  );
}

/** What the task watches and its conditions, as text: read-only. */
function SourceLine({ task }: { task: ClockEventTask }) {
  const t = useTranslations("panelsChat");
  const label = sourceLabel(task);
  const what = t(`eventTasks.${label.key}`, label.values);
  const conditions = (task.params.conditions ?? []).map((c) => [c.field, c.op, c.value].filter((x) => x !== undefined).join(" ")).join(" · ");
  return (
    <small className="block text-[13px] leading-snug fg-muted">
      {what}
      {conditions && ` · ${t("eventTasks.conditions")}: ${conditions}`}
    </small>
  );
}

function recordLine(r: ClockEventRecord, t: ReturnType<typeof useTranslations>): string {
  const what =
    r.kind === "delivered"
      ? r.notified
        ? t("eventTasks.recNotified")
        : t("eventTasks.recDelivered")
      : r.kind === "filtered"
        ? t("eventTasks.recFiltered", { reason: r.reason ?? "" })
        : r.kind === "applied"
          ? t("eventTasks.recApplied", { reason: r.reason ?? "" })
          : r.kind === "sent"
            ? t("eventTasks.recSent", { reason: r.reason ?? "" })
            : t("eventTasks.recFailed", { reason: r.reason ?? "" });
  return r.count > 1 ? `${what} ${t("eventTasks.recCount", { count: r.count })}` : what;
}

/** `agentName`: the clock of an agent's place (spec local 2026-11-19-agentes-para-todos, §6.4), where a new task is asked
 *  of that agent, not of Len. */
export function ScheduledTasksMenu({
  scheduled,
  agentName,
  onOpenChat,
}: {
  scheduled: ScheduledTasks;
  agentName?: string;
  /** Opens a run's chat in this panel (absent: the runs are listed without opening). */
  onOpenChat?: (conversationId: string) => void;
}) {
  const t = useTranslations("panelsChat");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "time" | "events">("all");
  const [records, setRecords] = useState<string | null>(null);
  const [runsOf, setRunsOf] = useState<string | null>(null);
  const menu = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const events = scheduled.events ?? [];
  // A refused or failed pause/delete is said on its own row, not swallowed.
  const act = async (id: string, run: () => Promise<boolean>) => {
    setFailed(null);
    const ok = await run();
    if (!ok) setFailed(id);
    return ok;
  };
  if (scheduled.tasks.length === 0 && events.length === 0) return null;
  // The filter only when there is something to tell apart.
  const both = scheduled.tasks.length > 0 && events.length > 0;
  const shownTasks = filter === "events" ? [] : scheduled.tasks;
  const shownEvents = filter === "time" ? [] : events;
  const iconButton = "nc-icon-btn max-md:!h-[34px] max-md:!w-[34px]";
  return (
    <div className="relative" ref={menu.refContenedor} onKeyDown={menu.alPulsarTecla}>
      <button
        type="button"
        data-scheduled-clock=""
        aria-label={t("scheduled.title")}
        title={t("scheduled.title")}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="nc-icon-btn relative max-md:!h-[34px] max-md:!w-[34px]"
      >
        <AlarmClock size={17} />
        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--fg)]" />
      </button>
      {open && (
        <div className="nc-pop absolute right-0 top-[calc(100%+6px)] z-30 w-[min(340px,calc(100vw-32px))]">
          <div className="px-2.5 pb-1 pt-1.5 text-[13px] fg-faint">{t("scheduled.title")}</div>
          {both && (
            <div className="flex flex-wrap gap-1 px-2 pb-1.5">
              {(["all", "time", "events"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  data-scheduled-filter={f}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`nc-btn nc-btn-sm max-md:!min-h-[34px] ${filter === f ? "nc-btn-primary" : ""}`}
                >
                  {t(f === "all" ? "eventTasks.filterAll" : f === "time" ? "eventTasks.filterTime" : "eventTasks.filterEvents")}
                </button>
              ))}
            </div>
          )}
          <ul className="max-h-[360px] list-none overflow-y-auto p-0 nice-scroll">
            {shownTasks.map((task) =>
              editing === task.id ? (
                <li key={task.id}>
                  <Editor task={task} update={scheduled.update} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={task.id} className="flex gap-2.5 rounded-[12px] p-2.5 hover:bg-[color:var(--nc-soft)]">
                  <span className="mt-0.5 shrink-0 fg-faint">
                    <AlarmClock size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] font-medium fg">{task.title}</b>
                    <Rule task={task} />
                    <small className="block text-[13px] leading-snug fg-muted">
                      {task.paused ? <span data-scheduled-paused="" className="font-medium fg">{t("scheduled.paused")}</span> : t("scheduled.next", { when: when(task.scheduledAt) })}
                      {task.lastRun &&
                        ` · ${
                          task.lastRun.outcome === "done"
                            ? t("scheduled.lastDone", { when: when(task.lastRun.at) })
                            : t("scheduled.lastFailed", { why: t(`scheduled.outcome_${task.lastRun.outcome ?? "failed"}`) })
                        }`}
                      {task.runs && task.runs.length > 0 && (
                        <>
                          {" · "}
                          <button
                            type="button"
                            data-scheduled-runs=""
                            aria-expanded={runsOf === task.id}
                            onClick={() => setRunsOf((cur) => (cur === task.id ? null : task.id))}
                            className="nc-link"
                          >
                            {t("scheduled.runs")}
                          </button>
                        </>
                      )}
                    </small>
                    {runsOf === task.id && task.runs && (
                      <ul className="mt-1 list-none space-y-0.5 p-0 text-[13px] fg-muted">
                        {task.runs.map((r) => {
                          const what = !r.finished
                            ? t("scheduled.runRunning")
                            : r.outcome === "done"
                              ? t("scheduled.runDone")
                              : t(`scheduled.outcome_${r.outcome ?? "failed"}`);
                          const chat = r.conversationId;
                          return (
                            <li key={r.id} data-scheduled-run={r.id} className="truncate">
                              {chat && onOpenChat ? (
                                <button
                                  type="button"
                                  data-scheduled-run-open={chat}
                                  title={t("scheduled.openRun")}
                                  onClick={() => {
                                    onOpenChat(chat);
                                    setOpen(false);
                                  }}
                                  className="w-full truncate rounded-[8px] px-1 text-left hover:bg-[color:var(--nc-soft)] hover:fg max-md:min-h-[34px]"
                                >
                                  <span className="fg-faint">{when(r.at)}</span> · {what}
                                </button>
                              ) : (
                                <span className="px-1">
                                  <span className="fg-faint">{when(r.at)}</span> · {what}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {failed === task.id && (
                      <p role="alert" className="nc-state mt-1 !text-[13px]" data-tone="bad">
                        {t("scheduled.actionFailed")}
                      </p>
                    )}
                    {deleting === task.id && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                        <span className="fg">{t("scheduled.confirmDelete")}</span>
                        <button
                          type="button"
                          data-scheduled-confirm-delete=""
                          onClick={async () => {
                            if (await act(task.id, () => scheduled.remove(task.id))) setDeleting(null);
                          }}
                          className="nc-btn nc-btn-sm !text-[color:var(--nc-bad)] max-md:!min-h-[34px]"
                        >
                          {t("scheduled.delete")}
                        </button>
                        <button type="button" onClick={() => setDeleting(null)} className="nc-btn nc-btn-sm max-md:!min-h-[34px]">
                          {t("scheduled.cancel")}
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-start gap-0.5">
                    {task.kind !== "at" && task.kind !== "after" &&
                      (task.paused ? (
                        <button type="button" data-scheduled-resume="" aria-label={t("scheduled.resume")} title={t("scheduled.resume")} onClick={() => void act(task.id, () => scheduled.setPaused(task.id, false))} className={iconButton}>
                          <Play size={14} />
                        </button>
                      ) : (
                        <button type="button" data-scheduled-pause="" aria-label={t("scheduled.pause")} title={t("scheduled.pause")} onClick={() => void act(task.id, () => scheduled.setPaused(task.id, true))} className={iconButton}>
                          <Pause size={14} />
                        </button>
                      ))}
                    <button type="button" data-scheduled-edit="" aria-label={t("scheduled.edit")} title={t("scheduled.edit")} onClick={() => setEditing(task.id)} className={iconButton}>
                      <Pencil size={14} />
                    </button>
                    <button type="button" data-scheduled-delete="" aria-label={t("scheduled.delete")} title={t("scheduled.delete")} onClick={() => setDeleting(task.id)} className={iconButton}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              ),
            )}
            {shownEvents.map((task) =>
              editing === task.id ? (
                <li key={task.id}>
                  <EventEditor task={task} update={scheduled.update} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={task.id} data-event-task={task.id} className="flex gap-2.5 rounded-[12px] p-2.5 hover:bg-[color:var(--nc-soft)]">
                  <span className="mt-0.5 shrink-0 fg-faint">
                    <Bell size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] font-medium fg">{task.title}</b>
                    <SourceLine task={task} />
                    <small className="block text-[13px] leading-snug fg-muted">
                      {task.paused ? (
                        <span data-scheduled-paused="" className="font-medium fg">
                          {t("scheduled.paused")}
                        </span>
                      ) : (
                        task.lastCheckedAt && t("eventTasks.lastCheck", { when: when(task.lastCheckedAt) })
                      )}
                      {(task.paused || task.lastCheckedAt) && " · "}
                      <button
                        type="button"
                        data-event-records=""
                        aria-expanded={records === task.id}
                        onClick={() => setRecords((cur) => (cur === task.id ? null : task.id))}
                        className="nc-link"
                      >
                        {t("eventTasks.records")}
                      </button>
                    </small>
                    {records === task.id && (
                      <ul className="mt-1 list-none space-y-0.5 p-0 text-[13px] fg-muted">
                        {task.records.length === 0 ? (
                          <li>{t("eventTasks.noRecords")}</li>
                        ) : (
                          task.records.map((r) => (
                            <li key={r.id} data-event-record="" className="truncate">
                              <span className="fg-faint">{when(r.at)}</span> · {recordLine(r, t)}
                            </li>
                          ))
                        )}
                      </ul>
                    )}
                    {failed === task.id && (
                      <p role="alert" className="nc-state mt-1 !text-[13px]" data-tone="bad">
                        {t("scheduled.actionFailed")}
                      </p>
                    )}
                    {deleting === task.id && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                        <span className="fg">{t("scheduled.confirmDelete")}</span>
                        <button
                          type="button"
                          data-scheduled-confirm-delete=""
                          onClick={async () => {
                            if (await act(task.id, () => scheduled.remove(task.id))) setDeleting(null);
                          }}
                          className="nc-btn nc-btn-sm !text-[color:var(--nc-bad)] max-md:!min-h-[34px]"
                        >
                          {t("scheduled.delete")}
                        </button>
                        <button type="button" onClick={() => setDeleting(null)} className="nc-btn nc-btn-sm max-md:!min-h-[34px]">
                          {t("scheduled.cancel")}
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-start gap-0.5">
                    {task.paused ? (
                      <button type="button" data-scheduled-resume="" aria-label={t("scheduled.resume")} title={t("scheduled.resume")} onClick={() => void act(task.id, () => scheduled.setPaused(task.id, false))} className={iconButton}>
                        <Play size={14} />
                      </button>
                    ) : (
                      <button type="button" data-scheduled-pause="" aria-label={t("scheduled.pause")} title={t("scheduled.pause")} onClick={() => void act(task.id, () => scheduled.setPaused(task.id, true))} className={iconButton}>
                        <Pause size={14} />
                      </button>
                    )}
                    <button type="button" data-scheduled-edit="" aria-label={t("scheduled.edit")} title={t("scheduled.edit")} onClick={() => setEditing(task.id)} className={iconButton}>
                      <Pencil size={14} />
                    </button>
                    <button type="button" data-scheduled-delete="" aria-label={t("scheduled.delete")} title={t("scheduled.delete")} onClick={() => setDeleting(task.id)} className={iconButton}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              ),
            )}
          </ul>
          <div className="mt-1 flex items-center gap-2 px-2.5 pb-1 pt-2 text-[13px] fg-muted">
            {agentName ? (
              t("scheduled.hintAgent", { name: agentName })
            ) : (
              <>
                {t("scheduled.hint")}
                <span className="ml-auto font-mono text-[13px] fg">/schedule</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
