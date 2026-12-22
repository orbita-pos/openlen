import { useSyncExternalStore } from "react";

/** `models.rs`'s Offer: what the person's Claude Code says can be chosen. No model is named in this app. */
export interface Offer {
  readonly models: readonly {
    readonly id: string;
    readonly name: string;
    readonly efforts: readonly string[];
    /** Behind the ones of now. */
    readonly more: boolean;
    /** This account can't use it without usage credits. */
    readonly credits: boolean;
  }[];
  /** What a conversation gets when nobody chooses. */
  readonly model: string | null;
  readonly effort: string | null;
}
/** What is absent, their Claude Code decides. */
export interface Pick { readonly model?: string; readonly effort?: string }

const OFFER = "len:offer";
const PICKS = "len:picks";
interface Picks { readonly last: Pick; readonly chats: Readonly<Record<string, Pick>> }

function kept<T>(key: string, good: (value: T) => boolean): T | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
    return value && good(value) ? value : null;
  } catch {
    return null;
  }
}
function keep(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* It holds while the window is open. */ }
}

/** The models on offer and what each conversation answers with. */
export function createModels(ask: () => Promise<Offer>) {
  // The one from last time shows at once; asking takes a few seconds.
  let offer = kept<Offer>(OFFER, (o) => Array.isArray(o.models) && o.models.every((m) => typeof m.more === "boolean"));
  let picks = kept<Picks>(PICKS, (p) => !!p.last && !!p.chats) ?? { last: {}, chats: {} };
  let asked = false;
  const listeners = new Set<() => void>();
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
      ask().then((o) => {
        if (o.models.length === 0) return;
        offer = o;
        keep(OFFER, o);
        tell();
      }).catch(() => { asked = false; });
    },
    /** For that conversation from its next message on, and for the new ones. */
    pick(chat: string | null, pick: Pick) {
      save({ last: pick, chats: chat === null ? picks.chats : { ...picks.chats, [chat]: pick } });
    },
    /** What a message goes with: from then on, what is chosen elsewhere doesn't change this conversation. */
    use(chat: string): Pick {
      const pick = pickOf(chat);
      if ((pick.model ?? pick.effort) !== undefined && !Object.hasOwn(picks.chats, chat)) save({ ...picks, chats: { ...picks.chats, [chat]: pick } });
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
