// OPENING A CHILD CHAT (spec local 2026-12-24-chats-hijos, §5): the limits are looked at and the chat is made one at a
// time per project; its assignment is a message of the mailbox between chats, which wakes it like any other.
import { oneAtATime } from "@/lib/agent/subagents/worktree";
import type { AgentChatRow } from "@/lib/db/schema";

import type { PeerChatMessage } from "../peer-messages/store";
import { displayTitle } from "../store";
import { CHILD_STARTS_MAX, CHILD_WORKING_MAX, encodeBrief, familyOf, type ChildState, type FamilyRow } from "./policy";

export interface OpenDeps {
  getChat(id: string): Promise<AgentChatRow | null>;
  family(projectId: string): Promise<readonly (FamilyRow & { readonly childState: ChildState | null })[]>;
  startsSince(parentId: string, since: Date | null): Promise<number>;
  readonly createChat: typeof import("../store").createChat;
  readonly addMessage: typeof import("../peer-messages/store").addPeerMessage;
  /** What the list calls a chat that has no title yet. */
  firstWritten(projectId: string, chatId: string): Promise<string | null>;
  deliver(m: PeerChatMessage, ctx: { fromTitle: string; toTitle: string; locale: string | null }): Promise<unknown>;
  drop(chatId: string): Promise<void>;
}

async function liveDeps(): Promise<OpenDeps> {
  const [chats, children, peers, wake, rows] = await Promise.all([
    import("../store"),
    import("./store"),
    import("../peer-messages/store"),
    import("../peer-messages/wake"),
    import("@/lib/projects/chat"),
  ]);
  return {
    getChat: chats.getChat,
    family: children.chatFamily,
    startsSince: children.startsSince,
    createChat: chats.createChat,
    addMessage: peers.addPeerMessage,
    firstWritten: async (projectId, chatId) => (await rows.firstPromptsOf(projectId, [chatId])).get(chatId) ?? null,
    deliver: (m, ctx) => wake.deliverPeerMessage(m, { ...ctx, fromProjectTitle: "", toAssistantId: null }),
    drop: chats.softDeleteChat,
  };
}

export interface OpenInput {
  readonly parentChatId: string;
  readonly projectId: string;
  /** Who asked for it or pressed its card: its turns run as them. */
  readonly personId: string;
  readonly title: string;
  readonly message: string;
  readonly background: string;
  /** Null: Len. */
  readonly mode: "mini" | null;
  readonly locale: string | null;
}

export type OpenResult =
  | { readonly ok: true; readonly chatId: string; readonly title: string }
  | { readonly ok: false; readonly error: "parent_gone" | "too_many_working" | "too_many_started" };

export async function openChildChat(input: OpenInput, deps?: OpenDeps): Promise<OpenResult> {
  const d = deps ?? (await liveDeps());
  return oneAtATime(`child-chats:${input.projectId}`, async (): Promise<OpenResult> => {
    const parent = await d.getChat(input.parentChatId);
    if (!parent || parent.projectId !== input.projectId || parent.assistantId !== null) return { ok: false, error: "parent_gone" };
    const rows = await d.family(input.projectId);
    const family = new Set(familyOf(parent.id, rows));
    if (rows.filter((r) => family.has(r.id) && r.childState === "working").length >= CHILD_WORKING_MAX) return { ok: false, error: "too_many_working" };
    if ((await d.startsSince(parent.id, parent.lastPersonAt)) >= CHILD_STARTS_MAX) return { ok: false, error: "too_many_started" };
    const chat = await d.createChat(
      { projectId: input.projectId, assistantId: null },
      { createdBy: input.personId, title: input.title, byPerson: false, parentChatId: parent.id, mode: input.mode, childState: "working" },
    );
    try {
      const brief = await d.addMessage({
        fromProjectId: input.projectId,
        toProjectId: input.projectId,
        fromChatId: parent.id,
        toChatId: chat.id,
        senderUserId: input.personId,
        text: encodeBrief(input),
        ownerWords: null,
        priority: "after_turn",
        hopChain: [parent.id],
        kind: "brief",
      });
      // A person often asks for this in the first thing they write: the chat's title comes later.
      const untitled = !displayTitle(parent, null);
      const first = untitled ? await d.firstWritten(input.projectId, parent.id).catch(() => null) : null;
      await d.deliver(brief, { fromTitle: displayTitle(parent, first), toTitle: chat.title, locale: input.locale });
    } catch (err) {
      await d.drop(chat.id).catch(() => {});
      throw err;
    }
    return { ok: true, chatId: chat.id, title: chat.title };
  });
}
