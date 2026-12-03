// lib/len-bench/agent-model.ts — LEN VS OPUS, ARM B (plans/len-vs-opus): the runner's side of
// `--modelo-agente=<model>`. The server is what swaps the model (`OPENLEN_BENCH_AGENT_MODEL`, read by
// `benchAgentProvider` in lib/ai/providers.ts); the runner cannot set it, so it checks AFTER each run that the
// recordings say the requested model served every turn, and stops the suite otherwise: a column measured on
// DeepSeek under Opus's name is worse than no column.

import { BENCH_AGENT_MODELS } from "@/lib/ai/providers";

/** What one case run of the Opus arm may cost before a pilot has measured it, pessimistic. The plan's estimate is
 *  $0.8–2 per case run (Opus 5.5 at $4/$20 per million, cached reads at $0.20, writes at $5). */
export const OPUS_USD_PER_CASE_RUN = 2;
/** The Opus arm's first pass (plans/len-vs-opus, the pilot): ≤ 5 cases × 1 run until `--estimado-desde`. */
export const OPUS_PILOT_MAX = Object.freeze({ cases: 5, runs: 1 });

/** The model `--modelo-agente` names, or undefined without the flag. Throws on a model the bench cannot serve. */
export function parseAgentModel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const model = raw.trim();
  if (!BENCH_AGENT_MODELS.includes(model)) {
    throw new Error(`--modelo-agente=${raw}: only ${BENCH_AGENT_MODELS.join(", ")}`);
  }
  return model;
}

/** Why a run does not count as the requested model's, or null. `served` is the distinct `meta.modelId` of the
 *  run's recordings (`modelosDelAgente`); absent or empty means nothing was recorded, which proves nothing. */
export function agentModelProblem(requested: string, served: readonly string[] | undefined): string | null {
  if (!served || served.length === 0) {
    return `--modelo-agente=${requested}: the run left no recording, so nothing says who served it (is OPENLEN_AGENT_RECORD_DIR set on the bench server?)`;
  }
  if (served.some((m) => m !== requested)) {
    return `--modelo-agente=${requested}: the run was served by ${served.join(", ")} — start the bench server with OPENLEN_BENCH_AGENT_MODEL=${requested}`;
  }
  return null;
}
