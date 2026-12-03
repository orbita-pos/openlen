import { beforeEach, describe, expect, it } from "vitest";

import type { Message } from "@/lib/ai-gateway";
import { TOOL_OUTCOME_UNKNOWN } from "@/lib/agent/loop";
import { btwBranchTitle } from "@/lib/agent-chats/fork";
import {
  SIDE_QUESTION_IN_PROGRESS_RESULT,
  SIDE_QUESTION_PRIOR_TOOL_OMITTED,
  SIDE_QUESTION_REMINDER,
  SIDE_QUESTION_TOOL_TEXT_NOTICE,
  balanceLiveTranscriptForSideQuestion,
  buildSideQuestionMessages,
  finalizeSideQuestionAnswer,
  formatQuotedText,
  normalizeQuoteSnippet,
  parseBtwCommand,
  splitLeadingQuotes,
  wroteToolCallsAsText,
} from "./side-question";
import {
  claimSideQuestionSlot,
  clearSideQuestionSnapshot,
  getSideQuestionPrefix,
  releaseSideQuestionSlot,
  resetSideQuestionCacheForTests,
  setLiveSideQuestionSnapshot,
  setWarmSideQuestionSnapshot,
  type SideQuestionBrainSpec,
} from "./side-question-cache";

const STUB_BRAIN_SPEC: SideQuestionBrainSpec = {
  tools: [{ name: "Read", description: "read", parameters: {} }],
  requestId: "req-1",
  esfuerzoDelTurno: null,
  esfuerzoDelUsuario: "auto",
  mode: "len",
};

describe("parseBtwCommand", () => {
  it("parses bare /btw and /btw with a question", () => {
    expect(parseBtwCommand("/btw")).toEqual({ question: "" });
    expect(parseBtwCommand("  /BTW   ")).toEqual({ question: "" });
    expect(parseBtwCommand("/btw ¿por qué usa border-strong?")).toEqual({
      question: "¿por qué usa border-strong?",
    });
    expect(parseBtwCommand("/btw línea 1\nlínea 2")).toEqual({
      question: "línea 1\nlínea 2",
    });
  });

  it("ignores non-btw slash commands and mid-sentence /btw", () => {
    expect(parseBtwCommand("/btwitter hola")).toBeNull();
    expect(parseBtwCommand("/pdf crear factura")).toBeNull();
    expect(parseBtwCommand("oye /btw qué es esto")).toBeNull();
  });
});

describe("quote formatting and splitting", () => {
  it("normalizes, formats, and splits leading quotes cleanly", () => {
    expect(normalizeQuoteSnippet("   ")).toBeNull();
    const formatted = formatQuotedText(
      ["El hero usa Instrument Serif\ncon tracking -0.01em", "Segunda cita"],
      "¿Podemos mantener esa tipografía en móvil?",
    );
    expect(formatted).toBe(
      "> El hero usa Instrument Serif\n> con tracking -0.01em\n\n> Segunda cita\n\n¿Podemos mantener esa tipografía en móvil?",
    );

    const split = splitLeadingQuotes(formatted);
    expect(split.quotes).toEqual([
      "El hero usa Instrument Serif\ncon tracking -0.01em",
      "Segunda cita",
    ]);
    expect(split.rest).toBe("¿Podemos mantener esa tipografía en móvil?");
  });

  it("leaves plain messages and mid-message quotes untouched", () => {
    const plain = "Cambia el botón principal\n> esto va en medio";
    expect(splitLeadingQuotes(plain)).toEqual({ quotes: [], rest: plain });
  });
});

describe("balanceLiveTranscriptForSideQuestion", () => {
  it("replaces TOOL_OUTCOME_UNKNOWN with the in-progress marker while turn is running", () => {
    const live: Message[] = [
      { role: "user", content: "Revisa index.html" },
      {
        role: "assistant",
        content: "",
        functionCalls: [{ name: "Read", args: { path: "index.html" } }],
      },
      {
        role: "user",
        content: "",
        functionResponses: [
          {
            name: "Read",
            response: { error: TOOL_OUTCOME_UNKNOWN },
          },
        ],
      },
    ];

    const balanced = balanceLiveTranscriptForSideQuestion(live, true);
    expect(balanced[2]?.functionResponses).toEqual([
      {
        name: "Read",
        response: { result: SIDE_QUESTION_IN_PROGRESS_RESULT },
      },
    ]);
    // Original message array is never mutated.
    expect(live[2]?.functionResponses?.[0]?.response.error).toBe(TOOL_OUTCOME_UNKNOWN);

    // Once the turn is no longer in progress, leaves tool results as-is.
    expect(balanceLiveTranscriptForSideQuestion(live, false)).toEqual(live);
  });
});

