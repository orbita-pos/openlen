// What `subagent` does with an agent on the person's computer: it checks and saves the task. That computer's window
// takes it from there (app/api/agent/device-runs), and no model of this server runs.
import type { NewSubagentRun } from "@/lib/agent/subagents/store";
import type { LaunchRefusal } from "@/lib/agent/subagents/tool";

import type { LocalAgent } from "./enabled";
import type { DeviceLaunch } from "./store";

/** For each message of the person's, whatever Len does with the results. */
export const TASKS_PER_MESSAGE = 8;

export type DeviceLaunchResult = { ok: true; id: string } | { ok: false; code: LaunchRefusal; message: string };

export interface DeviceLauncher {
  launch(o: { preset: LocalAgent; description: string; prompt: string; planMode: boolean }): Promise<DeviceLaunchResult>;
}

interface LauncherIO {
  readonly store: {
    createDeviceRun(r: NewSubagentRun & { deviceId: string; needsOk: boolean; launch: DeviceLaunch }): Promise<void>;
    countForAsk(projectId: string, askRowId: string): Promise<number>;
    hasRunningDeviceRun(deviceId: string): Promise<boolean>;
  };
  newId(): string;
}

export function createDeviceLauncher(
  ctx: {
    readonly projectId: string;
    readonly chatRowId: string;
    readonly turnId: string;
    readonly personId: string;
    readonly launch: DeviceLaunch;
    /** Whether the conversation holds strangers' words. */
    readonly foreign: () => Promise<boolean>;
  },
  io: LauncherIO,
): DeviceLauncher {
  const { team } = ctx.launch;
  /** One launch after another: two of the same step can't both find the computer free. */
  let last: Promise<unknown> = Promise.resolve();

  async function launch(o: Parameters<DeviceLauncher["launch"]>[0]): Promise<DeviceLaunchResult> {
    if (o.planMode) return { ok: false, code: "local_agents_in_plan_mode", message: "The agents on the person's computer can't be started in plan mode." };
    if ((await io.store.countForAsk(ctx.projectId, team.askRowId)) >= TASKS_PER_MESSAGE) {
      return { ok: false, code: "local_team_limit", message: `The agents on the person's computer take at most ${TASKS_PER_MESSAGE} tasks for each message of the person's. Tell them what you have.` };
    }
    if (await io.store.hasRunningDeviceRun(team.deviceId)) {
      return { ok: false, code: "local_agent_busy", message: "The person's computer is already working on a task; wait for it to finish." };
    }
    const needsOk = await ctx.foreign().catch(() => true);
    const id = io.newId();
    await io.store.createDeviceRun({
      id,
      projectId: ctx.projectId,
      chatRowId: ctx.chatRowId,
      turnId: ctx.turnId,
      personId: ctx.personId,
      preset: o.preset,
      description: o.description,
      prompt: o.prompt,
      forked: false,
      planMode: false,
      deviceId: team.deviceId,
      needsOk,
      launch: ctx.launch,
    });
    return { ok: true, id };
  }

  return {
    launch(o) {
      const mine = last.then(() => launch(o));
      last = mine.catch(() => undefined);
      return mine;
    },
  };
}
