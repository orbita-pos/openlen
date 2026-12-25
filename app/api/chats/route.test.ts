// THE CHATS' ROUTES (spec local 2026-11-28-varios-chats-como-claude-code, «APIs»): list, create, rename, delete and read a
// chat — the caller's only (404 otherwise), with the session or the phone's key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const CHATS: Record<string, { id: string; projectId: string; assistantId: string | null; title: string; customTitle: string | null; createdAt: Date; lastActiveAt: Date; lastPersonAt?: Date | null; titleAttempts?: number }> = {};
  return {
    CHATS,
    person: "u1" as string | null,
    readable: new Set(["p1"]),
    /** Members who may only look (rol «lector»). */
    lectores: new Set<string>(),
    assistants: { a1: { id: "a1", personId: "u1", homeProjectId: "home" } } as Record<string, { id: string; personId: string; homeProjectId: string }>,
    live: new Set<string>(),
    /** Chats whose title is being made right now. */
    making: new Set<string>(),
    running: new Set<string>(),
    emptyPrompts: new Set<string>(),
    renamed: [] as [string, string | null][],
    deleted: [] as string[],
    seen: [] as string[],
  };
});
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: async () => m.person }));
vi.mock("@/lib/assistants/enabled", () => ({ assistantsEnabled: () => true }));
vi.mock("@/lib/assistants/store", () => ({ assistantById: async (id: string) => m.assistants[id] ?? null }));
vi.mock("@/lib/assistants/agent-file", () => ({ firstMessageOf: async () => null }));
vi.mock("@/lib/projects/acceso", () => ({
  exigirAcceso: async (projectId: string, userId: string, permiso: string) =>
    !m.readable.has(projectId)
      ? new Response(null, { status: 404 })
      : m.lectores.has(userId) && permiso !== "ver"
        ? new Response(null, { status: 403 })
        : { rol: m.lectores.has(userId) ? "lector" : "dueno", duenoId: "u1" },
}));
vi.mock("@/lib/agent-chats/title", () => ({ titleBeingMade: (id: string) => m.making.has(id) }));
vi.mock("@/lib/agent/direcciones", () => ({ hayTurnoVivoEnElChat: (id: string) => m.live.has(id) }));
vi.mock("@/lib/projects/chat", () => ({
  CHAT_LIMIT: 50,
  firstPromptsOf: async (_p: string, ids: string[]) => new Map(ids.filter((id) => !m.emptyPrompts.has(id)).map((id) => [id, `primero de ${id}`])),
  chatHasRunningTurn: async (_p: string, id: string) => m.running.has(id),
  getChatMessages: async (_p: string, o: { conversationId: string; before?: string }) => [{ id: `${o.conversationId}-t1`, userText: "hola", before: o.before ?? null }],
}));
vi.mock("@/lib/agent-chats/store", async (orig) => {
  const real = await orig<typeof import("@/lib/agent-chats/store")>();
  return {
    ...real,
    getChat: async (id: string) => m.CHATS[id] ?? null,
    listChats: async (owner: { projectId: string; assistantId: string | null }) =>
      Object.values(m.CHATS)
        .filter((c) => c.projectId === owner.projectId && c.assistantId === owner.assistantId)
        .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime()),
    createChat: async (owner: { projectId: string; assistantId: string | null }, opts: { byPerson: boolean }) => {
      const c = { id: `new-${Object.keys(m.CHATS).length}`, ...owner, title: "", customTitle: null, createdAt: new Date(), lastActiveAt: new Date(), byPerson: opts.byPerson };
      m.CHATS[c.id] = c;
      return c;
    },
    renameChat: async (id: string, t: string | null) => void m.renamed.push([id, t]),
    softDeleteChat: async (id: string) => void m.deleted.push(id),
  };
});

vi.mock("@/lib/agent-chats/children/store", () => ({ clearSeenState: async (id: string) => void m.seen.push(id) }));
vi.mock("@/lib/agent-chats/children/settle", () => ({ wakeParentIfReady: async () => "nothing" }));

const { GET, POST } = await import("./route");
const one = await import("./[id]/route");
const messages = await import("./[id]/messages/route");

const at = (min: number) => new Date(Date.UTC(2026, 10, 28, 12, min));
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (url: string, init?: RequestInit) => new Request(`http://localhost${url}`, init);

