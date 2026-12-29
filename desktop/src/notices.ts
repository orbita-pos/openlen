import { Channel, invoke } from "@tauri-apps/api/core";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { Call } from "./folders";
import type { DesktopText } from "./text";

type Kind = LocalRuntime["kind"];
/** Whose it is: a chat of an agent's or, `null`, the work of Len or of an assistant, on OpenLen. */
export interface Whose { readonly kind: Kind | null; readonly chat: string }
export type NoticeWords = DesktopText["own"]["notices"];

/** What the window knows. */
export interface Eyes {
  /** Whether the person is looking at it. */
  sees(whose: Whose): boolean;
  /** How the list calls it. */
  titleOf(whose: Whose): string | undefined;
  open(whose: Whose): void;
}

/** What an agent's turns say, for whoever isn't looking. */
export interface TurnNotices {
  began(chat: string, text: string): void;
  /** `wonders`: it isn't a permission, but a question. */
  asked(chat: string, id: string, what: string, wonders?: boolean): void;
  settled(chat: string, id: string): void;
  ended(chat: string, reason: "ok" | "cancelled" | "failed" | "limit", why: string): void;
}

/** What waits for the turn to end goes out right after it: it hasn't finished. */
const SOON = 1_000;
const LEN: Whose = { kind: null, chat: "team" };
const LEN_TURN: Whose = { kind: null, chat: "turn" };
/** The own work of an assistant of the person's. */
const HER = "her:";
const herTurn = (id: string): Whose => ({ kind: null, chat: HER + id });
/** Which assistant it is of, or null. */
export const herOf = ({ kind, chat }: Whose) => (kind === null && chat.startsWith(HER) ? chat.slice(HER.length) : null);
const nameOf = ({ kind, chat }: Whose) => `${kind ?? "len"}:${chat}`;

/** Windows' notices: one per chat, never of what the person is looking at. `flash`: where Windows doesn't show them. */
export function createNotices(flash: () => void, call: Call = invoke) {
  let eyes: Eyes | null = null;
  const shown = new Map<string, Whose>();
  const known = new Map<string, Whose>();
  const said = new Map<string, string>();
  const asks = new Map<string, Map<string, string>>();
  const ending = new Map<string, ReturnType<typeof setTimeout>>();
  /** One after another: taking one back can't arrive before it was shown. */
  let line: Promise<unknown> = Promise.resolve();
  const tell = <T,>(command: string, args: Record<string, unknown>) => {
    const answer = line.then(() => call<T>(command, args));
    line = answer.catch(() => {});
    return answer;
  };

  const drop = (whose: Whose) => {
    const name = nameOf(whose);
    clearTimeout(ending.get(name));
    ending.delete(name);
    if (shown.delete(name)) void tell("drop_notice", { id: name }).catch(() => {});
  };
  const soon = (whose: Whose, body: string, title?: string) => {
    ending.set(nameOf(whose), setTimeout(() => { ending.delete(nameOf(whose)); show(whose, body, false, title); }, SOON));
  };
  const show = (whose: Whose, body: string, wants: boolean, title = eyes?.titleOf(whose) ?? said.get(nameOf(whose)) ?? "Len Desktop") => {
    if (eyes?.sees(whose)) return drop(whose);
    const name = nameOf(whose);
    shown.set(name, whose);
    known.set(name, whose);
    void tell<boolean>("show_notice", { id: name, title, body, quiet: !wants }).catch(() => false).then((it) => {
      if (it) return;
      if (shown.get(name) === whose) shown.delete(name);
      if (wants) flash();
    });
  };
  /** What the person already has in front needs no notice. */
  const look = () => { for (const whose of [...shown.values()]) if (eyes?.sees(whose)) drop(whose); };

  return {
    /** The window is there. Returns how to stop. */
    watch(its: Eyes) {
      eyes = its;
      const pressed = new Channel<string>();
      pressed.onmessage = (name) => {
        const whose = known.get(name);
        if (!whose) return;
        shown.delete(name);
        eyes?.open(whose);
      };
      void call("watch_notices", { updates: pressed }).catch(() => {});
      window.addEventListener("focus", look);
      return () => { window.removeEventListener("focus", look); eyes = null; };
    },
    look,
    /** That chat was deleted. */
    gone(whose: Whose) {
      drop(whose);
      for (const kept of [known, said, asks]) kept.delete(nameOf(whose));
    },
    of(kind: Kind, words: NoticeWords): TurnNotices {
      const its = (chat: string): Whose => ({ kind, chat });
      return {
        began(chat, text) {
          if (text) said.set(nameOf(its(chat)), text.trim().split("\n")[0]!.slice(0, 80));
          asks.delete(nameOf(its(chat)));
          drop(its(chat));
        },
        asked(chat, id, what, wonders) {
          const name = nameOf(its(chat));
          const body = what.trim() ? (wonders ? words.wonders : words.asks).replace("{what}", () => what) : words.asksSome;
          asks.set(name, (asks.get(name) ?? new Map<string, string>()).set(id, body));
          show(its(chat), body, true);
        },
        settled(chat, id) {
          const name = nameOf(its(chat));
          const all = asks.get(name);
          if (!all?.delete(id) || !shown.has(name)) return;
          const left = [...all.values()].at(-1);
          if (left === undefined) drop(its(chat));
          else show(its(chat), left, true);
        },
        ended(chat, reason, why) {
          const whose = its(chat);
          asks.delete(nameOf(whose));
          drop(whose);
          if (reason === "cancelled" || eyes?.sees(whose)) return;
          if (reason !== "ok") return show(whose, words.failed.replace("{why}", () => why), true);
          soon(whose, words.done);
        },
      };
    },
    /** That chat was to go on by itself and didn't. */
    missed: (whose: Whose, title: string, what: string) => show(whose, what, true, title || undefined),
    /** What Len's team waits for the person to say, or null when nothing. */
    len: (what: string | null, words: NoticeWords) => (what === null ? drop(LEN) : show(LEN, words.len, true, what)),
    /** How Len's own turn goes, in the project called `title`. */
    lenTurn(how: "began" | "done" | "failed", title: string, words: NoticeWords) {
      drop(LEN_TURN);
      if (how === "began" || eyes?.sees(LEN_TURN)) return;
      if (how === "failed") show(LEN_TURN, words.lenFailed, true, title);
      else soon(LEN_TURN, words.lenDone, title);
    },
    /** How the turn of that assistant goes. */
    herTurn(how: "began" | "done" | "failed", her: { readonly id: string; readonly name: string }, words: NoticeWords) {
      const whose = herTurn(her.id);
      drop(whose);
      if (how === "began" || eyes?.sees(whose)) return;
      const say = (text: string) => text.replace("{name}", () => her.name);
      if (how === "failed") show(whose, say(words.herFailed), true, her.name);
      else soon(whose, say(words.herDone), her.name);
    },
  };
}
export type Notices = ReturnType<typeof createNotices>;
