// lib/ai/anthropic-stream-client.ts — Claude Opus 5.5 behind Len's stream-client interface, FOR LEN-BENCH ONLY.
//
// Plan local `plans/len-vs-opus/plan.md` (03/12/2026), arm B: the SAME harness (prompt, tools, eyes, publish) with
// only the model changed. Nothing in production reaches this file: the brain builds it only when
// `benchAgentProvider` (lib/ai/providers.ts) says the process is a bench server that asked for Opus, and the policy
// table has no Anthropic row, so `OPENLEN_AGENT_PROVIDERS=anthropic` is ignored like any unknown provider.
//
// It speaks the Messages API through the official SDK (`@anthropic-ai/sdk`), not an OpenAI-compatible shim, and it
// does the three things without which the arm would be unfair to Opus:
//
// 1. CACHE. Top-level `cache_control` (automatic caching): every call re-reads the conversation's prefix at the
//    cache price instead of paying it whole.
// 2. THINKING. Opus 5.5 always thinks, and its signed `thinking` blocks must come back unchanged in the next call
//    of the same conversation (preserved thinking). Len keeps only the reasoning TEXT of a step, so this client
//    keeps the assistant turn exactly as the API returned it, keyed by the conversation prefix that produced it,
//    and replays it verbatim when Len sends that turn back. `prefix_mismatch_behavior: "drop_block"` (beta
//    `thinking-binding-controls-2026-08-01`) turns any history edit of Len's into a dropped block instead of a 400,
//    and every drop is logged — never silent.
// 3. TOOLS. Len's OpenAI-format declarations and calls, translated to `tool_use` / `tool_result` and back, with
//    `tool_choice` left `auto` (Opus 5.5 refuses forced tool use) or `none` for the close-out.
//
// No sampling parameters (temperature/top_p are a 400 on Opus 5.5). The effort is fixed for the whole run
// (`OPENLEN_BENCH_OPUS_EFFORT`, default `high`): changing the top-level effort between calls would restart the
// cache, and the plan publishes the level it ran at.
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaRawMessageStreamEvent,
  BetaTextBlockParam,
  BetaToolUnion,
  MessageCreateParamsStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { stringifyInJsonbOrder } from "@/lib/agent/fireworks-bridge";
import type { InlineImage } from "@/lib/ai-gateway";
import type {
  FireworksStopReason,
  FireworksStreamClient,
  FireworksStreamEvent,
  FireworksStreamMessage,
  FireworksStreamRequest,
  WireBody,
} from "./fireworks-stream-client";
import { codeForProviderError, retryAfterMs } from "./provider-error-code";

export const OPUS_BENCH_MODEL = "claude-opus-5-5";
export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

export type OpusEffort = "low" | "medium" | "high" | "xhigh" | "max";
const EFFORTS: readonly OpusEffort[] = ["low", "medium", "high", "xhigh", "max"];

/** The run's effort: `OPENLEN_BENCH_OPUS_EFFORT`, or `high` (Anthropic's advice for agentic work; the API's own
 *  default on Opus 5.5 is `medium`). An unknown value is refused loudly: a typo would silently change the arm. */
export function opusEffort(raw: string | undefined): OpusEffort {
  const value = raw?.trim();
  if (!value) return "high";
  if ((EFFORTS as readonly string[]).includes(value)) return value as OpusEffort;
  throw new Error(`OPENLEN_BENCH_OPUS_EFFORT «${value}» is not one of ${EFFORTS.join(", ")}`);
}

/** Thinking counts toward `max_tokens`: Len's 2,048-token close-out would cut Opus off mid-thought. */
export const MIN_OUTPUT_TOKENS = 16_000;

/** The stream the SDK opens, narrowed to what this client reads. Tests pass their own. */
export interface OpusStream extends AsyncIterable<BetaRawMessageStreamEvent> {
  finalMessage(): Promise<BetaMessage>;
}

export type OpenOpusStream = (params: MessageCreateParamsStreaming, opts: { signal: AbortSignal }) => OpusStream;

export interface AnthropicStreamClientOptions {
  readonly apiKey: string;
  readonly modelId?: string;
  readonly effort?: OpusEffort;
  /** Only for tests. Absent = the SDK's `client.beta.messages.stream`. */
  readonly openStream?: OpenOpusStream;
  /** Only for tests: where replayed turns are kept. Absent = the module's own. */
  readonly memory?: TurnMemory;
}

