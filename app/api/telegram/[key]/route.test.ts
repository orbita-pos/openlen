// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ bot: vi.fn(), byId: vi.fn(), matches: vi.fn(), receive: vi.fn(async () => {}) }));
vi.mock("@/lib/assistants/store", () => ({ assistantById: m.byId }));
vi.mock("@/lib/telegram/store", () => ({ botByHook: m.bot }));
vi.mock("@/lib/telegram/connect", () => ({ hookSecretMatches: m.matches }));
vi.mock("@/lib/telegram/run", () => ({ receiveUpdate: m.receive }));

import { POST } from "./route";

const call = (body: string) => POST(new Request("https://openlen.test/api/telegram/k", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "s" }, body }), { params: Promise.resolve({ key: "k" }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("OPENLEN_TELEGRAM_ONLY_USERS", "u1");
  m.byId.mockResolvedValue({ id: "a1", personId: "u1" });
  m.bot.mockResolvedValue({ assistantId: "a1" });
  m.matches.mockReturnValue(true);
});

describe("POST /api/telegram/[key]", () => {
  it("hands the update over", async () => {
    expect((await call('{"update_id":1}')).status).toBe(200);
    expect(m.receive).toHaveBeenCalledWith({ assistantId: "a1" }, { update_id: 1 });
  });

  it("without the secret it reads nothing", async () => {
    m.matches.mockReturnValue(false);
    expect((await call('{"update_id":1}')).status).toBe(401);
    expect(m.receive).not.toHaveBeenCalled();
  });

  it("an unknown bot, a broken body or Telegram off: 200 and nothing", async () => {
    m.bot.mockResolvedValueOnce(null);
    expect((await call("{}")).status).toBe(200);
    expect((await call("{")).status).toBe(200);
    vi.stubEnv("OPENLEN_TELEGRAM", "0");
    expect((await call("{}")).status).toBe(200);
    vi.stubEnv("OPENLEN_TELEGRAM", "");
    m.byId.mockResolvedValueOnce({ id: "a1", personId: "u2" });
    expect((await call("{}")).status).toBe(200);
    m.byId.mockResolvedValueOnce(null);
    expect((await call("{}")).status).toBe(200);
    expect(m.receive).not.toHaveBeenCalled();
  });
});
