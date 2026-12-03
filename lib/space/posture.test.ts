// LEN IN THE PERSON'S SPACE (spec local 2026-11-19-agentes-para-todos, §6.3): the space has no pages; Len makes and
// changes the person's agents there, with the agent-creation skill. Every other prompt stays byte for byte.
import { describe, expect, it } from "vitest";

import { buildAgentSystemPrompt, buildFunctionDeclarations } from "@/lib/agent/catalog";

import { OUT_IN_SPACE, SPACE_POSTURE, declarationsOfSpace, promptOfSpace } from "./posture";

describe("the space posture", () => {
  it("goes after the prompt and names the agent-creation skill", () => {
    const p = promptOfSpace("LEN PROMPT");
    expect(p.startsWith("LEN PROMPT\n\n")).toBe(true);
    expect(p).toContain(SPACE_POSTURE);
    expect(SPACE_POSTURE).toContain("agent-creation");
  });

  it("only in the space: a page's prompt is the one it always was", () => {
    const page = buildAgentSystemPrompt({}, "len", null, false, false);
    expect(buildAgentSystemPrompt({}, "len", null, false, false, false)).toBe(page);
    const space = buildAgentSystemPrompt({}, "len", null, false, false, true);
    expect(space).toBe(promptOfSpace(page));
  });

  it("drops page/visitor/deliverable tools while keeping agent-creation, skills, files and terminal", () => {
    const names = declarationsOfSpace(buildFunctionDeclarations({ OPENLEN_ARTIFACTS: "1" }, { artifactKinds: ["slides", "audio"] })).map((d) => String(d.name));
    for (const removed of OUT_IN_SPACE) expect(names, removed).not.toContain(removed);
    for (const kept of ["Read", "Edit", "Write", "bash", "skill", "create_assistant", "propose_skills", "set_theme", "ask_user_question", "subagent"]) {
      expect(names, kept).toContain(kept);
    }
  });
});
