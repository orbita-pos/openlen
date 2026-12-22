// LEN'S TEAM ON THE PERSON'S COMPUTER (spec local 2026-12-22-equipo-de-len-desktop-design): the switch, and what a turn
// knows of the team. Off unless OPENLEN_LOCAL_TEAM=1, or for the people in OPENLEN_LOCAL_TEAM_ONLY_USERS;
// OPENLEN_LOCAL_TEAM=0 turns it off for them too.
//
// Pure.

export const LOCAL_AGENTS = ["gemini"] as const;
export type LocalAgent = (typeof LOCAL_AGENTS)[number];

export interface TurnTeam {
  /** The computer whose window sent the message: only it takes the work. */
  readonly deviceId: string;
  readonly agents: readonly LocalAgent[];
  /** The chat row of the person's message: what Len starts because of it is counted together. */
  readonly askRowId: string;
}

type Env = Readonly<Record<string, string | undefined>>;

export function localTeamEnabled(userId: string, env: Env): boolean {
  if (env.OPENLEN_LOCAL_TEAM === "0") return false;
  if (env.OPENLEN_LOCAL_TEAM === "1") return true;
  return (env.OPENLEN_LOCAL_TEAM_ONLY_USERS ?? "").split(",").some((id) => id.trim() !== "" && id.trim() === userId);
}

/** Whether anybody has it: without anybody there is nothing to watch. */
export function localTeamPossible(env: Env): boolean {
  return env.OPENLEN_LOCAL_TEAM !== "0" && (env.OPENLEN_LOCAL_TEAM === "1" || (env.OPENLEN_LOCAL_TEAM_ONLY_USERS ?? "").trim() !== "");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDeviceId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const isLocalAgent = (name: string): name is LocalAgent => (LOCAL_AGENTS as readonly string[]).includes(name);

/** The body's `team`, or null when it isn't one. Agents this server doesn't know are left out. */
export function teamFrom(body: unknown, askRowId: string): TurnTeam | null {
  if (!body || typeof body !== "object") return null;
  const { deviceId, agents } = body as { deviceId?: unknown; agents?: unknown };
  if (!isDeviceId(deviceId) || !Array.isArray(agents)) return null;
  const known = LOCAL_AGENTS.filter((a) => agents.includes(a));
  return known.length > 0 ? { deviceId, agents: known, askRowId } : null;
}
