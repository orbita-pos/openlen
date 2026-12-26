// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import type { AgentSession } from "@/lib/agent/tools";

import { runStartChat, startChatDeclaration, type StartChatDeps } from "./tool";

const view = (o: object = {}) => ({ id: "p1", chatId: "a", chatRowId: "row", title: "Envíos", message: "m", model: null, state: "proposed", openedChatId: null, ...o });

function world(o: { ownerWords?: string | null; wokenByPeer?: true; spark?: boolean; planning?: boolean } = {}) {
  const session = {
    projectId: "p", userId: "owner", chatRowId: "row", isSubagent: undefined,
    ...(o.wokenByPeer ? { wokenByPeer: true } : {}),
    peerChats: { userId: "u1", chatId: "a", ownerWords: o.ownerWords === undefined ? "hazlo en otro chat" : o.ownerWords, locale: "es" },
    childChats: { spark: o.spark ?? true, proposed: 0, planning: () => o.planning ?? false },
  } as unknown as AgentSession;
  const deps = {
    open: vi.fn(async (_i: object) => ({ ok: true, chatId: "n1", title: "Envíos" }) as object),
    insert: vi.fn(async (i: { openedChatId?: string }) => view(i.openedChatId ? { state: "opened", openedChatId: i.openedChatId } : {})),
    press: vi.fn(async () => ({ ok: true, proposal: view({ state: "opened", openedChatId: "n1" }) }) as object),
    proposalOf: vi.fn(async () => ({ id: "p1", chatId: "a" }) as object | null),
    withdraw: vi.fn(async () => view({ state: "withdrawn" }) as object | null),
  };
  return { session, deps, run: (args: object) => runStartChat(session, args as Record<string, unknown>, deps as unknown as StartChatDeps) };
}

const ARGS = { title: "Envíos", message: "Escribe /envios", background: "Velas", requested_by_user: true };
const textOf = (r: { response: object }) => String((r.response as { tool_result?: string }).tool_result);

describe("start_chat", () => {
  it("🔴 opens at once only what the person asked for in a turn they wrote", async () => {
    const asked = world();
    const r = await asked.run({ ...ARGS, model: "len-spark" });
    expect(asked.deps.open).toHaveBeenCalledWith(expect.objectContaining({ parentChatId: "a", personId: "u1", mode: "mini", background: "Velas" }));
    expect(r.response).toMatchObject({ ok: true, chat_id: "n1" });
    expect(r.chatProposal).toMatchObject({ state: "opened", openedChatId: "n1" });

    for (const [w, args] of [[world(), { ...ARGS, requested_by_user: false }], [world({ ownerWords: null }), ARGS], [world({ wokenByPeer: true }), ARGS]] as const) {
      const card = await w.run(args);
      expect(w.deps.open).not.toHaveBeenCalled();
      expect(card.chatProposal).toMatchObject({ state: "proposed" });
    }
    expect(textOf(await world({ ownerWords: null }).run(ARGS))).toContain("Nobody wrote this turn");
  });

  it("three cards a turn", async () => {
    const w = world();
    for (let i = 0; i < 3; i++) expect((await w.run({ ...ARGS, requested_by_user: false })).response).toMatchObject({ ok: true });
    expect((await w.run({ ...ARGS, requested_by_user: false })).response).toMatchObject({ ok: false, error: "too_many_cards" });
    expect(w.deps.insert).toHaveBeenCalledTimes(3);
  });

  it("names what is missing, and what is too long", async () => {
    const w = world();
    expect(textOf(await w.run({ title: "x", message: "y", requested_by_user: true }))).toContain("Missing: background");
    expect((await w.run({ ...ARGS, title: "x".repeat(81) })).response).toMatchObject({ error: "invalid_arguments" });
    expect((await w.run({ ...ARGS, message: "x".repeat(12_001) })).response).toMatchObject({ error: "invalid_arguments" });
    expect(w.deps.open).not.toHaveBeenCalled();
  });

  it("without Len Spark in the account, its model is ignored and not declared", async () => {
    const w = world({ spark: false });
    await w.run({ ...ARGS, model: "len-spark" });
    expect(w.deps.open).toHaveBeenCalledWith(expect.objectContaining({ mode: null }));
    expect(JSON.stringify(startChatDeclaration({ spark: false }))).not.toContain("len-spark");
    expect(JSON.stringify(startChatDeclaration({ spark: true }))).toBe(JSON.stringify(startChatDeclaration({ spark: true })));
  });

  it("a limit is told with its number and what to do", async () => {
    const w = world();
    w.deps.open.mockResolvedValueOnce({ ok: false, error: "too_many_working" });
    expect(textOf(await w.run(ARGS))).toMatch(/^5 chats .*Tell your user/);
    w.deps.open.mockResolvedValueOnce({ ok: false, error: "too_many_started" });
    expect(textOf(await w.run(ARGS))).toContain("already opened 10");
  });

  it("a card is opened by the person's written yes only, and only one of this chat", async () => {
    const w = world();
    expect((await w.run({ proposal_id: "p1" })).response).toMatchObject({ ok: true, chat_id: "n1" });
    const alone = world({ ownerWords: null });
    expect((await alone.run({ proposal_id: "p1" })).response).toMatchObject({ ok: false, error: "needs_owner" });
    expect(alone.deps.press).not.toHaveBeenCalled();
    w.deps.press.mockClear();
    w.deps.proposalOf.mockResolvedValueOnce({ id: "p1", chatId: "other" });
    expect((await w.run({ proposal_id: "p1" })).response).toMatchObject({ ok: false, error: "not_found" });
    expect(w.deps.press).not.toHaveBeenCalled();
    expect((await alone.run({ withdraw_proposal_id: "p1" })).chatProposal).toMatchObject({ state: "withdrawn" });
  });

  it("nothing opens while planning, in a subagent, or where chats can't be opened", async () => {
    expect((await world({ planning: true }).run(ARGS)).response).toMatchObject({ error: "plan_mode" });
    const w = world();
    for (const patch of [{ isSubagent: true }, { childChats: undefined }, { peerChats: undefined }]) {
      expect((await runStartChat({ ...w.session, ...patch } as AgentSession, ARGS, w.deps as unknown as StartChatDeps)).response).toMatchObject({ error: "not_available" });
    }
    expect(w.deps.open).not.toHaveBeenCalled();
  });
});
