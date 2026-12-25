// DELIVERY & WAKE FOR CROSS-SESSION CHAT MESSAGES (spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b).
//
// Delivery semantics:
// - If target chat is BUSY and priority === "now": inject mid-turn via `direcciones.inyectarMensajeDeChat` framed as
//   `<cross-session-message>` ("Another chat sent a message while you were working:"). When the loop consumes it,
//   `onRead` marks the durable row `delivered`. If the live turn closes before reading it, `onCloseUnread` wakes a
//   new server turn so nothing is ever lost.
// - If target chat is IDLE or priority === "after_turn": mark `delivering` and start a framed server turn in that
//   exact chat (`launchChatPeerTurn`), claiming all unread rows atomically at turn start.
// - On server restart: `resumeChatPeerMessages` wakes each target chat that still has `delivering` rows under 24 h.
import { randomUUID } from "node:crypto";

import { inyectarMensajeDeChat, type PeerDeliveryItem } from "@/lib/agent/direcciones";
import type { launchChatPeerTurn } from "@/lib/agent/turnos-desde-el-servidor";
import type { ChatPeerOrigin } from "@/lib/projects/types";

import { visibleText } from "../children/policy";
import { frameClaimed } from "./frame";
import { framingForPeerChat } from "./policy";
import type * as mailbox from "./store";
import type { ChatMeta, PeerChatMessage } from "./store";

export type PeerDeliveryOutcome = "steered" | "waking";

export interface PeerWakeContext {
  readonly fromTitle: string;
  readonly fromProjectTitle: string;
  readonly toTitle?: string;
  readonly toAssistantId: string | null;
  readonly locale?: string | null;
}

export interface PeerWakeDeps {
  readonly store: Pick<
    typeof mailbox,
    "markDelivering" | "markDeliveredMidTurn" | "claimForChat" | "releaseToHeld" | "hold" | "toResume" | "chatMetaOf"
  >;
  injectMidTurn(
    conversationId: string,
    item: PeerDeliveryItem,
  ): { readonly delivered: true; readonly turnoId: string; readonly rowId: string | null } | { readonly delivered: false };
  zoneOf(userId: string): Promise<string>;
  readonly launchTurn: typeof launchChatPeerTurn;
  now(): Date;
  newRowId(): string;
  /** A chat's assignment never got to run: it is told where it was opened from. */
  assignmentFailed?(m: PeerChatMessage, reason: string, locale: string): Promise<void>;
}

