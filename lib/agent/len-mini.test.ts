// lib/agent/len-mini.test.ts — who gets Len mini: nobody unless the deployment switches it on or lists them.
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AGENT_MODES } from "./dynamis";
import { MINI_COMPACTION_POLICY, MINI_EFFORT, miniAvailable, servedByOf } from "./len-mini";

describe("Len mini: who has it", () => {
  it("is a third agent mode and thinks at low effort", () => {
    expect(AGENT_MODES).toEqual(["len", "dynamis", "mini"]);
    expect(MINI_EFFORT).toBe("low");
  });

  it("is on for everyone with OPENLEN_LEN_MINI=1", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "1" })).toBe(true);
    expect(miniAvailable({ userId: null }, { OPENLEN_LEN_MINI: "1" })).toBe(true);
    expect(miniAvailable({}, { OPENLEN_LEN_MINI: "1" })).toBe(true);
  });

  it("is off by default", () => {
    expect(miniAvailable({ userId: "u1" }, {})).toBe(false);
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "" })).toBe(false);
  });

  it("OPENLEN_LEN_MINI=0 is off, whatever else says", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "0" })).toBe(false);
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "0", OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });

  it("only the literal 1 switches it on for everyone", () => {
    for (const odd of ["true", "yes", " 2", "on"]) {
      expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: odd })).toBe(false);
    }
  });

  it("a listed account has it without the global switch (comma list, trimmed, exact)", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI_ONLY_USERS: " u0 , u1 " })).toBe(true);
    expect(miniAvailable({ userId: "u2" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
    expect(miniAvailable({ userId: "u" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });

  it("an anonymous or empty user id is never on the list", () => {
    expect(miniAvailable({ userId: null }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
    expect(miniAvailable({ userId: "" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1,," })).toBe(false);
    expect(miniAvailable({}, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });
});

describe("Len mini: when it compacts and who served it", () => {
  it("compacts as Claude Code does for a 200k window with the spec's 32,768 of output: at 167,000, keeping 26,757", () => {
    expect(MINI_COMPACTION_POLICY).toEqual({ thresholdTokens: 167_000, retainTokens: 26_757 });
  });

  it("who served a turn is each provider that ran, with its model", () => {
    const brain = {
      modelId: "primary-model",
      lastProvider: () => "fireworks" as const,
      providersUsed: () => [
        { provider: "deepinfra" as const, model: "di-model", inputTokens: 1, cachedTokens: 0, outputTokens: 1, thinkingTokens: 0 },
        { provider: "fireworks" as const, model: "fw-model", inputTokens: 2, cachedTokens: 0, outputTokens: 2, thinkingTokens: 0 },
      ],
    };
    expect(servedByOf(brain)).toEqual([
      { provider: "deepinfra", model: "di-model" },
      { provider: "fireworks", model: "fw-model" },
    ]);
  });

  it("with no row of who ran, the brain's last provider and its model", () => {
    expect(servedByOf({ modelId: "primary-model", lastProvider: () => "deepinfra" as const, providersUsed: () => [] })).toEqual([
      { provider: "deepinfra", model: "primary-model" },
    ]);
  });
});
