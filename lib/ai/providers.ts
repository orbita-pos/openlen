/**
 * WHO SERVES LEN'S TURNS (spec local docs/superpowers/specs/2026-10-16-second-provider-design.md) — and, since
 * 2026-11-15, the reasoner's and the vision role's calls too.
 *
 * The same model (DeepSeek V4.1 Flash) from two providers: DeepInfra first,
 * Fireworks as the fallback. `OPENLEN_AGENT_PROVIDERS` (comma-separated, in
 * order) says which are on; without it, `deepinfra,fireworks` — the code ships
 * switched ON (Jesús, 2026-10-16). `fireworks` turns DeepInfra off without a
 * deploy. A provider without its key is skipped, so a box without
 * `DEEPINFRA_API_KEY` keeps running on Fireworks alone.
 *
 * ONE switch for every role, and its name is historical: it was born when only Len's turns had a second provider.
 * Turning DeepInfra off is a decision about the provider (it is down, it answers wrong), not about one surface.
 *
 * Both speak OpenAI's chat format; what differs lives in the dialect. The
 * per-provider model ids live in the policy table (`providers` of each role).
 */
import type { ModelRole } from "@/lib/ai/fireworks-contracts";
import { modelIdForRole, providersForRole, roleForOperation, type ModelOperation } from "@/lib/generation/model-policy";

/** `anthropic` serves only the Len-Bench Opus arm (`benchAgentProvider`): no role of the policy names it. */
export type ProviderId = "fireworks" | "deepinfra" | "anthropic";

export interface ProviderDialect {
  readonly id: ProviderId;
  readonly endpoint: string;
  readonly apiKeyEnv: "FIREWORKS_API_KEY" | "DEEPINFRA_API_KEY" | "ANTHROPIC_API_KEY";
  /** The request field that keeps a conversation on a warm prompt cache. */
  readonly affinityField: "user" | "prompt_cache_key";
  /** How the effort travels: a token budget, or the level as a word. */
  readonly effortStyle: "budget" | "word";
}

export const PROVIDER_DIALECTS: Readonly<Record<ProviderId, ProviderDialect>> = Object.freeze({
  fireworks: Object.freeze({
    id: "fireworks",
    endpoint: "https://api.fireworks.ai/inference/v1/chat/completions",
    apiKeyEnv: "FIREWORKS_API_KEY",
    affinityField: "user",
    effortStyle: "budget",
  }),
  deepinfra: Object.freeze({
    id: "deepinfra",
    endpoint: "https://api.deepinfra.com/v1/openai/chat/completions",
    apiKeyEnv: "DEEPINFRA_API_KEY",
    // docs.deepinfra.com/chat/prompt-caching, read 2026-10-16: requests with the
    // same `prompt_cache_key` and model share a KV cache.
    affinityField: "prompt_cache_key",
    // Measured 2026-10-16 (scripts/provider-probe.ts): a number gets a 422, and
    // without the field V4.1 Flash does not think at all. The word only turns
    // thinking on — `low` thinks as much as `high` here.
    effortStyle: "word",
  }),
  // Len-Bench only (plans/len-vs-opus): the Messages API through its SDK (lib/ai/anthropic-stream-client.ts), which
  // ignores the two fields below. No role of the policy lists it, so OPENLEN_AGENT_PROVIDERS cannot turn it on.
  anthropic: Object.freeze({
    id: "anthropic",
    endpoint: "https://api.anthropic.com/v1/messages",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    affinityField: "user",
    effortStyle: "word",
  }),
});

export const DEFAULT_AGENT_PROVIDERS = "deepinfra,fireworks";

export interface ResolvedProvider {
  readonly id: ProviderId;
  readonly modelId: string;
  readonly apiKey: string;
  readonly dialect: ProviderDialect;
}

const warned = new Set<string>();

function warnOnce(key: string, line: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(line);
}

/** Only for tests: the warnings are module state. */
export function _resetProviderWarnings(): void {
  warned.clear();
}

/** The agent's providers that are on and have a key, in order. `only` narrows
 *  the list (the security review stays on Fireworks) without reordering it. */
export function resolveAgentProviders(
  env: Readonly<Record<string, string | undefined>>,
  only?: readonly ProviderId[],
): ResolvedProvider[] {
  return resolveRoleProviders("agent", env, only);
}

