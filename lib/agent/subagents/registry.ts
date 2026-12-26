// THE LIVE SUBAGENTS OF EACH PROJECT (spec local 2026-11-01-subagentes-de-len, §4.6 and §4.7): who runs and
// how to stop them, at most `MAX_ACTIVE_SUBAGENTS` at once (DeepSeek's `maxActiveSubagents`, 8: at the limit
// it refuses, it never queues — a parent waiting for its children must not wait for its own slot), and the
// notices waiting for Len: the live turn takes them before its next call, or a server turn carries them.
//
// In-process, on `globalThis` like exit-flush.ts: the agent route, the launcher and the stop route are
// different bundles. Supposes ONE Next process, like the project's turn queue.

export const MAX_ACTIVE_SUBAGENTS = 8;

export interface QueuedNotice {
  readonly id: string;
  readonly text: string;
  /** A message the child sent Len while working (`send_message`), not its settlement: Len marks only a
   *  settlement delivered, so a restart still tells him how the run ended. */
  readonly message?: true;
}

interface State {
  /** projectId → run id → its stop. */
  readonly live: Map<string, Map<string, AbortController>>;
  readonly notices: Map<string, QueuedNotice[]>;
  readonly waiters: Map<string, Set<() => void>>;
  readonly noticeTurns: Set<string>;
  /** Phase 2: what Len sent a running child (`send_message`), by run id; its loop takes it before its next call. */
  readonly inboxes: Map<string, string[]>;
  readonly finalizers: Map<string, (texts: readonly string[]) => Promise<void>>;
  /** Run id → the chat it works for (its notices' key). */
  readonly chats: Map<string, string>;
}

const KEY = Symbol.for("openlen.agent.subagents");
type Global = typeof globalThis & { [KEY]?: State };
const state: State = ((globalThis as Global)[KEY] ??= { live: new Map(), notices: new Map(), waiters: new Map(), noticeTurns: new Set(), inboxes: new Map(), finalizers: new Map(), chats: new Map() });
// A process that loaded the phase 1 state (a dev reload) gets the inbox map it lacks.
(state as { inboxes?: Map<string, string[]> }).inboxes ??= new Map();
(state as { finalizers?: State["finalizers"] }).finalizers ??= new Map();
(state as { chats?: State["chats"] }).chats ??= new Map();

/** A later turn can deliver durably while an earlier launcher's copy is being finalized (different bundles too). */
export function finalizingInput(id: string) { return state.finalizers.get(id); }
export function setFinalizingInput(id: string, receive: (texts: readonly string[]) => Promise<void>) { state.finalizers.set(id, receive); }

function wake(projectId: string): void {
  const waiting = state.waiters.get(projectId);
  if (!waiting) return;
  state.waiters.delete(projectId);
  for (const w of waiting) w();
}

/** A slot for a new run; false at the limit. */
export function reserve(projectId: string, id: string, abort: AbortController, noticeKey: string = projectId): boolean {
  const runs = state.live.get(projectId) ?? new Map<string, AbortController>();
  if (runs.size >= MAX_ACTIVE_SUBAGENTS) return false;
  runs.set(id, abort);
  state.chats.set(id, noticeKey);
  state.live.set(projectId, runs);
  return true;
}

export function release(projectId: string, id: string): void {
  state.finalizers.delete(id);
  state.chats.delete(id);
  const runs = state.live.get(projectId);
  if (!runs?.delete(id)) return;
  if (runs.size === 0) state.live.delete(projectId);
  wake(projectId);
}

export function liveCount(projectId: string): number {
  return state.live.get(projectId)?.size ?? 0;
}

/** How many runs work for one chat now: its turn may be over and its work not (spec local 2026-12-24-chats-hijos). */
export function liveInChat(noticeKey: string): number {
  let n = 0;
  for (const key of state.chats.values()) if (key === noticeKey) n += 1;
  return n;
}

