// A TURN OF THE FREE LEN: may it start, and what it spends. The limits are read here, once, when it starts; what has
// begun is finished. Without the tables there is no free turn: a count that can't be read is never a free pass.
import { ledgerFields, type LedgerEntry } from "@/lib/credit-ledger";
import { recordUncharged } from "@/lib/credits";

import { FREE_PEOPLE_PER_IP, FREE_RUNNING_HOLD_MICRO_USD, freeDayMicroUsd, freeLenAvailable } from "./policy";
import { addToDay, addUsage, hasProvenEmail, readDay, readUsage } from "./store";
import { standingOf, type FreeStanding } from "./window";

export const FREE_REFUSALS = ["free_off", "free_email", "free_busy", "free_window", "free_week", "free_day"] as const;
export type FreeRefusal = (typeof FREE_REFUSALS)[number];

const MICRO_USD_PER_CENTICREDIT = 100;

export interface FreeTurn {
  readonly personId: string;
  /** Counts it for the person at the price they'd pay in Len Spark, and for the day at what it cost OpenLen. */
  charge(centicredits: number, entry: LedgerEntry): Promise<void>;
  /** Lets the person start another. */
  end(): void;
}

export interface FreeTurnDeps {
  readonly now: () => Date;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readUsage: typeof readUsage;
  readonly readDay: typeof readDay;
  readonly addUsage: typeof addUsage;
  readonly addToDay: typeof addToDay;
  readonly hasProvenEmail: typeof hasProvenEmail;
  readonly record: typeof recordUncharged;
}
const live = (): FreeTurnDeps => ({ now: () => new Date(), env: process.env, readUsage, readDay, addUsage, addToDay, hasProvenEmail, record: recordUncharged });

/** In this process, the only one there is: a restart ends the turns and forgets them with it. */
const running = new Map<string, Set<string>>();
let connections = { day: "", people: new Map<string, Set<string>>() };

function connectionFull(ip: string | null, personId: string, now: Date): boolean {
  if (!ip || ip === "unknown") return false;
  const day = now.toISOString().slice(0, 10);
  if (connections.day !== day) connections = { day, people: new Map() };
  const people = connections.people.get(ip) ?? new Set<string>();
  if (!people.has(personId) && people.size >= FREE_PEOPLE_PER_IP) return true;
  connections.people.set(ip, people.add(personId));
  return false;
}

const nextUtcDay = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

export type FreeStart = { readonly ok: true; readonly turn: FreeTurn } | { readonly ok: false; readonly reason: FreeRefusal; readonly backAt: Date | null };

/** `follows`: a goal's next round starts before the one that launched it closes, so it isn't a second job. */
export async function beginFreeTurn(
  o: { readonly personId: string; readonly turnId: string; readonly ip?: string | null; readonly follows?: boolean },
  deps: FreeTurnDeps = live(),
): Promise<FreeStart> {
  const no = (reason: FreeRefusal, backAt: Date | null = null): FreeStart => ({ ok: false, reason, backAt });
  if (!freeLenAvailable(o.personId, deps.env)) return no("free_off");
  const mine = running.get(o.personId) ?? new Set<string>();
  if (mine.size > 0 && !o.follows) return no("free_busy");
  // Taken before the first await: two messages sent at once can't both pass.
  running.set(o.personId, mine.add(o.turnId));
  const end = () => {
    mine.delete(o.turnId);
    if (mine.size === 0 && running.get(o.personId) === mine) running.delete(o.personId);
  };
  const refuse = (reason: FreeRefusal, backAt: Date | null = null): FreeStart => {
    end();
    return no(reason, backAt);
  };
  try {
    const now = deps.now();
    if (!(await deps.hasProvenEmail(o.personId))) return refuse("free_email");
    const standing = standingOf(await deps.readUsage(o.personId), now);
    if (standing.spent) return refuse(standing.spent, standing.spent === "free_week" ? standing.weekResetsAt : standing.windowResetsAt);
    let others = -1;
    for (const turns of running.values()) others += turns.size;
    if ((await deps.readDay(now)) + others * FREE_RUNNING_HOLD_MICRO_USD >= freeDayMicroUsd(deps.env)) return refuse("free_day", nextUtcDay(now));
    if (connectionFull(o.ip ?? null, o.personId, now)) return refuse("free_day", nextUtcDay(now));
    await deps.addUsage(o.personId, 0, now, o.turnId);
  } catch (err) {
    console.error("[free-len] the limits couldn't be read, so no free turn", err);
    return refuse("free_off");
  }
  return { ok: true, turn: { personId: o.personId, end, charge: (c, entry) => chargeFree(o.personId, c, entry, deps) } };
}

export async function chargeFree(personId: string, centicredits: number, entry: LedgerEntry, deps: FreeTurnDeps = live()): Promise<void> {
  const own = Math.max(0, Math.round(centicredits * MICRO_USD_PER_CENTICREDIT));
  const cost = Math.max(0, ledgerFields(entry).costMicroUsd ?? own);
  const now = deps.now();
  const failed = (what: string) => (err: unknown) => console.error(`[free-len] ${what} not counted for user=${personId}: ${own}/${cost} micro-usd`, err);
  await Promise.all([
    deps.addUsage(personId, own, now).catch(failed("the person's use")),
    deps.addToDay(cost, now).catch(failed("the day's cost")),
    deps.record(personId, entry),
  ]);
}

/** What the picker shows. Null: not offered to this person, or it can't be read right now. */
export async function freeStanding(personId: string, deps: FreeTurnDeps = live()): Promise<(FreeStanding & { readonly needsEmail: boolean }) | null> {
  if (!freeLenAvailable(personId, deps.env)) return null;
  try {
    const [usage, proven] = await Promise.all([deps.readUsage(personId), deps.hasProvenEmail(personId)]);
    return { ...standingOf(usage, deps.now()), needsEmail: !proven };
  } catch (err) {
    console.error("[free-len] the standing couldn't be read", err);
    return null;
  }
}
