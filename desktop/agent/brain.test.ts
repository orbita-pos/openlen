import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalLine } from "@/lib/agent/local/contract";
import { Brain, type CallShape } from "./brain";
import type { Host } from "./rpc";

afterEach(() => vi.useRealTimers());
type Try = { after?: number; lines?: LocalLine[]; status: number; code?: string };
const DONE = { type: "done", stopReason: { kind: "completed" } } as unknown as LocalLine;

async function ask(tries: Try[]) {
  vi.useFakeTimers();
  const ids: string[] = [];
  const waits: number[] = [];
  const host = { notify() {}, request: async (_: string, { id }: { id: string }) => {
    ids.push(id);
    const { after = 0, lines = [], ...said } = tries.shift() ?? { status: 0 };
    vi.setSystemTime(Date.now() + after);
    for (const line of lines) brain.line(id, line);
    return said;
  } } as unknown as Host;
  const brain: Brain = new Brain({ host, contract: 1, shape: () => ({}) as CallShape, charged() {}, used() {}, wait: async (ms) => { waits.push(ms); vi.setSystemTime(Date.now() + ms); } });
  const heard = [];
  for await (const line of brain.open("step", [], new AbortController().signal)) heard.push(line);
  return { ids, waits, heard, refusal: brain.refusal };
}

describe("a call that is cut", () => {
  it("🔴 however long it had been, it is asked for again with its id", async () => {
    const { ids, heard, refusal } = await ask([{ after: 170_000, status: 0 }, { lines: [DONE], status: 200 }]);
    expect([ids.length, new Set(ids).size, heard.length, refusal]).toEqual([2, 1, 1, null]);
  });
  it("without a network it gives up soon", async () => {
    const { ids, refusal } = await ask([]);
    expect([ids.length, refusal]).toEqual([4, "network"]);
  });
  it("🔴 with the person's other chats using all of them, it waits its turn, and not for ever", async () => {
    const busy: Try = { status: 429, code: "busy" };
    const { ids, refusal, waits } = await ask([busy, busy, busy, busy, busy, busy, { lines: [DONE], status: 200 }]);
    expect([ids.length, refusal, waits]).toEqual([7, null, Array(6).fill(3_000)]);
    expect((await ask(Array(500).fill(busy))).refusal).toBe("busy");
  });
});
