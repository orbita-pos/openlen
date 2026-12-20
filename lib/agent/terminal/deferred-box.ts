// THE BOX ONLY WHEN IT IS NEEDED, in Len mini (spec local 2026-12-19-len-mini-fase-2-hallazgos, approved by Jesús
// on 20/12). A mini turn's commands that only read (`needsNoBox`: grep, wc, ls…) run on the interpreted terminal,
// which answers them alike and costs nothing; the first command that needs a real process opens the turn's terminal
// exactly as today, and from then on everything goes there. Len's turns never come through here.
//
// The handover carries what the interpreted terminal holds that the box would lack: its working directory (both
// keep it between commands) and its /tmp files (long outputs, compaction's recovery files). The project's files
// need nothing: the box starts from what is saved.
import { sandboxConfig } from "@/lib/agent/sandbox/config";
import type { TerminalBackend } from "./backend";
import { needsNoBox } from "./box-free-commands";

/** What this needs of the turn's session (`AgentSession`). */
export interface DeferredBoxSession {
  mode?: string;
  autor?: "usuario";
  terminal?: TerminalBackend;
  fotoDeLaTerminal?: Record<string, string>;
  /** The turn's terminal is the interpreted one, held while the box is not needed yet. */
  boxDeferred?: true;
}

/** Len mini's own turns, with the box on. Never the user's terminal (the Code lens), never Len. */
export function defersTheBox(session: Pick<DeferredBoxSession, "mode" | "autor">, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return session.mode === "mini" && session.autor !== "usuario" && sandboxConfig(env) !== null;
}

/** The interpreted terminal's own files in /tmp, which are not the user's. */
const OWN_TMP = "/tmp/.len-";

/** The box's lock (`lockBox`), for the `cd` that carries the directory: a subagent may share the box. */
export type Lock = (t: TerminalBackend) => Promise<(() => void) | null>;

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The terminal `command` runs on. `turn` opens the turn's terminal as today (the box when it can be had). */
export async function terminalForCommand(
  session: DeferredBoxSession,
  command: string,
  o: {
    readonly defers: boolean;
    readonly local: () => TerminalBackend;
    readonly turn: () => Promise<TerminalBackend>;
    readonly lock?: Lock;
  },
): Promise<TerminalBackend> {
  if (session.boxDeferred && session.terminal) {
    return needsNoBox(command) ? session.terminal : openTheDeferredBox(session, o.turn, o.lock);
  }
  if (!session.terminal && o.defers && needsNoBox(command)) {
    session.terminal = o.local();
    session.boxDeferred = true;
    return session.terminal;
  }
  return o.turn();
}

/** Leaves the interpreted terminal for the turn's own, carrying its directory and its /tmp files. Fail-soft: what
 *  cannot be carried is left behind, and the box starts at / as it always did. */
export async function openTheDeferredBox(session: DeferredBoxSession, turn: () => Promise<TerminalBackend>, lock?: Lock): Promise<TerminalBackend> {
  const local = session.terminal;
  let cwd = "/";
  const carried: Record<string, string> = {};
  if (local) {
    try {
      const pwd = (await local.ejecutar("pwd")).stdout.trim();
      if (pwd.startsWith("/")) cwd = pwd;
      const listed = (await local.ejecutar("find /tmp -type f")).stdout.split("\n").map((p) => p.trim());
      for (const path of listed) {
        if (!path.startsWith("/tmp/") || path.startsWith(OWN_TMP)) continue;
        carried[path] = (await local.ejecutar(`cat ${quote(path)}`)).stdout;
      }
    } catch {
      // Nothing more to carry.
    }
  }
  session.terminal = undefined;
  session.fotoDeLaTerminal = undefined;
  session.boxDeferred = undefined;
  await local?.cerrar().catch(() => undefined);
  const t = await turn();
  if (Object.keys(carried).length > 0) await t.poner(carried).catch(() => undefined);
  if (cwd !== "/") {
    const release = lock ? await lock(t) : null;
    try {
      await t.ejecutar(`cd ${quote(cwd)}`).catch(() => undefined);
    } finally {
      release?.();
    }
  }
  return t;
}
