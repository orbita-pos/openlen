// Which terminal a turn gets, and how it closes (spec local 2026-10-21-real-terminal-e2b, §4, §8, §9).
//
// The real one (a box on E2B) when it is on, the account may use it, the project fits in a box, no
// other turn holds the project's box, OpenLen's daily cap allows it and the box opens. Otherwise
// today's, and — unless it is off on purpose — Len reads one line saying so. The user's own
// terminal (the Code lens) is always today's, as Claude Code's cloud gives the user no shell.
//
// No heavy imports on purpose: what needs the project (its files, /.openlen, the bridge's
// handlers, saving through Write's guards) comes in from herramienta.ts, so this runs in vitest.

import { randomUUID } from "node:crypto";

import type { TerminalBackend } from "@/lib/agent/terminal/backend";
import type { SalidaDeUnComando } from "@/lib/agent/terminal/terminal";
import type { AgentSession } from "@/lib/agent/tools";

import { chargeSandbox } from "./billing";
import type { BoxNetwork } from "./box-network";
import type { BridgeHandlers } from "./bridge";
import { freeSpentTodayMicroUsd, sandboxBudgetOk, spentTodayMicroUsd } from "./budget";
import { sandboxConfig } from "./config";
import type { SandboxDriver, SandboxHandle } from "./driver";
import { e2bDriver } from "./e2b-driver";
import { IdlePausingHandle, idlePauseOn } from "./idle-pause";
import type { Manifest } from "./manifest";
import { conflictingTopLevel } from "./paths";
import { boxHolders, holdsBox, joinBox, leaveBox, lockBox } from "./project-lease";
import { SandboxTerminal } from "./sandbox-terminal";
import * as rows from "./store";

/** One line, first in the output of the turn's first command, when the real terminal isn't there. */
export const LIMITED_TERMINAL_NOTICE =
  "This turn's terminal is the limited one: it interprets commands, with no processes and no network.";

/** The same, when the box stopped in the middle of the turn. */
export const BOX_STOPPED_NOTICE =
  "The box stopped, so the rest of this turn uses the limited terminal: it interprets commands, with no processes and no network. The working directory, the variables and background commands were lost; the files were not.";

export interface SandboxStore {
  get(projectId: string): Promise<rows.ProjectSandboxRow | null>;
  hold(projectId: string, turnId: string): Promise<boolean>;
  save(row: Parameters<typeof rows.saveProjectSandbox>[0]): Promise<void>;
  release(projectId: string, turnId: string): Promise<void>;
}

const postgresStore: SandboxStore = {
  get: rows.getProjectSandbox,
  hold: rows.holdProjectSandbox,
  save: rows.saveProjectSandbox,
  release: rows.releaseProjectSandbox,
};

export interface TurnTerminalOptions {
  /** Today's terminal, built the way herramienta.ts always did. */
  readonly local: () => TerminalBackend;
  readonly projectFiles: () => Promise<Record<string, string>>;
  readonly readOnly: () => Promise<Readonly<Record<string, string>>>;
  /** What the person attached, as bytes (spec local 2026-10-26-len-skills). */
  readonly readOnlyBytes?: () => Promise<Readonly<Record<string, Uint8Array>>>;
  readonly bridge: () => Promise<BridgeHandlers>;
  /** The project's OpenLen hosts the box may reach, with its marker (./box-network.ts); `null` = none. */
  readonly network?: () => Promise<BoxNetwork | null>;
  /** This turn's variables for every command of the box (BASE_URL: the draft, for the tests). */
  readonly baseEnv?: () => Promise<Readonly<Record<string, string>>>;
  /** Path prefixes (e.g. `["/dist/"]`) always synced back from the box even when `.gitignore` lists them. */
  readonly alwaysSyncPrefixes?: () => readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly driver?: SandboxDriver;
  readonly store?: SandboxStore;
  readonly budgetOk?: () => Promise<boolean>;
  /** The Free plan's own daily cap, asked only for a Free owner (./budget.ts). */
  readonly freeBudgetOk?: () => Promise<boolean>;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
}

