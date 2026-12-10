// THE CROSS-SESSION CHAT TOOLS (`list_chats`, `message_chat`; spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b).
//
// Kept separate from DeepSeek's subagent `list_agents` / `send_message` (`lib/agent/subagents/tool.ts`) so DeepSeek V4.1's
// trained subagent contract stays byte-for-byte intact, mirroring how `message_agent` / `message_len` stay separate.
// Cross-session messaging protocol:
// - `list_chats`: lists reachable chats of the user (same project first, then other editable projects), with live busy/idle state.
// - `message_chat`: fire-and-forget plain text message to another chat by id, first line self-contained for UI preview,
//   priority `"now"` (default: mid-turn steer if busy, wake if idle) or `"after_turn"` (queue after current turn),
//   guarded by server-verified ownership (`canUseChat`), `hop-chain`, and `PEER_MESSAGE_CAP = 4`.
import type { AgentSession, ToolOutcome } from "@/lib/agent/tools";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";

import {
  PEER_MESSAGE_CAP,
  PEER_MESSAGE_MAX,
  PEER_SUMMARY_MAX,
  nextHopChain,
  peerCapReached,
  peerFirstLine,
  type PeerDeliveryPriority,
} from "./policy";
import type { PeerChatMessage, ReachableChat } from "./store";
import type { PeerDeliveryOutcome, PeerWakeContext } from "./wake";

export const LIST_CHATS = "list_chats";
export const MESSAGE_CHAT = "message_chat";

export const LIST_CHATS_DECLARATION = {
  name: LIST_CHATS,
  description:
    "Lists other chats of your user that you can message with message_chat (chats in this project first, then chats in other projects your user can edit). " +
    "Each entry gives the chat id, title, project, and whether it is busy (working right now) or idle. " +
    "Use `query` to find a chat by title or project name.",
  parameters: {
    type: "OBJECT",
    properties: {
      query: {
        type: "STRING",
        description: "Optional filter to match chat titles or project names.",
      },
      project: {
        type: "STRING",
        description: "Optional project id or project title filter.",
      },
    },
  },
} as const;

export const MESSAGE_CHAT_DECLARATION = {
  name: MESSAGE_CHAT,
  description:
    "Sends a plain-text message to another chat session (discovered via list_chats or a `<cross-session-message from-session=...>` header) to coordinate work or nudge a busy session. " +
    "Your plain text output is NOT visible to other chats — to communicate, you MUST call this tool. " +
    "Returns delivery status only, never the other chat's reply (a reply arrives later as another message). Never call it just to say thanks. " +
    "Make the FIRST LINE of `message` a clear, self-contained sentence saying what this is about (not a greeting or bare mention): the user sees the first line as a preview.",
  parameters: {
    type: "OBJECT",
    properties: {
      to: {
        type: "STRING",
        description: "The target chat id (from list_chats or from-session).",
      },
      message: {
        type: "STRING",
        description: "Plain-text message content. Make the first line a clear, self-contained summary of what you need or are reporting.",
      },
      summary: {
        type: "STRING",
        description: "Optional short 5-10 word label for your own transcript card (not sent as the body).",
      },
      priority: {
        type: "STRING",
        enum: ["now", "after_turn"],
        description:
          '"now" (default): if the target chat is busy, delivers mid-turn before its next step; if idle, wakes it immediately. "after_turn": waits until the target finishes its current turn before running.',
      },
    },
    required: ["to", "message"],
  },
} as const;

export interface PeerChatDeps {
  readonly listReachable: typeof import("./store").listReachableChats;
  readonly resolveTarget: typeof import("./store").resolveTargetChat;
  readonly senderInfo: typeof import("./store").senderChatInfo;
  readonly addMessage: typeof import("./store").addPeerMessage;
  readonly lastHumanAt: typeof import("./store").lastHumanMessageAt;
  readonly messagesSince: typeof import("./store").messagesBetweenSince;
  readonly hold: typeof import("./store").hold;
  readonly deliver: (m: PeerChatMessage, ctx: PeerWakeContext) => Promise<PeerDeliveryOutcome>;
  now(): Date;
}

