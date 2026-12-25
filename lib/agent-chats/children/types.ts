// THE CARD OF A CHAT LEN PROPOSES OR OPENED (spec local 2026-12-24-chats-hijos, §5.1). Client-safe.
export const START_CHAT = "start_chat";

export type ChatProposalState = "proposed" | "opened" | "dismissed" | "withdrawn" | "expired";
export type ChatProposalVerb = "open" | "dismiss";

export interface ChatProposalView {
  readonly id: string;
  readonly chatId: string;
  /** The answer it is drawn under. */
  readonly chatRowId: string;
  readonly title: string;
  readonly message: string;
  readonly model: "len-spark" | null;
  readonly state: ChatProposalState;
  readonly openedChatId: string | null;
}

const STATES: readonly ChatProposalState[] = ["proposed", "opened", "dismissed", "withdrawn", "expired"];
const str = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);

/** A card as the stream or the server gives it, field by field: it comes from outside. */
export function chatProposalFrom(v: unknown): ChatProposalView | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const [id, chatId, chatRowId] = [str(o.id, 64), str(o.chatId, 100), str(o.chatRowId, 64)];
  const state = STATES.find((s) => s === o.state);
  if (!id || !chatId || !chatRowId || !state) return null;
  return {
    id, chatId, chatRowId, state,
    title: str(o.title, 200) ?? "",
    message: str(o.message, 12_000) ?? "",
    model: o.model === "len-spark" ? "len-spark" : null,
    openedChatId: str(o.openedChatId, 100),
  };
}
