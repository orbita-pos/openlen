// THE LINE WITH THE APP: JSON-RPC, one message a line, both ways. It is what the ACP says for a program's input and output.
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

export class RpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
export interface Host {
  request<T = unknown>(method: string, params: unknown): Promise<T>;
  notify(method: string, params: unknown): void;
}
export type Handler = (method: string, params: Record<string, unknown>) => unknown;

export function connect(input: Readable, output: Writable, handle: Handler, closed: () => void): Host {
  let last = 0;
  const waiting = new Map<number, { yes(v: never): void; no(e: Error): void }>();
  const send = (message: object) => output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on("line", (line) => {
    let said: { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { code: number; message: string } };
    try {
      said = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof said.method === "string") {
      const { id, method } = said;
      const params = (said.params ?? {}) as Record<string, unknown>;
      // In the order they come: what a handler does before its first wait is done before the next line is read.
      const answer = (async () => handle(method, params))();
      answer.then(
        (result) => id !== undefined && send({ id, result: result ?? null }),
        (err: unknown) => id !== undefined && send({ id, error: err instanceof RpcError ? { code: err.code, message: err.message } : { code: -32603, message: err instanceof Error ? err.message : "failed" } }),
      );
      return;
    }
    const asked = waiting.get(said.id as number);
    waiting.delete(said.id as number);
    if (said.error) asked?.no(new RpcError(said.error.code, said.error.message));
    else asked?.yes(said.result as never);
  });
  lines.on("close", () => {
    for (const asked of waiting.values()) asked.no(new RpcError(-32000, "closed"));
    waiting.clear();
    closed();
  });
  return {
    notify: (method, params) => void send({ method, params }),
    request: (method, params) =>
      new Promise((yes, no) => {
        last += 1;
        waiting.set(last, { yes, no });
        send({ id: last, method, params });
      }),
  };
}