async function liveDeps(): Promise<PeerChatDeps> {
  const [store, wake] = await Promise.all([import("./store"), import("./wake")]);
  return {
    listReachable: store.listReachableChats,
    resolveTarget: store.resolveTargetChat,
    senderInfo: store.senderChatInfo,
    addMessage: store.addPeerMessage,
    lastHumanAt: store.lastHumanMessageAt,
    messagesSince: store.messagesBetweenSince,
    hold: store.hold,
    deliver: (m, ctx) => wake.deliverPeerMessage(m, ctx),
    now: () => new Date(),
  };
}

function fail(error: string, message: string): ToolOutcome {
  return { response: { ok: false, error, message, [CLAVE_TOOL_RESULT]: message } };
}

export function formatChatList(items: readonly ReachableChat[], self?: { readonly id: string; readonly title?: string }): string {
  const header = self
    ? `Current chat (you, not listed below): ${self.id}${self.title ? ` — ${self.title}` : ""}\n`
    : "";
  if (items.length === 0) return `${header}(no other reachable chats)`;
  const rows = items
    .map((c) => {
      const where = c.sameProject ? "this project" : `project: ${c.projectTitle} (${c.projectId})`;
      return `${c.id} [${c.status}] — ${c.title} (${where})`;
    })
    .join("\n");
  return `${header}${rows}`;
}

export async function runListChats(
  session: AgentSession,
  args: Record<string, unknown>,
  deps?: PeerChatDeps,
): Promise<ToolOutcome> {
  const ctx = session.peerChats;
  if (!ctx) return fail("peer_chats_unavailable", "Cross-session chat listing is not available in this session.");
  const d = deps ?? (await liveDeps());
  const query = typeof args.query === "string" ? args.query.trim() : undefined;
  const projectFilter = typeof args.project === "string" ? args.project.trim() : undefined;
  const [items, selfInfo] = await Promise.all([
    d.listReachable({
      userId: ctx.userId,
      currentChatId: ctx.chatId,
      currentProjectId: session.projectId,
      currentAssistantId: session.assistant?.id ?? null,
      ...(query ? { query } : {}),
      ...(projectFilter ? { projectFilter } : {}),
    }),
    d.senderInfo(ctx.chatId).catch(() => ({ title: "", projectTitle: "" })),
  ]);
  const text = formatChatList(items, { id: ctx.chatId, title: selfInfo.title });
  return {
    response: { ok: true, count: items.length, [CLAVE_TOOL_RESULT]: text },
    action: { tool: LIST_CHATS, ok: true, summary: `${items.length}` },
  };
}

