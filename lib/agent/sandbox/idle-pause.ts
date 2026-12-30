// THE BOX RESTS WHILE LEN SPARK THINKS (spec local 2026-12-29-len-spark-aun-mas-barato-hallazgos). E2B charges a
// box for every second it is on, and in a Spark turn most of those seconds pass between commands, with the model
// writing or looking at the page. A handle that has gone `IDLE_PAUSE_MS` without being used pauses its box, and
// the next use resumes it first: nobody above it (sandbox-terminal.ts) knows. Its files, its memory and its
// processes come back as they were; network connections don't.
//
// Only a turn whose `mode` is `mini` gets it (choose.ts), and it stops for good (`stayAwake`) when a turn of
// another mode joins the box. `OPENLEN_SPARK_IDLE_PAUSE=0` turns it off. Len's boxes never come through here.

import type { SandboxHandle } from "./driver";

/** How long without a command before the box pauses. Measured 29/12 over 20 pauses of 5 real boxes: pausing takes
 *  0.4 s (0.8 to 1.1 the first time), resuming 0.3 s, and E2B's own `execution_time` leaves out what it slept. */
export const IDLE_PAUSE_MS = 10_000;

/** A resume that fails is tried once more after this. */
const RESUME_AGAIN_MS = 1_000;

export function idlePauseOn(mode: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return mode === "mini" && env.OPENLEN_SPARK_IDLE_PAUSE?.trim() !== "0";
}

export interface IdlePauseOptions {
  /** Brings the paused box back; its network is the one it had. */
  readonly resume: () => Promise<SandboxHandle>;
  /** Asked right before pausing, with the box itself (using it doesn't count as a use): is nothing of the turn
   *  running or unsaved in it? */
  readonly mayPause: (box: SandboxHandle) => Promise<boolean>;
  readonly now: () => number;
  readonly log: (line: string) => void;
  readonly idleMs?: number;
}

export class IdlePausingHandle implements SandboxHandle {
  readonly id: string;
  private using = 0;
  /** Every use so far: a pause being prepared is dropped if this moved. */
  private uses = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** `unknown`: a pause failed, so the box may be on or off; the next use resumes it, which a running box accepts. */
  private state: "awake" | "asleep" | "unknown" = "awake";
  /** The pause or the resume in progress; whoever comes meanwhile waits for it. */
  private changing: Promise<void> | null = null;
  private asleepSince: number | null = null;
  private slept = 0;
  private pauses = 0;
  private off = false;

  constructor(
    private box: SandboxHandle,
    private readonly o: IdlePauseOptions,
  ) {
    this.id = box.id;
    this.arm();
  }

  /** Whether the box is paused now, with nothing unsaved in it (`mayPause`). */
  asleep(): boolean {
    return this.state === "asleep";
  }

  /** How long the box has been paused, up to `until`. Pausing and resuming count as on. */
  sleptMs(until: number): number {
    return this.slept + (this.asleepSince === null ? 0 : Math.max(0, until - this.asleepSince));
  }

  pauseCount(): number {
    return this.pauses;
  }

  /** From now on the box only pauses when its turn closes. */
  stayAwake(): void {
    this.off = true;
    clearTimeout(this.timer);
  }

  private arm(): void {
    clearTimeout(this.timer);
    if (this.off || this.state !== "awake") return;
    this.timer = setTimeout(() => void this.rest(), this.o.idleMs ?? IDLE_PAUSE_MS);
    this.timer.unref?.();
  }

  private async rest(): Promise<void> {
    if (this.off || this.using > 0 || this.changing || this.state !== "awake") return;
    const uses = this.uses;
    const may = await this.o.mayPause(this.box).catch(() => false);
    if (this.off || this.using > 0 || this.uses !== uses || this.changing) return;
    if (!may) return this.arm();
    await this.change(async () => {
      const from = this.o.now();
      try {
        await this.box.pause();
        this.state = "asleep";
        this.asleepSince = this.o.now();
        this.pauses += 1;
        this.o.log(`idle pause ms=${this.asleepSince - from}`);
      } catch (e) {
        this.state = "unknown";
        this.o.log(`idle pause failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  }

  private async change(fn: () => Promise<void>): Promise<void> {
    const p = fn();
    this.changing = p;
    try {
      await p;
    } finally {
      if (this.changing === p) this.changing = null;
    }
  }

  private async wake(): Promise<void> {
    while (this.changing) await this.changing.catch(() => undefined);
    if (this.state === "awake") return;
    await this.change(async () => {
      const from = this.o.now();
      const box = await this.o.resume().catch(async () => {
        await new Promise((r) => setTimeout(r, RESUME_AGAIN_MS));
        return this.o.resume();
      });
      this.box = box;
      this.slept = this.sleptMs(from);
      this.asleepSince = null;
      this.state = "awake";
      this.o.log(`idle resume ms=${this.o.now() - from}`);
    });
  }

  private async use<T>(fn: (box: SandboxHandle) => Promise<T>): Promise<T> {
    this.using += 1;
    this.uses += 1;
    clearTimeout(this.timer);
    try {
      await this.wake();
      return await fn(this.box);
    } finally {
      this.using -= 1;
      if (this.using === 0) this.arm();
    }
  }

  run: SandboxHandle["run"] = (command, o) => this.use((b) => b.run(command, o));

  // Nothing to move wakes nobody.
  write: SandboxHandle["write"] = async (files) => {
    if (Object.keys(files).length > 0) await this.use((b) => b.write(files));
  };

  writeBytes = async (files: Readonly<Record<string, Uint8Array>>): Promise<void> => {
    if (Object.keys(files).length > 0) await this.use((b) => b.writeBytes!(files));
  };

  readBytes = async (paths: readonly string[]): Promise<Record<string, Uint8Array>> =>
    paths.length === 0 ? {} : this.use((b) => b.readBytes!(paths));

  fileSize = (path: string): Promise<number | null> => this.use((b) => b.fileSize!(path));

  remove: SandboxHandle["remove"] = async (paths) => {
    if (paths.length > 0) await this.use((b) => b.remove(paths));
  };

  read: SandboxHandle["read"] = async (paths) => (paths.length === 0 ? {} : this.use((b) => b.read(paths)));

  list: SandboxHandle["list"] = (dir) => this.use((b) => b.list(dir));

  /** The turn's own pause, at its end: nothing to do if the box is already paused. */
  async pause(): Promise<void> {
    this.stayAwake();
    while (this.changing) await this.changing.catch(() => undefined);
    if (this.state === "asleep") return;
    await this.box.pause();
  }

  async kill(): Promise<void> {
    this.stayAwake();
    while (this.changing) await this.changing.catch(() => undefined);
    await this.box.kill();
  }
}
