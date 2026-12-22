import { expect, it, vi } from "vitest";

import { createDeviceLauncher } from "./launcher";
import { localAgentTypes, taskText } from "./types";

const TEAM = { deviceId: "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60", agents: ["gemini"] as const, askRowId: "row1" };
const LAUNCH = { team: TEAM, conversationId: "c1", effort: null, locale: "es", timeZone: "" };

function setup(o: { foreign?: () => Promise<boolean>; already?: number } = {}) {
  const rows: Record<string, unknown>[] = Array.from({ length: o.already ?? 0 }, () => ({ running: false }));
  let n = 0;
  const launcher = createDeviceLauncher(
    { projectId: "p1", chatRowId: "row1", turnId: "t1", personId: "u1", launch: LAUNCH, foreign: o.foreign ?? (async () => false) },
    {
      newId: () => `r${++n}`,
      store: {
        createDeviceRun: async (r) => void rows.push({ ...r, running: true }),
        countForAsk: async () => rows.length,
        hasRunningDeviceRun: async () => rows.some((r) => r.running),
      },
    },
  );
  return { rows, launch: (planMode = false) => launcher.launch({ preset: "gemini", description: "Read", prompt: "Read them", planMode }) };
}

it("saves the task for that computer, as Len wrote it", async () => {
  const { rows, launch } = setup();
  expect(await launch()).toEqual({ ok: true, id: "r1" });
  expect(rows[0]).toMatchObject({ id: "r1", projectId: "p1", chatRowId: "row1", personId: "u1", preset: "gemini", prompt: "Read them", deviceId: TEAM.deviceId, needsOk: false, launch: LAUNCH });
});

it("refuses in plan mode", async () => {
  const { rows, launch } = setup();
  expect(await launch(true)).toMatchObject({ ok: false, code: "local_agents_in_plan_mode" });
  expect(rows).toEqual([]);
});

it("one at a time, also when two are asked for at once", async () => {
  const { rows, launch } = setup();
  const [a, b] = await Promise.all([launch(), launch()]);
  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ ok: false, code: "local_agent_busy" });
  expect(rows).toHaveLength(1);
});

it("refuses the ninth of the same message", async () => {
  expect(await setup({ already: 7 }).launch()).toMatchObject({ ok: true });
  expect(await setup({ already: 8 }).launch()).toMatchObject({ ok: false, code: "local_team_limit" });
});

it("strangers' words, or not knowing, leave it waiting for the person's yes", async () => {
  const known = setup({ foreign: async () => true });
  const unknown = setup({ foreign: vi.fn().mockRejectedValue(new Error("down")) });
  await known.launch();
  await unknown.launch();
  expect(known.rows[0]).toMatchObject({ needsOk: true });
  expect(unknown.rows[0]).toMatchObject({ needsOk: true });
});

it("the agent reads Len's task first, then who asks and what it may not do", () => {
  expect(localAgentTypes(null)).toEqual([]);
  expect(localAgentTypes(TEAM).map((a) => a.name)).toEqual(["gemini"]);
  expect(taskText("Read them")).toMatch(/^Read them\n[\s\S]*comes from Len[\s\S]*Don't publish/);
});
