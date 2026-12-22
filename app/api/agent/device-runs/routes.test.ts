import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), pendingFor: vi.fn(), claimRun: vi.fn(), beat: vi.fn(), finishRun: vi.fn(), allowRun: vi.fn(), runById: vi.fn(), deliver: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/agent/local-team/store", () => mocks);
vi.mock("@/lib/agent/subagents/store", () => ({ runById: mocks.runById }));
vi.mock("@/lib/agent/local-team/deliver", () => ({ deliver: mocks.deliver }));

import { GET } from "./route";
import { POST as allow } from "./[id]/allow/route";
import { POST as beat } from "./[id]/beat/route";
import { POST as claim } from "./[id]/claim/route";
import { POST as finish } from "./[id]/finish/route";

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";
const RUN = { id: "r1", personId: "u1", deviceId: DEVICE, prompt: "Read them" };
const END = { deviceId: DEVICE, status: "completed", text: "Warm.", diagnostic: null, steps: [{ status: "done", summary: "Read a.txt" }], files: ["a.txt"], refused: [], fetched: false };
type Post = (req: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>;
const post = async (route: Post, body: unknown) => {
  const res = await route(new Request("http://localhost/api/agent/device-runs/r1/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "r1" }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const list = async (device = DEVICE) => {
  const res = await GET(new Request(`http://localhost/api/agent/device-runs?device=${device}`));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENLEN_LOCAL_TEAM", "1");
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.runById.mockResolvedValue(RUN);
});
afterEach(() => vi.unstubAllEnvs());

it("nobody without a session, nor with it switched off", async () => {
  mocks.auth.mockResolvedValue(null);
  expect((await list()).status).toBe(401);
  for (const r of [claim, beat, finish, allow]) expect((await post(r, END)).status).toBe(401);
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  vi.stubEnv("OPENLEN_LOCAL_TEAM", "0");
  expect((await list()).status).toBe(404);
  for (const r of [claim, beat, finish, allow]) expect((await post(r, END)).status).toBe(404);
  for (const f of [mocks.pendingFor, mocks.claimRun, mocks.beat, mocks.finishRun, mocks.allowRun]) expect(f).not.toHaveBeenCalled();
});

it("lists this person's, for this computer", async () => {
  mocks.pendingFor.mockResolvedValue([{ id: "r1" }]);
  expect(await list()).toEqual({ status: 200, body: { runs: [{ id: "r1" }] } });
  expect(mocks.pendingFor).toHaveBeenCalledWith("u1", DEVICE);
  expect((await list("nope")).status).toBe(400);
});

it("taking one gives what its agent reads; a second time, 409", async () => {
  mocks.claimRun.mockResolvedValueOnce(true).mockResolvedValue(false);
  expect(await post(claim, { deviceId: DEVICE })).toMatchObject({ status: 200, body: { prompt: expect.stringMatching(/^Read them\n[\s\S]*comes from Len/) } });
  expect(mocks.claimRun).toHaveBeenCalledWith("r1", "u1", DEVICE, false);
  expect((await post(claim, { deviceId: DEVICE, again: true })).status).toBe(409);
  expect(mocks.claimRun).toHaveBeenLastCalledWith("r1", "u1", DEVICE, true);
});

it("a beat says whether to stop, and 410 when nobody waits", async () => {
  mocks.beat.mockResolvedValueOnce("ok").mockResolvedValueOnce("stop").mockResolvedValue("gone");
  const body = { deviceId: DEVICE, steps: END.steps };
  expect(await post(beat, body)).toEqual({ status: 200, body: { stop: false } });
  expect(mocks.beat).toHaveBeenCalledWith("r1", "u1", DEVICE, [{ tool: "device_step", status: "done", summary: "Read a.txt" }]);
  expect(await post(beat, body)).toEqual({ status: 200, body: { stop: true } });
  expect((await post(beat, body)).status).toBe(410);
});

it("ending twice is kept and told once; another's is not found", async () => {
  mocks.finishRun.mockResolvedValueOnce(RUN).mockResolvedValue(null);
  expect(await post(finish, END)).toEqual({ status: 200, body: { kept: true } });
  expect(mocks.finishRun.mock.calls[0]![3]).toMatchObject({ status: "completed", text: "Warm.", outcome: { files: ["a.txt"], refused: [], fetched: false } });
  expect(await post(finish, END)).toEqual({ status: 200, body: { kept: false } });
  expect(mocks.deliver).toHaveBeenCalledTimes(1);
  mocks.runById.mockResolvedValue({ ...RUN, personId: "u2" });
  expect((await post(finish, END)).status).toBe(404);
});

it("too much is refused and ends nothing", async () => {
  expect((await post(finish, { ...END, steps: Array(201).fill(END.steps[0]) })).status).toBe(413);
  expect((await post(finish, { ...END, files: Array(201).fill("a") })).status).toBe(413);
  expect((await post(finish, { ...END, text: "x".repeat(1_000_001) })).status).toBe(413);
  expect((await post(finish, { ...END, status: "running" })).status).toBe(400);
  expect(mocks.finishRun).not.toHaveBeenCalled();
});

it("the yes starts it once", async () => {
  mocks.allowRun.mockResolvedValueOnce(true).mockResolvedValue(false);
  expect((await post(allow, { deviceId: DEVICE })).status).toBe(200);
  expect((await post(allow, { deviceId: DEVICE })).status).toBe(409);
});