beforeEach(() => {
  for (const k of Object.keys(m.CHATS)) delete m.CHATS[k];
  m.person = "u1";
  m.readable = new Set(["p1"]);
  m.lectores = new Set();
  m.live = new Set();
  m.making = new Set();
  m.running = new Set();
  m.emptyPrompts = new Set();
  m.renamed = [];
  m.deleted = [];
  m.seen = [];
  m.CHATS.old = { id: "old", projectId: "p1", assistantId: null, title: "Horario", customTitle: null, createdAt: at(1), lastActiveAt: at(1) };
  m.CHATS.recent = { id: "recent", projectId: "p1", assistantId: null, title: "", customTitle: "Mío", createdAt: at(2), lastActiveAt: at(5) };
  m.CHATS.hers = { id: "hers", projectId: "home", assistantId: "a1", title: "", customTitle: null, createdAt: at(3), lastActiveAt: at(3) };
});

describe("/api/chats", () => {
  it("lists only the caller's chats newest first", async () => {
    m.live.add("old");
    const r = await GET(req("/api/chats?project=p1"));
    expect(r.status).toBe(200);
    const { sessions } = (await r.json()) as { sessions: { id: string; title: string; working: boolean }[] };
    expect(sessions.map((s) => [s.id, s.title, s.working])).toEqual([
      ["recent", "Mío", false],
      ["old", "Horario", true],
    ]);
    const hers = (await (await GET(req("/api/chats?assistant=a1"))).json()) as { sessions: { id: string; title: string }[] };
    expect(hers.sessions).toEqual([expect.objectContaining({ id: "hers", title: "primero de hers" })]);
  });

  it("a child says who opened it, its mode and how it goes; opening it is seen without touching its name", async () => {
    Object.assign(m.CHATS.old!, { parentChatId: "recent", mode: "mini", childState: "done" });
    const { sessions } = (await (await GET(req("/api/chats?project=p1"))).json()) as { sessions: object[] };
    expect(sessions).toEqual([
      expect.objectContaining({ id: "recent", parentId: null, mode: null, state: null }),
      expect.objectContaining({ id: "old", parentId: "recent", mode: "mini", state: "done" }),
    ]);
    expect((await one.PATCH(req("/api/chats/old", { method: "PATCH", body: JSON.stringify({ seen: true }) }), ctx("old"))).status).toBe(204);
    expect(m.seen).toEqual(["old"]);
    expect(m.renamed).toEqual([]);
  });

  it("a member gets 404 for someone else's agent chat", async () => {
    m.person = "member";
    m.readable.add("home");
    expect((await GET(req("/api/chats?assistant=a1"))).status).toBe(404);
    expect((await messages.GET(req("/api/chats/hers/messages"), ctx("hers"))).status).toBe(404);
    expect((await one.PATCH(req("/api/chats/hers", { method: "PATCH", body: JSON.stringify({ customTitle: "x" }) }), ctx("hers"))).status).toBe(404);
  });

  it("a Len chat of a project the caller can't read is 404", async () => {
    m.readable = new Set();
    expect((await GET(req("/api/chats?project=p1"))).status).toBe(404);
    expect((await messages.GET(req("/api/chats/old/messages"), ctx("old"))).status).toBe(404);
  });

  it("POST creates and returns the id", async () => {
    const r = await POST(req("/api/chats", { method: "POST", body: JSON.stringify({ projectId: "p1" }) }));
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(m.CHATS[id]).toMatchObject({ projectId: "p1", assistantId: null });
    const her = (await (await POST(req("/api/chats", { method: "POST", body: JSON.stringify({ assistantId: "a1" }) }))).json()) as { id: string };
    expect(m.CHATS[her.id]).toMatchObject({ projectId: "home", assistantId: "a1" });
  });

  // Found with real turns: the title is made seconds after the turn, and a chat whose title failed stayed «pending»
  // forever and spent the list's retries. Pending = its title is being made right now, never a state a chat stays in.
  it("titlePending only while the chat's title is being made, and never once it has one", async () => {
    type View = { sessions: { id: string; titlePending: boolean }[] };
    m.making = new Set(["old", "recent"]);
    const titled = (await (await GET(req("/api/chats?project=p1"))).json()) as View;
    expect(Object.fromEntries(titled.sessions.map((s) => [s.id, s.titlePending]))).toEqual({ recent: false, old: false });
    m.CHATS.old = { ...m.CHATS.old, title: "" };
    const making = (await (await GET(req("/api/chats?project=p1"))).json()) as View;
    expect(making.sessions.find((s) => s.id === "old")?.titlePending).toBe(true);
    m.making = new Set();
    const failed = (await (await GET(req("/api/chats?project=p1"))).json()) as View;
    expect(failed.sessions.find((s) => s.id === "old")?.titlePending).toBe(false);
  });

  it("✎'s chat is not the fallback until a person writes in it (found with real turns: a reload opened it empty)", async () => {
    const { id } = (await (await POST(req("/api/chats", { method: "POST", body: JSON.stringify({ projectId: "p1" }) }))).json()) as { id: string };
    expect(m.CHATS[id]).toMatchObject({ byPerson: false });
  });

  it("hides empty placeholder chats that never received a message from GET /api/chats", async () => {
    m.CHATS.ghost = { id: "ghost", projectId: "p1", assistantId: null, title: "", customTitle: null, createdAt: at(10), lastActiveAt: at(10), lastPersonAt: null };
    m.emptyPrompts.add("ghost");
    const r = await GET(req("/api/chats?project=p1"));
    const { sessions } = (await r.json()) as { sessions: { id: string }[] };
    expect(sessions.map((s) => s.id)).not.toContain("ghost");
    // Once a turn is running in it, it becomes visible immediately.
    m.live.add("ghost");
    const rLive = await GET(req("/api/chats?project=p1"));
    const liveSessions = ((await rLive.json()) as { sessions: { id: string }[] }).sessions;
    expect(liveSessions.map((s) => s.id)).toContain("ghost");
  });

  it('PATCH renames, "" clears', async () => {
    expect((await one.PATCH(req("/api/chats/old", { method: "PATCH", body: JSON.stringify({ customTitle: "Precios" }) }), ctx("old"))).status).toBe(204);
    expect((await one.PATCH(req("/api/chats/old", { method: "PATCH", body: JSON.stringify({ customTitle: "" }) }), ctx("old"))).status).toBe(204);
    expect(m.renamed).toEqual([["old", "Precios"], ["old", null]]);
  });

  it("DELETE refuses a chat with a live turn", async () => {
    m.running.add("old");
    const r = await one.DELETE(req("/api/chats/old", { method: "DELETE" }), ctx("old"));
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toBe("turn_in_progress");
    expect(m.deleted).toEqual([]);
    expect((await one.DELETE(req("/api/chats/recent", { method: "DELETE" }), ctx("recent"))).status).toBe(204);
    expect(m.deleted).toEqual(["recent"]);
  });

  it("messages pages with before", async () => {
    const r = await messages.GET(req("/api/chats/old/messages?before=old-t9"), ctx("old"));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { chatHistory: unknown[] }).chatHistory).toEqual([{ id: "old-t1", userText: "hola", before: "old-t9" }]);
  });

  // Final review I6: managing a project's chats is editing; a view-only member reads them.
  it("a view-only member reads the chats but can't create, rename or delete one", async () => {
    m.person = "lector";
    m.lectores.add("lector");
    expect((await GET(req("/api/chats?project=p1"))).status).toBe(200);
    expect((await messages.GET(req("/api/chats/old/messages"), ctx("old"))).status).toBe(200);
    expect((await POST(req("/api/chats", { method: "POST", body: JSON.stringify({ projectId: "p1" }) }))).status).toBe(404);
    expect((await one.PATCH(req("/api/chats/old", { method: "PATCH", body: JSON.stringify({ customTitle: "x" }) }), ctx("old"))).status).toBe(404);
    expect((await one.DELETE(req("/api/chats/old", { method: "DELETE" }), ctx("old"))).status).toBe(404);
    expect(m.deleted).toEqual([]);
    expect(m.renamed).toEqual([]);
  });

  it("without a session or key: 401", async () => {
    m.person = null;
    expect((await GET(req("/api/chats?project=p1"))).status).toBe(401);
  });
});
