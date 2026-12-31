// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FREE_WEEK_MICRO_USD, FREE_WINDOW_MICRO_USD, freeDayMicroUsd, freeLenAvailable } from "./policy";
import { leftOf, NO_USAGE, standingOf } from "./window";

const at = (iso: string) => new Date(iso);
const now = at("2026-12-30T12:00:00Z");

describe("what a person has left of the free Len", () => {
  it("nobody who hasn't used it has a clock running", () => {
    expect(standingOf(NO_USAGE, now)).toEqual({ windowPercent: 0, weekPercent: 0, windowResetsAt: null, weekResetsAt: null, spent: null });
  });

  it("the five hours stop it when they are spent, and are whole again five hours after they began", () => {
    const u = { windowStartedAt: at("2026-12-30T11:30:00Z"), windowMicroUsd: FREE_WINDOW_MICRO_USD, weekStartedAt: at("2026-12-28T00:00:00Z"), weekMicroUsd: 40_000 };
    const s = standingOf(u, now);
    expect(s.spent).toBe("free_window");
    expect(s.windowResetsAt).toEqual(at("2026-12-30T16:30:00Z"));
    expect(standingOf({ ...u, windowMicroUsd: FREE_WINDOW_MICRO_USD - 1 }, now).spent).toBeNull();
    expect(standingOf(u, at("2026-12-30T16:30:00Z"))).toMatchObject({ spent: null, windowPercent: 0, windowResetsAt: null });
  });

  it("the week wins over the window: it is the one that lasts", () => {
    const s = standingOf({ windowStartedAt: now, windowMicroUsd: FREE_WINDOW_MICRO_USD, weekStartedAt: at("2026-12-25T00:00:00Z"), weekMicroUsd: FREE_WEEK_MICRO_USD }, now);
    expect(s.spent).toBe("free_week");
    expect(leftOf({ ...s, needsEmail: false })).toEqual({ left: 0, resetsAt: "2027-01-01T00:00:00.000Z", needsEmail: false });
  });

  it("the bar shows the tighter of the two, with its own hour", () => {
    const s = standingOf({ windowStartedAt: now, windowMicroUsd: 15_000, weekStartedAt: now, weekMicroUsd: 15_000 }, now);
    expect(leftOf({ ...s, needsEmail: true })).toEqual({ left: 50, resetsAt: "2026-12-30T17:00:00.000Z", needsEmail: true });
  });
});

describe("whether it is on", () => {
  it("off by default, for all with 1, for the listed ones with the list, and 0 beats the list", () => {
    expect(freeLenAvailable("u1", {})).toBe(false);
    expect(freeLenAvailable("u1", { OPENLEN_FREE_LEN: "1" })).toBe(true);
    expect(freeLenAvailable(null, { OPENLEN_FREE_LEN: "1" })).toBe(false);
    const listed = { OPENLEN_FREE_LEN_ONLY_USERS: "u2, u1" };
    expect(freeLenAvailable("u1", listed)).toBe(true);
    expect(freeLenAvailable("u3", listed)).toBe(false);
    expect(freeLenAvailable("u1", { ...listed, OPENLEN_FREE_LEN: "0" })).toBe(false);
  });

  it("five dollars a day unless the server says another figure; nonsense is not «no limit»", () => {
    expect(freeDayMicroUsd({})).toBe(5_000_000);
    expect(freeDayMicroUsd({ OPENLEN_FREE_LEN_DAILY_USD: "0.5" })).toBe(500_000);
    expect(freeDayMicroUsd({ OPENLEN_FREE_LEN_DAILY_USD: "0" })).toBe(0);
    for (const bad of ["", "mucho", "-3", "Infinity"]) expect(freeDayMicroUsd({ OPENLEN_FREE_LEN_DAILY_USD: bad })).toBe(5_000_000);
  });
});
