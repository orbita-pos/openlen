// HELD PEER MESSAGES RIDE ALONG WITH THE PERSON'S NEXT TURN (spec local 2026-12-09-paso-2b-chats-entre-sesiones, Paso 2b).
// Mirrors `lib/assistants/messages/ride-along.ts`: messages kept without waking (cap, hop_limit, no_credits) are
// claimed atomically when the user next writes in that chat and handed to the model before its first step.
import { framingForPeerGroups, type PeerMessageFraming } from "./policy";
import type { PeerChatMessage } from "./store";

export interface PeerRideAlongDeps {
  claimForChat(toChatId: string, rowId: string, at: Date): Promise<PeerChatMessage[]>;
  chatMetaOf(
    chatIds: readonly string[],
  ): Promise<Map<string, { readonly title: string; readonly projectId: string; readonly projectTitle: string; readonly assistantId: string | null }>>;
}

export interface HeldPeerMessages {
  readonly ids: readonly string[];
  readonly framing: string;
  readonly hopChain: readonly string[];
}

async function liveDeps(): Promise<PeerRideAlongDeps> {
  const store = await import("./store");
  return { claimForChat: store.claimForChat, chatMetaOf: store.chatMetaOf };
}

/** Claims any unread/held peer messages waiting for `chatId` and frames them grouped by sender chat.
 *  Returns `null` when nothing waited. */
export async function claimPeerRideAlong(
  chatId: string,
  targetProjectId: string,
  rowId: string,
  at: Date,
  deps?: PeerRideAlongDeps,
): Promise<HeldPeerMessages | null> {
  const d = deps ?? (await liveDeps());
  const rows = await d.claimForChat(chatId, rowId, at);
  if (rows.length === 0) return null;
  const bySender = new Map<string, PeerChatMessage[]>();
  for (const r of rows) {
    const mine = bySender.get(r.fromChatId);
    if (mine) mine.push(r);
    else bySender.set(r.fromChatId, [r]);
  }
  const meta = await d.chatMetaOf([...bySender.keys(), chatId]).catch(() => new Map());
  const selfTitle = meta.get(chatId)?.title;
  const groups: PeerMessageFraming[] = [...bySender].map(([fromChatId, theirs]) => {
    const info = meta.get(fromChatId);
    const crossProject = info && info.projectId !== targetProjectId;
    const latestHop = theirs[theirs.length - 1]?.hopChain ?? [fromChatId];
    return {
      fromChatId,
      fromTitle: info?.title || fromChatId,
      ...(crossProject ? { fromProjectTitle: info.projectTitle } : {}),
      toChatId: chatId,
      ...(selfTitle ? { toTitle: selfTitle } : {}),
      hopChain: latestHop,
      messages: theirs.map((r) => ({ text: r.text, ownerWords: r.ownerWords })),
    };
  });
  // Preserve the longest hopChain among claimed rows in case the turn forwards without new user text.
  const longestHop = rows.reduce<readonly string[]>((best, r) => (r.hopChain.length > best.length ? r.hopChain : best), []);
  return {
    ids: rows.map((r) => r.id),
    framing: framingForPeerGroups(groups),
    hopChain: longestHop,
  };
}

/** Returns claimed peer messages back to `held` if the turn failed before handing them to the model. */
export async function giveBackPeerRideAlong(
  ids: readonly string[],
  deps?: Pick<typeof import("./store"), "releaseToHeld">,
): Promise<void> {
  if (ids.length === 0) return;
  const d = deps ?? (await import("./store"));
  await d.releaseToHeld(ids, "no_credits");
}
