// THE CALLS UNDER WAY of the Lens that work on people's computers. A call belongs to its person and its id, not to the
// request that asked for it: if the line is cut it goes on to its end, and asked for again within two minutes with the same
// id it is the same answer, neither made nor paid twice. Only in this process' memory, never on disk: a deploy loses it.

export const MAX_AT_ONCE = 3;
export const KEPT_MS = 120_000;
const ALIVE_MS = 10_000;
const MAX_UNBORN = 5_000;

export type CallRun = (say: (line: unknown) => void, signal: AbortSignal) => Promise<void>;

interface Call {
  readonly digest: string;
  readonly lines: string[];
  readonly abort: AbortController;
  readonly heard: Set<() => void>;
  over: boolean;
}

export class LocalCalls {
  private readonly calls = new Map<string, Call>();
  private readonly running = new Map<string, number>();
  /** Stopped before they began: the word to stop is shorter than the call, and arrives first. */
  private readonly unborn = new Set<string>();

  constructor(private readonly keptMs = KEPT_MS) {}

  private static key(userId: string, id: string): string {
    return `${userId}\n${id}`;
  }

  /** What that id was asked for with, if it is still here: `digest` equal, it can be followed. */
  known(userId: string, id: string): string | null {
    return this.calls.get(LocalCalls.key(userId, id))?.digest ?? null;
  }

  /** False: that person already has as many as they can. */
  start(userId: string, id: string, digest: string, run: CallRun): boolean {
    const now = this.running.get(userId) ?? 0;
    if (now >= MAX_AT_ONCE) return false;
    this.running.set(userId, now + 1);
    const call: Call = { digest, lines: [], abort: new AbortController(), heard: new Set(), over: false };
    const key = LocalCalls.key(userId, id);
    this.calls.set(key, call);
    if (this.unborn.delete(key)) run = async (say) => say({ type: "done", stopReason: { kind: "cancelled" } });
    const say = (line: unknown) => {
      call.lines.push(`${JSON.stringify(line)}\n`);
      for (const hear of [...call.heard]) hear();
    };
    void run(say, call.abort.signal)
      .catch(() => say({ type: "done", stopReason: { kind: "error", error: "the call failed", code: "server" } }))
      .finally(() => {
        call.over = true;
        const left = (this.running.get(userId) ?? 1) - 1;
        if (left > 0) this.running.set(userId, left);
        else this.running.delete(userId);
        for (const hear of [...call.heard]) hear();
        setTimeout(() => {
          if (this.calls.get(key) === call) this.calls.delete(key);
        }, this.keptMs).unref?.();
      });
    return true;
  }

  /** The person stopped it: nothing more is asked of the provider. */
  stop(userId: string, id: string): void {
    const key = LocalCalls.key(userId, id);
    const call = this.calls.get(key);
    if (call) return call.abort.abort();
    if (id.length > 64 || this.unborn.size >= MAX_UNBORN) return;
    this.unborn.add(key);
    setTimeout(() => this.unborn.delete(key), this.keptMs).unref?.();
  }

  /** All its lines, from the first, and then as they come. Whoever stops reading leaves the call going. */
  follow(userId: string, id: string): ReadableStream<Uint8Array> | null {
    const call = this.calls.get(LocalCalls.key(userId, id));
    if (!call) return null;
    const bytes = new TextEncoder();
    let at = 0;
    let leave = () => {};
    return new ReadableStream<Uint8Array>({
      start(controller) {
        const more = () => {
          while (at < call.lines.length) controller.enqueue(bytes.encode(call.lines[at++]!));
          if (call.over) {
            leave();
            controller.close();
          }
        };
        const alive = setInterval(() => controller.enqueue(bytes.encode("\n")), ALIVE_MS);
        leave = () => {
          clearInterval(alive);
          call.heard.delete(more);
        };
        call.heard.add(more);
        more();
      },
      cancel: () => leave(),
    });
  }
}

/** One for the process, also when Next loads the module again. */
export function localCalls(): LocalCalls {
  const all = globalThis as { __openlenLocalCalls?: LocalCalls };
  return (all.__openlenLocalCalls ??= new LocalCalls());
}
