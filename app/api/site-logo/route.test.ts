// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/rate-limit", () => ({
  RATE_LIMITS: { siteLogo: { limit: 1, windowMs: 1 } },
  consumeToken: vi.fn(() => ({ allowed: true })),
  rateLimitedResponse: () => new Response(null, { status: 429 }),
}));
vi.mock("@/lib/site-logo/logos", () => ({ siteLogos: { known: vi.fn(), get: vi.fn() } }));

import { auth } from "@/auth";
import { consumeToken } from "@/lib/rate-limit";
import { siteLogos } from "@/lib/site-logo/logos";

import { GET } from "./route";

const ask = (q: string) => GET(new Request(`https://openlen.com/api/site-logo${q}`));
const logo = { type: "image/png" as const, bytes: Buffer.from("png") };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(siteLogos.known).mockReturnValue(undefined);
  vi.mocked(siteLogos.get).mockResolvedValue(logo);
});

describe("GET /api/site-logo", () => {
  it("401 without a session, and nothing is fetched", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect((await ask("?host=a.com")).status).toBe(401);
    expect(siteLogos.get).not.toHaveBeenCalled();
  });

  it("400 for what isn't a public host", async () => {
    for (const q of ["", "?host=", "?host=127.0.0.1", "?host=localhost", "?host=a.com:8080", "?host=a.com/x"]) expect((await ask(q)).status).toBe(400);
    expect(siteLogos.get).not.toHaveBeenCalled();
  });

  it("the image, sealed and cached for a week", async () => {
    const res = await ask("?host=A.com");
    expect(siteLogos.get).toHaveBeenCalledWith("a.com");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("png");
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/png",
      "cache-control": "private, max-age=604800",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    });
  });

  it("404 for a day when the site has none; 503 uncached when busy", async () => {
    vi.mocked(siteLogos.get).mockResolvedValueOnce(null);
    const miss = await ask("?host=a.com");
    expect([miss.status, miss.headers.get("cache-control")]).toEqual([404, "private, max-age=86400"]);
    vi.mocked(siteLogos.get).mockResolvedValueOnce("busy");
    const busy = await ask("?host=a.com");
    expect([busy.status, busy.headers.get("cache-control")]).toEqual([503, "no-store"]);
  });

  it("only a new fetch spends the limit", async () => {
    vi.mocked(siteLogos.known).mockReturnValueOnce(Promise.resolve(logo));
    expect((await ask("?host=a.com")).status).toBe(200);
    expect(consumeToken).not.toHaveBeenCalled();
    vi.mocked(consumeToken).mockReturnValueOnce({ allowed: false } as never);
    expect((await ask("?host=b.com")).status).toBe(429);
    expect(siteLogos.get).not.toHaveBeenCalled();
  });
});
