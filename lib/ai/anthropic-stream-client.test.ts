// @vitest-environment node
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaRawMessageStreamEvent } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it, vi } from "vitest";

import {
  createAnthropicStreamClient,
  MIN_OUTPUT_TOKENS,
  opusEffort,
  THINKING_BINDING_BETA,
  toAnthropic,
  TurnMemory,
  type OpenOpusStream,
} from "./anthropic-stream-client";
import type { FireworksStreamEvent, FireworksStreamMessage, FireworksStreamRequest } from "./fireworks-stream-client";

const TOOLS = [{ type: "function", function: { name: "Read", description: "read a file", parameters: { type: "object", properties: { path: { type: "string" } } } } }];

const request = (messages: readonly FireworksStreamMessage[], extra: Partial<FireworksStreamRequest> = {}): FireworksStreamRequest => ({
  messages,
  maxOutputTokens: 2048,
  temperature: 0.7,
  topP: 0.95,
  requestId: "project-1",
  operation: "agent_turn",
  tools: TOOLS,
  ...extra,
} as FireworksStreamRequest);

function message(content: BetaMessage["content"], extra: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content,
    stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 },
    ...extra,
  } as BetaMessage;
}

/** A fake SDK stream: yields `events`, then resolves `final` (or throws `error` when iterated). */
function fake(final: BetaMessage, events: BetaRawMessageStreamEvent[] = [], error?: unknown) {
  const calls: Parameters<OpenOpusStream>[0][] = [];
  const open: OpenOpusStream = (params) => {
    calls.push(structuredClone(params));
    return {
      async *[Symbol.asyncIterator]() {
        if (error) throw error;
        for (const e of events) yield e;
      },
      finalMessage: async () => final,
    };
  };
  return { open, calls };
}

async function drain(events: AsyncIterableIterator<FireworksStreamEvent>): Promise<FireworksStreamEvent[]> {
  const out: FireworksStreamEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

const THINKING = { type: "thinking", thinking: "plan", signature: "sig-1" } as const;
const SYSTEM: FireworksStreamMessage = { role: "system", content: "you are Len" };
const ASK: FireworksStreamMessage = { role: "user", content: "read index.html" };

describe("the request Opus gets", () => {
  it("caches, thinks adaptively with drop_block, keeps the effort, and sends no sampling parameters", async () => {
    const { open, calls } = fake(message([{ type: "text", text: "hi", citations: null }]));
    const c = createAnthropicStreamClient({ apiKey: "k", openStream: open, memory: new TurnMemory(), effort: "high" });
    await drain(c.stream(request([SYSTEM, ASK])));
    const p = calls[0]! as unknown as Record<string, unknown>;
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.cache_control).toEqual({ type: "ephemeral" });
    expect(p.thinking).toEqual({ type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    expect(p.output_config).toEqual({ effort: "high" });
    expect(p.betas).toEqual([THINKING_BINDING_BETA]);
    expect(p.max_tokens).toBe(MIN_OUTPUT_TOKENS);
    expect(p).not.toHaveProperty("temperature");
    expect(p).not.toHaveProperty("top_p");
    expect(p.tool_choice).toEqual({ type: "auto" });
    expect(p.system).toEqual([{ type: "text", text: "you are Len" }]);
    expect(p.tools).toEqual([{ name: "Read", description: "read a file", input_schema: TOOLS[0]!.function.parameters }]);
  });

  it("the close-out (toolChoice none) is never forced, and a larger ceiling is kept", async () => {
    const { open, calls } = fake(message([{ type: "text", text: "done", citations: null }]));
    const c = createAnthropicStreamClient({ apiKey: "k", openStream: open, memory: new TurnMemory() });
    await drain(c.stream(request([SYSTEM, ASK], { toolChoice: "none", maxOutputTokens: 40_000 })));
    expect(calls[0]!.tool_choice).toEqual({ type: "none" });
    expect(calls[0]!.max_tokens).toBe(40_000);
  });

  it("opusEffort: high by default, refuses a typo", () => {
    expect(opusEffort(undefined)).toBe("high");
    expect(opusEffort(" xhigh ")).toBe("xhigh");
    expect(() => opusEffort("hihg")).toThrow(/not one of/);
  });
});

describe("toAnthropic — Len's history as the Messages API takes it", () => {
  it("tool results merge into one user message; a later system message is a text block, never a new system", () => {
    const r = toAnthropic(
      [
        SYSTEM,
        ASK,
        { role: "assistant", content: "", toolCalls: [{ id: "call_1_0", name: "Read", argumentsJson: '{"path":"a"}' }, { id: "call_1_1", name: "Read", argumentsJson: '{"path":"b"}' }] },
        { role: "tool", toolCallId: "call_1_0", content: "A" },
        { role: "tool", toolCallId: "call_1_1", content: "B" },
        { role: "system", content: "plan mode" },
      ],
      undefined,
      new TurnMemory(),
    );
    expect(r.system).toEqual([{ type: "text", text: "you are Len" }]);
    expect(r.messages).toHaveLength(3);
    expect(r.messages[1]).toEqual({
      role: "assistant",
      content: [
        { type: "tool_use", id: "call_1_0", name: "Read", input: { path: "a" } },
        { type: "tool_use", id: "call_1_1", name: "Read", input: { path: "b" } },
      ],
    });
    expect(r.messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "call_1_0", content: "A" },
        { type: "tool_result", tool_use_id: "call_1_1", content: "B" },
        { type: "text", text: "plan mode" },
      ],
    });
    expect(r.unmatchedTurns).toBe(1);
  });

  it("several images are labelled, as the OpenAI-format client does", () => {
    const img = { mimeType: "image/png", dataBase64: "AAAA" };
    const r = toAnthropic([{ role: "user", content: "look", images: [img, img] }], undefined, new TurnMemory());
    const content = r.messages[0]!.content as { type: string; text?: string }[];
    expect(content.map((b) => b.type)).toEqual(["text", "text", "image", "text", "image"]);
    expect(content[1]!.text).toBe("Image 1:");
  });
});

