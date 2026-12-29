// ONE CALL TO THE MODEL for a Len that works on a person's computer, and its charge. The text of the conversation goes to
// the provider and nowhere else: neither the ledger nor the log has any of it.
import { createAgentBrain, type AgentBrainOptions } from "@/lib/agent/brain";
import { CHARS_PER_TOKEN, estimateTokens } from "@/lib/agent/compaction/estimate";
import { servedByOf } from "@/lib/agent/len-mini";
import { withPlanSection } from "@/lib/agent/plan-mode";
import { billedUsage } from "@/lib/agent/provider-billing";
import { isRetryable, providerWait, retryDelayMs, sleepAbortable } from "@/lib/agent/retry-policy";
import type { Message, StopReason } from "@/lib/ai-gateway";
import type { ProviderId } from "@/lib/ai/providers";
import type { LedgerEntry, LedgerUse } from "@/lib/credit-ledger";
import { chargeCredits, creditsForTurnMode, creditsForUsage, getCreditState } from "@/lib/credits";
import type { LocalCall, LocalConnectors } from "./contract";
import { localPrompt } from "./prompt";
import { localTools } from "./tools";

const TRIES = 4;
const STICKY_MS = 600_000;

export interface StepDeps {
  brain: typeof createAgentBrain;
  charge(userId: string, centicredits: number, entry: LedgerEntry): Promise<number>;
  balance(userId: string): Promise<number>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}
export const realStepDeps: StepDeps = {
  brain: createAgentBrain,
  charge: chargeCredits,
  balance: async (userId) => (await getCreditState(userId)).balance,
  sleep: sleepAbortable,
};

/** Who served a chat last, when it had to be the second one: its next call begins there. */
const served = new Map<string, { id: ProviderId; at: number }>();

export function stepMessages(call: LocalCall, personal: string | null, connectors: LocalConnectors | null = null): Message[] {
  const system: Message = { role: "system", content: localPrompt({ place: call.place, shell: call.shell, personal, connectors }) };
  return withPlanSection([system, ...call.messages], call.plan);
}

export async function runLocalStep(
  o: { userId: string; call: LocalCall; personal: string | null; effort: AgentBrainOptions["esfuerzoDelUsuario"]; connectors?: LocalConnectors | null },
  say: (line: unknown) => void,
  signal: AbortSignal,
  deps: StepDeps = realStepDeps,
): Promise<void> {
  const { call, userId } = o;
  const messages = stepMessages(call, o.personal, o.connectors);
  const place = `${userId}\n${call.chat}`;
  const last = served.get(place);
  const brain = deps.brain({
    tools: localTools(call.shell, call.extras, o.connectors),
    requestId: `local-${call.chat}`,
    signal,
    mode: call.mode,
    esfuerzoDelTurno: call.effort ?? null,
    esfuerzoDelUsuario: o.effort,
    preferredProvider: last && Date.now() - last.at < STICKY_MS ? last.id : null,
  });
  const used = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0 };
  /** Written by a call that never said what it had used. */
  let unsaid = 0;
  let end: StopReason = { kind: "cancelled" };
  for (let attempt = 1; ; attempt += 1) {
    let written = 0;
    let told = false;
    end = { kind: "cancelled" };
    try {
      const events = call.kind === "close" ? brain.closeOut(messages) : brain.openStream(messages, call.unlock ? { effortUnlock: call.unlock } : undefined);
      for await (const ev of events) {
        if (ev.type === "done") {
          end = ev.stopReason;
          break;
        }
        if (ev.type === "usage") {
          told = true;
          used.inputTokens += ev.inputTokens;
          used.outputTokens += ev.outputTokens;
          used.cachedTokens += ev.cachedTokens ?? 0;
          used.thinkingTokens += ev.thinkingTokens ?? 0;
        } else if (ev.type !== "start") {
          written += JSON.stringify(ev).length;
        }
        say(ev);
      }
    } catch (err) {
      end = { kind: "error", error: err instanceof Error ? err.name : "failed", code: "server" };
    }
    if (!told) unsaid += written;
    if (end.kind !== "error" || written > 0 || signal.aborted || attempt >= TRIES) break;
    const wait = providerWait(end.retryAfterMs);
    if (!end.switchedProvider && (!isRetryable(end.code) || wait === "over_cap")) break;
    if (!end.switchedProvider) await deps.sleep(wait && wait !== "over_cap" ? wait.ms : retryDelayMs(attempt), signal);
  }
  if (brain.fellBack()) served.set(place, { id: brain.lastProvider(), at: Date.now() });
  for (const [key, v] of served) if (Date.now() - v.at > STICKY_MS) served.delete(key);

  // It was cut after it had begun to write: what was read is taken as cached, the low side of what it cost.
  if (used.inputTokens + used.outputTokens === 0 && unsaid > 0) {
    used.inputTokens = used.cachedTokens = estimateTokens(messages);
    used.outputTokens = Math.ceil(unsaid / CHARS_PER_TOKEN);
  }
  let charged = 0;
  if (used.inputTokens + used.outputTokens > 0) {
    const rate = brain.creditRate();
    const billed = billedUsage(used, brain.billingAdjustment());
    const at = new Date();
    const ran = brain.providersUsed();
    const uses: LedgerUse[] = (ran.length > 0 ? ran : [{ provider: brain.lastProvider(), model: brain.modelId, ...used }]).map((r) => ({
      provider: r.provider,
      model: r.model,
      inputTokens: r.inputTokens,
      cachedTokens: r.cachedTokens,
      outputTokens: r.outputTokens,
      reasoningTokens: r.thinkingTokens,
      at,
    }));
    const due = billed.inputTokens + billed.outputTokens > 0 ? creditsForTurnMode(call.mode, billed, rate, servedByOf(brain), at) : 0;
    charged = await deps
      .charge(userId, due, {
        surface: "local_agent",
        outcome: end.kind === "error" ? "error" : end.kind === "cancelled" ? "cancelled" : "ok",
        projectId: null,
        refId: call.id,
        listCenticredits: creditsForUsage(used.inputTokens, used.outputTokens, rate, used.cachedTokens),
        uses,
      })
      .catch((err: unknown) => {
        console.warn("[local-len] charge failed", err instanceof Error ? err.name : "");
        return 0;
      });
  }
  const balance = await deps.balance(userId).catch(() => 0);
  say({ type: "charged", centicredits: charged, balance });
  say({ type: "done", stopReason: end });
}
