// lib/agent/len-mini.ts — LEN MINI (`mode: "mini"`): a cheaper Len, chosen turn by turn.
//
// What it is: the same Len — same system prompt, manual and tools — told to think at a LOW reasoning effort
// (`MINI_EFFORT`), so a small change costs a fraction of a normal turn. It is a third value of `AgentMode`
// beside `len` and `dynamis` (Len Odyssey, `./dynamis.ts`); the mode is sanitized on the server by `modeOfTurn`,
// never trusted from the body.
//
// This file is the FIRST PIECE of the Len mini spec: only the mode and who gets it. Nothing consumes `mini`
// yet — pricing, the composer picker and the effort wiring come in the next pieces.
//
// 🔴 IT IS BORN OFF. Unlike Odyssey it is NOT tied to a plan (it is the cheap one: it must not look like a
// paid feature) and NOT tied to the terminal; it is tied to the deployment alone:
//
//   - `OPENLEN_LEN_MINI=1`            → every account has it.
//   - `OPENLEN_LEN_MINI_ONLY_USERS`   → comma list of user ids that have it while the switch is off
//                                       (same shape as `OPENLEN_ODYSSEY_ONLY_USERS`: trimmed, exact match).
//   - `OPENLEN_LEN_MINI=0`            → kill switch, as every `OPENLEN_X=0` in this repo: off for everyone,
//                                       the list included.
//   - anything else / unset           → off.
//
// This module imports nothing from `./dynamis` on purpose: `dynamis.ts` imports it, and a cycle there
// would make `AGENT_MODES` order-dependent.

/** The reasoning effort a Len mini turn runs at. Used by the next pieces; the word, not a budget. */
export const MINI_EFFORT = "low" as const;

function listedForMini(
  userId: string | null | undefined,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (typeof userId !== "string" || userId.length === 0) return false;
  return (env.OPENLEN_LEN_MINI_ONLY_USERS ?? "")
    .split(",")
    .map((u) => u.trim())
    .some((u) => u.length > 0 && u === userId);
}

/** Does this account have Len mini on this deployment? Off unless `OPENLEN_LEN_MINI=1` or the id is listed. */
export function miniAvailable(
  access: { readonly userId?: string | null },
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const switchedOn = env.OPENLEN_LEN_MINI?.trim();
  if (switchedOn === "0") return false;
  if (switchedOn === "1") return true;
  return listedForMini(access.userId, env);
}
