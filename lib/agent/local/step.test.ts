// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "@/lib/ai-gateway";
import type { LedgerEntry } from "@/lib/credit-ledger";
import { LOCAL_CONTRACT, type LocalCall } from "./contract";
import { localPrompt } from "./prompt";
import { runLocalStep, stepMessages, type StepDeps } from "./step";
import { localTools } from "./tools";

const SECRET = "the-text-of-a-file-7731";
const call = (more: Partial<LocalCall> = {}): LocalCall => ({
  v: LOCAL_CONTRACT, id: "call-0001", chat: "chat-1", mode: "len", kind: "step", plan: false, shell: "bash",
  place: { cwd: "/c/shop", platform: "Windows 11", instructions: "Use tabs." }, extras: [],
  messages: [{ role: "user", content: SECRET }], ...more,
});
const usage: StreamEvent = { type: "usage", inputTokens: 1000, outputTokens: 100, cachedTokens: 800, thinkingTokens: 10, provider: "deepinfra" } as StreamEvent;
const done: StreamEvent = { type: "done", stopReason: { kind: "end_turn" } };
const fails = (code: string, more = {}): StreamEvent => ({ type: "done", stopReason: { kind: "error", error: "x", code, ...more } }) as StreamEvent;

function made(tries: StreamEvent[][], fellBack = false) {
  const opened: string[] = [];
  const asked: Record<string, unknown>[] = [];
  const charges: { due: number; entry: LedgerEntry }[] = [];
  const stream = (how: string) => async function* () { opened.push(how); yield* tries.shift() ?? []; };
  const deps = {
    brain: (o: Record<string, unknown>) => {
      asked.push(o);
      return {
        openStream: stream("step"), closeOut: stream("close"), modelId: "m", creditRate: () => "deepseek-flash-4p1",
        providersUsed: () => [], billingAdjustment: () => ({ minus: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0 }, extraCached: 0 }),
        fellBack: () => fellBack, firstProvider: () => "deepinfra", lastProvider: () => "fireworks",
      };
    },
    charge: async (_u: string, due: number, entry: LedgerEntry) => { charges.push({ due, entry }); return due; },
    balance: async () => 500,
    sleep: async () => {},
  } as unknown as StepDeps;
  const lines: Record<string, unknown>[] = [];
  const run = (c = call(), signal = new AbortController().signal) =>
    runLocalStep({ userId: "ana", call: c, personal: null, effort: null }, (l) => lines.push(l as Record<string, unknown>), signal, deps);
  return { run, lines, charges, opened, asked };
}
afterEach(() => vi.restoreAllMocks());

describe("one call to the model", () => {
  it("passes what it says, charges once and ends", async () => {
    const m = made([[{ type: "text_delta", text: "Hola" }, usage, done]]);
    await m.run();
    expect(m.lines.map((l) => l.type)).toEqual(["text_delta", "usage", "charged", "done"]);
    expect(m.charges).toHaveLength(1);
    expect(m.charges[0]).toMatchObject({ due: expect.any(Number), entry: { surface: "local_agent", outcome: "ok", refId: "call-0001", projectId: null } });
    expect(m.charges[0]!.due).toBeGreaterThan(0);
    expect(m.lines[2]).toMatchObject({ centicredits: m.charges[0]!.due, balance: 500 });
  });

  it("🔴 neither the ledger nor the log has the text", async () => {
    const said: unknown[] = [];
    for (const how of ["log", "warn", "error"] as const) vi.spyOn(console, how).mockImplementation((...a) => void said.push(a));
    const m = made([[{ type: "text_delta", text: SECRET }, usage, done]]);
    await m.run();
    expect(JSON.stringify([said, m.charges])).not.toContain(SECRET);
  });

  it("tries again what wrote nothing, and what fails without an answer isn't paid", async () => {
    const m = made([[fails("server")], [fails("server")], [{ type: "text_delta", text: "a" }, usage, done]]);
    await m.run();
    expect(m.opened).toHaveLength(3);
    expect(m.lines.filter((l) => l.type === "done")).toHaveLength(1);
    const bad = made([[fails("auth")]]);
    await bad.run();
    expect(bad.opened).toHaveLength(1);
    expect(bad.charges).toHaveLength(0);
    expect(bad.lines.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error" } });
  });

  it("doesn't try again what had begun to write: that is the loop's", async () => {
    const m = made([[{ type: "text_delta", text: "a" }, fails("server")]]);
    await m.run();
    expect(m.opened).toHaveLength(1);
  });

  it("stopped half way, what was written is paid", async () => {
    const m = made([[{ type: "text_delta", text: "x".repeat(700) }]]);
    await m.run();
    expect(m.charges).toHaveLength(1);
    expect(m.charges[0]!.entry.outcome).toBe("cancelled");
  });

  it("the chat's next call begins where the last one had to go", async () => {
    await made([[usage, done]], true).run(call({ chat: "moved" }));
    const next = made([[usage, done]]);
    await next.run(call({ chat: "moved" }));
    expect(next.asked[0]!.preferredProvider).toBe("fireworks");
    expect(next.asked[0]!.requestId).toBe("local-moved");
  });

  it("a close can't use tools and has the same ones", async () => {
    const m = made([[usage, done]]);
    await m.run(call({ kind: "close" }));
    expect(m.opened).toEqual(["close"]);
    expect(m.asked[0]!.tools).toEqual(localTools("bash", []));
  });
});

describe("what the model is told", () => {
  const place = call().place;
  it("the same prefix in every call of a chat", () => {
    const one = stepMessages(call(), "Soy Ana");
    const two = stepMessages(call({ id: "call-0002", messages: [...call().messages, { role: "assistant", content: "ya" }] }), "Soy Ana");
    expect(two.slice(0, one.length)).toEqual(one);
  });
  it("planning goes behind, and leaves what was there", () => {
    const plan = stepMessages(call({ plan: true }), null);
    expect(plan.slice(0, 2)).toEqual(stepMessages(call(), null));
    expect(plan.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("PLAN MODE") });
  });
  it("speaks of a folder, never of a project of OpenLen's", () => {
    expect(localPrompt({ place, shell: "bash", personal: null })).toContain("Everything you say reaches the user as you say it, not only your final answer: use the language of their current request");
    const said = JSON.stringify([localPrompt({ place, shell: "powershell", personal: null }), localTools("powershell", [])]);
    expect(said).not.toMatch(/website|canvas|lienzo|E2B|subdomain|whole site|site root|view_page|\/index\.html/i);
    expect(localPrompt({ place, shell: "bash", personal: "Trátame de tú" })).toMatch(/Trátame de tú[\s\S]*Use tabs\./);
  });
  it("one command tool, the shell's, and the app's own at the end", () => {
    const extra = { name: "mcp__len-desktop__start_chat", description: "d", parameters: { type: "object" } };
    const names = localTools("powershell", [extra]).map((t) => t.name);
    expect(names).toEqual(["Read", "Edit", "MultiEdit", "Write", "Grep", "Glob", "powershell", "bash_output", "kill_shell", "ask_user_question", "exit_plan_mode", "todo_write", "web_search", "web_fetch", extra.name]);
  });
});