export async function runMessageChat(
  session: AgentSession,
  args: Record<string, unknown>,
  deps?: PeerChatDeps,
): Promise<ToolOutcome> {
  const ctx = session.peerChats;
  if (!ctx) return fail("peer_chats_unavailable", "Cross-session chat messaging is not available in this session.");

  const to = typeof args.to === "string" ? args.to.trim() : "";
  const rawMessage = typeof args.message === "string" ? args.message.trim() : "";
  const rawSummary = typeof args.summary === "string" ? args.summary.trim() : "";
  const rawPriority = args.priority;

  if (!to) return fail("invalid_arguments", "to is required: pass a chat id from list_chats or from-session.");
  if (!rawMessage) return fail("invalid_arguments", "message is required and cannot be empty.");
  if (rawMessage.length > PEER_MESSAGE_MAX) {
    return fail("invalid_arguments", `message is too long (${rawMessage.length} chars; max ${PEER_MESSAGE_MAX}). Keep it concise.`);
  }
  if (rawPriority !== undefined && rawPriority !== "now" && rawPriority !== "after_turn") {
    return fail("invalid_arguments", 'priority must be "now" or "after_turn".');
  }
  const priority: PeerDeliveryPriority = rawPriority ?? "now";
  const summary = rawSummary ? rawSummary.slice(0, PEER_SUMMARY_MAX) : peerFirstLine(rawMessage, PEER_SUMMARY_MAX);

  const d = deps ?? (await liveDeps());
  const resolved = await d.resolveTarget({
    userId: ctx.userId,
    currentChatId: ctx.chatId,
    currentProjectId: session.projectId,
    currentAssistantId: session.assistant?.id ?? null,
    targetChatId: to,
  });
  if (!resolved.ok) {
    if (resolved.error === "self") return fail("self_message", "Cannot send a cross-session message to the current chat.");
    if (resolved.error === "incompatible") {
      return fail(
        "incompatible_target",
        session.assistant
          ? "From an agent chat you can only message sibling chats of this agent (use message_len to write to Len)."
          : "That chat belongs to an agent; use message_agent to write to an agent of this project.",
      );
    }
    return fail("chat_not_found", `Chat "${to}" was not found or is not accessible from this session. Call list_chats to see reachable chat ids.`);
  }

  const target = resolved.chat;
  // Hop-chain anti-loop guard: prevents runaway cycles A -> B -> C -> A without human input.
  const hopChain = nextHopChain(ctx.incomingHopChain ?? [], ctx.chatId, target.id);
  const now = d.now();

  if (!hopChain) {
    const heldMsg = await d.addMessage({
      fromProjectId: session.projectId,
      toProjectId: target.projectId,
      fromChatId: ctx.chatId,
      toChatId: target.id,
      senderUserId: ctx.userId,
      text: rawMessage,
      summary,
      ownerWords: ctx.ownerWords ?? null,
      priority,
      hopChain: [...(ctx.incomingHopChain ?? []), ctx.chatId],
    });
    await d.hold([heldMsg.id], "hop_limit");
    const notice = `Message to «${target.title}» (${target.id}) was held without waking it: automated relay loop limit reached. Wait for your user to step in.`;
    return {
      response: { ok: true, status: "held", reason: "hop_limit", [CLAVE_TOOL_RESULT]: notice },
      action: { tool: MESSAGE_CHAT, ok: true, summary: `${target.title}: ${summary}` },
    };
  }

  // Pair cap check: at most PEER_MESSAGE_CAP (4) messages between two chats without a person speaking in either.
  const lastHuman = await d.lastHumanAt(ctx.chatId, target.id);
  const sinceHuman = await d.messagesSince(ctx.chatId, target.id, lastHuman, now);
  const stored = await d.addMessage({
    fromProjectId: session.projectId,
    toProjectId: target.projectId,
    fromChatId: ctx.chatId,
    toChatId: target.id,
    senderUserId: ctx.userId,
    text: rawMessage,
    summary,
    ownerWords: ctx.ownerWords ?? null,
    priority,
    hopChain,
  });

  if (peerCapReached(sinceHuman)) {
    await d.hold([stored.id], "cap");
    const notice =
      `Message to «${target.title}» (${target.id}) was saved and held (the pair already exchanged ${PEER_MESSAGE_CAP} messages without your user speaking). ` +
      `It will be delivered when your user writes in «${target.title}».`;
    return {
      response: { ok: true, status: "held", reason: "cap", [CLAVE_TOOL_RESULT]: notice },
      action: { tool: MESSAGE_CHAT, ok: true, summary: `${target.title}: ${summary}` },
    };
  }

  const from = await d.senderInfo(ctx.chatId);
  let outcome: PeerDeliveryOutcome;
  try {
    outcome = await d.deliver(stored, {
      fromTitle: from.title,
      fromProjectTitle: from.projectTitle,
      toTitle: target.title,
      toAssistantId: target.assistantId,
      locale: ctx.locale,
    });
  } catch (err) {
    console.warn("[chat-peer] delivery failed; holding message for next turn", err);
    await d.hold([stored.id], "no_credits").catch(() => {});
    const notice = `Message to «${target.title}» (${target.id}) was saved and queued for its next turn.`;
    return {
      response: { ok: true, status: "held", [CLAVE_TOOL_RESULT]: notice },
      action: { tool: MESSAGE_CHAT, ok: true, summary: `${target.title}: ${summary}` },
    };
  }

  const line =
    outcome === "steered"
      ? `Delivered mid-turn to busy chat «${target.title}» (${target.id}); it will read your message before its next step.`
      : `Sent to «${target.title}» (${target.id}); a turn is queued/waking to read it.`;
  return {
    response: { ok: true, status: outcome, targetId: target.id, targetTitle: target.title, [CLAVE_TOOL_RESULT]: line },
    action: { tool: MESSAGE_CHAT, ok: true, summary: `${target.title}: ${summary}` },
  };
}