// ─── THE TURNS OPUS WROTE, KEPT AS THE API RETURNED THEM ───────────────────────────────────────────────────────

/** An assistant turn as the API returned it, and the ids of its `tool_use` blocks in order. */
interface KeptTurn {
  readonly content: readonly BetaContentBlock[];
  readonly toolUseIds: readonly string[];
}

/** Bounded, insertion-ordered: a bench process runs many conversations, and a turn is replayed only within its
 *  own. 4,000 turns is far more than one run holds. */
export class TurnMemory {
  private readonly turns = new Map<string, KeptTurn>();
  constructor(private readonly cap = 4_000) {}
  get(key: string): KeptTurn | undefined {
    return this.turns.get(key);
  }
  set(key: string, turn: KeptTurn): void {
    this.turns.delete(key);
    this.turns.set(key, turn);
    while (this.turns.size > this.cap) this.turns.delete(this.turns.keys().next().value!);
  }
  get size(): number {
    return this.turns.size;
  }
}

const sharedMemory = new TurnMemory();

const sha = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** What identifies an assistant turn in Len's history: its calls (as the bridge serializes them) or, without
 *  calls, its trimmed text. */
function turnShape(text: string, calls: readonly { name: string; argumentsJson: string }[]): string {
  return calls.length > 0 ? JSON.stringify(calls.map((c) => [c.name, c.argumentsJson])) : `text:${text.trim()}`;
}

/** The key of a turn: the exact request prefix that produced it (system, tools and every message before it) and
 *  its shape. If Len edited anything before the turn, the key misses and the turn goes back without thinking —
 *  the same thing the API would do with `drop_block`. */
function turnKey(prefix: { system: unknown; tools: unknown; messages: unknown }, shape: string): string {
  return `${sha(prefix)}|${sha(shape)}`;
}

// ─── LEN'S CONVERSATION → THE MESSAGES API ─────────────────────────────────────────────────────────────────────

function imageBlocks(images: readonly InlineImage[]): BetaContentBlockParam[] {
  const block = (image: InlineImage): BetaContentBlockParam => ({
    type: "image",
    source: { type: "base64", media_type: image.mimeType as "image/png", data: image.dataBase64 },
  });
  // The same labels the OpenAI-format client gives several pictures (fireworks-stream-client.ts `withImages`).
  return images.length === 1 ? [block(images[0]!)] : images.flatMap((image, i) => [{ type: "text", text: `Image ${i + 1}:` } as const, block(image)]);
}

const text = (value: string): BetaTextBlockParam => ({ type: "text", text: value });

function parseArgs(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface Translated {
  readonly system: BetaTextBlockParam[] | undefined;
  readonly messages: BetaMessageParam[];
  /** Which assistant turns went back without their thinking (not kept, or kept for another prefix). */
  readonly unmatchedTurns: number;
}

/**
 * Len's messages as the Messages API takes them.
 *
 * - The LEADING system messages are the top-level `system`. A system message later in the history (plan mode
 *   appends one) becomes a text block of the user message it follows — never a rewrite of `system`, which would
 *   restart the cache and invalidate every thinking block.
 * - `tool` messages are `tool_result` blocks; consecutive user-side messages are ONE user message (the API needs
 *   every result of a round in the message right after the calls), results first.
 * - An assistant turn kept in `memory` for this exact prefix is replayed verbatim, thinking included, and the
 *   synthetic call ids Len gives it (`call_<turn>_<index>`) map to the API's own `toolu_…` ids.
 */
export function toAnthropic(
  messages: readonly FireworksStreamMessage[],
  tools: readonly BetaToolUnion[] | undefined,
  memory: TurnMemory,
): Translated {
  const systemParts: string[] = [];
  let i = 0;
  while (i < messages.length && messages[i]!.role === "system") systemParts.push(messages[i++]!.content);
  const system = systemParts.length > 0 ? [text(systemParts.join("\n\n"))] : undefined;

  const out: BetaMessageParam[] = [];
  const idMap = new Map<string, string>();
  let unmatchedTurns = 0;

  const userContent = (): BetaContentBlockParam[] => {
    const last = out[out.length - 1];
    if (last?.role === "user" && Array.isArray(last.content)) return last.content as BetaContentBlockParam[];
    const content: BetaContentBlockParam[] = [];
    out.push({ role: "user", content });
    return content;
  };

  for (; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === "system") {
      userContent().push(text(m.content));
      continue;
    }
    if (m.role === "tool") {
      const id = m.toolCallId ? (idMap.get(m.toolCallId) ?? m.toolCallId) : "unknown";
      userContent().push({ type: "tool_result", tool_use_id: id, ...(m.content ? { content: m.content } : {}) });
      continue;
    }
    if (m.role === "user") {
      const content = userContent();
      if (m.content) content.push(text(m.content));
      if (m.images?.length) content.push(...imageBlocks(m.images));
      if (content.length === 0) content.push(text("(empty message)"));
      continue;
    }
    // assistant
    const calls = m.toolCalls ?? [];
    const kept = memory.get(turnKey({ system, tools, messages: out }, turnShape(m.content, calls)));
    if (kept && kept.toolUseIds.length === calls.length) {
      calls.forEach((call, index) => idMap.set(call.id, kept.toolUseIds[index]!));
      out.push({ role: "assistant", content: kept.content as BetaContentBlockParam[] });
      continue;
    }
    if (m.reasoning || calls.length > 0 || m.content) unmatchedTurns += 1;
    const content: BetaContentBlockParam[] = [];
    if (m.content) content.push(text(m.content));
    for (const call of calls) content.push({ type: "tool_use", id: call.id, name: call.name, input: parseArgs(call.argumentsJson) });
    if (content.length === 0) continue;
    out.push({ role: "assistant", content });
  }
  return { system, messages: out, unmatchedTurns };
}

