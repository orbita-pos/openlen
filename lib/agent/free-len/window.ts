// The free Len's two clocks, as Claude's: each starts with the first message after the one before ran out.
import { FREE_WEEK_MICRO_USD, FREE_WEEK_MS, FREE_WINDOW_MICRO_USD, FREE_WINDOW_MS } from "./policy";

export interface FreeUsage {
  readonly windowStartedAt: Date | null;
  readonly windowMicroUsd: number;
  readonly weekStartedAt: Date | null;
  readonly weekMicroUsd: number;
}

export const NO_USAGE: FreeUsage = { windowStartedAt: null, windowMicroUsd: 0, weekStartedAt: null, weekMicroUsd: 0 };

export interface FreeStanding {
  /** 0–100, of each limit. */
  readonly windowPercent: number;
  readonly weekPercent: number;
  /** When each is whole again; null while it hasn't started. */
  readonly windowResetsAt: Date | null;
  readonly weekResetsAt: Date | null;
  /** The limit that stops the next message, the week's before the window's: it is the one that lasts. */
  readonly spent: "free_week" | "free_window" | null;
}

const percent = (used: number, of: number): number => Math.min(100, Math.floor((used / of) * 100));

/** What the picker draws: how much is left of the tighter limit, and when that one is whole again. */
export interface FreeLeft {
  readonly left: number;
  readonly resetsAt: string | null;
  readonly needsEmail: boolean;
}

export function leftOf(s: FreeStanding & { readonly needsEmail: boolean }): FreeLeft {
  const week = s.weekPercent >= s.windowPercent && s.weekPercent > 0;
  return {
    left: 100 - Math.max(s.weekPercent, s.windowPercent),
    resetsAt: (week ? s.weekResetsAt : s.windowResetsAt)?.toISOString() ?? null,
    needsEmail: s.needsEmail,
  };
}

export function standingOf(u: FreeUsage, now: Date): FreeStanding {
  const open = (start: Date | null, length: number): Date | null => {
    const end = start ? new Date(start.getTime() + length) : null;
    return end && end > now ? end : null;
  };
  const windowResetsAt = open(u.windowStartedAt, FREE_WINDOW_MS);
  const weekResetsAt = open(u.weekStartedAt, FREE_WEEK_MS);
  const windowUsed = windowResetsAt ? u.windowMicroUsd : 0;
  const weekUsed = weekResetsAt ? u.weekMicroUsd : 0;
  return {
    windowPercent: percent(windowUsed, FREE_WINDOW_MICRO_USD),
    weekPercent: percent(weekUsed, FREE_WEEK_MICRO_USD),
    windowResetsAt,
    weekResetsAt,
    spent: weekUsed >= FREE_WEEK_MICRO_USD ? "free_week" : windowUsed >= FREE_WINDOW_MICRO_USD ? "free_window" : null,
  };
}
