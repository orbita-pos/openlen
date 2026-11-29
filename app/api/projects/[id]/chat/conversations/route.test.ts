// @vitest-environment node
//
// THE OLD «CONVERSACIONES», ANSWERED FROM CHATS (spec local 2026-11-28-varios-chats-como-claude-code): a tab opened
// before the deploy still lists, starts and reopens — now each chat is its own, nothing is archived, so nothing of
// another chat is stopped (its subagents are its own) and there is no «busy».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  isProjectOwner: vi.fn(),
  created: [] as string[],
  touched: [] as [string, string][],
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/projects/chat", () => ({
  isProjectOwner: mocks.isProjectOwner,
  firstPromptsOf: async () => new Map([["old", "pon fotos"]]),
}));
vi.mock("@/lib/agent-chats/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent-chats/store")>()),
  findFallbackChat: async () => ({ id: "open" }),
  listChats: async () => [
    { id: "open", title: "", customTitle: null, createdAt: new Date(2), lastActiveAt: new Date(5) },
    { id: "old", title: "", customTitle: null, createdAt: new Date(1), lastActiveAt: new Date(3) },
  ],
  getChat: async (id: string) => (id === "old" ? { id, projectId: "p1", assistantId: null } : id === "hers" ? { id, projectId: "p1", assistantId: "a1" } : null),
  createChat: async (owner: { projectId: string }) => {
    mocks.created.push(owner.projectId);
    return { id: "new" };
  },
  touchChat: async (id: string, by: string) => void mocks.touched.push([id, by]),
}));

const { GET, POST } = await import("./route");
const registry = await import("@/lib/agent/subagents/registry");

const ctx = { params: Promise.resolve({ id: "p1" }) };
const post = (body: unknown) => POST(new Request("http://localhost/api/projects/p1/chat/conversations", { method: "POST", body: JSON.stringify(body) }), ctx);

beforeEach(() => {
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.isProjectOwner.mockResolvedValue(true);
  mocks.created = [];
  mocks.touched = [];
});
afterEach(() => {
  registry.forgetAllSubagents();
  vi.clearAllMocks();
});

describe("the old conversations list, from chats", () => {
  it("lists the other chats as archived ones, titled by their first message", async () => {
    const r = (await (await GET(new Request("http://localhost/api/projects/p1/chat/conversations"), ctx)).json()) as { conversations: { id: string; title: string }[] };
    expect(r.conversations.map((c) => [c.id, c.title])).toEqual([["old", "pon fotos"]]);
  });

  it("«Empezar de cero» makes a new chat and stops nothing of the others", async () => {
    const mine = new AbortController();
    registry.reserve("p1", "r1", mine);
    expect((await post({ action: "new" })).status).toBe(200);
    expect(mocks.created).toEqual(["p1"]);
    expect(mine.signal.aborted).toBe(false);
  });

  it("reopening one makes it the person's chat; another's or an agent's is 404", async () => {
    expect((await post({ action: "reopen", conversation: "old" })).status).toBe(200);
    expect(mocks.touched).toEqual([["old", "person"]]);
    expect((await post({ action: "reopen", conversation: "hers" })).status).toBe(404);
    expect((await post({ action: "reopen", conversation: "nope" })).status).toBe(404);
  });
});
