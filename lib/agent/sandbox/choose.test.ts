// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentSession } from "@/lib/agent/tools";
import type { TerminalBackend } from "@/lib/agent/terminal/backend";
import type { SalidaDeUnComando } from "@/lib/agent/terminal/terminal";

import { BOX_STOPPED_NOTICE, LIMITED_TERMINAL_NOTICE, TurnSandbox, closeTurnTerminal, settleTurnTerminal, startFromTheBox, terminalForTurn, type SandboxStore } from "./choose";
import { SANDBOX_TEMPLATE } from "./config";
import { fakeDriver } from "./fake-driver";
import { forgetAllBoxes, lockBox } from "./project-lease";
import { BASE_ENV_FILE, SandboxTerminal } from "./sandbox-terminal";
import type { ProjectSandboxRow } from "./store";

const ENV = { E2B_API_KEY: "k" };

// The project leases live in the process: every test starts with none.
afterEach(() => forgetAllBoxes());

function memoryStore(rows: Record<string, ProjectSandboxRow> = {}): SandboxStore & { rows: Record<string, ProjectSandboxRow> } {
  return {
    rows,
    get: async (p) => rows[p] ?? null,
    hold: async (p, t) => {
      const r = rows[p];
      if (r?.heldBy) return false;
      rows[p] = { ...(r ?? { projectId: p, sandboxId: null, template: null, state: "none", syncedManifest: {}, pausedAt: null }), heldBy: t };
      return true;
    },
    save: async (row) => void (rows[row.projectId] = { ...row, heldBy: rows[row.projectId]?.heldBy ?? null }),
    release: async (p, t) => {
      if (rows[p]?.heldBy === t) rows[p] = { ...rows[p]!, heldBy: null };
    },
  };
}

class LocalTerminal implements TerminalBackend {
  readonly arrancada = true;
  ran: string[] = [];
  closed = false;
  async ejecutar(command: string): Promise<SalidaDeUnComando> {
    this.ran.push(command);
    return { stdout: "local\n", stderr: "", exitCode: 0, ficheros: {} };
  }
  async refrescarPerezosos() {}
  async poner() {}
  async cerrar() {
    this.closed = true;
  }
}

function setup(over: Partial<Parameters<typeof terminalForTurn>[1]> = {}, session: Partial<AgentSession> = {}) {
  const local = new LocalTerminal();
  // A paid owner by default: the box's own behavior is what these tests look at (spec local 2026-11-05, §11).
  const s = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, ...session } as AgentSession;
  const store = memoryStore();
  const driver = fakeDriver();
  const log = vi.fn();
  const charge = vi.fn(async () => 0);
  const o = {
    local: () => local,
    projectFiles: async () => ({ "/index.html": "a" }),
    readOnly: async () => ({}),
    bridge: async () => ({}),
    env: ENV,
    driver,
    store,
    budgetOk: async () => true,
    log,
    charge,
    ...over,
  };
  return { s, local, store, driver, log, charge, o };
}

