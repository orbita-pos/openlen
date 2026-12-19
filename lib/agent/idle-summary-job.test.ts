// lib/agent/idle-summary-job.test.ts — what the idle summary of a turn charges its owner.
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StreamEvent } from "@/lib/ai-gateway";

const mocks = vi.hoisted(() => ({
  chargeCredits: vi.fn(async (..._a: unknown[]) => 0),
  sumarGasto: vi.fn(async (..._a: unknown[]) => undefined),
  createAgentBrain: vi.fn(),
}));
// Only what reaches the database or the provider is a double: the prices are the real ones.
vi.mock("@/lib/credits", async (real) => ({
  ...(await real<typeof import("@/lib/credits")>()),
  chargeCredits: mocks.chargeCredits,
  getCreditState: async () => ({ balance: 1_000_000 }),
}));
vi.mock("@/lib/agent/brain", () => ({ createAgentBrain: mocks.createAgentBrain }));
vi.mock("@/lib/projects/chat", () => ({ isLastModelTurn: async () => true, savePendingIdleSummary: async () => {} }));
vi.mock("@/lib/projects/miembros", () => ({ sumarGasto: mocks.sumarGasto }));

import { creditsForUsage } from "@/lib/credits";
import type { AgentMode } from "./dynamis";
import { idleSummaryJobFor, type IdleSummaryJobInput } from "./idle-summary-job";

const DEEPINFRA_1214 = "deepseek-ai/DeepSeek-V4.1-Flash-1214";
const FIREWORKS_1214 = "accounts/fireworks/models/deepseek-v4p1-flash-1214";
// A list rate unlike either provider's cost (V4.1 Flash's list IS Fireworks' price), so each figure below says
// which one was charged.
const RATE = "deepseek-flash" as IdleSummaryJobInput["rate"];

const inputFor = (mode?: AgentMode): IdleSummaryJobInput => ({
  key: "p1:c1",
  messages: [
    { role: "system", content: "SYSTEM" },
    { role: "user", content: "hola" },
    { role: "assistant", content: "listo" },
  ],
  transcriptLength: 1,
  minTokens: 1,
  projectId: "p1",
  conversation: "c1",
  rowId: "row-1",
  ownerId: "owner",
  memberId: null,
  rate: RATE,
  planActive: false,
  provider: "deepinfra",
  model: DEEPINFRA_1214,
  brain: { tools: [], requestId: "p1", esfuerzoDelTurno: null, esfuerzoDelUsuario: null, ...(mode ? { mode } : {}) },
});

/** The summary's own brain: it answered, and says who ran it. */
const brainThatRan = (ran: { provider: string; model: string }[]) => ({
  modelId: DEEPINFRA_1214,
  lastProvider: () => "deepinfra",
  providersUsed: () => ran.map((r) => ({ ...r, inputTokens: 0, cachedTokens: 0, outputTokens: 0, thinkingTokens: 0 })),
  openStream: () =>
    (async function* (): AsyncGenerator<StreamEvent> {
      yield { type: "text_delta", text: "the summary" };
      yield { type: "done", stopReason: { kind: "end_turn" } };
    })(),
});

// What the provider reported: it read only 10,000 of the 100,000 from its cache.
const USED = { inputTokens: 100_000, cachedTokens: 10_000, outputTokens: 10_000 };

async function chargeOf(mode: AgentMode | undefined, ran: { provider: string; model: string }[]) {
  mocks.createAgentBrain.mockReturnValue(brainThatRan(ran));
  const job = idleSummaryJobFor(inputFor(mode));
  await job.summarize([{ role: "user", content: "summarize" }], new AbortController().signal);
  await job.charge(USED);
  expect(mocks.chargeCredits).toHaveBeenCalledTimes(1);
  return mocks.chargeCredits.mock.calls[0] as unknown as [string, number, { surface: string; listCenticredits: number }];
}

beforeEach(() => {
  mocks.chargeCredits.mockClear();
  mocks.createAgentBrain.mockReset();
});

describe("the idle summary's charge", () => {
  const list = () => creditsForUsage(100_000, 10_000, RATE, 10_000);

  it("Len's: the warm price (all of its input as cached) at the list rate, and the ledger keeps what it was worth — as always", async () => {
    for (const mode of [undefined, "len", "dynamis"] as const) {
      mocks.chargeCredits.mockClear();
      const [owner, centicredits, entry] = await chargeOf(mode, [{ provider: "deepinfra", model: DEEPINFRA_1214 }]);
      expect(owner).toBe("owner");
      expect(centicredits).toBe(creditsForUsage(100_000, 10_000, RATE, 100_000));
      expect(entry).toMatchObject({ surface: "idle_summary", listCenticredits: list() });
    }
  });

  it("Len mini's: the warm price at what its provider charged OpenLen, and the ledger keeps the list value", async () => {
    // DeepInfra 1214 (cost-rates.ts, no peak band), warm: 100,000 cached × 0.003 + 10,000 out × 0.294
    // = 3,240 micro-USD = 33 centicredits.
    const [, centicredits, entry] = await chargeOf("mini", [{ provider: "deepinfra", model: DEEPINFRA_1214 }]);
    expect(centicredits).toBe(33);
    expect(entry).toMatchObject({ surface: "idle_summary", listCenticredits: list() });
    expect(list()).toBeGreaterThan(33);
  });

  it("Len mini's, answered by the fallback too: the dearest provider that ran", async () => {
    // Fireworks 1214, warm: 100,000 × 0.003 + 10,000 × 0.60 = 6,300 micro-USD = 63 centicredits.
    const [, centicredits] = await chargeOf("mini", [
      { provider: "deepinfra", model: DEEPINFRA_1214 },
      { provider: "fireworks", model: FIREWORKS_1214 },
    ]);
    expect(centicredits).toBe(63);
  });

  it("Len mini's with no row of who ran: the brain's last provider and model", async () => {
    const [, centicredits] = await chargeOf("mini", []);
    expect(centicredits).toBe(33);
  });
});
