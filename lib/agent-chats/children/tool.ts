// LEN'S `start_chat` (spec local 2026-12-24-chats-hijos, §5.2), beside `list_chats` and `message_chat`. As Claude Code's
// `start_session`: what the person asked for opens at once; what is Len's own idea is a card they press. Whose idea it
// was is decided by the turn, never by the model alone: a turn nobody typed can only propose.
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import type { AgentSession, ToolOutcome } from "@/lib/agent/tools";

import { CHILD_BRIEF_MAX, CHILD_STARTS_MAX, CHILD_WORKING_MAX, PROPOSALS_PER_TURN } from "./policy";
import type { OpenResult } from "./open";
import { START_CHAT } from "./types";

export { START_CHAT };

const TITLE_MAX = 80;

export function startChatDeclaration(o: { readonly spark: boolean }): Record<string, unknown> {
  return {
    name: START_CHAT,
    description:
      "Opens another chat of this project with an assignment of its own, listed under this one. It works at the same time as you, your user can open it and talk to it, and its result comes back to you by itself: don't wait for it and don't ask it how it is going. " +
      "For a piece of work your user will want to follow or steer apart from this conversation. Work that fits in this turn, do it here; something short and closed goes to a subagent. " +
      "It opens at once only if your user asked for another chat (requested_by_user: true). If it is your idea, or they want to decide first, pass false: that opens nothing, it puts a card under your answer that they press. The card is how you propose a chat: don't offer one only in words. " +
      "All chats of the project edit the same files: name in each assignment the files it may touch, and never give two chats the same file. " +
      "A chat you open can't publish, schedule tasks or use connected services until your user writes in it.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING", description: `The chat's name, in your user's language (max ${TITLE_MAX} characters).` },
        message: { type: "STRING", description: "The assignment: what to do, which files it may touch and what done looks like." },
        background: { type: "STRING", description: "What it needs to know and can't see: the overall goal and what is already decided. It doesn't see this conversation." },
        requested_by_user: { type: "BOOLEAN", description: "true only if your user asked for this to go in another chat; false if it is your idea." },
        ...(o.spark ? { model: { type: "STRING", enum: ["len-spark"], description: "Runs that chat in Len Spark: cheaper, for simple, well-specified work. Without it, the chat runs as Len." } } : {}),
        proposal_id: { type: "STRING", description: "Opens a card you already showed, when your user says yes to it in writing. No other field is needed." },
        withdraw_proposal_id: { type: "STRING", description: "Takes back a card you showed that is no longer needed. No other field is needed." },
      },
    },
  };
}

export interface StartChatDeps {
  readonly open: typeof import("./open").openChildChat;
  readonly insert: typeof import("./proposals").insertProposal;
  readonly press: typeof import("./proposals").pressProposal;
  readonly proposalOf: typeof import("./proposals").proposalOf;
  readonly withdraw: typeof import("./proposals").withdrawProposal;
}

async function liveDeps(): Promise<StartChatDeps> {
  const [{ openChildChat }, cards] = await Promise.all([import("./open"), import("./proposals")]);
  return { open: openChildChat, insert: cards.insertProposal, press: cards.pressProposal, proposalOf: cards.proposalOf, withdraw: cards.withdrawProposal };
}

const fail = (error: string, message: string): ToolOutcome => ({
  response: { ok: false, error, message, [CLAVE_TOOL_RESULT]: message },
  action: { tool: START_CHAT, ok: false, summary: "" },
});

function refusal(error: Extract<OpenResult, { ok: false }>["error"]): ToolOutcome {
  if (error === "too_many_working") {
    return fail(error, `${CHILD_WORKING_MAX} chats of this family are already working, the most there can be at once. Tell your user; open this one when one of them ends.`);
  }
  if (error === "too_many_started") {
    return fail(error, `This chat already opened ${CHILD_STARTS_MAX} since your user last wrote, the most there can be. Tell your user what is left; their next message lets you open more.`);
  }
  return fail(error, "This chat can't open others: it isn't there any more.");
}

const RUNNING = "It works on its own and its result comes back to you by itself. Go on with what is yours, or end your turn: don't wait for it.";