describe("terminalForTurn", () => {
  it("off by switch: today's terminal, no notice, nothing logged", async () => {
    const { s, local, o, log } = setup({ env: { OPENLEN_SANDBOX: "0", E2B_API_KEY: "k" } });
    expect(await terminalForTurn(s, o)).toBe(local);
    expect(s.sandboxNotice).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });

  it("the user's own terminal (the Code lens) stays today's, as in Claude Code's cloud", async () => {
    const { s, local, o, log } = setup({}, { autor: "usuario" });
    expect(await terminalForTurn(s, o)).toBe(local);
    expect(s.sandboxNotice).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });

  // Jesús, 18/12/2026: «dejemos E2B para todos». From 05/11 until then a Free owner got today's terminal.
  it("🔴 a Free owner gets the box too", async () => {
    const { s, local, o } = setup({}, { ownerPaid: false });
    expect(await terminalForTurn(s, o)).not.toBe(local);
    forgetAllBoxes();
  });

  // The Free plan's own daily cap (OPENLEN_SANDBOX_FREE_DAILY_USD): so Free owners never leave paying ones without
  // the box. Over it, a Free owner's turn gets today's terminal and Len reads that it's limited; a paid owner doesn't.
  it("🔴 over the Free plan's cap, a Free owner gets today's terminal with the notice, and a paid one still the box", async () => {
    const free = setup({ freeBudgetOk: async () => false }, { ownerPaid: false });
    expect(await terminalForTurn(free.s, free.o)).toBe(free.local);
    expect(free.s.sandboxNotice).toBe(LIMITED_TERMINAL_NOTICE);
    expect(free.log).toHaveBeenCalledWith(expect.stringContaining("reason=budget_free"));
    forgetAllBoxes();
    let asked = false;
    const paid = setup({ freeBudgetOk: async () => ((asked = true), false) });
    expect(await terminalForTurn(paid.s, paid.o)).not.toBe(paid.local);
    expect(asked).toBe(false);
    forgetAllBoxes();
  });

  it("a project with a system-named folder uses today's terminal with the notice", async () => {
    const { s, local, o, log } = setup({ projectFiles: async () => ({ "/index.html": "a", "/home/index.html": "b" }) });
    expect(await terminalForTurn(s, o)).toBe(local);
    expect(s.sandboxNotice).toBe(LIMITED_TERMINAL_NOTICE);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("reason=conflict"));
  });

  it("a second turn of the same project uses today's terminal while the first holds the box", async () => {
    const a = setup();
    await terminalForTurn(a.s, a.o);
    const second = { ...a.s, turnId: "turn-2" } as AgentSession;
    const local2 = new LocalTerminal();
    expect(await terminalForTurn(second, { ...a.o, local: () => local2 })).toBe(local2);
    expect(second.sandboxNotice).toBe(LIMITED_TERMINAL_NOTICE);
  });

  it("over the daily cap, today's terminal with the notice, and the row is let go", async () => {
    const { s, local, o, store } = setup({ budgetOk: async () => false });
    expect(await terminalForTurn(s, o)).toBe(local);
    expect(s.sandboxNotice).toBe(LIMITED_TERMINAL_NOTICE);
    expect(store.rows.p?.heldBy).toBeNull();
  });

  it("a box that can't be opened falls back with the notice", async () => {
    const { s, local, o } = setup({ driver: { ...fakeDriver(), create: async () => Promise.reject(new Error("E2B down")) } });
    expect(await terminalForTurn(s, o)).toBe(local);
    expect(s.sandboxNotice).toBe(LIMITED_TERMINAL_NOTICE);
  });

  it("opens a box, saves its row as running and seeds the turn's photo with the project", async () => {
    const { s, o, store } = setup();
    const t = await terminalForTurn(s, o);
    expect(t).not.toBeInstanceOf(LocalTerminal);
    expect(store.rows.p).toMatchObject({ state: "running", template: SANDBOX_TEMPLATE, heldBy: "turn-1" });
    expect(s.fotoDeLaTerminal).toEqual({ "/index.html": "a" });
    expect((await t.ejecutar("true")).ficheros).toEqual({ "/index.html": "a" });
  });

  // Found by the real turn of the skills (26/10): present reached the turn's terminal, which is this
  // wrapper, and it didn't pass the box's bytes through, so every delivery said "no box".
  it("the turn's box reads a file's bytes through its wrapper", async () => {
    const { s, o } = setup();
    const t = await terminalForTurn(s, o);
    await t.ejecutar("true");
    await (t as unknown as { inner: { o: { handle: { writeBytes(f: Record<string, Uint8Array>): Promise<void> } } } }).inner.o.handle.writeBytes({ "/tmp/office/a.xlsx": new Uint8Array([7, 8]) });
    expect([...((await t.readFileBytes!("/tmp/office/a.xlsx")) ?? [])]).toEqual([7, 8]);
    expect(await t.readFileBytes!("/tmp/office/nada.xlsx")).toBeNull();
    expect(await t.fileSize!("/tmp/office/a.xlsx")).toBe(2);
    expect(await t.fileSize!("/tmp/office/nada.xlsx")).toBeNull();
  });

  it("logs how long opening the box and its first sync took, phase by phase", async () => {
    const { s, o, log } = setup();
    const t = await terminalForTurn(s, o);
    await t.ejecutar("true");
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => /^\[sandbox\] open project=p (created|resumed) ms=\d+/.test(l))).toBe(true);
    expect(lines.some((l) => /^\[sandbox\] first sync project=p ms=\d+ \(prepare \d+ · manifest \d+ · upload \d+ · read-only \d+\)/.test(l))).toBe(true);
  });

  it("the box gets its project's network when it is created and again when it is resumed", async () => {
    const NET = { hosts: ["lienzo-x.openlen.app"], headers: { "x-openlen-caja": "p.mac" } };
    const a = setup({ network: async () => NET });
    a.s.terminal = await terminalForTurn(a.s, a.o);
    const id = a.store.rows.p!.sandboxId!;
    expect(a.driver.networkOf(id)).toEqual(NET);
    await a.s.terminal.ejecutar("true");
    await closeTurnTerminal(a.s, { save: async () => {}, store: a.store, charge: a.charge });
    const NET2 = { hosts: ["lienzo-x.openlen.app", "masa.openlen.app"], headers: NET.headers };
    const next = { ...a.s, turnId: "turn-2", terminal: undefined } as AgentSession;
    await terminalForTurn(next, { ...a.o, network: async () => NET2 });
    expect(a.driver.networkOf(id)).toEqual(NET2);
  });

  it("the turn's base environment (BASE_URL: the draft) reaches every command of the box", async () => {
    const { s, o, driver, store } = setup({ baseEnv: async () => ({ BASE_URL: "https://lienzo-x.openlen.app" }) });
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true");
    expect(driver.files(store.rows.p!.sandboxId!).get(BASE_ENV_FILE)).toContain("export BASE_URL='https://lienzo-x.openlen.app'");
  });

  it("resumes the project's paused box with its manifest", async () => {
    const a = setup();
    a.s.terminal = await terminalForTurn(a.s, a.o);
    await a.s.terminal.ejecutar("true");
    await closeTurnTerminal(a.s, { save: async () => {}, store: a.store, charge: a.charge });
    const id = a.store.rows.p!.sandboxId!;
    expect(a.driver.paused(id)).toBe(true);
    const next = { ...a.s, turnId: "turn-2", terminal: undefined } as AgentSession;
    await terminalForTurn(next, a.o);
    expect(a.store.rows.p).toMatchObject({ sandboxId: id, state: "running", heldBy: "turn-2" });
    expect(a.driver.paused(id)).toBe(false);
  });

  it("an error of one command, with the box still answering, is that command's error: the box stays", async () => {
    const driver = fakeDriver({
      onRun: (cmd) => {
        if (cmd.includes("weird")) throw new Error("manifest unreadable");
      },
    });
    const { s, local, o } = setup({ driver });
    s.terminal = await terminalForTurn(s, o);
    const r = await s.terminal.ejecutar("weird");
    expect(r).toMatchObject({ exitCode: 1, ficheros: null });
    expect(r.stderr).toContain("manifest unreadable");
    expect(s.sandboxNotice).toBeUndefined();
    await s.terminal.ejecutar("ls");
    expect(local.ran).toEqual([]);
  });

  it("the box dies mid-command: that command reports it, the next ones run in today's terminal, and only the seconds it ran are charged", async () => {
    let now = 1_000_000;
    let gone = false;
    const driver = fakeDriver({
      onRun: (cmd) => {
        if (cmd.includes("boom")) gone = true;
        if (gone) throw new Error("sandbox not found");
      },
    });
    const { s, local, o, store, charge } = setup({ driver, now: () => now });
    s.terminal = await terminalForTurn(s, o);
    now += 30_000;
    const dead = await s.terminal.ejecutar("boom");
    expect(dead).toMatchObject({ exitCode: 1, ficheros: null });
    expect(dead.stderr).toContain("sandbox not found");
    expect(s.sandboxNotice).toBe(BOX_STOPPED_NOTICE);
    now += 60_000;
    expect((await s.terminal.ejecutar("ls")).stdout).toBe("local\n");
    expect(local.ran).toEqual(["ls"]);
    await closeTurnTerminal(s, { save: async () => {}, store, charge, now: () => now });
    expect(charge).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner", projectId: "p", turnId: "turn-1", seconds: 30 }));
    expect(store.rows.p?.heldBy).toBeNull();
  });
});

