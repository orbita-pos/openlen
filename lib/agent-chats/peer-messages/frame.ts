// WHAT A CHAT READS OF WHAT WAITED FOR IT: another chat's messages, its own assignment (a chat another one opened) and
// what the chats it opened did — each in its own frame, whoever claimed them (a turn they wake, or the person's next one).
import { decodeBrief, decodeReport, frameBrief, frameReports } from "../children/policy";
import { framingForPeerGroups, type PeerMessageFraming } from "./policy";
import type { PeerChatMessage } from "./store";

export interface SenderInfo {
  readonly title: string;
  readonly projectTitle: string;
}

export interface FrameContext {
  readonly toChatId: string;
  readonly toTitle?: string;
  infoOf(fromChatId: string): SenderInfo | undefined;
}

export function frameClaimed(rows: readonly PeerChatMessage[], ctx: FrameContext): string {
  const titleOf = (id: string) => ctx.infoOf(id)?.title || id;
  const briefs = rows.filter((r) => r.kind === "brief").map((r) => frameBrief({ parentTitle: titleOf(r.fromChatId), ...decodeBrief(r.text) }));
  const reports = frameReports(rows.filter((r) => r.kind === "report").map((r) => ({ chatId: r.fromChatId, title: titleOf(r.fromChatId), ...decodeReport(r.text) })));
  const bySender = new Map<string, PeerChatMessage[]>();
  for (const r of rows) {
    if (r.kind !== "message") continue;
    const mine = bySender.get(r.fromChatId);
    if (mine) mine.push(r);
    else bySender.set(r.fromChatId, [r]);
  }
  const groups: PeerMessageFraming[] = [...bySender].map(([fromChatId, theirs]) => {
    const crossProject = theirs[0]!.fromProjectId !== theirs[0]!.toProjectId;
    return {
      fromChatId,
      fromTitle: titleOf(fromChatId),
      ...(crossProject ? { fromProjectTitle: ctx.infoOf(fromChatId)?.projectTitle || theirs[0]!.fromProjectId } : {}),
      toChatId: ctx.toChatId,
      ...(ctx.toTitle ? { toTitle: ctx.toTitle } : {}),
      hopChain: theirs[theirs.length - 1]?.hopChain ?? [fromChatId],
      messages: theirs.map((r) => ({ text: r.text, ownerWords: r.ownerWords })),
    };
  });
  return [...briefs, reports, framingForPeerGroups(groups)].filter(Boolean).join("\n\n");
}
