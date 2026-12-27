// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { LocalCalls, MAX_AT_ONCE } from "./calls";

const text = async (s: ReadableStream<Uint8Array> | null) => new Response(s).text();
const gate = () => {
  let open = () => {};
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};

describe("the calls under way", () => {
  it("asked for again it is the same answer, made once", async () => {
    const calls = new LocalCalls();
    const run = vi.fn(async (say: (l: unknown) => void) => { say({ n: 1 }); say({ n: 2 }); });
    calls.start("ana", "call-0001", "d", run);
    const whole = '{"n":1}\n{"n":2}\n';
    expect(await text(calls.follow("ana", "call-0001"))).toBe(whole);
    expect(calls.known("ana", "call-0001")).toBe("d");
    expect(await text(calls.follow("ana", "call-0001"))).toBe(whole);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("🔴 stopped before it began, it isn't made", async () => {
    const calls = new LocalCalls();
    const run = vi.fn(async () => {});
    calls.stop("ana", "call-0001");
    calls.start("eva", "call-0001", "d", run);
    expect(run).toHaveBeenCalledTimes(1);
    calls.start("ana", "call-0001", "d", run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await text(calls.follow("ana", "call-0001"))).toContain("cancelled");
  });

  it("🔴 is only its person's", () => {
    const calls = new LocalCalls();
    calls.start("ana", "call-0001", "d", async () => {});
    expect(calls.known("eva", "call-0001")).toBeNull();
    expect(calls.follow("eva", "call-0001")).toBeNull();
  });

  it("goes on when nobody reads, and only stops when it is told to", async () => {
    const calls = new LocalCalls();
    const g = gate();
    let cut: AbortSignal | undefined;
    calls.start("ana", "call-0001", "d", async (say, signal) => { cut = signal; say({ n: 1 }); await g.wait; say({ n: 2 }); });
    const reader = calls.follow("ana", "call-0001")!.getReader();
    await reader.read();
    await reader.cancel();
    expect(cut?.aborted).toBe(false);
    g.open();
    expect(await text(calls.follow("ana", "call-0001"))).toBe('{"n":1}\n{"n":2}\n');
    calls.start("ana", "call-0002", "d", async (_say, signal) => { cut = signal; await new Promise(() => {}); });
    calls.stop("eva", "call-0002");
    expect(cut?.aborted).toBe(false);
    calls.stop("ana", "call-0002");
    expect(cut?.aborted).toBe(true);
  });

  it("three at once, and the place comes back when one ends or breaks", async () => {
    const calls = new LocalCalls();
    const g = gate();
    for (let i = 0; i < MAX_AT_ONCE; i++) expect(calls.start("ana", `call-000${i}`, "d", async () => { await g.wait; throw new Error("the text of a file"); })).toBe(true);
    expect(calls.start("ana", "call-0009", "d", async () => {})).toBe(false);
    expect(calls.start("eva", "call-0009", "d", async () => {})).toBe(true);
    g.open();
    const said = await text(calls.follow("ana", "call-0000"));
    expect(said).toContain('"kind":"error"');
    expect(said).not.toContain("the text of a file");
    await vi.waitFor(() => expect(calls.start("ana", "call-0010", "d", async () => {})).toBe(true));
  });

  it("is forgotten after a while", async () => {
    const calls = new LocalCalls(20);
    calls.start("ana", "call-0001", "d", async () => {});
    await vi.waitFor(() => expect(calls.known("ana", "call-0001")).toBeNull());
  });
});