describe("the box and parallel tools", () => {
  it("bash is never run in parallel with a write of the same project", async () => {
    // The sync reads the box against the last command's state: a Write between would be taken for the box's.
    const { isConcurrencySafe } = await import("@/lib/agent/tool-concurrency");
    expect(isConcurrencySafe("bash", { command: "ls" })).toBe(false);
    expect(isConcurrencySafe("Write", { file_path: "/a", content: "x" })).toBe(false);
  });
});

describe("closeTurnTerminal", () => {
  it("🔴 on a free turn the box is the free Len's to pay, not the owner's", async () => {
    let now = 2_000_000;
    const { s, o, store } = setup({ now: () => now });
    const chargeBox = vi.fn(async () => 0);
    s.chargeBox = chargeBox;
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true");
    now += 45_000;
    await closeTurnTerminal(s, { save: async () => {}, store, now: () => now });
    expect(chargeBox).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner", seconds: 45 }));
  });

  it("saves pending changes, pauses, stores the manifest, lets go of the row and charges the owner", async () => {
    let now = 2_000_000;
    const { s, o, store, driver, charge } = setup({ now: () => now });
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true");
    const id = store.rows.p!.sandboxId!;
    driver.files(id).set("/late.txt", "written in the background");
    now += 45_000;
    const save = vi.fn(async () => {});
    await closeTurnTerminal(s, { save, store, charge, now: () => now });
    expect(save).toHaveBeenCalledWith({ "/late.txt": "written in the background" }, expect.any(Object));
    expect(driver.paused(id)).toBe(true);
    expect(store.rows.p).toMatchObject({ state: "paused", heldBy: null });
    expect(Object.keys(store.rows.p!.syncedManifest)).toContain("/index.html");
    expect(charge).toHaveBeenCalledWith({ userId: "owner", actorId: null, projectId: "p", turnId: "turn-1", seconds: 45 });
    expect(s.terminal).toBeUndefined();
  });

  it("closing after an error still lets go of the row and pauses", async () => {
    const { s, o, store, driver, charge } = setup();
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true");
    const id = store.rows.p!.sandboxId!;
    await closeTurnTerminal(s, { save: async () => Promise.reject(new Error("db down")), store, charge });
    expect(driver.paused(id)).toBe(true);
    expect(store.rows.p?.heldBy).toBeNull();
  });

  it("closing the turn kills what runs in the background before pausing, and what finished is told before that", async () => {
    const driver = fakeDriver({ onRun: (_cmd, _files, o) => (o.background ? { pid: 77 } : undefined) });
    const { s, o, store, charge } = setup({ driver });
    const t = (s.terminal = await terminalForTurn(s, o)) as TurnSandbox;
    await t.ejecutar("python3 -m http.server", { background: true });
    expect(await t.finishedBackground()).toEqual([]);
    const id = store.rows.p!.sandboxId!;
    await closeTurnTerminal(s, { save: async () => {}, store, charge });
    const ran = driver.commands(id);
    const kill = ran.findIndex((c) => c.includes("kill -TERM") && c.includes("77"));
    expect(kill).toBeGreaterThan(-1);
    expect(driver.paused(id)).toBe(true);
  });

  it("settling before the turn's last photo saves what is pending and stops the background; closing after doesn't save it again", async () => {
    const driver = fakeDriver({ onRun: (_cmd, _files, o) => (o.background ? { pid: 77 } : undefined) });
    const { s, o, store, charge } = setup({ driver });
    const t = (s.terminal = await terminalForTurn(s, o)) as TurnSandbox;
    await t.ejecutar("python3 gen.py", { background: true });
    const id = store.rows.p!.sandboxId!;
    driver.files(id).set("/data/out.json", "{}");
    const save = vi.fn(async () => {});
    await settleTurnTerminal(s, { save });
    expect(save).toHaveBeenCalledWith({ "/data/out.json": "{}" }, expect.any(Object));
    expect(driver.commands(id).some((c) => c.includes("kill -TERM") && c.includes("77"))).toBe(true);
    expect(driver.paused(id)).toBe(false);
    await closeTurnTerminal(s, { save, store, charge });
    expect(save).toHaveBeenCalledTimes(1);
    expect(driver.paused(id)).toBe(true);
  });

  it("settling today's terminal does nothing", async () => {
    const { s, local } = setup();
    s.terminal = local;
    await settleTurnTerminal(s, { save: async () => {} });
    expect(local.closed).toBe(false);
  });

  it("today's terminal just closes", async () => {
    const { s, local } = setup();
    s.terminal = local;
    await closeTurnTerminal(s, {});
    expect(local.closed).toBe(true);
    expect(s.terminal).toBeUndefined();
  });

  it("the sandbox terminal is a SandboxTerminal underneath", async () => {
    const { s, o } = setup();
    const t = await terminalForTurn(s, o);
    expect((t as { inner?: unknown }).inner).toBeInstanceOf(SandboxTerminal);
  });
});

