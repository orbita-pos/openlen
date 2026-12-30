import { afterEach, describe, expect, it, vi } from "vitest";

import { creditsAtCost } from "@/lib/credits";

import { assistantPrice } from "./price";

const usage = { inputTokens: 40_000, outputTokens: 800, cachedTokens: 30_000 };
const uses = [{ provider: "deepinfra", model: "deepseek-ai/DeepSeek-V4.1-Flash-1214" }] as const;
const at = new Date("2026-12-29T12:00:00Z");
const price = (served: Parameters<typeof assistantPrice>[0]["uses"] = uses) => assistantPrice({ ownerId: "u1", operation: "assistant_visitor", usage, uses: served, at });

afterEach(() => vi.unstubAllEnvs());

describe("assistantPrice", () => {
  it("🔴 with Len Spark the owner pays what it cost, less than the list, which the ledger keeps", () => {
    vi.stubEnv("OPENLEN_LEN_MINI", "1");
    const p = price();
    expect(p.centicredits).toBe(creditsAtCost(usage, uses, at));
    expect(p.centicredits).toBeLessThan(p.listCenticredits);
  });

  it("without Spark, or with a cost nobody knows, the list rate and never 0", () => {
    vi.stubEnv("OPENLEN_LEN_MINI", "0");
    expect(price().centicredits).toBe(price().listCenticredits);
    vi.stubEnv("OPENLEN_LEN_MINI", "1");
    expect(price([]).centicredits).toBe(price([]).listCenticredits);
    expect(price([]).centicredits).toBeGreaterThan(0);
  });
});
