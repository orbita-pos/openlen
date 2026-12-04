// lib/len-bench/trajectory.ts — WHAT LEN DID IN A RUN, kept with its result (plans/len-vs-opus, the diagnosis).
//
// The run's project is deleted when it ends (unless `--conservar`), and with it the transcript: the tool calls and
// what each one answered. Without them a run only says WHICH grader failed, never what led there. This keeps the
// sequence short enough to sit in the run's JSON: each call's tool, its arguments cut down, whether it answered
// `ok`, and the reason when it did not.
import type { MensajeDelHistorial } from "@/lib/agent/transcripcion";

export interface TrajectoryStep {
  readonly tool: string;
  /** The arguments as JSON, cut to `ARGS_CHARS`. */
  readonly args: string;
  /** False when the tool answered `ok: false`; absent when it answered nothing this trace can read. */
  readonly ok?: boolean;
  /** Why it failed (the response's error, message or summary), cut to `NOTE_CHARS`. Only on a failure. */
  readonly note?: string;
}

export const ARGS_CHARS = 160;
export const NOTE_CHARS = 240;

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function reasonOf(response: Record<string, unknown>): string | undefined {
  for (const key of ["error", "message", "reason", "resumen", "summary"]) {
    const v = response[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/** The trace's tool calls in order, each matched with its response: the n-th call of an assistant message with the
 *  n-th response of the next message that carries responses (the order the loop writes them in). */
export function trajectoryOf(trace: readonly MensajeDelHistorial[]): TrajectoryStep[] {
  const steps: TrajectoryStep[] = [];
  let pending: { readonly name: string; readonly args: Record<string, unknown> }[] = [];
  const flush = () => {
    for (const c of pending) steps.push({ tool: c.name, args: cut(JSON.stringify(c.args ?? {}), ARGS_CHARS) });
    pending = [];
  };
  for (const m of trace) {
    if (m.functionCalls?.length) {
      flush();
      pending = m.functionCalls.map((c) => ({ name: c.name, args: c.args }));
    }
    if (m.functionResponses?.length) {
      m.functionResponses.forEach((r, i) => {
        const call = pending[i];
        const response = (r.response ?? {}) as Record<string, unknown>;
        const ok = typeof response.ok === "boolean" ? response.ok : undefined;
        const reason = ok === false ? reasonOf(response) : undefined;
        steps.push({
          tool: call?.name ?? r.name,
          args: cut(JSON.stringify(call?.args ?? {}), ARGS_CHARS),
          ...(ok !== undefined ? { ok } : {}),
          ...(reason ? { note: cut(reason, NOTE_CHARS) } : {}),
        });
      });
      pending = pending.slice(m.functionResponses.length);
    }
  }
  flush();
  return steps;
}