type Charge = typeof chargeSandbox;
/** Saves what the box changed (with what the box had before); returns what it refused, to put back in the box. */
type Save = (
  pending: Readonly<Record<string, string | null>>,
  before: Readonly<Record<string, string>>,
) => Promise<Readonly<Record<string, string | null>> | void>;

/** The turn's real terminal: the box, and today's terminal behind it if the box dies. */
export class TurnSandbox implements TerminalBackend {
  private current: TerminalBackend;
  private diedAt: number | null = null;
  private settled = false;

  constructor(
    readonly inner: SandboxTerminal,
    private readonly ctx: {
      readonly session: AgentSession;
      readonly turnId: string;
      readonly local: () => TerminalBackend;
      readonly store: SandboxStore;
      readonly template: string;
      readonly handle: SandboxHandle;
      readonly startedAt: number;
      readonly now: () => number;
      readonly log: (line: string) => void;
    },
  ) {
    this.current = inner;
  }

  get arrancada(): boolean {
    return this.current.arrancada;
  }

  async ejecutar(
    command: string,
    o?: { readonly timeoutMs?: number; readonly background?: boolean; readonly owner?: string; readonly signal?: AbortSignal },
  ): Promise<SalidaDeUnComando> {
    if (this.diedAt !== null) return this.current.ejecutar(command, o);
    try {
      return await this.inner.ejecutar(command, o);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Like a shell that lost its state: if the box still answers, the error was this command's and
      // the box stays; the next command syncs again. Only a box that doesn't answer is given up.
      if (await this.answers()) return { stdout: "", stderr: `${message}\n`, exitCode: 1, ficheros: null };
      this.diedAt = this.ctx.now();
      this.current = this.ctx.local();
      this.ctx.session.sandboxNotice = BOX_STOPPED_NOTICE;
      this.ctx.log(`[sandbox] fallback project=${this.ctx.session.projectId} reason=died`);
      return { stdout: "", stderr: `The box stopped: ${message}\n`, exitCode: 1, ficheros: null };
    }
  }

  /** The project's files as the box has them (a shared box: where each holder's command starts); none once it died. */
  knownFiles(): Record<string, string> | null {
    return this.diedAt === null ? this.inner.knownFiles() : null;
  }

  /** A file's bytes from the box (what `present` delivers, a PDF to read); none once it died. */
  async readFileBytes(path: string): Promise<Uint8Array | null> {
    return this.diedAt === null ? this.inner.readFileBytes(path) : null;
  }

  /** A file's size in the box without reading it; none once it died. */
  async fileSize(path: string): Promise<number | null> {
    return this.diedAt === null ? this.inner.fileSize(path) : null;
  }

  private async answers(): Promise<boolean> {
    try {
      return (await this.ctx.handle.run("true", { timeoutMs: 15_000 })).exitCode === 0;
    } catch {
      return false;
    }
  }

  refrescarPerezosos(): Promise<void> {
    return this.current.refrescarPerezosos();
  }

  poner(ficheros: Readonly<Record<string, string | null>>): Promise<void> {
    return this.current.poner(ficheros);
  }

  cerrar(): Promise<void> {
    return this.current.cerrar();
  }

  /** What finished in the box's background since the last look (loop.ts `lateNotices`); with `owner`,
   *  only that holder's (a box shared with subagents). */
  async finishedBackground(owner?: string): Promise<string[]> {
    return this.diedAt === null ? this.inner.finishedBackground(owner) : [];
  }