describe("preserved thinking — Opus's turn comes back as the API returned it", () => {
  it("replays the kept turn verbatim (thinking + toolu ids) and maps Len's synthetic ids", async () => {
    const memory = new TurnMemory();
    const first = fake(message([THINKING as never, { type: "tool_use", id: "toolu_A", name: "Read", input: { path: "index.html" } } as never]));
    const c1 = createAnthropicStreamClient({ apiKey: "k", openStream: first.open, memory });
    const events = await drain(c1.stream(request([SYSTEM, ASK])));
    expect(events.find((e) => e.type === "function_call")).toEqual({ type: "function_call", name: "Read", args: { path: "index.html" } });
    expect(memory.size).toBe(1);

    // Len sends the turn back the way the bridge writes it: synthetic id, args as JSON.
    const second = fake(message([{ type: "text", text: "done", citations: null }]));
    const c2 = createAnthropicStreamClient({ apiKey: "k", openStream: second.open, memory });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await drain(
      c2.stream(
        request([
          SYSTEM,
          ASK,
          { role: "assistant", content: "", reasoning: "plan", toolCalls: [{ id: "call_1_0", name: "Read", argumentsJson: '{"path":"index.html"}' }] },
          { role: "tool", toolCallId: "call_1_0", content: "<html>" },
        ]),
      ),
    );
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/without their thinking/));
    warn.mockRestore();
    const msgs = second.calls[0]!.messages;
    expect(msgs[1]).toEqual({ role: "assistant", content: [THINKING, { type: "tool_use", id: "toolu_A", name: "Read", input: { path: "index.html" } }] });
    expect(msgs[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_A", content: "<html>" }] });
  });

  it("an edited prefix misses: the turn goes back without thinking, and is counted", async () => {
    const memory = new TurnMemory();
    const first = fake(message([THINKING as never, { type: "tool_use", id: "toolu_A", name: "Read", input: { path: "x" } } as never]));
    await drain(createAnthropicStreamClient({ apiKey: "k", openStream: first.open, memory }).stream(request([SYSTEM, ASK])));
    const r = toAnthropic(
      [
        SYSTEM,
        { role: "user", content: "read index.html — edited" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_1_0", name: "Read", argumentsJson: '{"path":"x"}' }] },
        { role: "tool", toolCallId: "call_1_0", content: "X" },
      ],
      [{ name: "Read", description: "read a file", input_schema: TOOLS[0]!.function.parameters as { type: "object" } }],
      memory,
    );
    expect(r.unmatchedTurns).toBe(1);
    expect((r.messages[1]!.content as { type: string }[]).some((b) => b.type === "thinking")).toBe(false);
  });

  it("a turn cut by max_tokens is not kept and its call is named, never run", async () => {
    const memory = new TurnMemory();
    const { open } = fake(message([{ type: "tool_use", id: "toolu_B", name: "Read", input: { path: "big" } } as never], { stop_reason: "max_tokens" }));
    const events = await drain(createAnthropicStreamClient({ apiKey: "k", openStream: open, memory }).stream(request([SYSTEM, ASK])));
    expect(events.some((e) => e.type === "function_call")).toBe(false);
    expect(events.find((e) => e.type === "function_call_cut")).toMatchObject({ name: "Read" });
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "max_tokens" } });
    expect(memory.size).toBe(0);
  });
});

