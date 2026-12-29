// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: vi.fn<() => Promise<string | null>>(), credits: vi.fn() }));
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: mocks.userId }));
vi.mock("@/lib/credits", () => ({ getCreditState: mocks.credits }));

import { DESKTOP_CONTRACT } from "@/lib/movil/desktop-contract";
import { GET } from "./route";

const ask = () => GET(new Request("https://openlen.com/api/movil/account", { headers: { authorization: "Bearer key" } }));

beforeEach(() => {
  vi.unstubAllEnvs();
  mocks.userId.mockResolvedValue("u1");
  mocks.credits.mockResolvedValue({ plan: "free", balance: 1250, allotment: 5000, refillsAt: null });
});

it("says what is left and what a project can be born as", async () => {
  const res = await ask();
  expect(mocks.credits).toHaveBeenCalledWith("u1");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ balance: 1250, paid: false, kinds: { unified: true, game: true, tool: true }, desktop: DESKTOP_CONTRACT });
});

it("doesn't offer what is turned off", async () => {
  mocks.credits.mockResolvedValue({ plan: "pro", balance: 0, allotment: 0, refillsAt: null });
  for (const name of ["OPENLEN_GAMES", "OPENLEN_TOOLS", "OPENLEN_UNIFIED_PROJECT"]) vi.stubEnv(name, "0");
  expect(await (await ask()).json()).toEqual({ balance: 0, paid: true, kinds: { unified: false, game: false, tool: false }, desktop: DESKTOP_CONTRACT });
});

it("without an account, nothing", async () => {
  mocks.userId.mockResolvedValue(null);
  mocks.credits.mockClear();
  expect((await ask()).status).toBe(401);
  expect(mocks.credits).not.toHaveBeenCalled();
});