  /** One holder of a shared box is done while others still use it (spec local 2026-11-01-subagentes-de-len,
   *  §4.8): its own background jobs stop and what the box changed meanwhile is saved through its guards. The
   *  box keeps running; `settle` and `close` are for the last holder. */
  async settleFor(owner: string, save?: Save): Promise<void> {
    if (this.settled || this.diedAt !== null) return;
    await this.inner.killBackground(owner).catch(() => undefined);
    try {
      if (save) await this.inner.settlePending(save);
    } catch (e) {
      this.ctx.log(`[sandbox] could not save a holder's last changes project=${this.ctx.session.projectId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Box seconds this turn: until the pause, or until it died. */
  seconds(): number {
    if (this.diedAt === null) return this.inner.runningSeconds();
    return Math.max(0, (this.diedAt - this.ctx.startedAt - (this.ctx.handle.sleptMs?.(this.diedAt) ?? 0)) / 1000);
  }

  /** A turn that isn't Len Spark's joined: the box stops resting between commands (./idle-pause.ts). */
  stayAwake(): void {
    if (this.ctx.handle instanceof IdlePausingHandle) this.ctx.handle.stayAwake();
  }

  /** What resting saved, for whoever measures it. */
  private logRest(): void {
    const { handle, session, now } = this.ctx;
    if (!(handle instanceof IdlePausingHandle)) return;
    const on = this.seconds();
    const slept = handle.sleptMs(this.diedAt ?? now()) / 1000;
    this.ctx.log(`[sandbox] rested project=${session.projectId} pauses=${handle.pauseCount()} on=${on.toFixed(1)} without=${(on + slept).toFixed(1)}`);
  }

  /** The turn is ending: what still runs in the background is stopped (Claude Code's Bash in a session
   *  nobody wakes up later), and what the box changed since the last command is saved like any other
   *  write. Before the turn's last photo, so it belongs to the turn (its changes, its undo). Once. */
  async settle(save?: Save): Promise<void> {
    if (this.settled || this.diedAt !== null) return;
    this.settled = true;
    await this.inner.killBackground().catch(() => undefined);
    try {
      if (save) await this.inner.settlePending(save);
    } catch (e) {
      this.ctx.log(`[sandbox] could not save the box's last changes project=${this.ctx.session.projectId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async close(o: { readonly save?: Save; readonly store?: SandboxStore; readonly charge?: Charge; readonly now?: () => number }): Promise<void> {
    const { session, turnId } = this.ctx;
    const store = o.store ?? this.ctx.store;
    const now = o.now ?? this.ctx.now;
    try {
      if (this.diedAt !== null) {
        await this.current.cerrar().catch(() => undefined);
        return;
      }
      await this.settle(o.save);
      await this.inner.cerrar().catch((e: unknown) => this.ctx.log(`[sandbox] pause failed project=${session.projectId}: ${String(e)}`));
      await store.save({
        projectId: session.projectId,
        sandboxId: this.ctx.handle.id,
        template: this.ctx.template,
        state: "paused",
        syncedManifest: this.inner.syncedManifest(),
        pausedAt: new Date(now()),
      });
    } finally {
      await store.release(session.projectId, turnId).catch(() => undefined);
      this.logRest();
      await (o.charge ?? session.chargeBox ?? chargeSandbox)({
        userId: session.userId,
        actorId: session.personId ?? null,
        projectId: session.projectId,
        turnId,
        seconds: this.seconds(),
      }).catch((e: unknown) => this.ctx.log(`[sandbox] charge failed project=${session.projectId}: ${String(e)}`));
    }
  }
}

export async function terminalForTurn(session: AgentSession, o: TurnTerminalOptions): Promise<TerminalBackend> {
  if (session.autor === "usuario") return o.local();
  const config = sandboxConfig(o.env ?? process.env);
  if (!config) return o.local();
  const log = o.log ?? ((line: string) => console.log(line));
  const now = o.now ?? Date.now;
  const fallback = (reason: string, notice = true): TerminalBackend => {
    log(`[sandbox] fallback project=${session.projectId} reason=${reason}`);
    if (notice) session.sandboxNotice = LIMITED_TERMINAL_NOTICE;
    return o.local();
  };
  const projectFiles = await o.projectFiles();
  if (conflictingTopLevel(Object.keys(projectFiles)).length > 0) return fallback("conflict");

  const turnId = (session.turnId ??= randomUUID());
  // ONE BOX PER PROJECT (spec local 2026-11-01-subagentes-de-len, §4.8): a subagent of the turn, or a later
  // turn while subagents still run, joins the box that is open instead of falling back as «held».
  let fellBack: TerminalBackend | null = null;
  const box = await joinBox(session.projectId, holderOf(session), async () => {
    const opened = await openTheBox(session, o, { config, log, now, turnId, projectFiles, fallback });
    if (opened instanceof TurnSandbox) return opened;
    fellBack = opened;
    return null;
  }, { subagent: session.terminalHolderId !== undefined, person: session.personId ?? session.userId });
  if (!box) return fellBack ?? fallback("held");
  if (session.mode !== "mini") box.stayAwake();
  // A holder that joins starts from what the box has (`startFromTheBox`): its first command then brings in what
  // was saved since, instead of saving the box's older copy over it.
  session.fotoDeLaTerminal ??= box.knownFiles() ?? { ...projectFiles };
  return box;
}

/** Before each command on a shared box (under its lock): the session's photo is what the box has, not what this
 *  session saw last — another holder may have run since. Then bringing the box up to date pushes only what was
 *  saved meanwhile, and what the command changes is its own. Nothing for today's terminal. */
export function startFromTheBox(session: AgentSession): void {
  const known = session.terminal instanceof TurnSandbox ? session.terminal.knownFiles() : null;
  if (known) session.fotoDeLaTerminal = known;
}

/** Who holds the box in a session: a subagent's own id, or the turn. */
export function holderOf(session: Pick<AgentSession, "terminalHolderId" | "turnId">): string {
  return session.terminalHolderId ?? session.turnId ?? "";
}

async function openTheBox(
  session: AgentSession,
  o: TurnTerminalOptions,
  c: {
    readonly config: NonNullable<ReturnType<typeof sandboxConfig>>;
    readonly log: (line: string) => void;
    readonly now: () => number;
    readonly turnId: string;
    readonly projectFiles: Record<string, string>;
    readonly fallback: (reason: string, notice?: boolean) => TerminalBackend;
  },
): Promise<TerminalBackend> {
  const { config, log, now, turnId, projectFiles, fallback } = c;
  const store = o.store ?? postgresStore;
  const openingAt = now();
  if (!(await store.hold(session.projectId, turnId))) return fallback("held");
  try {
    const budgetOk = o.budgetOk ?? (() => sandboxBudgetOk({ now: new Date(now()), dailyUsd: config.dailyUsd, spentTodayMicroUsd }));
    if (!(await budgetOk())) {
      await store.release(session.projectId, turnId);
      return fallback("budget");
    }
    // A Free owner's box also fits the Free plan's own cap (18/12/2026), so paying owners always have the rest.
    if (session.ownerPaid !== true) {
      const freeBudgetOk =
        o.freeBudgetOk ?? (() => sandboxBudgetOk({ now: new Date(now()), dailyUsd: config.freeDailyUsd, spentTodayMicroUsd: freeSpentTodayMicroUsd }));
      if (!(await freeBudgetOk())) {
        await store.release(session.projectId, turnId);
        return fallback("budget_free");
      }
    }
    const driver = o.driver ?? e2bDriver(config);
    const row = await store.get(session.projectId);
    const network = (await o.network?.().catch(() => null)) ?? null;
    let handle: SandboxHandle | undefined;
    let synced: Manifest = {};
    if (row?.sandboxId && row.template === config.template) {
      try {
        handle = await driver.resume(row.sandboxId, network);
        synced = row.syncedManifest;
      } catch {
        handle = undefined; // gone (reclaimed, killed): a new one below
      }
    }
    const resumed = handle !== undefined;
    if (!handle) {
      if (row?.sandboxId) void driver.kill(row.sandboxId).catch(() => undefined);
      handle = await driver.create({ template: config.template, metadata: { projectId: session.projectId }, network });
    }
    const startedAt = now();
    let inner: SandboxTerminal | undefined;
    if (idlePauseOn(session.mode, o.env ?? process.env)) {
      const id = handle.id;
      handle = new IdlePausingHandle(handle, {
        resume: () => driver.resume(id),
        mayPause: async (b) => (await inner?.mayRest(b)) ?? false,
        now,
        log: (line) => log(`[sandbox] ${line} project=${session.projectId}`),
      });
    }
    log(`[sandbox] open project=${session.projectId} ${resumed ? "resumed" : "created"} ms=${startedAt - openingAt}`);
    await store.save({ projectId: session.projectId, sandboxId: handle.id, template: config.template, state: "running", syncedManifest: synced, pausedAt: null });
    session.fotoDeLaTerminal = { ...projectFiles };
    inner = new SandboxTerminal({
      handle,
      projectFiles,
      syncedManifest: synced,
      bridge: await o.bridge(),
      readOnly: o.readOnly,
      ...(o.readOnlyBytes ? { readOnlyBytes: o.readOnlyBytes } : {}),
      startedAt,
      now,
      logFirstSync: (timings) => log(`[sandbox] first sync project=${session.projectId} ${timings}`),
      fresh: !resumed,
      baseEnv: (await o.baseEnv?.().catch(() => ({}))) ?? {},
      ...(o.alwaysSyncPrefixes ? { alwaysSyncPrefixes: o.alwaysSyncPrefixes } : {}),
    });
    return new TurnSandbox(inner, { session, turnId, local: o.local, store, template: config.template, handle, startedAt, now, log });
  } catch (e) {
    await store.release(session.projectId, turnId).catch(() => undefined);
    log(`[sandbox] could not open the box project=${session.projectId}: ${e instanceof Error ? e.message : String(e)}`);
    return fallback("open_failed");
  }
}

/** Whether others still use the session's box once it leaves (a turn and its subagents). */
function othersHoldTheBox(session: AgentSession): boolean {
  const holder = holderOf(session);
  return holdsBox(session.projectId, holder) && boxHolders(session.projectId).length > 1;
}

/** Before the turn's last photo: the box stops its background work and saves what is pending — only this
 *  holder's work while others still use the box. */
export async function settleTurnTerminal(session: AgentSession, o: { readonly save?: Save }): Promise<void> {
  const t = session.terminal;
  if (!(t instanceof TurnSandbox)) return;
  // Under the box's lock: another holder's command may be halfway through writing.
  const release = o.save ? await lockBox(t) : null;
  try {
    if (othersHoldTheBox(session)) await t.settleFor(holderOf(session), o.save);
    else await t.settle(o.save);
  } finally {
    release?.();
  }
}

/** Closes the turn's terminal: the box saves what is pending (if not settled yet), pauses, is let go and
 *  charged — by its last holder; the others only leave it. */
export async function closeTurnTerminal(
  session: AgentSession,
  o: { readonly save?: Save; readonly store?: SandboxStore; readonly charge?: Charge; readonly now?: () => number },
): Promise<void> {
  const t = session.terminal;
  session.terminal = undefined;
  session.fotoDeLaTerminal = undefined;
  session.boxDeferred = undefined;
  if (!t) return;
  if (!(t instanceof TurnSandbox)) return await t.cerrar();
  // Saving reads the box: under its lock, like a command. (Without `save` — the process going away — it only
  // pauses and lets go, and must not wait for a long command.)
  const release = o.save ? await lockBox(t) : null;
  try {
    const holder = holderOf(session);
    if (!holdsBox(session.projectId, holder)) return await t.close(o);
    if (boxHolders(session.projectId).length > 1) await t.settleFor(holder, o.save);
    await leaveBox(session.projectId, holder, (box) => box.close(o));
  } finally {
    release?.();
  }
}
