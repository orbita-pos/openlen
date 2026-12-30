// lib/agent/len-mini.ts — LEN MINI (`mode: "mini"`): a cheaper Len, chosen turn by turn.
//
// What it is: the same Len — same system prompt, manual and tools — told to think at a LOW reasoning effort
// (`MINI_EFFORT`), so a small change costs a fraction of a normal turn. It is a third value of `AgentMode`
// beside `len` and `dynamis` (Len Odyssey, `./dynamis.ts`); the mode is sanitized on the server by `modeOfTurn`,
// never trusted from the body.
//
// Who consumes `mini` (spec local 2026-12-18-len-mini):
//   - the brain (`brain.ts`) thinks at `MINI_EFFORT`, so the turn's subagents and its idle summary, whose brains
//     get the mode, do too;
//   - the route (`app/api/agent/route.ts`) compacts the turn and its subagents by `MINI_COMPACTION_POLICY`;
//   - the turn (`app/api/agent/route.ts`), its subagents (`subagents/run.ts`) and its idle summary
//     (`idle-summary-job.ts`) are charged what OpenLen paid (`creditsForTurnMode`, `lib/credits.ts`, priced by
//     `servedByOf`), and the ledger keeps what they were worth at the list rate (`listCenticredits`);
//   - a single subagent of a Len or Odyssey turn can run in it (`model: "len-spark"`, `subagents/spark.ts`), with all of
//     the above for that child alone;
//   - its step rows (`telemetry/step-recorder.ts`) and its recordings (`grabacion.ts`) say `mini`.
//   - the person's own assistants always run in it, with their owner and with visitors (`app/api/agent/route.ts`,
//     `lib/assistants/visitor/turn.ts`, `lib/assistants/requests/grouper.ts`).
// Len and Odyssey go on exactly as before: same compaction, same charge.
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
// would make `AGENT_MODES` order-dependent. (`./compaction/policy` imports nothing; the rest is types.)

import type { CostProvider } from "@/lib/ai/cost-rates";
import type { ServedBy } from "@/lib/credits";
import { claudeCodeCompaction, MINI_WINDOW_TOKENS, type CompactionPolicy } from "./compaction/policy";

/** The reasoning effort a Len mini turn runs at — the word, not a budget. `createAgentBrain` puts it in place of
 *  the turn's pin (`brain.ts`), so a mini turn's subagents and idle summary, whose brains get the mode, run at it too. */
export const MINI_EFFORT = "low" as const;

/** P1 (spec local 2026-12-19-len-mini-fase-2-hallazgos, §4.1): what a Len mini turn reads in its context, the way
 *  Claude Code adds guidance to Haiku at low effort instead of trimming its prompt. Thinking less must not end a job
 *  early, and in a cheap turn a web search, a subagent or a box opened for `bash` can cost more than the model.
 *  21/12 (lever A2, spec local 2026-12-21-len-mini-mas-barato-hallazgos): it named Grep and Glob, which a turn with the
 *  terminal does not have, and nothing stopped mini checking a page with its own server and Playwright in the box.
 *  🔴 It rides the turn's CONTEXT block (`buildAgentMessages`, beside Odyssey's posture), never the system prompt or
 *  the tools: those are the cached prefix, and switching between Len and Len mini in one chat must keep it. */
// The person sees this mode as «Len Spark» (messages/*/panelsChat.json, composer.modeMini, 20/12); inside it stays `mini`.
export const MINI_TURN_GUIDANCE =
  "LEN SPARK: this turn runs at low reasoning effort to save the user credits. Thinking briefly does not make the job smaller: " +
  "do everything that was asked, then check it yourself before you say it is done — look at it with view_page and use_page, " +
  "not with a server or a browser script of your own in the terminal unless the person asked for tests — and when you removed " +
  "or changed something, make sure it is gone everywhere it appeared. Change a file that exists with Edit or MultiEdit instead " +
  "of writing it whole again. Keep your notes to the user short. Launch a subagent only for work that does not fit in a few " +
  "direct steps, and search the web only for current facts from outside the project.\n\n";

/** The same for the person's own assistant, which always runs in this mode: it isn't «Len Spark», builds nothing and has
 *  no subagents. */
export const ASSISTANT_SPARK_GUIDANCE =
  "This turn runs at low reasoning effort to save your owner credits. Thinking briefly does not make the job smaller: do " +
  "everything that was asked and check it before you say it is done. Keep your notes to the person short, and search the web " +
  "only for current facts you can't find in the projects you serve.\n\n";

// The output its compaction is worked out for: 32,768, the spec's fixed figure for a 200k window (Claude Code's). It
// is not what Len's loop asks for: that is 65,536 (`LOOP_MAX_OUTPUT_TOKENS` in `brain.ts`; the route's
// `MAX_LOOP_OUTPUT_TOKENS` is the same number), and it stays the loop's real cap. With it the threshold would be
// the same 167,000 (`min(output, 20,000)` is 20,000 either way) and only the kept tail would change: 21,514
// instead of 26,757.
const MINI_COMPACTION_OUTPUT_TOKENS = 32_768;

/** When a Len mini turn compacts: Claude Code's threshold for a 200k window (`claudeCodeCompaction`) — at
 *  167,000 tokens, keeping a literal tail of 26,757. Len and Odyssey keep the route's policy over the model's
 *  real 1M window. The turn and its subagents both use it. */
export const MINI_COMPACTION_POLICY: CompactionPolicy = claudeCodeCompaction({
  windowTokens: MINI_WINDOW_TOKENS,
  maxOutputTokens: MINI_COMPACTION_OUTPUT_TOKENS,
});

/** Who served a turn, for its price at cost (`creditsForTurnMode`): each provider that ran, with its model; when
 *  the brain recorded none, its last provider with its model. */
export function servedByOf(brain: {
  providersUsed(): readonly { readonly provider: CostProvider; readonly model: string }[];
  lastProvider(): CostProvider;
  readonly modelId: string;
}): ServedBy[] {
  const ran = brain.providersUsed().map((u) => ({ provider: u.provider, model: u.model }));
  return ran.length > 0 ? ran : [{ provider: brain.lastProvider(), model: brain.modelId }];
}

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
