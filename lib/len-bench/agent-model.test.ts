// @vitest-environment node
import { describe, expect, it } from "vitest";
import { agentModelProblem, parseAgentModel } from "./agent-model";

describe("--modelo-agente (plans/len-vs-opus)", () => {
  it("parses the bench models and refuses the rest", () => {
    expect(parseAgentModel(undefined)).toBeUndefined();
    expect(parseAgentModel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(() => parseAgentModel("deepseek")).toThrow(/only claude-opus-5-5/);
  });
  it("a run counts only if every recording names the requested model", () => {
    expect(agentModelProblem("claude-opus-5-5", ["claude-opus-5-5"])).toBeNull();
    expect(agentModelProblem("claude-opus-5-5", ["claude-opus-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017"])).toMatch(/OPENLEN_BENCH_AGENT_MODEL=claude-opus-5-5/);
    expect(agentModelProblem("claude-opus-5-5", [])).toMatch(/no recording/);
    expect(agentModelProblem("claude-opus-5-5", undefined)).toMatch(/no recording/);
  });
});