// Len's subagents (spec local 2026-11-01-subagentes-de-len, §4.8): the project's box is shared by the turn
// and its subagents, and by a later turn while they still run; it pauses when its last holder leaves.
describe("the project's box, shared", () => {

  it("a subagent of the turn joins the open box instead of falling back", async () => {
    const { s, o } = setup();
    s.terminal = await terminalForTurn(s, o);
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    expect(child.terminal).toBe(s.terminal);
    expect(child.sandboxNotice).toBeUndefined();
  });

  it("the box pauses, is let go and charged only when its last holder closes", async () => {
    const { s, o, store, charge } = setup();
    s.terminal = await terminalForTurn(s, o);
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    await closeTurnTerminal(s, { save: async () => {}, store, charge });
    expect(s.terminal).toBeUndefined();
    expect(store.rows.p?.heldBy).toBe("turn-1");
    expect(charge).not.toHaveBeenCalled();
    await closeTurnTerminal(child, { save: async () => {}, store, charge });
    expect(store.rows.p?.heldBy).toBeNull();
    expect(store.rows.p?.state).toBe("paused");
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it("a later turn joins the box a subagent still keeps", async () => {
    const { o } = setup();
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    const next = { projectId: "p", userId: "owner", turnId: "turn-2", ownerPaid: true } as AgentSession;
    next.terminal = await terminalForTurn(next, o);
    expect(next.terminal).toBe(child.terminal);
    expect(next.sandboxNotice).toBeUndefined();
  });

  it("closing one holder keeps the other's background job running", async () => {
    let pid = 30;
    const driver = fakeDriver({ onRun: (_cmd, _files, run) => (run.background ? { pid: pid++ } : undefined) });
    const { s, o, store, charge } = setup({ driver });
    s.terminal = await terminalForTurn(s, o);
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    await child.terminal.ejecutar("sleep 9; echo child", { background: true, owner: "sub-1" });
    await closeTurnTerminal(s, { save: async () => {}, store, charge });
    const handleId = store.rows.p!.sandboxId!;
    expect(driver.commands(handleId).some((c) => c.includes("kill") && c.includes("30"))).toBe(false);
  });

  it("one holder's stop never stops another holder's commands: each command carries its own", async () => {
    const opener = new AbortController();
    const { s, o } = setup();
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true", { owner: "turn-1", signal: opener.signal });
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    opener.abort();
    const theirs = await child.terminal.ejecutar("echo hi", { owner: "sub-1", signal: new AbortController().signal });
    expect(theirs.exitCode).toBe(0);
    const mine = await s.terminal.ejecutar("echo me", { owner: "turn-1", signal: opener.signal });
    expect(mine.exitCode).toBe(130);
  });

  it("a holder starts from what the box has, not from its own last look (another holder ran meanwhile)", async () => {
    let files: Record<string, string> = { "/index.html": "a" };
    const { s, o } = setup({ projectFiles: async () => ({ ...files }) });
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true", { owner: "turn-1" });
    // Len's Edit and Write: saved, not in the box yet.
    files = { "/index.html": "b", "/about/index.html": "x" };
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    // So its first command pushes them in instead of saving the box's older copy over them.
    expect(child.fotoDeLaTerminal).toEqual({ "/index.html": "a" });
    s.fotoDeLaTerminal = { "/index.html": "stale" };
    startFromTheBox(s);
    expect(s.fotoDeLaTerminal).toEqual({ "/index.html": "a" });
  });

  it("settling one holder waits for the command another holder is running", async () => {
    const { s, o } = setup();
    s.terminal = await terminalForTurn(s, o);
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    const release = await lockBox(child.terminal as TurnSandbox);
    let settled = false;
    const settling = settleTurnTerminal(s, { save: async () => {} }).then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    release();
    await settling;
    expect(settled).toBe(true);
  });

  it("what a holder's checks refuse when it settles goes back into the box, and nobody saves it later", async () => {
    const { s, o, store, driver } = setup();
    s.terminal = await terminalForTurn(s, o);
    await s.terminal.ejecutar("true", { owner: "turn-1" });
    const child = { projectId: "p", userId: "owner", turnId: "turn-1", ownerPaid: true, terminalHolderId: "sub-1" } as AgentSession;
    child.terminal = await terminalForTurn(child, o);
    // A read-only child's background job wrote a project file.
    driver.files(store.rows.p!.sandboxId!).set("/index.html", "written by the child");
    const befores: unknown[] = [];
    await settleTurnTerminal(child, {
      save: async (_pending, before) => {
        befores.push(before);
        return { "/index.html": "a" };
      },
    });
    expect(befores).toEqual([{ "/index.html": "a" }]);
    expect(driver.files(store.rows.p!.sandboxId!).get("/index.html")).toBe("a");
    expect(await (s.terminal as TurnSandbox).inner.pendingChanges()).toEqual({});
  });
});