describe("buildSideQuestionMessages & finalizeSideQuestionAnswer", () => {
  it("preserves prefix verbatim, sanitizes prior XML tool text, and appends <system-reminder>", () => {
    const prefix: Message[] = [
      { role: "system", content: "System prompt" },
      { role: "user", content: "Haz una landing" },
      { role: "assistant", content: "Lista la portada." },
    ];
    const wire = buildSideQuestionMessages({
      prefix,
      history: [
        { question: "¿Qué fuente pusiste?", response: "Instrument Serif." },
        { question: "Lee package.json", response: "<function_calls><invoke name=\"Read\"/></function_calls>" },
      ],
      question: "¿Y el color de acento?",
    });

    expect(wire.slice(0, 3)).toEqual(prefix);
    expect(wire[3]).toEqual({ role: "user", content: "¿Qué fuente pusiste?" });
    expect(wire[4]).toEqual({ role: "assistant", content: "Instrument Serif." });
    expect(wire[5]).toEqual({ role: "user", content: "Lee package.json" });
    expect(wire[6]).toEqual({ role: "assistant", content: SIDE_QUESTION_PRIOR_TOOL_OMITTED });
    expect(wire[7]?.role).toBe("user");
    expect(wire[7]?.content).toContain("¿Y el color de acento?");
    expect(wire[7]?.content).toContain(SIDE_QUESTION_REMINDER);
  });

  it("appends non-execution notice if the model emits XML tool calls as text", () => {
    expect(wroteToolCallsAsText("Respuesta limpia")).toBe(false);
    expect(finalizeSideQuestionAnswer("Respuesta limpia")).toEqual({
      response: "Respuesta limpia",
      appendedNotice: false,
    });

    const bad = "Voy a mirar:\n<invoke name=\"Read\"></invoke>";
    expect(wroteToolCallsAsText(bad)).toBe(true);
    const finalized = finalizeSideQuestionAnswer(bad);
    expect(finalized.appendedNotice).toBe(true);
    expect(finalized.response).toContain(SIDE_QUESTION_TOOL_TEXT_NOTICE);
  });
});

describe("side-question-cache", () => {
  beforeEach(() => {
    resetSideQuestionCacheForTests();
  });

  it("reads live transcript while running and settles into warm snapshot on turn close", () => {
    const base: Message[] = [{ role: "system", content: "sys" }];
    const liveStep: Message[] = [
      {
        role: "user",
        content: "",
        functionResponses: [{ name: "Bash", response: { error: TOOL_OUTCOME_UNKNOWN } }],
      },
    ];

    setLiveSideQuestionSnapshot("chat-1", {
      projectId: "proj-1",
      speakerId: "owner-1",
      brain: STUB_BRAIN_SPEC,
      getMessagesBeforeLoop: () => base,
      getLiveTranscript: () => liveStep,
      getPlanActive: () => false,
      getProvider: () => "deepinfra",
    });

    const live = getSideQuestionPrefix("chat-1", "proj-1", "owner-1");
    expect(live?.turnInProgress).toBe(true);
    expect(live?.messages).toHaveLength(2);
    expect(live?.messages[1]?.functionResponses?.[0]?.response.result).toBe(
      SIDE_QUESTION_IN_PROGRESS_RESULT,
    );
    // Rejects wrong projectId.
    expect(getSideQuestionPrefix("chat-1", "other-proj", "owner-1")).toBeNull();
    // Another person in the same shared chat never reuses it: it carries the speaker's own LEN.md.
    expect(getSideQuestionPrefix("chat-1", "proj-1", "member-1")).toBeNull();

    setWarmSideQuestionSnapshot("chat-1", {
      projectId: "proj-1",
      speakerId: "owner-1",
      brain: STUB_BRAIN_SPEC,
      messages: [...base, { role: "user", content: "Hola" }, { role: "assistant", content: "Mundo" }],
      planActive: false,
      provider: "deepinfra",
    });

    const warm = getSideQuestionPrefix("chat-1", "proj-1", "owner-1");
    expect(warm?.turnInProgress).toBe(false);
    expect(warm?.messages).toHaveLength(3);

    clearSideQuestionSnapshot("chat-1");
    expect(getSideQuestionPrefix("chat-1", "proj-1", "owner-1")).toBeNull();
  });

  it("enforces one concurrent side question per chat", () => {
    expect(claimSideQuestionSlot("chat-1")).toBe(true);
    expect(claimSideQuestionSlot("chat-1")).toBe(false);
    expect(claimSideQuestionSlot("chat-2")).toBe(true);
    releaseSideQuestionSlot("chat-1");
    expect(claimSideQuestionSlot("chat-1")).toBe(true);
  });
});

describe("btwBranchTitle", () => {
  it("formats btw: <first question> stripping leading quotes and capping at 80 chars", () => {
    const withQuote = formatQuotedText(["Texto largo citado del turno anterior"], "¿Cómo adaptamos esto a modo oscuro?");
    expect(btwBranchTitle(withQuote)).toBe("btw: ¿Cómo adaptamos esto a modo oscuro?");

    const veryLong = "x".repeat(120);
    const title = btwBranchTitle(veryLong);
    expect(title.startsWith("btw: ")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(80);
  });
});
