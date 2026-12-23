import type { Accounts, Left } from "./accounts";
import type { Models } from "./models";
import type { Limits } from "./usage";

type Limit = Limits["limits"][number];
/** What there is to say of the account of the chat on screen: it has no plan left (`of`, only for those models), or it was
    given to a chat that hasn't begun. */
export type Aside =
  | { readonly kind: "spent"; readonly account: string | null; readonly of: string | null; readonly resets: Limit["resets"] }
  | { readonly kind: "given"; readonly account: string | null };

/** The most a timer waits for. */
const LONGEST = 2 ** 31 - 1;

/** When it is back; endless, when it isn't said. */
function backAt({ resets }: Limit) {
  const at = resets === null ? NaN : new Date(typeof resets === "number" ? resets * 1000 : resets).getTime();
  return Number.isNaN(at) ? Infinity : at;
}
const full = (limits: Limits | null, now: number) => limits?.limits.filter((l) => l.used >= 100 && backAt(l) > now) ?? [];

export interface Rules {
  /** Whether that limit is one of that model's, which is known by `names`. */
  counts(limit: Limit, names: readonly string[]): boolean;
  /** Its turns may end well with no plan left: the figures are looked at after each one, and only they tell. */
  readonly everyTurn: boolean;
}
const USUAL: Rules = {
  counts: (l, names) => l.of === null || names.some((n) => n.toLowerCase().includes(l.of!.toLowerCase())),
  everyTurn: false,
};
/** Antigravity has one plan for Google's own models, the one without a name, and another for all the rest. */
export const GEMINIS: Rules = {
  counts: (l, names) => (l.of === null) === names.every((n) => n.toLowerCase().startsWith("gemini")),
  everyTurn: true,
};

/** The one that stops it: the last to be back, of the spent ones that count for that model. */
export function stopping(limits: Limits | null, names: readonly string[], now: number, { counts }: Rules = USUAL): Limit | null {
  return full(limits, now).filter((l) => counts(l, names)).reduce<Limit | null>((a, l) => (a && backAt(a) >= backAt(l) ? a : l), null);
}

interface Mark {
  readonly limits: Limits | null;
  /** Where the agent itself said so, and with which model: there it holds even if the figures can't be read. */
  readonly said: { readonly chat: string; readonly model: string } | null;
  readonly at: number;
}

/** With no hour known, it is believed this long: if there is still nothing left, the next turn says it again. */
const UNKNOWN = 3_600_000;
/** When there is nothing more to say of it. */
function until({ limits, at }: Mark) {
  const back = limits?.limits.filter((l) => l.used >= 100).map(backAt) ?? [];
  const last = back.length > 0 ? Math.max(...back) : Infinity;
  return last === Infinity ? at + UNKNOWN : last;
}

/** Which accounts have no plan left, as far as a turn has shown. Nothing here chooses one nor sends. */
export function createSpent(accounts: Accounts, models: Models, tell: () => void, rules: Rules = USUAL) {
  const marks = new Map<string | null, Mark>();
  /** The last time each one's figures were asked for here: the answers to the others are dropped. */
  const rounds = new Map<string | null, number>();
  /** Those being asked for here, and what was last read of each. */
  const asking = new Set<string | null>();
  const seen = new Map<string | null, Left>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const namesOf = (chat: string) => {
    const id = models.pickOf(chat).model ?? models.offer()?.model ?? null;
    const name = models.offer()?.models.find((m) => m.id === id)?.name;
    return [id, name].filter((n): n is string => typeof n === "string");
  };
  const modelOf = (chat: string) => namesOf(chat)[0] ?? "";
  const drop = (account: string | null) => {
    marks.delete(account);
    rounds.set(account, (rounds.get(account) ?? 0) + 1);
  };
  /** Looks again when something of it changes by itself. */
  const settle = () => {
    clearTimeout(timer);
    const now = Date.now();
    for (const [id, mark] of marks) if (until(mark) <= now) marks.delete(id);
    const next = Math.min(...[...marks.values()].flatMap((m) => [until(m), ...full(m.limits, now).map(backAt)]));
    if (next !== Infinity) timer = setTimeout(settle, Math.min(LONGEST, next - now + 500));
    tell();
  };
  /** Whether the figures say something of that model, be it over or not: then they are what counts. */
  const speaks = (limits: Limits | null, names: readonly string[]) => stopping(limits, names, -Infinity, rules) !== null;
  // The person looks at them in a menu: they are newer than ours.
  accounts.subscribe(() => {
    let changed = false;
    for (const [id, mark] of marks) {
      const left = accounts.limits(id);
      if (asking.has(id) || left === null || typeof left !== "object" || left === seen.get(id)) continue;
      seen.set(id, left);
      if (full(left, Date.now()).length === 0) drop(id);
      else marks.set(id, { ...mark, limits: left, at: Date.now() });
      changed = true;
    }
    if (changed) settle();
  });
  /** Asks for the figures of that chat's account. `said`: the agent itself said that it has no plan left. */
  const look = async (chat: string, said: Mark["said"]) => {
    // With one account another agent may still go on with it.
    if (accounts.list().length === 0) return;
    const account = accounts.of(chat);
    const mine = (rounds.get(account) ?? 0) + 1;
    rounds.set(account, mine);
    if (said) {
      marks.set(account, { limits: null, said, at: Date.now() });
      settle();
    }
    asking.add(account);
    const left = await accounts.ask(account);
    if (rounds.get(account) !== mine) return;
    asking.delete(account);
    seen.set(account, left);
    const limits = left !== null && typeof left === "object" ? left : null;
    if (!said && rules.everyTurn) {
      if (limits === null) return;
      // Whatever model this one used: `of` says which chats it stops.
      if (full(limits, Date.now()).length === 0) {
        if (!marks.has(account)) return;
        drop(account);
        return settle();
      }
    } else if (!said && !stopping(limits, namesOf(chat), Date.now(), rules)) return;
    marks.set(account, { limits, said, at: Date.now() });
    settle();
  };
  return {
    of(chat: string | null): Aside | null {
      const all = accounts.list();
      if (chat === null) return null;
      const account = accounts.of(chat);
      if (!all.some((a) => a.id === account)) return null;
      if (!accounts.begun(chat)) return accounts.given(chat) ? { kind: "given", account } : null;
      const mark = marks.get(account);
      if (!mark) return null;
      const names = namesOf(chat);
      const limit = stopping(mark.limits, names, Date.now(), rules);
      if (limit) return { kind: "spent", account, of: limit.of, resets: limit.resets };
      const here = mark.said?.chat === chat && mark.said.model === modelOf(chat) && !speaks(mark.limits, names);
      return here ? { kind: "spent", account, of: null, resets: null } : null;
    },
    /** A turn there ended well: whatever stopped that model is over. */
    went(chat: string) {
      if (rules.everyTurn) return void look(chat, null);
      const account = accounts.of(chat);
      const mark = marks.get(account);
      // Another model may have plan left while this one doesn't.
      if (!mark || (mark.said?.model !== modelOf(chat) && !speaks(mark.limits, namesOf(chat)))) return;
      drop(account);
      settle();
    },
    /** A turn there failed. */
    async failed(chat: string, code: string) {
      if (code === "spent" || code === "agent") await look(chat, code === "spent" ? { chat, model: modelOf(chat) } : null);
    },
  };
}
