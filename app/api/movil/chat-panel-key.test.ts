// @vitest-environment node
//
// THE ROUTES THE SHARED CHAT PANEL ASKS FOR TAKE THE APP'S KEY (Len Desktop mounts that panel with the phone's key): the
// person is the key's, never the cookie's, and what they may touch is still decided by the project's own access check.
import { beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "key-of-u2-aaaaaaaaaaaaaaaaaaaaaa";
const m = vi.hoisted(() => ({
  auth: vi.fn(async () => ({ user: { id: "u1" } })),
  usuarioDeLaLlave: vi.fn(async (k: string): Promise<string | null> => (k === "key-of-u2-aaaaaaaaaaaaaaaaaaaaaa" ? "u2" : null)),
  exigirAcceso: vi.fn(async (_id: string, _userId: string, _need: string) => new Response("{}", { status: 404 })),
  isProjectOwner: vi.fn(async (_id: string, _userId: string) => false),
  savedEffort: vi.fn(async (_userId: string) => "low"),
}));

vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/movil/llaves", () => ({ usuarioDeLaLlave: m.usuarioDeLaLlave }));
vi.mock("@/lib/projects/acceso", async (original) => ({ ...(await original<object>()), exigirAcceso: m.exigirAcceso }));
vi.mock("@/lib/projects/chat", async (original) => ({ ...(await original<object>()), isProjectOwner: m.isProjectOwner }));
vi.mock("@/lib/agent/esfuerzo-guardado", async (original) => ({ ...(await original<object>()), getEsfuerzoGuardado: m.savedEffort }));
vi.mock("@/lib/limits", async (original) => ({ ...(await original<object>()), getUserPlan: async () => "free" }));

const chat = await import("../projects/[id]/chat/route");
const feedback = await import("../projects/[id]/chat/feedback/route");
const skills = await import("../projects/[id]/skills/route");
const mentions = await import("../projects/[id]/mention-index/route");
const effort = await import("../agent/esfuerzo/route");

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const ofTheProject: readonly [string, string, Handler, "access" | "owner"][] = [
  ["chat?before=t9", "GET", chat.GET, "access"],
  ["chat", "POST", chat.POST, "access"],
  ["chat", "PATCH", chat.PATCH, "access"],
  ["skills", "GET", skills.GET, "access"],
  ["mention-index", "GET", mentions.GET, "access"],
  ["chat/feedback", "GET", feedback.GET, "owner"],
  ["chat/feedback", "POST", feedback.POST, "owner"],
  ["chat/feedback", "DELETE", feedback.DELETE, "owner"],
];
const ask = (path: string, method: string, key: string) =>
  new Request(`http://x/api/${path}`, { method, headers: { authorization: `Bearer ${key}` }, ...(method === "GET" ? {} : { body: "{}" }) });
const ctx = () => ({ params: Promise.resolve({ id: "p1" }) });

beforeEach(() => vi.clearAllMocks());

describe("the shared chat panel's routes with the app's key", () => {
  it.each(ofTheProject)("🔴 %s %s: access is asked for the key's person, not the cookie's", async (path, method, handler, gate) => {
    const res = await handler(ask(`projects/p1/${path}`, method, KEY), ctx());
    expect(res.status).toBe(404);
    const asked = gate === "access" ? m.exigirAcceso : m.isProjectOwner;
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0]!.slice(0, 2)).toEqual(["p1", "u2"]);
    expect(m.auth).not.toHaveBeenCalled();
  });

  it.each(ofTheProject)("🔴 %s %s: a bad key is 401 even with a web session", async (path, method, handler) => {
    expect((await handler(ask(`projects/p1/${path}`, method, "bad-key-cccccccccccccccccccccccc"), ctx())).status).toBe(401);
    expect(m.exigirAcceso).not.toHaveBeenCalled();
    expect(m.isProjectOwner).not.toHaveBeenCalled();
  });

  it("🔴 the effort read is the key's person's, and a bad key reads and writes nothing", async () => {
    expect((await effort.GET(ask("agent/esfuerzo", "GET", KEY))).status).toBe(200);
    expect(m.savedEffort).toHaveBeenCalledWith("u2");
    m.savedEffort.mockClear();
    for (const [method, handler] of [["GET", effort.GET], ["PUT", effort.PUT]] as const)
      expect((await handler(ask("agent/esfuerzo", method, "bad-key-cccccccccccccccccccccccc"))).status).toBe(401);
    expect(m.savedEffort).not.toHaveBeenCalled();
  });
});
