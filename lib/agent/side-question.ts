/**
 * SIDE QUESTIONS (`/btw` and selection «Pregunta aparte») AND QUOTED CHAT SNIPPETS.
 *
 * A side question answers in a single call (`toolChoice: "none"`, `brain.closeOut`)
 * over the exact prefix of the open chat (system prompt + tools + conversation history),
 * so the provider reads the conversation from its KV cache and the main chat's
 * transcript and cache are never touched (`skipTranscript`).
 */
import type { Message } from "@/lib/ai-gateway";
import { TOOL_OUTCOME_UNKNOWN } from "@/lib/agent/tool-outcome-constants";

export const MAX_QUOTE_CHARS = 2_000;
export const MAX_QUOTES = 5;
export const MAX_SIDE_QUESTION_CHARS = 2_000;
export const MAX_SIDE_HISTORY = 12;

export interface SideQuestionExchange {
  readonly question: string;
  readonly response: string;
}

/** System reminder appended to a `/btw` side question. */
export const SIDE_QUESTION_REMINDER = `<system-reminder>This is a side question from the user. You must answer this question directly in a single response.

IMPORTANT CONTEXT:
- You are a separate, lightweight agent spawned to answer this one question
- The main agent is NOT interrupted - it continues working independently in the background
- You share the conversation context but are a completely separate instance
- Do NOT reference being interrupted or what you were "previously doing" - that framing is incorrect

CRITICAL CONSTRAINTS:
- You have NO tools available - you cannot read files, run commands, search, or take any actions
- Do NOT write tool calls or tool output as text (for example invoke or function_calls XML blocks) - nothing you write here is executed; if answering would need reading files, running commands, or searching, say that can't be checked from a side question and suggest asking in the main conversation
- This is a one-off response - there will be no follow-up turns
- You can ONLY provide information based on what you already know from the conversation context
- NEVER say things like "Let me try...", "I'll now...", "Let me check...", or promise to take any action
- If you don't know the answer, say so - do not offer to look it up or investigate

Simply answer the question with the information you have, in the language the user wrote the question in.</system-reminder>`;

/** Synthetic tool result placed on in-flight tool calls of a running main turn. */
export const SIDE_QUESTION_IN_PROGRESS_RESULT =
  "[No result yet — this call is still in progress in the main conversation (running, awaiting approval, or queued)]";

/** Appended if the model writes XML/text tool call blocks despite `tool_choice: "none"`. */
export const SIDE_QUESTION_TOOL_TEXT_NOTICE =
  "_Side questions can't run tools: any tool calls or tool output shown above were not executed and may not reflect your actual files or data. Ask in the main conversation to check._";

export const SIDE_QUESTION_PRIOR_TOOL_OMITTED =
  "(That answer wrote tool calls as text. Nothing was executed, so it is omitted here.)";

const XML_TOOL_CALL_RE = /<(?:function_calls|invoke|tool_call|antml:function_calls|antml:invoke)\b/i;

export function wroteToolCallsAsText(text: string): boolean {
  return XML_TOOL_CALL_RE.test(text);
}

/** Parses `/btw` or `/btw <question>` at the start of the composer draft. */
export function parseBtwCommand(raw: string): { readonly question: string } | null {
  const m = /^\s*\/btw(?:\s+([\s\S]*))?$/i.exec(raw);
  if (!m) return null;
  return { question: (m[1] ?? "").trim().slice(0, MAX_SIDE_QUESTION_CHARS) };
}

/** Normalizes a snippet selected in the chat so it can be attached as a quote chip. */
export function normalizeQuoteSnippet(raw: string): string | null {
  const cleaned = raw.replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_QUOTE_CHARS ? `${cleaned.slice(0, MAX_QUOTE_CHARS - 1).trimEnd()}…` : cleaned;
}