/** A role's providers that are on and have a key, in order — the same answer `resolveAgentProviders` gives for the
 *  agent, for any role of the policy. */
export function resolveRoleProviders(
  role: ModelRole,
  env: Readonly<Record<string, string | undefined>>,
  only?: readonly ProviderId[],
): ResolvedProvider[] {
  const roleProviders = providersForRole(role);
  const models = new Map(roleProviders.map((p) => [p.provider, p.modelId] as const));
  const explicit = env.OPENLEN_AGENT_PROVIDERS?.trim();
  const names = explicit
    ? explicit.split(",").map((n) => n.trim()).filter(Boolean)
    : roleProviders.length > 0
      ? roleProviders.map((p) => p.provider)
      : DEFAULT_AGENT_PROVIDERS.split(",");
  const out: ResolvedProvider[] = [];
  for (const name of names) {
    const id = name as ProviderId;
    const modelId = models.get(id);
    if (!modelId || !(id in PROVIDER_DIALECTS)) {
      warnOnce(`unknown:${name}`, `[agent] OPENLEN_AGENT_PROVIDERS: «${name}» is not a provider of Len, ignored`);
      continue;
    }
    if (only && !only.includes(id)) continue;
    if (out.some((p) => p.id === id)) continue;
    const dialect = PROVIDER_DIALECTS[id];
    const apiKey = env[dialect.apiKeyEnv]?.trim();
    if (!apiKey) {
      warnOnce(`nokey:${id}`, `[agent] ${id} sin clave (${dialect.apiKeyEnv}): se salta`);
      continue;
    }
    out.push({ id, modelId, apiKey, dialect });
  }
  return out;
}

/** The models the Len-Bench Opus arm may ask for (plans/len-vs-opus). */
export const BENCH_AGENT_MODELS: readonly string[] = ["claude-opus-5-5"];

/**
 * LEN VS OPUS, ARM B (plans/len-vs-opus): the provider that serves Len's turns instead of the policy's, or null.
 *
 * Only a Len-Bench server asks for it: `OPENLEN_BENCH_AGENT_MODEL` names the model, and it counts only when
 * `OPENLEN_WEB_DE_PRUEBA_DIR` is also set — the variable the bench (and nothing else) starts its server with
 * (lib/len-bench/entorno.ts). Anywhere else the request is ignored with a warning, so production cannot turn it
 * on by accident. Without `ANTHROPIC_API_KEY`, it throws: a bench arm that silently fell back to DeepSeek would
 * report DeepSeek's numbers under Opus's name.
 */
export function benchAgentProvider(env: Readonly<Record<string, string | undefined>>): ResolvedProvider | null {
  const model = env.OPENLEN_BENCH_AGENT_MODEL?.trim();
  if (!model) return null;
  if (!env.OPENLEN_WEB_DE_PRUEBA_DIR?.trim()) {
    warnOnce("bench:not-bench", `[agent] OPENLEN_BENCH_AGENT_MODEL is set outside a Len-Bench server: ignored`);
    return null;
  }
  if (!BENCH_AGENT_MODELS.includes(model)) {
    throw new Error(`OPENLEN_BENCH_AGENT_MODEL «${model}» is not one of ${BENCH_AGENT_MODELS.join(", ")}`);
  }
  const dialect = PROVIDER_DIALECTS.anthropic;
  const apiKey = env[dialect.apiKeyEnv]?.trim();
  if (!apiKey) throw new Error(`OPENLEN_BENCH_AGENT_MODEL=${model} needs ${dialect.apiKeyEnv}`);
  return { id: "anthropic", modelId: model, apiKey, dialect };
}

/** The `provider` and `model` of a spend-ledger use: who the usage says served the call, or — a usage from the
 *  bare Fireworks client, which names nobody — Fireworks with the role's model, as every row said before. */
export function servedBy(
  usage: { readonly provider?: ProviderId; readonly model?: string } | null | undefined,
  operation: ModelOperation,
): { provider: ProviderId; model: string } {
  if (usage?.provider && usage.model) return { provider: usage.provider, model: usage.model };
  return { provider: "fireworks", model: modelIdForRole(roleForOperation(operation)) };
}
