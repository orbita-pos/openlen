// WHEN A CHILD CHAT'S TURN ENDS (spec local 2026-12-24-chats-hijos, §5.4): the server, never the model, writes what came
// of it for the chat that opened it, and wakes that chat once — when none of its children works any more. A child that
// failed or was stopped, or whose person was talking in it, waits for the parent's next turn instead.
//
// Everything here is fail-soft for the turn that calls it: a result that couldn't be written never costs a turn.
import { oneAtATime } from "@/lib/agent/subagents/worktree";
import type { AgentChatRow } from "@/lib/db/schema";

import type { PeerChatMessage } from "../peer-messages/store";
import { encodeReport, type ReportBody } from "./policy";

export interface SettleDeps {
  getChat(id: string): Promise<AgentChatRow | null>;
  readonly setChildState: typeof import("./store").setChildState;
  readonly supersedeReports: typeof import("./store").supersedeReports;
  readonly childrenWorking: typeof import("./store").childrenWorking;
  readonly unreadReports: typeof import("./store").unreadReports;
  readonly takeWake: typeof import("./store").takeWake;
  readonly markReportsDelivering: typeof import("./store").markReportsDelivering;
  readonly addMessage: typeof import("../peer-messages/store").addPeerMessage;
  readonly hold: typeof import("../peer-messages/store").hold;
  deliver(rows: readonly PeerChatMessage[], locale: string | null): Promise<"steered" | "waking">;
}

async function liveDeps(): Promise<SettleDeps> {
  const [chats, children, peers, wake] = await Promise.all([import("../store"), import("./store"), import("../peer-messages/store"), import("../peer-messages/wake")]);
  return {
    getChat: chats.getChat,
    setChildState: children.setChildState,
    supersedeReports: children.supersedeReports,
    childrenWorking: children.childrenWorking,
    unreadReports: children.unreadReports,
    takeWake: children.takeWake,
    markReportsDelivering: children.markReportsDelivering,
    addMessage: peers.addPeerMessage,
    hold: peers.hold,
    deliver: (rows, locale) => wake.deliverReports(rows, { locale }),
  };
}

export interface ChildTurnEnd extends Pick<ReportBody, "how" | "reason" | "text" | "files"> {
  readonly chatId: string;
  /** Whoever the turn ran as: what it wakes runs as them. */
  readonly personId: string;
  /** A person typed the turn: they were there, so nobody needs waking. */
  readonly byPerson: boolean;
  readonly locale: string | null;
}

/** Nothing for a chat nobody opened. */
export async function childTurnEnded(o: ChildTurnEnd, deps?: SettleDeps): Promise<void> {
  const d = deps ?? (await liveDeps());
  const chat = await d.getChat(o.chatId);
  const parentId = chat?.parentChatId;
  if (!chat || !parentId) return;
  // A newer account of the same chat replaces the one nobody read yet; what that one was to wake, this one does.
  const owed = await d.supersedeReports(chat.id, parentId);
  const row = await d.addMessage({
    fromProjectId: chat.projectId,
    toProjectId: chat.projectId,
    fromChatId: chat.id,
    toChatId: parentId,
    senderUserId: o.personId,
    text: encodeReport(o),
    ownerWords: null,
    priority: "now",
    hopChain: [chat.id],
    kind: "report",
    wakes: owed || (!o.byPerson && o.how !== "stopped"),
  });
  await d.hold([row.id], "report");
  await d.setChildState(chat.id, o.how);
  await wakeParentIfReady(parentId, o.locale, d);
}

export type WakeOutcome = "woken" | "steered" | "not_yet" | "capped" | "nothing";

/** Wakes the chat whose children all stopped working, once for everything they left. */
export async function wakeParentIfReady(parentId: string, locale: string | null, deps?: SettleDeps): Promise<WakeOutcome> {
  const d = deps ?? (await liveDeps());
  return oneAtATime(`wake-parent:${parentId}`, async (): Promise<WakeOutcome> => {
    if (!(await d.getChat(parentId))) return "nothing";
    if ((await d.childrenWorking(parentId)) > 0) return "not_yet";
    const rows = await d.unreadReports(parentId);
    if (!rows.some((r) => r.wakes)) return "nothing";
    if (!(await d.takeWake(parentId))) return "capped";
    await d.markReportsDelivering(rows.map((r) => r.id));
    return (await d.deliver(rows, locale)) === "steered" ? "steered" : "woken";
  });
}

export interface ResumeChildrenDeps extends SettleDeps {
  workingChildren(): Promise<readonly AgentChatRow[]>;
  /** Something is on its way to this chat (its assignment, another chat's message): what resumes those runs it. */
  readonly hasIncoming: typeof import("./store").hasIncoming;
  readonly parentsWithReports: typeof import("./store").parentsWithReports;
  isLive(chatId: string): boolean;
}

let settling: Promise<number> | null = null;

/** Once at boot, after the mailbox resumed: a child the restart cut stops (its turn is gone), and a parent whose
 *  children had all ended hears of it. Never throws. */
export function settleChildrenLeftWorking(deps?: ResumeChildrenDeps): Promise<number> {
  const run = async (): Promise<number> => {
    let d = deps;
    if (!d) {
      const [base, children, live] = await Promise.all([liveDeps(), import("./store"), import("@/lib/agent/direcciones")]);
      d = { ...base, workingChildren: children.workingChildren, hasIncoming: children.hasIncoming, parentsWithReports: children.parentsWithReports, isLive: live.hayTurnoVivoEnElChat };
    }
    let settled = 0;
    for (const chat of await d.workingChildren()) {
      if (d.isLive(chat.id) || (await d.hasIncoming(chat.id))) continue;
      if (chat.parentChatId && chat.createdBy) {
        await childTurnEnded({ chatId: chat.id, personId: chat.createdBy, byPerson: false, how: "stopped", reason: "interrupted", text: "", files: [], locale: null }, d);
      } else {
        await d.setChildState(chat.id, chat.parentChatId ? "stopped" : null);
      }
      settled += 1;
    }
    for (const parentId of await d.parentsWithReports()) await wakeParentIfReady(parentId, null, d);
    return settled;
  };
  if (deps) return run();
  settling ??= run().catch((err) => {
    console.error("[child-chats] the children a restart cut couldn't be settled", err);
    return 0;
  });
  return settling;
}
