import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import type { LocalAgent } from "./claude";

/** Who answers from this computer. `lenLocal`: Len in a folder; the one that makes pages is another. */
export type LocalEngine = "claude" | "chatgpt" | "gemini" | "opencode" | "lenLocal";
/** Those that nobody is offered for now: their chats are only read. It is Rust that sends nothing (`OFFERED` in `opencode.rs`). */
export const WITHHELD: readonly LocalEngine[] = ["opencode"];
export type Agents = Readonly<Partial<Record<LocalEngine, LocalAgent>>>;
export interface Row extends ChatSessionView { readonly engine: LocalEngine }

/** The chats of all of them, in one list. It keeps nothing by itself: each agent's are where they were. */
export function createBoard(agents: Agents) {
  const lists = new Map<LocalEngine, readonly Row[]>();
  /** Those whose view says what there is. */
  const live = new Set<LocalEngine>();
  const listeners = new Set<() => void>();
  let rows: readonly Row[] = [];
  const set = (engine: LocalEngine, sessions: readonly ChatSessionView[]) => {
    lists.set(engine, sessions.map((s) => ({ ...s, engine })));
    rows = [...lists.values()].flat().sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt) || a.id.localeCompare(b.id));
    for (const listener of listeners) listener();
  };
  return {
    /** The latest first. The same array until something changes. */
    rows: () => rows,
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    /** What an open view has now: from then on, over whatever was kept. */
    heard(engine: LocalEngine, sessions: readonly ChatSessionView[]) {
      live.add(engine);
      set(engine, sessions);
    },
    /** Asks for the kept ones of an agent, without starting it. */
    async look(engine: LocalEngine) {
      const kept = await agents[engine]?.kept?.().catch(() => null);
      if (kept && !live.has(engine)) set(engine, kept);
    },
    drop: (engine: LocalEngine, id: string) => set(engine, (lists.get(engine) ?? []).filter((r) => r.id !== id)),
  };
}
export type Board = ReturnType<typeof createBoard>;
