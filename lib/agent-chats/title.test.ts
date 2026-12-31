// THE CHAT'S TITLE, AS CLAUDE CODE MAKES IT (spec local 2026-11-28-varios-chats-como-claude-code, «Título»): a small model,
// no tools, JSON `{ "title" }`, two to five words in the person's language, the person's text as data inside
// <session>; up to three attempts; a person's own title always wins; charged to the owner, never when the balance
// can't cover it.
import { describe, expect, it, vi } from "vitest";

import type { AgentChatRow } from "@/lib/db/schema";

import { maybeTitleChat, parseTitle, titleRequest, TITLE_SYSTEM_PROMPT, type TitleDeps } from "./title";

const row = (o: Partial<AgentChatRow> = {}): AgentChatRow =>
  ({ id: "c1", projectId: "p1", assistantId: null, title: "", customTitle: null, titleAttempts: 0, createdBy: "u1", createdAt: new Date(), lastActiveAt: new Date(), lastPersonAt: new Date(), deletedAt: null, ...o }) as AgentChatRow;

function deps(o: { chat?: AgentChatRow | null; raw?: string | null; balance?: number } = {}) {
  const saved: string[] = [];
  const charged: number[] = [];
  let attempts = o.chat?.titleAttempts ?? 0;
  const d: TitleDeps = {
    getChat: vi.fn(async () => (o.chat === undefined ? row() : o.chat)),
    claimTitleAttempt: vi.fn(async () => {
      if (attempts >= 3) return false;
      attempts++;
      return true;
    }),
    setGeneratedTitle: vi.fn(async (_id: string, t: string) => void saved.push(t)),
    balance: vi.fn(async () => o.balance ?? 10_000),
    ask: vi.fn(async () => (o.raw === null ? null : { raw: o.raw ?? `{"title":"Horario de la panadería"}`, usage: { inputTokens: 300, cachedTokens: 0, outputTokens: 12 } })),
    charge: vi.fn(async (_owner: string, c: number) => {
      charged.push(c);
      return true;
    }),
  };
  return { d, saved, charged };
}
const input = { chatId: "c1", ownerId: "owner", personText: "¿A qué hora abre la panadería los domingos?", projectId: "p1", memberId: null };

describe("the chat's title", () => {
  it("🔴 after a free turn, the free Len pays it: no credits asked for nor taken", async () => {
    const { d, saved, charged } = deps({ balance: 0 });
    const pay = vi.fn(async () => {});
    await maybeTitleChat({ ...input, pay }, d);
    expect(saved).toEqual(["Horario de la panadería"]);
    expect(pay).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ uses: [expect.objectContaining({ inputTokens: 300 })] }));
    expect(d.balance).not.toHaveBeenCalled();
    expect(charged).toEqual([]);
  });

  it('parseTitle accepts {"title":"Horario de la panadería"}', () => {
    expect(parseTitle(`{"title":"Horario de la panadería"}`)).toBe("Horario de la panadería");
    expect(parseTitle("```json\n{\"title\": \" Menú de la boda \"}\n```")).toBe("Menú de la boda");
  });

  // Claude Code keeps any non-empty title the model gives (`title.trim() || null`): the word count is the prompt's to ask,
  // not a reason to throw away a paid answer (found with real turns: a 7-word title was dropped, the chat stayed untitled).
  it("parseTitle keeps any non-empty title, cut to the column's size, and rejects empty or non-JSON", () => {
    expect(parseTitle(`{"title":"Hola"}`)).toBe("Hola");
    expect(parseTitle(`{"title":"Oferta de pan de masa madre los lunes"}`)).toBe("Oferta de pan de masa madre los lunes");
    expect(parseTitle(`{"title":"${"x".repeat(120)}"}`)?.length).toBe(80);
    expect(parseTitle(`{"title":"   "}`)).toBeNull();
    expect(parseTitle("Horario de la panadería")).toBeNull();
    expect(parseTitle(`{"name":"Horario de la panadería"}`)).toBeNull();
  });

  it("titleRequest wraps the text in <session> and caps it", () => {
    const r = titleRequest(`hola ${"x".repeat(5000)}`);
    expect(r.system).toBe(TITLE_SYSTEM_PROMPT);
    expect(r.user.startsWith("<session>\n")).toBe(true);
    expect(r.user.endsWith("\n</session>")).toBe(true);
    expect(r.user.length).toBeLessThan(2100);
    expect(TITLE_SYSTEM_PROMPT).toMatch(/two to five words/i);
    expect(TITLE_SYSTEM_PROMPT).toMatch(/language/i);
    expect(TITLE_SYSTEM_PROMPT).toMatch(/<session>/);
  });

  it("maybeTitleChat titles a new chat and charges the owner", async () => {
    const { d, saved, charged } = deps();
    await maybeTitleChat(input, d);
    expect(saved).toEqual(["Horario de la panadería"]);
    expect(charged).toHaveLength(1);
    expect(charged[0]).toBeGreaterThan(0);
  });

  // Claude Code keeps ONE pending title request per session (`titles.pending`) and marks the attempt before asking.
  it("two turns ending at once ask for one title, and pay once", async () => {
    const { d, charged } = deps();
    await Promise.all([maybeTitleChat(input, d), maybeTitleChat(input, d)]);
    expect(d.ask).toHaveBeenCalledTimes(1);
    expect(charged).toHaveLength(1);
  });

  it("an attempt another process already claimed is not asked again", async () => {
    const { d } = deps();
    (d.claimTitleAttempt as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    await maybeTitleChat(input, d);
    expect(d.ask).not.toHaveBeenCalled();
  });

  it("maybeTitleChat skips a chat with customTitle", async () => {
    const { d } = deps({ chat: row({ customTitle: "Mío" }) });
    await maybeTitleChat(input, d);
    expect(d.ask).not.toHaveBeenCalled();
  });

  it("maybeTitleChat stops after 3 attempts", async () => {
    const { d } = deps({ chat: row({ titleAttempts: 3 }) });
    await maybeTitleChat(input, d);
    expect(d.ask).not.toHaveBeenCalled();
  });

  it("an answer that is no title counts as an attempt and saves nothing", async () => {
    const { d, saved } = deps({ raw: `{"title":"  "}` });
    await maybeTitleChat(input, d);
    expect(d.claimTitleAttempt).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
  });

  it("maybeTitleChat does not call the model when the balance is short", async () => {
    const { d } = deps({ balance: 0 });
    await maybeTitleChat(input, d);
    expect(d.ask).not.toHaveBeenCalled();
    expect(d.claimTitleAttempt).not.toHaveBeenCalled();
  });
});