async function liveDeps(): Promise<PeerWakeDeps> {
  const [store, turns] = await Promise.all([import("./store"), import("@/lib/agent/turnos-desde-el-servidor")]);
  return {
    store,
    injectMidTurn: inyectarMensajeDeChat,
    zoneOf: async (userId) => (await (await import("@/lib/notifications/dispatch")).loadPrefs(userId)).timezone,
    launchTurn: turns.launchChatPeerTurn,
    now: () => new Date(),
    newRowId: () => randomUUID(),
    assignmentFailed: async (m, reason, locale) => {
      const [{ getChat }, { childTurnEnded }] = await Promise.all([import("../store"), import("../children/settle")]);
      // A turn that did start already told how it ended (the route, at its close).
      if ((await getChat(m.toChatId))?.childState !== "working") return;
      await childTurnEnded({ chatId: m.toChatId, personId: m.senderUserId, byPerson: false, how: "stopped", reason, text: "", files: [], locale });
    },
  };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

function wakeChatTurn(
  m: PeerChatMessage,
  ctx: PeerWakeContext,
  d: PeerWakeDeps,
  onTheirWay: readonly string[],
): void {
  const filaId = d.newRowId();
  const taken: string[] = [];
  const locale = ctx.locale?.trim() || "en";
  void Promise.all([
    d.zoneOf(m.senderUserId).catch(() => "UTC"),
    // It runs in the mode its person left it in (or it was opened in): the turn that reads it is that chat's.
    d.store.chatMetaOf([m.toChatId]).then((meta) => meta.get(m.toChatId)?.mode ?? null, () => null),
  ])
    .then(([timeZone, mode]) => {
      const crossProject = m.fromProjectId !== m.toProjectId;
      const initialOrigin: ChatPeerOrigin = {
        kind: "chat-peer",
        fromChatId: m.fromChatId,
        fromTitle: ctx.fromTitle,
        fromProjectId: m.fromProjectId,
        ...(crossProject ? { fromProjectTitle: ctx.fromProjectTitle } : {}),
        ...(m.ownerWords ? { withOwnerWords: true as const } : {}),
        ...(m.kind !== "message" ? { kindOfMessage: m.kind } : {}),
        hopChain: m.hopChain,
      };
      d.launchTurn(
        {
          userId: m.senderUserId,
          projectId: m.toProjectId,
          texto: visibleText(m.kind, m.text),
          framing: "",
          origin: initialOrigin,
          timeZone,
          locale,
          filaId,
          chat: { kind: "exact", owner: { projectId: m.toProjectId, assistantId: ctx.toAssistantId }, conversationId: m.toChatId },
          extraBody: { ...(ctx.toAssistantId ? { assistantId: ctx.toAssistantId } : {}), ...(mode ? { mode } : {}) },
          reply: async () => {},
          onStart: async () => {},
          fail: async (fallo, cut) => {
            if (cut) return;
            if (taken.length > 0) await d.store.releaseToHeld(taken, "no_credits");
            else await d.store.hold(onTheirWay, "no_credits");
            if (m.kind === "brief") await d.assignmentFailed?.(m, fallo?.code ?? "failed", locale);
          },
          resolveAtStart: async () => {
            const rows = await d.store.claimForChat(m.toChatId, filaId, d.now());
            if (rows.length === 0) return null;
            taken.push(...rows.map((r) => r.id));
            const meta = await d.store.chatMetaOf([...new Set(rows.map((r) => r.fromChatId)), m.toChatId]).catch(() => new Map<string, ChatMeta>());
            const toTitle = ctx.toTitle || meta.get(m.toChatId)?.title;
            const infoOf = (id: string) => (id === m.fromChatId ? { title: ctx.fromTitle, projectTitle: ctx.fromProjectTitle } : meta.get(id));
            const woken = rows.find((r) => r.id === m.id) ?? rows[0]!;
            const wokenMeta = meta.get(woken.fromChatId);
            const wokenTitle = woken.fromChatId === m.fromChatId ? ctx.fromTitle : wokenMeta?.title || woken.fromChatId;
            const wokenProjTitle =
              woken.fromChatId === m.fromChatId ? ctx.fromProjectTitle : wokenMeta?.projectTitle || woken.fromProjectId;
            // A turn that carries on what other chats did is nobody's order to publish, whatever else waited with it.
            const withOwnerWords = rows.some((r) => Boolean(r.ownerWords)) && !rows.some((r) => r.kind === "report");
            const longestHop = rows.reduce<readonly string[]>((best, r) => (r.hopChain.length > best.length ? r.hopChain : best), []);
            return {
              framing: frameClaimed(rows, { toChatId: m.toChatId, ...(toTitle ? { toTitle } : {}), infoOf }),
              origin: {
                kind: "chat-peer",
                fromChatId: woken.fromChatId,
                fromTitle: wokenTitle,
                fromProjectId: woken.fromProjectId,
                ...(woken.fromProjectId !== m.toProjectId ? { fromProjectTitle: wokenProjTitle } : {}),
                ...(withOwnerWords ? { withOwnerWords: true as const } : {}),
                ...(woken.kind !== "message" ? { kindOfMessage: woken.kind } : {}),
                hopChain: longestHop,
              },
            };
          },
        },
        { quietWhenNoReply: true },
      );
    });
}

/** Delivers an already-persisted peer chat message: steers mid-turn when busy + `priority === "now"`, else wakes a turn. */
export async function deliverPeerMessage(
  m: PeerChatMessage,
  ctx: PeerWakeContext,
  deps?: PeerWakeDeps,
  onTheirWay: readonly string[] = [m.id],
): Promise<PeerDeliveryOutcome> {
  const d = deps ?? (await liveDeps());
  await d.store.markDelivering(m.id, d.now());

  if (m.priority === "now") {
    const crossProject = m.fromProjectId !== m.toProjectId;
    const framing = framingForPeerChat({
      fromChatId: m.fromChatId,
      fromTitle: ctx.fromTitle,
      ...(crossProject ? { fromProjectTitle: ctx.fromProjectTitle } : {}),
      toChatId: m.toChatId,
      ...(ctx.toTitle ? { toTitle: ctx.toTitle } : {}),
      hopChain: m.hopChain,
      messages: [{ text: m.text, ownerWords: m.ownerWords }],
      midTurn: true,
    });
    let liveRowId: string | null = null;
    const steered = d.injectMidTurn(m.toChatId, {
      id: m.id,
      fromChatId: m.fromChatId,
      fromTitle: ctx.fromTitle,
      fromProjectId: m.fromProjectId,
      ...(crossProject ? { fromProjectTitle: ctx.fromProjectTitle } : {}),
      text: m.text,
      summary: m.summary,
      framing,
      hopChain: m.hopChain,
      onRead: () => {
        void d.store
          .markDeliveredMidTurn(m.id, liveRowId, d.now())
          .catch((err) => console.warn("[chat-peer] failed to mark mid-turn message delivered", err));
      },
      onCloseUnread: () => {
        wakeChatTurn(m, ctx, d, onTheirWay);
      },
    });
    if (steered.delivered) {
      liveRowId = steered.rowId;
      return "steered";
    }
  }

  wakeChatTurn(m, ctx, d, onTheirWay);
  return "waking";
}

/** The results of the chats a chat opened, all of one chat and already marked on their way: into its turn if it is
 *  working, or in a turn of their own — read once either way. */
export async function deliverReports(rows: readonly PeerChatMessage[], o: { readonly locale: string | null }, deps?: PeerWakeDeps): Promise<PeerDeliveryOutcome> {
  const d = deps ?? (await liveDeps());
  const first = rows[0]!;
  const meta = await d.store.chatMetaOf([...rows.map((r) => r.fromChatId), first.toChatId]).catch(() => new Map<string, ChatMeta>());
  const titleOf = (id: string) => meta.get(id)?.title || id;
  const wake = () => wakeChatTurn(first, { fromTitle: titleOf(first.fromChatId), fromProjectTitle: "", toAssistantId: null, locale: o.locale }, d, rows.map((r) => r.id));
  let liveRowId: string | null = null;
  const steered = d.injectMidTurn(first.toChatId, {
    id: first.id,
    fromChatId: first.fromChatId,
    fromTitle: titleOf(first.fromChatId),
    fromProjectId: first.fromProjectId,
    text: rows.map((r) => visibleText(r.kind, r.text)).filter(Boolean).join("\n\n"),
    kind: "report",
    framing: frameClaimed(rows, { toChatId: first.toChatId, infoOf: (id) => meta.get(id) }),
    hopChain: first.hopChain,
    onRead: () => {
      for (const r of rows) {
        void d.store.markDeliveredMidTurn(r.id, liveRowId, d.now()).catch((err) => console.warn("[child-chats] a report read mid-turn wasn't marked", err));
      }
    },
    onCloseUnread: wake,
  });
  if (steered.delivered) {
    liveRowId = steered.rowId;
    return "steered";
  }
  wake();
  return "waking";
}

let resuming: Promise<number> | null = null;

/** Called once on server boot (`instrumentation.ts`): expires stale rows and wakes each target chat that still had
 *  `delivering` messages left behind by a restart. Never throws. */
export function resumeChatPeerMessages(deps?: PeerWakeDeps): Promise<number> {
  const run = async (): Promise<number> => {
    const d = deps ?? (await liveDeps());
    const rows = await d.store.toResume(d.now());
    if (rows.length === 0) return 0;
    const byTarget = groupBy(rows, (r) => r.toChatId);
    const meta = await d.store.chatMetaOf([...rows.map((r) => r.fromChatId), ...byTarget.keys()]).catch(() => new Map());
    let woken = 0;
    for (const [toChatId, theirs] of byTarget) {
      const targetInfo = meta.get(toChatId);
      if (!targetInfo) {
        await d.store.hold(theirs.map((r) => r.id), "no_credits").catch(() => {});
        continue;
      }
      const first = theirs[0]!;
      const fromInfo = meta.get(first.fromChatId);
      wakeChatTurn(
        first,
        {
          fromTitle: fromInfo?.title || first.fromChatId,
          fromProjectTitle: fromInfo?.projectTitle || first.fromProjectId,
          toTitle: targetInfo.title,
          toAssistantId: targetInfo.assistantId,
        },
        d,
        theirs.map((r) => r.id),
      );
      woken += 1;
    }
    return woken;
  };
  if (deps) return run();
  resuming ??= run().catch((err) => {
    console.error("[chat-peer] failed to resume peer messages on boot", err);
    return 0;
  });
  return resuming;
}