/** Len's OpenAI-format declarations (`toolsForFireworks`) as Anthropic tools. */
export function toolsForAnthropic(tools: readonly Record<string, unknown>[] | undefined): BetaToolUnion[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map((t) => {
    const fn = (t.function ?? t) as { name: string; description?: string; parameters?: Record<string, unknown> };
    return {
      name: fn.name,
      ...(fn.description ? { description: fn.description } : {}),
      input_schema: (fn.parameters ?? { type: "object", properties: {} }) as { type: "object" },
    };
  });
}

// ─── THE CLIENT ────────────────────────────────────────────────────────────────────────────────────────────────

/** How many characters of a cut call Len is shown (the same as the OpenAI-format client). */
const CUT_ARGS_HEAD_CHARS = 200;

function stopOf(message: BetaMessage): FireworksStopReason {
  switch (message.stop_reason) {
    case "max_tokens":
      return { kind: "max_tokens" };
    case "refusal": {
      const details = (message as { stop_details?: { category?: string | null; explanation?: string | null } | null }).stop_details;
      return { kind: "error", error: `refusal (${details?.category ?? "no category"}): ${details?.explanation ?? ""}`.trim() };
    }
    default:
      // end_turn, tool_use, stop_sequence, pause_turn: a clean end.
      return { kind: "end_turn" };
  }
}

function errorStop(err: unknown, signal: AbortSignal): FireworksStopReason {
  if (signal.aborted) return { kind: "cancelled" };
  if (err instanceof Anthropic.APIError && typeof err.status === "number") {
    const headers = err.headers as { get?: (name: string) => string | null } | undefined;
    const wait = retryAfterMs(headers?.get?.("retry-after") ?? null);
    const code = codeForProviderError(err.status, err.message);
    return {
      kind: "error",
      error: `anthropic ${err.status}: ${err.message}`.slice(0, 600),
      httpStatus: err.status,
      ...(code ? { code } : {}),
      ...(wait !== undefined ? { retryAfterMs: wait } : {}),
    };
  }
  return { kind: "error", error: err instanceof Error ? err.message : String(err), code: "transport" };
}

