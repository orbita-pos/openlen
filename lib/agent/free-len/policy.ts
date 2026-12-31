// LEN MINI, THE FREE LEN (spec local 2026-12-30-len-mini-propuesta): a third Len that spends no credits. Inside, the
// code has called Len Spark `mini` since 18/12 (`lib/agent/len-mini.ts`), so this one is `free`; the person reads
// «Len mini». It thinks, compacts and is served exactly as Len Spark: what changes is who pays and how much there is.
//
// Off unless `OPENLEN_FREE_LEN=1` or the person is in `OPENLEN_FREE_LEN_ONLY_USERS`; `0` turns it off for all.
// It never falls to another Len: a turn asked as `free` that can't run is refused, or it would spend the person's credits.
import type { AgentMode } from "@/lib/agent/dynamis";

/** What the person picks: a mode of the engine, or the free Len, which runs as `mini`. */
export type ChosenMode = AgentMode | "free";

const HOUR = 60 * 60 * 1000;
export const FREE_WINDOW_MS = 5 * HOUR;
export const FREE_WEEK_MS = 7 * 24 * HOUR;
/** Micro-dollars. What one person has each five hours and each week. */
export const FREE_WINDOW_MICRO_USD = 30_000;
export const FREE_WEEK_MICRO_USD = 120_000;
/** Everybody together, each UTC day (Jesús, 30/12). `OPENLEN_FREE_LEN_DAILY_USD` moves it. */
const FREE_DAY_USD = 5;
/** What a running free turn is taken to cost until it ends, so that turns starting together see each other. */
export const FREE_RUNNING_HOLD_MICRO_USD = 30_000;
/** The limits are read when a turn starts and what has begun is finished, so a runaway turn needs a stop of its own:
 *  $0.10, almost three times the shop or app that costs the median one. In centicredits, as the loop counts. */
export const FREE_TURN_CENTICREDITS = 1_000;
/** People of one connection in a day. High: a phone company puts many honest people behind one address. */
export const FREE_PEOPLE_PER_IP = 20;

type Env = Readonly<Record<string, string | undefined>>;

export function freeLenAvailable(userId: string | null | undefined, env: Env = process.env): boolean {
  const on = env.OPENLEN_FREE_LEN?.trim();
  if (on === "0" || !userId) return false;
  if (on === "1") return true;
  return (env.OPENLEN_FREE_LEN_ONLY_USERS ?? "").split(",").some((u) => u.trim() === userId);
}

export function freeDayMicroUsd(env: Env = process.env): number {
  const raw = env.OPENLEN_FREE_LEN_DAILY_USD?.trim();
  const usd = raw ? Number(raw) : FREE_DAY_USD;
  return Math.round((Number.isFinite(usd) && usd >= 0 ? usd : FREE_DAY_USD) * 1_000_000);
}
