// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  person: "u1" as string | null,
  may: new Set(["ver", "editar"]),
  press: vi.fn(async () => ({ ok: true, proposal: { id: "p1", state: "opened" } }) as object),
}));
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: async () => m.person }));
vi.mock("@/lib/agent-chats/access", () => ({ chatForRequest: async (_p: string, id: string, permiso = "ver") => (id === "a" && m.may.has(permiso) ? { id: "a" } : null) }));
vi.mock("@/lib/agent-chats/children/proposals", () => ({
  proposalsOfChat: async () => [{ id: "p1" }],
  proposalOf: async (id: string, person: string) => (id === "p1" && person === "u1" ? { id, chatId: "a" } : null),
  pressProposal: m.press,
}));

const { GET } = await import("./route");
const { POST } = await import("./[id]/route");
const press = (id: string, body: unknown) => POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  m.person = "u1";
  m.may = new Set(["ver", "editar"]);
  m.press.mockClear();
  vi.unstubAllEnvs();
});

describe("/api/chat-proposals", () => {
  it("lists the caller's cards of a chat of theirs", async () => {
    expect(await (await GET(new Request("http://localhost/api/chat-proposals?chat=a"))).json()).toEqual({ proposals: [{ id: "p1" }] });
    expect((await GET(new Request("http://localhost/api/chat-proposals?chat=b"))).status).toBe(404);
    m.person = null;
    expect((await GET(new Request("http://localhost/api/chat-proposals?chat=a"))).status).toBe(401);
  });

  it("🔴 whoever only looks, or isn't who it was shown to, can't press it", async () => {
    m.may = new Set(["ver"]);
    expect((await press("p1", { verb: "open" })).status).toBe(404);
    m.may.add("editar");
    m.person = "u2";
    expect((await press("p1", { verb: "open" })).status).toBe(404);
    expect(m.press).not.toHaveBeenCalled();
  });

  it("a press answers with the card, or says why not", async () => {
    expect((await press("p1", { verb: "burn" })).status).toBe(400);
    const ok = await press("p1", { verb: "open", locale: "es" });
    expect([ok.status, await ok.json()]).toEqual([200, { proposal: { id: "p1", state: "opened" } }]);
    expect(m.press).toHaveBeenCalledWith("p1", "u1", "open", "es");
    m.press.mockResolvedValueOnce({ ok: false, error: "too_many_working", proposal: { id: "p1", state: "proposed" } });
    const full = await press("p1", { verb: "open" });
    expect([full.status, await full.json()]).toEqual([409, { error: "too_many_working", proposal: { id: "p1", state: "proposed" } }]);
  });

  it("turned off, there are none", async () => {
    vi.stubEnv("OPENLEN_CHILD_CHATS", "0");
    expect(await (await GET(new Request("http://localhost/api/chat-proposals?chat=a"))).json()).toEqual({ proposals: [] });
    expect((await press("p1", { verb: "open" })).status).toBe(404);
  });
});
