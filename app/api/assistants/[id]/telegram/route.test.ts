// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), byId: vi.fn(), view: vi.fn(), connect: vi.fn(), pair: vi.fn(), disconnect: vi.fn() }));
vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/assistants/store", () => ({ assistantById: m.byId }));
vi.mock("@/lib/telegram/connect", () => ({ telegramView: m.view, connectBot: m.connect, pairPerson: m.pair, disconnectBot: m.disconnect }));

import { DELETE, GET, PATCH, POST } from "./route";

const params = { params: Promise.resolve({ id: "a1" }) };
const req = (body?: unknown) => new Request("https://openlen.test/x", { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("OPENLEN_TELEGRAM_ONLY_USERS", "u0, u1");
  m.auth.mockResolvedValue({ user: { id: "u1" } });
  m.byId.mockResolvedValue({ id: "a1", personId: "u1" });
});

describe("/api/assistants/[id]/telegram", () => {
  it("only her person, and only while Telegram is on", async () => {
    for (const [setup, status] of [
      [() => m.auth.mockResolvedValue(null), 401],
      [() => m.auth.mockResolvedValue({ user: { id: "u2" } }), 404],
      [() => (m.auth.mockResolvedValue({ user: { id: "u1" } }), vi.stubEnv("OPENLEN_TELEGRAM", "0")), 404],
    ] as const) {
      setup();
      for (const res of [await GET(req(), params), await POST(req({ token: "t" }), params), await PATCH(req({ code: "c" }), params), await DELETE(req(), params)]) expect(res.status).toBe(status);
    }
    expect([m.view, m.connect, m.pair, m.disconnect].every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("connects, pairs and says what went wrong", async () => {
    m.connect.mockResolvedValueOnce({ ok: true, view: { username: "b", person: null } });
    expect(await (await POST(req({ token: "t", locale: "es" }), params)).json()).toEqual({ telegram: { username: "b", person: null } });
    expect(m.connect).toHaveBeenCalledWith("a1", "t", "es");
    m.connect.mockResolvedValueOnce({ ok: false, error: "bot_taken" });
    expect((await POST(req({ token: "t" }), params)).status).toBe(409);
    m.pair.mockResolvedValueOnce(null);
    expect((await PATCH(req({ code: "c" }), params)).status).toBe(400);
  });
});
