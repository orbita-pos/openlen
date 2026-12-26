// THE LIST IN FAMILIES (spec local 2026-12-24-chats-hijos, §6): children under the first chat of their family, one indent
// however deep they were opened, and the family placed by the last thing that happened in any of them.
import type { ChatSessionView } from "./use-chat-sessions";

export interface FamilyRow {
  readonly session: ChatSessionView;
  readonly child: boolean;
  /** The last thing that happened in its family. */
  readonly at: string;
}

/** The chat a family hangs from. A parent that isn't in the list leaves its child as a chat of its own. */
function rootOf(s: ChatSessionView, byId: ReadonlyMap<string, ChatSessionView>): ChatSessionView {
  const seen = new Set<string>();
  let at = s;
  while (at.parentId && !seen.has(at.id)) {
    seen.add(at.id);
    const up = byId.get(at.parentId);
    if (!up) break;
    at = up;
  }
  return at;
}

export function inFamilies(sessions: readonly ChatSessionView[]): FamilyRow[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  // The list comes newest first: a family takes the place of its most recent member.
  const families = new Map<string, ChatSessionView[]>();
  for (const s of sessions) {
    const root = rootOf(s, byId);
    const children = families.get(root.id) ?? [];
    if (s !== root) children.push(s);
    families.set(root.id, children);
  }
  return [...families].flatMap(([id, children]) => {
    const session = byId.get(id)!;
    const at = children.reduce((last, c) => (Date.parse(c.lastActiveAt) > Date.parse(last) ? c.lastActiveAt : last), session.lastActiveAt);
    return [{ session, child: false, at }, ...children.map((c) => ({ session: c, child: true, at }))];
  });
}

/** Something of a family is running: the list has to be looked at again. */
export function familyWorking(sessions: readonly ChatSessionView[]): boolean {
  const parents = new Set(sessions.flatMap((s) => s.parentId ?? []));
  return sessions.some((s) => (s.parentId || parents.has(s.id)) && (s.working || s.state === "working"));
}
