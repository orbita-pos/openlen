// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: { freeLenUsage: {}, freeLenDays: {}, users: {} } }));
vi.mock("@/lib/credits", () => ({ recordUncharged: vi.fn() }));

import type { LedgerEntry } from "@/lib/credit-ledger";

import { FREE_PEOPLE_PER_IP, FREE_WEEK_MICRO_USD, FREE_WINDOW_MICRO_USD } from "./policy";
import { beginFreeTurn, freeStanding, type FreeTurnDeps } from "./turn";
import { NO_USAGE, type FreeUsage } from "./window";

const now = new Date("2026-12-30T12:00:00Z");
let day = 0;
let usage: FreeUsage = NO_USAGE;
const make = (over: Partial<FreeTurnDeps> = {}): FreeTurnDeps => ({
  now: () => now,
  env: { OPENLEN_FREE_LEN: "1" },
  readUsage: async () => usage,
  readDay: async () => day,
  addUsage: vi.fn(async () => {}),
  addToDay: vi.fn(async () => {}),
  hasProvenEmail: async () => true,
  record: vi.fn(async () => {}),
  ...over,
});
let n = 0;
const person = () => `p${++n}`;
const search: LedgerEntry = { surface: "agent_tool", outcome: "ok", uses: [{ provider: "serper", model: "search", queries: 2 }] };

beforeEach(() => {
  day = 0;
  usage = NO_USAGE;
});

describe("may this free turn start", () => {
  it("off, without a proven email, or with the day spent: no, and it says which", async () => {
    expect(await beginFreeTurn({ personId: person(), turnId: "t" }, make({ env: {} }))).toMatchObject({ ok: false, reason: "free_off" });
    expect(await beginFreeTurn({ personId: person(), turnId: "t" }, make({ hasProvenEmail: async () => false }))).toMatchObject({ ok: false, reason: "free_email" });
    day = 5_000_000;
    expect(await beginFreeTurn({ personId: person(), turnId: "t" }, make())).toEqual({ ok: false, reason: "free_day", backAt: new Date("2026-12-31T00:00:00Z") });
  });

  it("with the window or the week spent, it says when it is back", async () => {
    usage = { windowStartedAt: now, windowMicroUsd: FREE_WINDOW_MICRO_USD, weekStartedAt: now, weekMicroUsd: FREE_WINDOW_MICRO_USD };
    expect(await beginFreeTurn({ personId: person(), turnId: "t" }, make())).toEqual({ ok: false, reason: "free_window", backAt: new Date("2026-12-30T17:00:00Z") });
    usage = { ...usage, weekMicroUsd: FREE_WEEK_MICRO_USD };
    expect(await beginFreeTurn({ personId: person(), turnId: "t" }, make())).toEqual({ ok: false, reason: "free_week", backAt: new Date("2027-01-06T12:00:00Z") });
  });

  it("one job at a time, even for two messages sent at once; a goal's next round is the same job", async () => {
    const me = person();
    const [a, b] = await Promise.all([beginFreeTurn({ personId: me, turnId: "t1" }, make()), beginFreeTurn({ personId: me, turnId: "t2" }, make())]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(b).toMatchObject({ reason: "free_busy" });
    const round = await beginFreeTurn({ personId: me, turnId: "t3", follows: true }, make());
    expect(round.ok).toBe(true);
    if (a.ok) a.turn.end();
    expect(await beginFreeTurn({ personId: me, turnId: "t4" }, make())).toMatchObject({ ok: false, reason: "free_busy" });
    if (round.ok) round.turn.end();
    const again = await beginFreeTurn({ personId: me, turnId: "t5" }, make());
    expect(again.ok).toBe(true);
    if (again.ok) again.turn.end();
  });

  it("a refusal leaves nothing taken", async () => {
    const me = person();
    await beginFreeTurn({ personId: me, turnId: "t1" }, make({ hasProvenEmail: async () => false }));
    const next = await beginFreeTurn({ personId: me, turnId: "t2" }, make());
    expect(next.ok).toBe(true);
    if (next.ok) next.turn.end();
  });

  it("what is running holds its part of the day", async () => {
    day = 4_980_000;
    const first = await beginFreeTurn({ personId: person(), turnId: "a" }, make());
    expect(first.ok).toBe(true);
    expect(await beginFreeTurn({ personId: person(), turnId: "b" }, make())).toMatchObject({ ok: false, reason: "free_day" });
    if (first.ok) first.turn.end();
  });

  it("a connection has room for some people a day; the ones already in it still come in", async () => {
    const start = async (personId: string) => {
      const s = await beginFreeTurn({ personId, turnId: "t", ip: "203.0.113.9" }, make());
      if (s.ok) s.turn.end();
      return s;
    };
    const first = person();
    await start(first);
    for (let i = 1; i < FREE_PEOPLE_PER_IP; i++) expect((await start(person())).ok).toBe(true);
    expect(await start(person())).toMatchObject({ ok: false, reason: "free_day" });
    expect((await start(first)).ok).toBe(true);
  });

  it("limits that can't be read are never a free pass", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const me = person();
    const down = make({ readUsage: async () => { throw new Error("db down"); } });
    expect(await beginFreeTurn({ personId: me, turnId: "t" }, down)).toMatchObject({ ok: false, reason: "free_off" });
    expect(await freeStanding(me, down)).toBeNull();
    quiet.mockRestore();
  });
});

describe("what it spends", () => {
  it("the person's at the price of the turn, the day's at what it cost OpenLen, and the ledger charged nothing", async () => {
    const deps = make();
    const s = await beginFreeTurn({ personId: "payer", turnId: "t" }, deps);
    if (!s.ok) throw new Error("refused");
    await s.turn.charge(20, search);
    expect(deps.addUsage).toHaveBeenLastCalledWith("payer", 2_000, now);
    expect(deps.addToDay).toHaveBeenCalledWith(2_000, now);
    expect(deps.record).toHaveBeenCalledWith("payer", search);
    s.turn.end();
  });

  it("what nobody pays still counts for the day", async () => {
    const deps = make();
    const s = await beginFreeTurn({ personId: "payer", turnId: "t" }, deps);
    if (!s.ok) throw new Error("refused");
    await s.turn.charge(0, search);
    expect(deps.addUsage).toHaveBeenLastCalledWith("payer", 0, now);
    expect(deps.addToDay).toHaveBeenCalledWith(2_000, now);
    s.turn.end();
  });
});