describe("events, usage and errors", () => {
  it("streams text and thinking, then usage with the cache read and write apart", async () => {
    const { open } = fake(message([{ type: "text", text: "hola", citations: null }]), [
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } } as never,
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "hola" } } as never,
    ]);
    const events = await drain(createAnthropicStreamClient({ apiKey: "k", openStream: open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK])));
    expect(events.slice(0, 2)).toEqual([
      { type: "reasoning_delta", text: "hmm" },
      { type: "text_delta", text: "hola" },
    ]);
    expect(events.find((e) => e.type === "usage")).toEqual({
      type: "usage",
      inputTokens: 100 + 2000 + 300,
      cachedTokens: 2000,
      cacheWriteTokens: 300,
      outputTokens: 50,
      thinkingTokens: 0,
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "end_turn" }, servedModel: "claude-opus-5-5" });
  });

  it("live tool-argument deltas when Len asks for them", async () => {
    const { open } = fake(message([{ type: "tool_use", id: "toolu_C", name: "Read", input: { path: "a" } } as never]), [
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_C", name: "Read", input: {} } } as never,
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"path"' } } as never,
    ]);
    const events = await drain(
      createAnthropicStreamClient({ apiKey: "k", openStream: open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK], { streamToolArgs: true } as never)),
    );
    expect(events.slice(0, 2)).toEqual([
      { type: "function_call_delta", index: 0, name: "Read", argsDelta: "" },
      { type: "function_call_delta", index: 0, argsDelta: '{"path"' },
    ]);
  });

  it("a refusal is an error, not a clean end", async () => {
    const { open } = fake(message([], { stop_reason: "refusal" as never }));
    const events = await drain(createAnthropicStreamClient({ apiKey: "k", openStream: open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK])));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error" } });
  });

  it("an API error carries its status and code; anything else is transport", async () => {
    const apiError = Anthropic.APIError.generate(429, { error: { type: "rate_limit_error", message: "slow down" } }, "slow down", new Headers({ "retry-after": "3" }));
    const a = await drain(createAnthropicStreamClient({ apiKey: "k", openStream: fake(message([]), [], apiError).open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK])));
    expect(a.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", httpStatus: 429, retryAfterMs: 3000 } });
    const b = await drain(createAnthropicStreamClient({ apiKey: "k", openStream: fake(message([]), [], new Error("socket hang up")).open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK])));
    expect(b.at(-1)).toEqual({ type: "done", stopReason: { kind: "error", error: "socket hang up", code: "transport" } });
  });

  it("an aborted call is cancelled", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const events = await drain(
      createAnthropicStreamClient({ apiKey: "k", openStream: fake(message([]), [], new Error("aborted")).open, memory: new TurnMemory() }).stream(request([SYSTEM, ASK]), { signal: ctrl.signal }),
    );
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "cancelled" } });
  });
});