/** Formats one or more quoted snippets as Markdown blockquotes ahead of the user's text. */
export function formatQuotedText(quotes: readonly string[], body: string): string {
  const valid = quotes
    .map((q) => normalizeQuoteSnippet(q))
    .filter((q): q is string => q !== null)
    .slice(0, MAX_QUOTES);
  const trimmedBody = body.trim();
  if (valid.length === 0) return trimmedBody;
  const block = valid
    .map((q) =>
      q
        .split("\n")
        .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
        .join("\n"),
    )
    .join("\n\n");
  return trimmedBody ? `${block}\n\n${trimmedBody}` : block;
}

/** Splits leading Markdown blockquotes (`> ...`) from a user bubble's text so `UserMessage` can render
 *  them as styled quote blocks while keeping the plain text below for mentions and links. */
export function splitLeadingQuotes(text: string): { readonly quotes: readonly string[]; readonly rest: string } {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const quotes: string[] = [];
  let i = 0;
  while (i < lines.length) {
    while (i < lines.length && lines[i]!.trim() === "") i++;
    if (i >= lines.length || !/^>(?:\s|$)/.test(lines[i]!)) break;
    const current: string[] = [];
    while (i < lines.length && /^>(?:\s|$)/.test(lines[i]!)) {
      current.push(lines[i]!.replace(/^>\s?/, ""));
      i++;
    }
    const joined = current.join("\n").trim();
    if (joined) quotes.push(joined);
    // Require a blank line between quote blocks or before the body; if prose starts on the very next line, stop.
    if (i < lines.length && lines[i]!.trim() !== "") break;
  }
  if (quotes.length === 0) return { quotes: [], rest: text };
  const rest = lines.slice(i).join("\n").replace(/^\n+/, "");
  return { quotes, rest };
}

/** Replaces `TOOL_OUTCOME_UNKNOWN` on trailing in-flight tool responses of a live turn with an
 *  in-progress marker so the side-question model sees that the main turn is still running those tools. */
export function balanceLiveTranscriptForSideQuestion(
  liveMessages: readonly Message[],
  turnInProgress: boolean,
): Message[] {
  if (!turnInProgress || liveMessages.length === 0) return [...liveMessages];
  const last = liveMessages[liveMessages.length - 1]!;
  if (!last.functionResponses?.some((r) => r.response.error === TOOL_OUTCOME_UNKNOWN)) {
    return [...liveMessages];
  }
  return [
    ...liveMessages.slice(0, -1),
    {
      ...last,
      functionResponses: last.functionResponses.map((r) =>
        r.response.error === TOOL_OUTCOME_UNKNOWN
          ? { ...r, response: { result: SIDE_QUESTION_IN_PROGRESS_RESULT } }
          : r,
      ),
    },
  ];
}

/** Builds the message list for `brain.closeOut`: the cached conversation prefix, any prior exchanges
 *  from this side-question panel, and the `<system-reminder>` + question. */
export function buildSideQuestionMessages(opts: {
  readonly prefix: readonly Message[];
  readonly history?: readonly SideQuestionExchange[];
  readonly question: string;
}): Message[] {
  const prior = (opts.history ?? []).slice(-MAX_SIDE_HISTORY).flatMap((ex): Message[] => {
    const q = ex.question.trim();
    const r = ex.response.trim();
    if (!q || !r) return [];
    const safeReply = wroteToolCallsAsText(r) ? SIDE_QUESTION_PRIOR_TOOL_OMITTED : r;
    return [
      { role: "user", content: q },
      { role: "assistant", content: safeReply },
    ];
  });
  return [
    ...opts.prefix,
    ...prior,
    {
      role: "user",
      content: `${SIDE_QUESTION_REMINDER}\n\n${opts.question.trim()}`,
    },
  ];
}

/** Finalizes the side-question text, appending the non-execution notice if the model wrote XML tool blocks. */
export function finalizeSideQuestionAnswer(rawText: string): { readonly response: string; readonly appendedNotice: boolean } {
  const trimmed = rawText.trim();
  if (!trimmed) return { response: "", appendedNotice: false };
  if (wroteToolCallsAsText(trimmed)) {
    return { response: `${trimmed}\n\n${SIDE_QUESTION_TOOL_TEXT_NOTICE}`, appendedNotice: true };
  }
  return { response: trimmed, appendedNotice: false };
}
