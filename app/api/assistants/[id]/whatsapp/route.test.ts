// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), byId: vi.fn(), view: vi.fn(), start: vi.fn(), finish: vi.fn(), disconnect: vi.fn(), replies: vi.fn(), back: vi.fn() }));
vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/assistants/store", () => ({ assistantById: m.byId }));
vi.mock("@/lib/whatsapp/connect", () => ({ whatsappView: m.view, startConnecting: m.start, finishConnecting: m.finish, disconnectWhatsapp: m.disconnect }));
vi.mock("@/lib/whatsapp/owner", () => ({ ownerReplies: m.replies, giveBack: m.back }));

import * as chat from "../visits/[visit]/whatsapp/route";
import { DELETE, GET, PATCH, POST } from "./route";

const params = { params: Promise.resolve({ id: "a1", visit: "v1" }) };
const req = (body: unknown = {}) => new Request("https://openlen.test/x", { method: "POST", body: JSON.stringify(body) });
const everything = async () => [await GET(req(), params), await POST(req(), params), await PATCH(req(), params), await DELETE(req(), params), await chat.POST(req({ text: "x" }), params), await chat.DELETE(req(), params)];
const refused = async (status: number) => expect((await everything()).map((r) => r.status)).toEqual(Array(6).fill(status));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("KAPSO_API_KEY", "k");
  vi.stubEnv("OPENLEN_WHATSAPP_ONLY_USERS", "u0, u1");
  m.auth.mockResolvedValue({ user: { id: "u1" } });
  m.byId.mockResolvedValue({ id: "a1", personId: "u1" });
});

describe("/api/assistants/[id]/whatsapp and its chats", () => {
  it("nobody but her person, and only where WhatsApp is on", async () => {
    m.auth.mockResolvedValue(null);
    await refused(401);
    m.auth.mockResolvedValue({ user: { id: "u0" } });
    await refused(404);
    m.auth.mockResolvedValue({ user: { id: "u2" } });
    m.byId.mockResolvedValue({ id: "a1", personId: "u2" });
    await refused(404);
    m.auth.mockResolvedValue({ user: { id: "u1" } });
    m.byId.mockResolvedValue({ id: "a1", personId: "u1" });
    vi.stubEnv("OPENLEN_WHATSAPP", "0");
    await refused(404);
    vi.stubEnv("OPENLEN_WHATSAPP", "1");
    vi.stubEnv("KAPSO_API_KEY", "");
    await refused(404);
    expect([m.view, m.start, m.finish, m.disconnect, m.replies, m.back].every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("says where to go, or why not", async () => {
    m.start.mockResolvedValueOnce({ url: "https://setup.kapso.ai/s/1" });
    expect(await (await POST(req({ locale: "es" }), params)).json()).toEqual({ url: "https://setup.kapso.ai/s/1" });
    expect(m.start).toHaveBeenCalledWith({ id: "a1", personId: "u1" }, "es");
    for (const [error, status] of [["plan_required", 402], ["not_published", 409], ["whatsapp_down", 502]] as const) {
      m.start.mockResolvedValueOnce({ error });
      expect((await POST(req(), params)).status).toBe(status);
    }
    m.finish.mockResolvedValueOnce({ view: { number: "+1" } });
    expect(await (await PATCH(req(), params)).json()).toEqual({ whatsapp: { number: "+1" } });
  });

  it("writes to a customer and gives the chat back", async () => {
    m.replies.mockResolvedValueOnce("sent").mockResolvedValueOnce("closed");
    expect((await chat.POST(req({ text: "hola" }), params)).status).toBe(200);
    expect(m.replies).toHaveBeenCalledWith("a1", "v1", "hola");
    expect((await chat.POST(req({ text: "hola" }), params)).status).toBe(409);
    m.back.mockResolvedValueOnce(true);
    expect((await chat.DELETE(req(), params)).status).toBe(200);
  });
});