export function createAnthropicStreamClient(options: AnthropicStreamClientOptions): FireworksStreamClient {
  const modelId = options.modelId ?? OPUS_BENCH_MODEL;
  const effort = options.effort ?? "high";
  const memory = options.memory ?? sharedMemory;
  let sdk: Anthropic | null = null;
  const open: OpenOpusStream =
    options.openStream ??
    ((params, opts) => {
      sdk ??= new Anthropic({ apiKey: options.apiKey, maxRetries: 0 });
      return sdk.beta.messages.stream(params, { signal: opts.signal });
    });

  return {
    modelId,
    async *stream(request: FireworksStreamRequest, opts = {}): AsyncIterableIterator<FireworksStreamEvent> {
      const signal = opts.signal ?? new AbortController().signal;
      const tools = toolsForAnthropic(request.tools);
      const { system, messages, unmatchedTurns } = toAnthropic(request.messages, tools, memory);
      if (unmatchedTurns > 0) console.warn(`[anthropic] ${unmatchedTurns} earlier turn(s) sent back without their thinking`);
      const params: MessageCreateParamsStreaming = {
        model: modelId,
        max_tokens: Math.max(request.maxOutputTokens, MIN_OUTPUT_TOKENS),
        messages,
        ...(system ? { system } : {}),
        ...(tools ? { tools, tool_choice: { type: request.toolChoice === "none" ? "none" : "auto" } } : {}),
        thinking: { type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } },
        output_config: { effort },
        cache_control: { type: "ephemeral" },
        betas: [THINKING_BINDING_BETA],
        stream: true,
      };
      if (opts.onWireBody) {
        try {
          opts.onWireBody({
            model: modelId,
            messages: messages as unknown as Record<string, unknown>[],
            ...(tools ? { tools: tools as unknown as Record<string, unknown>[] } : {}),
            toolChoice: request.toolChoice ?? "auto",
            reasoningEffort: effort,
          } satisfies WireBody);
        } catch {
          // Telemetry never touches the call.
        }
      }

      let final: BetaMessage;
      /** The tool_use blocks in order of appearance, for the live argument deltas. */
      const toolOrdinal = new Map<number, number>();
      try {
        const stream = open(params, { signal });
        for await (const event of stream) {
          if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
            const ordinal = toolOrdinal.size;
            toolOrdinal.set(event.index, ordinal);
            if (request.streamToolArgs) yield { type: "function_call_delta", index: ordinal, name: event.content_block.name, argsDelta: "" };
          } else if (event.type === "content_block_delta") {
            const d = event.delta;
            if (d.type === "text_delta") yield { type: "text_delta", text: d.text };
            else if (d.type === "thinking_delta") yield { type: "reasoning_delta", text: d.thinking };
            else if (d.type === "input_json_delta" && request.streamToolArgs) {
              const ordinal = toolOrdinal.get(event.index);
              if (ordinal !== undefined) yield { type: "function_call_delta", index: ordinal, argsDelta: d.partial_json };
            }
          }
        }
        final = await stream.finalMessage();
      } catch (err) {
        yield { type: "done", stopReason: errorStop(err, signal) };
        return;
      }

      const dropped = ((final as { input_transformations?: readonly { type?: string; reason?: string }[] | null }).input_transformations ?? [])
        .filter((t) => t.type === "thinking_dropped");
      if (dropped.length > 0) {
        console.warn(`[anthropic] ${dropped.length} thinking block(s) dropped: ${[...new Set(dropped.map((t) => t.reason))].join(", ")}`);
      }

      const stop = stopOf(final);
      const toolUses = final.content.filter((b): b is Extract<BetaContentBlock, { type: "tool_use" }> => b.type === "tool_use");
      if (stop.kind === "max_tokens") {
        // A call cut by the ceiling is named, never run (the same contract as the OpenAI-format client).
        const last = toolUses[toolUses.length - 1];
        if (last) yield { type: "function_call_cut", name: last.name, argsHead: JSON.stringify(last.input ?? {}).slice(0, CUT_ARGS_HEAD_CHARS) };
      } else {
        for (const use of toolUses) {
          const args = use.input && typeof use.input === "object" && !Array.isArray(use.input) ? (use.input as Record<string, unknown>) : {};
          yield { type: "function_call", name: use.name, args };
        }
      }

      // Keep the turn for the next call of this conversation, keyed by the prefix it answered.
      if (stop.kind === "end_turn") {
        const answerText = final.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        const shape = turnShape(
          answerText,
          toolUses.map((u) => ({ name: u.name, argumentsJson: stringifyInJsonbOrder(u.input && typeof u.input === "object" ? u.input : {}) })),
        );
        memory.set(turnKey({ system, tools, messages }, shape), { content: final.content, toolUseIds: toolUses.map((u) => u.id) });
      }

      const u = final.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      yield {
        type: "usage",
        inputTokens: u.input_tokens + cacheRead + cacheWrite,
        cachedTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        outputTokens: u.output_tokens,
        thinkingTokens: 0,
        provider: "anthropic",
        model: modelId,
      };
      yield { type: "done", stopReason: stop, servedModel: final.model };
    },
  };
}