/** Stops one run (its card's ■). True when it was running here. */
export function stop(id: string): boolean {
  for (const runs of state.live.values()) {
    const abort = runs.get(id);
    if (abort) {
      abort.abort();
      return true;
    }
  }
  return false;
}

/** Stops every run of a project (it is being deleted); how many. */
export function stopProject(projectId: string): number {
  const runs = [...(state.live.get(projectId)?.values() ?? [])];
  for (const abort of runs) abort.abort();
  return runs.length;
}

export function queueNotice(projectId: string, n: QueuedNotice): void {
  const queue = state.notices.get(projectId) ?? [];
  queue.push(n);
  state.notices.set(projectId, queue);
  wake(projectId);
}

/** How that run ended after all: in the place of what already waited of it, or as one more. */
export function replaceNotice(projectId: string, n: QueuedNotice): void {
  const queue = state.notices.get(projectId) ?? [];
  const at = queue.findIndex((q) => q.id === n.id && !q.message);
  if (at < 0) queueNotice(projectId, n);
  else queue[at] = n;
}

/** Whether how that run ended already waits. */
export function isQueued(projectId: string, id: string): boolean {
  return state.notices.get(projectId)?.some((n) => n.id === id && !n.message) ?? false;
}

/** Whether a notice waits, without taking it (the closing turn decides whether to wake Len). */
export function hasNotices(projectId: string): boolean {
  return (state.notices.get(projectId)?.length ?? 0) > 0;
}

export function takeNotices(projectId: string): QueuedNotice[] {
  const queue = state.notices.get(projectId) ?? [];
  state.notices.delete(projectId);
  return queue;
}

/** For a turn with nobody watching: until a notice is waiting, or no child of the project is left (or its ■). */
export function waitForNoticeOrIdle(projectId: string, signal?: AbortSignal, noticeKey: string = projectId): Promise<"notice" | "idle"> {
  const now = (): "notice" | "idle" | null =>
    (state.notices.get(noticeKey)?.length ?? 0) > 0 ? "notice" : liveCount(projectId) === 0 || signal?.aborted ? "idle" : null;
  const ready = now();
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve) => {
    const check = () => {
      const r = now();
      if (r) {
        signal?.removeEventListener("abort", check);
        resolve(r);
        return;
      }
      const waiting = state.waiters.get(projectId) ?? new Set();
      waiting.add(check);
      state.waiters.set(projectId, waiting);
    };
    signal?.addEventListener("abort", () => {
      state.waiters.get(projectId)?.delete(check);
      resolve("idle");
    }, { once: true });
    check();
  });
}

/** A server turn carrying notices is queued and hasn't started: another one would only find them taken. */
export function noticeTurnPending(projectId: string): boolean {
  return state.noticeTurns.has(projectId);
}

export function setNoticeTurnPending(projectId: string, pending: boolean): void {
  if (pending) state.noticeTurns.add(projectId);
  else state.noticeTurns.delete(projectId);
}

/** Whether the run is working in that project now. */
export function isLive(projectId: string, id: string): boolean {
  return state.live.get(projectId)?.has(id) ?? false;
}

/** A message from Len for a running child: it reads it at its next step. */
export function sendToRun(id: string, text: string): void {
  state.inboxes.set(id, [...(state.inboxes.get(id) ?? []), text]);
}

/** What waits for the child, in order; taken once. */
export function takeRunInbox(id: string): string[] {
  const inbox = state.inboxes.get(id) ?? [];
  state.inboxes.delete(id);
  return inbox;
}

/** The conversation changed («Empezar de cero», or one reopened): what its children had queued for Len is not for the
 *  new one. */
export function dropNotices(projectId: string): void {
  state.notices.delete(projectId);
}

/** For tests: forget everything. */
export function forgetAllSubagents(): void {
  state.finalizers.clear();
  state.inboxes.clear();
  state.live.clear();
  state.notices.clear();
  state.waiters.clear();
  state.noticeTurns.clear();
  state.chats.clear();
}
