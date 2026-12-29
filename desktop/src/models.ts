import { useSyncExternalStore } from "react";

/** `models.rs`'s Offer: what the person's Claude Code says can be chosen. No model is named in this app. */
export interface Offer {
  readonly models: readonly {
    readonly id: string;
    readonly name: string;
    readonly efforts: readonly string[];
    /** Behind the ones of now. */
    readonly more: boolean;
    /** It can decide by itself what is safe without asking. */
    readonly auto: boolean;
    /** This account can't use it without usage credits. */
    readonly credits: boolean;
  }[];
  /** What a conversation gets when nobody chooses. */
  readonly model: string | null;
  readonly effort: string | null;
}
/** What is absent, their Claude Code decides. */
export interface Pick { readonly model?: string; readonly effort?: string; readonly mode?: Mode }
/** How much it asks before acting: `models.rs`'s MODES. */
export type Mode = "default" | "acceptEdits" | "plan" | "auto";

interface Picks { readonly last: Pick; readonly chats: Readonly<Record<string, Pick>> }

export function kept<T>(key: string, good: (value: T) => boolean): T | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
    return value && good(value) ? value : null;
  } catch {
    return null;
  }
}
export function keep(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* It holds while the window is open. */ }
}

/** The models on offer and what each conversation answers with. `whose`, when it isn't Claude's. */
export function createModels(ask: () => Promise<Offer>, whose = "") {
  const [OFFER, PICKS] = [`len:offer${whose}`, `len:picks${whose}`];
  // The one from last time shows at once; asking takes a few seconds.
  let offer = kept<Offer>(OFFER, (o) => Array.isArray(o.models) && o.models.every((m) => typeof m.auto === "boolean"));
  let picks = kept<Picks>(PICKS, (p) => !!p.last && !!p.chats) ?? { last: {}, chats: {} };
  let asked = false;
  let round = 0;
  const listeners = new Set<() => void>();
  const shows = new Set<() => void>();
  const tell = () => { for (const l of listeners) l(); };
  const save = (next: Picks) => { picks = next; keep(PICKS, picks); tell(); };
  const pickOf = (chat: string | null): Pick => (chat !== null && Object.hasOwn(picks.chats, chat) ? picks.chats[chat]! : picks.last);
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    offer: () => offer,
    pickOf,
    /** Once each time the app opens, when there is an account to ask with. */
    refresh() {
      if (asked) return;
      asked = true;
      const mine = ++round;
      ask().then((o) => {
        // Of the account before.
        if (mine !== round || o.models.length === 0) return;
        offer = o;
        keep(OFFER, o);
        tell();
      }).catch(() => { if (mine === round) asked = false; });
    },
    /** The account is another: what it offers may be too. */
    renew() { asked = false; this.refresh(); },
    /** There is no account: nothing is offered. */
    clear() {
      asked = false;
      round++;
      if (!offer) return;
      offer = null;
      try { localStorage.removeItem(OFFER); } catch { /* It is asked for again anyway. */ }
      tell();
    },
    /** Shows the menu of these models, for whoever is told to choose another. */
    show: () => { for (const s of shows) s(); },
    onShow: (listener: () => void) => { shows.add(listener); return () => void shows.delete(listener); },
    /** What a message of that conversation would go with. */
    of: (chat: string | null) => pickOf(chat).model ?? offer?.model ?? null,
    /** For that conversation from its next message on, and for the new ones. */
    pick(chat: string | null, { model, effort }: Omit<Pick, "mode">) {
      const { mode: was } = pickOf(chat);
      // Without it, Claude Code would go on with another one that nobody chose.
      const mode = was === "auto" && !offer?.models.some((m) => m.id === model && m.auto) ? undefined : was;
      const pick = { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) };
      const all = mode === undefined ? pick : { ...pick, mode };
      save(chat === null ? { ...picks, last: all } : { last: pick, chats: { ...picks.chats, [chat]: all } });
    },
    /** Only for that conversation: the next new one asks again. */
    setMode(chat: string | null, mode: Mode) {
      const pick = { ...pickOf(chat), mode };
      save(chat === null ? { ...picks, last: pick } : { ...picks, chats: { ...picks.chats, [chat]: pick } });
    },
    /** What that conversation was begun with, when it wasn't here. */
    given(chat: string, { model, effort, mode }: { readonly [K in keyof Pick]?: Pick[K] | null }) {
      const pick = { ...(model == null ? {} : { model }), ...(effort == null ? {} : { effort }), ...(mode == null ? {} : { mode }) };
      save({ ...picks, chats: { ...picks.chats, [chat]: pick } });
    },
    /** What a message goes with: from then on, what is chosen elsewhere doesn't change this conversation. */
    use(chat: string): Pick {
      const pick = pickOf(chat);
      if ((pick.model ?? pick.effort ?? pick.mode) !== undefined && !Object.hasOwn(picks.chats, chat)) {
        const { mode: _its, ...last } = pick;
        save({ last, chats: { ...picks.chats, [chat]: pick } });
      }
      return pick;
    },
    forget(chat: string) {
      const { [chat]: _gone, ...chats } = picks.chats;
      save({ ...picks, chats });
    },
  };
}
export type Models = ReturnType<typeof createModels>;

export const useOffer = (models: Models) => useSyncExternalStore(models.listen, models.offer);
export const usePick = (models: Models, chat: string | null) => useSyncExternalStore(models.listen, () => models.pickOf(chat));
