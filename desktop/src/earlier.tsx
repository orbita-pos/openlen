import { useSyncExternalStore } from "react";
import type { EarlierPart } from "@/components/workspace-v2/chat/chat-host";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { StoredChatTurn } from "@/lib/projects/types";
import type { LocalEngine } from "./board";
import type { Before } from "./claude";
import type { Kept } from "./claude-runtime";
import { ENGINE_OF, FACES, NAMES } from "./engine";
import { Notice } from "./notice";
import type { DesktopText } from "./text";

type Kind = LocalRuntime["kind"];
type Words = DesktopText["own"]["earlier"];

/** `handover.rs`'s Part: what was said with one agent before another went on. */
export interface Part { readonly of: Kind; /** That chat. */ readonly id: string; readonly turns: readonly Kept[]; readonly gone: boolean; /** They went back to the end of it. */ readonly back?: boolean }

/** The chat that one goes on from, and what that one has in its box. */
export interface Source { readonly of: Kind; readonly id: string; readonly draft: string; readonly files: readonly string[]; /** Only what was said before that message. */ readonly before?: Before }

/** Those prepared to go on from another chat that haven't been sent. */
export function createEarlier() {
  const waiting = new Map<string, Source>();
  /** Also of those sent: their agent may not have been able to start. */
  const all = new Map<string, Source>();
  const listeners = new Set<() => void>();
  const drop = (chat: string) => { if (waiting.delete(chat)) for (const l of listeners) l(); };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    of: (chat: string | null): Source | null => (chat === null ? null : waiting.get(chat) ?? null),
    from: (chat: string): Source | null => all.get(chat) ?? null,
    prepared(chat: string, source: Source) { all.set(chat, source); waiting.set(chat, source); for (const l of listeners) l(); },
    sent: drop,
    forget(chat: string) { all.delete(chat); drop(chat); },
  };
}
export type Earlier = ReturnType<typeof createEarlier>;

const still = () => () => {};
export const useEarlier = (earlier: Earlier | undefined, chat: string | null) => useSyncExternalStore(earlier?.listen ?? still, () => earlier?.of(chat) ?? null);

/** As the panel paints them. `by`: who goes on after the last. */
export const paint = (parts: readonly Part[], by: Kind, words: Words, restore: (of: Kind, chat: string, turn: Kept) => StoredChatTurn): readonly EarlierPart[] =>
  parts.map(({ of, id, turns, gone, back }, i) => {
    const next = parts[i + 1]?.of ?? by;
    const Face = FACES[ENGINE_OF[of]];
    return {
      speaker: { name: NAMES[ENGINE_OF[of]], face: <Face size={44} /> },
      turns: turns.map((t) => restore(of, id, t)),
      gone: gone ? words.gone : null,
      line: next === of ? (back ? words.back : words.again) : words.line.replace("{name}", NAMES[ENGINE_OF[next]]),
    };
  });

/** Until it is sent: who will read the conversation. */
export function EarlierNote({ by, words }: { readonly by: LocalEngine; readonly words: Words }) {
  return (
    <div className="nc shrink-0 px-4 py-2" data-earlier-note="">
      <Notice face={FACES[by]}>{words.goes[by]}</Notice>
    </div>
  );
}
