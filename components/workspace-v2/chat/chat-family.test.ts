import { describe, expect, it } from "vitest";

import { familyWorking, inFamilies } from "./chat-family";
import type { ChatSessionView } from "./use-chat-sessions";

const s = (id: string, parentId: string | null = null, o: Partial<ChatSessionView> = {}): ChatSessionView => ({ id, title: id, lastActiveAt: "", working: false, parentId, ...o });
const shape = (list: ChatSessionView[]) => inFamilies(list).map((r) => `${r.child ? "> " : ""}${r.session.id}`);

describe("chats in families", () => {
  it("children and grandchildren hang from the first chat, and the family rises with its newest", () => {
    expect(shape([s("grandchild", "child"), s("other"), s("child", "root"), s("root")])).toEqual(["root", "> grandchild", "> child", "other"]);
  });
  it("without its parent in the list, or with one that loops, it is a chat like any other", () => {
    expect(shape([s("orphan", "gone"), s("a")])).toEqual(["orphan", "a"]);
    expect(shape([s("x", "y"), s("y", "x")]).length).toBe(2);
  });
  it("only a family's work keeps the list looking", () => {
    expect(familyWorking([s("a", null, { working: true })])).toBe(false);
    expect(familyWorking([s("a"), s("b", "a", { state: "working" })])).toBe(true);
    expect(familyWorking([s("a", null, { working: true }), s("b", "a", { state: "done" })])).toBe(true);
    expect(familyWorking([s("a"), s("b", "a", { state: "done" })])).toBe(false);
  });
});