export async function runStartChat(session: AgentSession, args: Record<string, unknown>, deps?: StartChatDeps): Promise<ToolOutcome> {
  const here = session.peerChats;
  const child = session.childChats;
  if (!here || !child || session.isSubagent) return fail("not_available", "Opening chats is not available here.");
  if (child.planning?.()) return fail("plan_mode", "You are planning: opening a chat starts work. Put it in the plan, and open it once your user approves.");
  const d = deps ?? (await liveDeps());
  const text = (k: string) => (typeof args[k] === "string" ? (args[k] as string).trim() : "");
  /** Somebody typed this turn, and nobody else's words started it. */
  const attended = typeof here.ownerWords === "string" && session.wokenByPeer !== true;

  if (text("withdraw_proposal_id")) {
    const card = await d.withdraw(text("withdraw_proposal_id"), here.chatId, here.userId);
    if (!card) return fail("not_found", "There is no card of this chat with that id waiting to be pressed.");
    return { response: { ok: true, [CLAVE_TOOL_RESULT]: "Card taken back." }, action: { tool: START_CHAT, ok: true, summary: card.title }, chatProposal: card };
  }

  if (text("proposal_id")) {
    if (!attended) return fail("needs_owner", "Nobody wrote this turn, so nobody said yes to that card. Leave it there for your user to press.");
    const row = await d.proposalOf(text("proposal_id"), here.userId);
    if (!row || row.chatId !== here.chatId) return fail("not_found", "There is no card of this chat with that id.");
    const r = await d.press(row.id, here.userId, "open", here.locale ?? null);
    if (r.ok) {
      return {
        response: { ok: true, chat_id: r.proposal.openedChatId, [CLAVE_TOOL_RESULT]: `Opened chat ${r.proposal.openedChatId} — «${r.proposal.title}». ${RUNNING}` },
        action: { tool: START_CHAT, ok: true, summary: r.proposal.title },
        chatProposal: r.proposal,
      };
    }
    if (r.error === "not_found") return fail(r.error, "There is no card of this chat with that id.");
    if (r.error === "already_settled") {
      return fail(r.error, r.proposal?.openedChatId ? `That card was already pressed: its chat is ${r.proposal.openedChatId}.` : `That card is no longer waiting (${r.proposal?.state ?? "gone"}).`);
    }
    return refusal(r.error);
  }

  const [title, message, background] = [text("title"), text("message"), text("background")];
  const missing = [!title && "title", !message && "message", !background && "background", typeof args.requested_by_user !== "boolean" && "requested_by_user"].filter(Boolean);
  if (missing.length > 0) return fail("invalid_arguments", `Missing: ${missing.join(", ")}. The other chat doesn't see this conversation, so its assignment has to say everything.`);
  if (title.length > TITLE_MAX) return fail("invalid_arguments", `title is too long (${title.length} characters; max ${TITLE_MAX}).`);
  if (message.length + background.length > CHILD_BRIEF_MAX) {
    return fail("invalid_arguments", `message and background are too long together (${message.length + background.length} characters; max ${CHILD_BRIEF_MAX}). Put the long part in a file of the project and name it.`);
  }
  const model = child.spark && args.model === "len-spark" ? ("len-spark" as const) : null;
  const card = { projectId: session.projectId, chatId: here.chatId, chatRowId: session.chatRowId ?? session.turnId ?? "", personId: here.userId, title, message, background, model };

  if (args.requested_by_user === true && attended) {
    const opened = await d.open({ parentChatId: here.chatId, projectId: session.projectId, personId: here.userId, title, message, background, mode: model ? "mini" : null, locale: here.locale ?? null });
    if (!opened.ok) return refusal(opened.error);
    // The way to it from this answer. It is open whether or not its card could be saved.
    const chatProposal = await d.insert({ ...card, openedChatId: opened.chatId }).catch(() => undefined);
    return {
      response: { ok: true, chat_id: opened.chatId, [CLAVE_TOOL_RESULT]: `Opened chat ${opened.chatId} — «${opened.title}». ${RUNNING}` },
      action: { tool: START_CHAT, ok: true, summary: opened.title },
      ...(chatProposal ? { chatProposal } : {}),
    };
  }

  if (child.proposed >= PROPOSALS_PER_TURN) return fail("too_many_cards", `You already showed ${PROPOSALS_PER_TURN} cards in this turn, the most there can be.`);
  child.proposed += 1;
  const chatProposal = await d.insert(card);
  const why = args.requested_by_user === true ? "Nobody wrote this turn, so it wasn't opened: your user" : "Your user";
  return {
    response: { ok: true, proposal_id: chatProposal.id, [CLAVE_TOOL_RESULT]: `${why} has a card under your answer to open it (proposal ${chatProposal.id}). Nothing runs until they press it. Don't repeat what it says.` },
    action: { tool: START_CHAT, ok: true, summary: title },
    chatProposal,
  };
}
