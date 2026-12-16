import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/ai-gateway";

import { CHECKPOINT_PREAMBLE, COMPACTION_INSTRUCTION, SUMMARY_CLOSE_TAG, SUMMARY_OPEN_TAG, applySummary, buildSummaryRequest } from "./summary-prompt";

const ms: Message[] = [
  { role: "system", content: "s" }, { role: "user", content: "manual" },
  { role: "user", content: "pide" }, { role: "assistant", content: "vale" }, { role: "user", content: "último" },
];

describe("el resumen con el formato de DeepSeek", () => {
  // DeepSeek @ 85bd14a72 (30/11): the short handoff instruction, with no
  // fixed sections, plus its two rules (no tools; merge an earlier summary).
  it("DeepSeek's handoff instruction, its four points and its two rules", () => {
    expect(COMPACTION_INSTRUCTION.startsWith("You are performing a CONTEXT CHECKPOINT COMPACTION.")).toBe(true);
    expect([...COMPACTION_INSTRUCTION.matchAll(/^## /gm)]).toHaveLength(0);
    const puntos = [...COMPACTION_INSTRUCTION.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
    expect(puntos).toEqual([
      "Current progress and key decisions made",
      "Important context, constraints, or user preferences",
      "What remains to be done (clear next steps)",
      "Any critical data, examples, or references needed to continue",
      "Output only the checkpoint text: do not call any tool.",
      `If the conversation contains an earlier ${SUMMARY_OPEN_TAG} block, preserve facts that are still true and merge newer information into this summary instead of copying it forward.`,
    ]);
  });

  it("la petición repite el principio tal cual (caché) y añade la instrucción AL FINAL", () => {
    const req = buildSummaryRequest(ms, { start: 2, end: 4 });
    expect(req.slice(0, 4)).toEqual(ms.slice(0, 4));
    expect(req.at(-1)).toEqual({ role: "user", content: COMPACTION_INSTRUCTION });
    expect(req).toHaveLength(5);
  });

  it("el tramo se sustituye por UN mensaje con el preámbulo y las etiquetas de DeepSeek", () => {
    const out = applySummary(ms, { start: 2, end: 4 }, "  resumen  ");
    expect(out).toHaveLength(4);
    expect(out[2]).toEqual({ role: "user", content: `${CHECKPOINT_PREAMBLE}\n\n${SUMMARY_OPEN_TAG}\nresumen\n${SUMMARY_CLOSE_TAG}` });
    expect(out[3]).toEqual(ms[4]);
  });
});
