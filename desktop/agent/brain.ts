// THE MODEL, from here: each call goes to the app, which is who has the key, and comes back a line at a time. If the network is
// cut the same call is asked for again with its same id, and the server gives the same answer without charging it twice.
import { randomUUID } from "node:crypto";
import type { Message, StreamEvent } from "@/lib/ai-gateway";
import type { LocalCall, LocalLine } from "@/lib/agent/local/contract";
import type { Host } from "./rpc";

/** Below what the server takes, with room for the rest of the message. */
const MAX_IMAGES = 6 * 1024 * 1024;
const WAITS = [1_000, 4_000, 12_000];
const KEPT_MS = 110_000;
/** Somebody's other chats are using all their calls: it waits its turn, five minutes at most. */
const BUSY_MS = 3_000;
const BUSY_TRIES = 100;
const LEFT_OUT = "[An image that was here was left out to make room.]";

/** Why the server doesn't answer: none of these gets better by asking again. */
export type Refusal = "unauthorized" | "off" | "update_app" | "too_big" | "invalid" | "no_credits" | "plan" | "busy" | "network" | "server";
const REFUSALS = new Set<string>(["unauthorized", "off", "update_app", "too_big", "invalid", "no_credits", "plan", "busy"]);

export type CallShape = Omit<LocalCall, "v" | "id" | "kind" | "messages" | "unlock">;
interface Options {
  readonly host: Host;
  readonly contract: number;
  /** As the chat is when each call is made. */
  shape(): CallShape;
  charged(centicredits: number, balance: number): void;
  used(inputTokens: number): void;
  wait?(ms: number, signal: AbortSignal): Promise<void>;
}

export class Brain {
  private readonly heard = new Map<string, (line: LocalLine) => void>();
  refusal: Refusal | null = null;

  constructor(private readonly o: Options) {}

  /** A line the app passes on. */
  line(id: unknown, line: unknown): void {
    this.heard.get(String(id))?.(line as LocalLine);
  }

  async *open(kind: LocalCall["kind"], messages: readonly Message[], signal: AbortSignal, unlock?: "high"): AsyncGenerator<StreamEvent> {
    const id = randomUUID();
    const call: LocalCall = { v: this.o.contract, id, kind, ...this.o.shape(), messages: fit(messages), ...(unlock ? { unlock } : {}) };
    /** What was passed on already: said again, it isn't passed on twice. */
    const told: string[] = [];
    /** From the cut, not from the beginning: the server keeps the answer from when it ends. */
    let until = 0;
    let busy = 0;
    this.refusal = null;
    for (let attempt = 0; ; attempt += 1) {
      const before = told.length;
      const lines = new Lines<LocalLine>();
      this.heard.set(id, (line) => lines.push(line));
      const stop = () => {
        this.o.host.notify("_openlen/stop", { id });
        lines.end();
      };
      signal.addEventListener("abort", stop, { once: true });
      let result: { status: number; code?: string } = { status: 0 };
      if (signal.aborted) stop();
      else
        this.o.host.request<typeof result>("_openlen/call", { id, body: call }).then(
          (r) => ((result = r), lines.end()),
          () => lines.end(),
        );
      try {
        let at = 0;
        for await (const line of lines) {
          if (signal.aborted) break;
          const said = JSON.stringify(line);
          if (at < told.length) {
            // The server began again from nothing: what was written no longer holds.
            if (told[at] !== said) {
              this.o.host.notify("_openlen/stop", { id });
              yield { type: "done", stopReason: { kind: "error", error: "the answer began again", code: "transport" } };
              return;
            }
            at += 1;
            continue;
          }
          told.push(said);
          at += 1;
          if (line.type === "charged") {
            this.o.charged(line.centicredits, line.balance);
            continue;
          }
          if (line.type === "usage") this.o.used(line.inputTokens);
          yield line;
          if (line.type === "done") return;
        }
      } finally {
        signal.removeEventListener("abort", stop);
        this.heard.delete(id);
      }
      if (signal.aborted) return yield { type: "done", stopReason: { kind: "cancelled" } };
      if (result.code === "busy" && (busy += 1) < BUSY_TRIES) {
        attempt -= 1;
        await (this.o.wait ?? pause)(BUSY_MS, signal);
        continue;
      }
      if (until === 0 || told.length > before) {
        until = Date.now() + KEPT_MS;
        attempt = 0;
      }
      if (result.code && REFUSALS.has(result.code)) this.refusal = result.code as Refusal;
      else if (result.status >= 400 && result.status < 500) this.refusal = "server";
      else if (attempt >= WAITS.length || Date.now() + WAITS[attempt]! > until) this.refusal = result.status >= 500 ? "server" : "network";
      if (this.refusal) return yield { type: "done", stopReason: { kind: "error", error: this.refusal } };
      await (this.o.wait ?? pause)(WAITS[attempt]!, signal);
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const over = () => (clearTimeout(clock), signal.removeEventListener("abort", over), done());
    const clock = setTimeout(over, ms);
    signal.addEventListener("abort", over);
  });
}

/** Only what the model reads, and of the images, the latest that fit. */
export function fit(messages: readonly Message[]): Message[] {
  let room = MAX_IMAGES;
  const out: Message[] = [];
  for (const m of [...messages].reverse()) {
    const { role, content, functionCalls, functionResponses, images, reasoning } = m;
    const size = (images ?? []).reduce((n, i) => n + i.dataBase64.length, 0);
    const fits = size <= room;
    room = fits ? room - size : 0;
    out.push({
      role,
      content: fits ? content : [content, LEFT_OUT].filter(Boolean).join("\n"),
      ...(functionCalls?.length ? { functionCalls } : {}),
      ...(functionResponses?.length ? { functionResponses } : {}),
      ...(images?.length && fits ? { images } : {}),
      ...(reasoning ? { reasoning } : {}),
    });
  }
  return out.reverse();
}

class Lines<T> {
  private readonly ready: T[] = [];
  private over = false;
  private wake = () => {};
  push(line: T): void {
    this.ready.push(line);
    this.wake();
  }
  end(): void {
    this.over = true;
    this.wake();
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      if (this.ready.length > 0) yield this.ready.shift()!;
      else if (this.over) return;
      else await new Promise<void>((wake) => (this.wake = wake));
    }
  }
}
