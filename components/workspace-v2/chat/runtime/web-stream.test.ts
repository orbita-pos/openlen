import { expect, it } from "vitest";
import { readWebFrames } from "./web-stream";

it("keeps complete SSE frames and preserves unknown metadata across split bytes", async () => {
  const bytes = new TextEncoder().encode('event: turno\ndata: {"conversationId":"🌱"}\n\nevent: unknown\ndata: broken\n\nevent: future\ndata: {}\n\nevent: done\ndata: {"mutoDurable":true,"centicredits":7}\n\ndata: {}');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes.slice(0, 50)) controller.enqueue(Uint8Array.of(byte));
      controller.enqueue(bytes.slice(50));
      controller.close();
    },
  });
  const events = [];
  for await (const frame of readWebFrames(stream)) events.push(frame);
  expect(events).toEqual([
    { evName: "turno", payload: { conversationId: "🌱" } },
    { evName: "future", payload: {} },
    { evName: "done", payload: { mutoDurable: true, centicredits: 7 } },
  ]);
  expect(stream.locked).toBe(false);
});

it("propagates broken connections for server recovery", async () => {
  const stream = new ReadableStream<Uint8Array>({ start(c) { c.error(new Error("broken")); } });
  await expect(readWebFrames(stream).next()).rejects.toThrow("broken");
  expect(stream.locked).toBe(false);
});
