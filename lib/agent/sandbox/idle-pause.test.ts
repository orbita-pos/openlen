// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentSession } from "@/lib/agent/tools";
import type { TerminalBackend } from "@/lib/agent/terminal/backend";

import { TurnSandbox, closeTurnTerminal, settleTurnTerminal, terminalForTurn, type SandboxStore } from "./choose";
import type { SandboxDriver, SandboxHandle } from "./driver";
import { fakeDriver, type FakeRun } from "./fake-driver";
import { IDLE_PAUSE_MS, idlePauseOn } from "./idle-pause";
import { forgetAllBoxes } from "./project-lease";
import type { ProjectSandboxRow } from "./store";

const PAUSE_MS = 4_000;
const RESUME_MS = 1_000;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => {
  forgetAllBoxes();
  vi.useRealTimers();
});

const local = { arrancada: true, ejecutar: async () => ({ stdout: "local\n", stderr: "", exitCode: 0, ficheros: {} }), refrescarPerezosos: async () => {}, poner: async () => {}, cerrar: async () => {} } as TerminalBackend;

/** A box that refuses to be used while it is paused, and takes its time to pause and resume. */
function strictDriver(onRun?: FakeRun) {
  const fake = fakeDriver({ onRun });
  const count = { pauses: 0, resumes: 0, failPause: 0, failResume: 0 };
  const strict = (h: SandboxHandle): SandboxHandle => {
    const on = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
      if (fake.paused(h.id)) throw new Error("the box is paused");
      return fn(...a);
    };
    return {
      id: h.id,
      run: on(h.run), write: on(h.write), remove: on(h.remove), read: on(h.read), list: on(h.list),
      writeBytes: on(h.writeBytes!), readBytes: on(h.readBytes!), fileSize: on(h.fileSize!),
      kill: h.kill,
      async pause() {
        if (count.failPause-- > 0) throw new Error("no pause");
        await wait(PAUSE_MS);
        count.pauses += 1;
        await h.pause();
      },
    };
  };
  const driver: SandboxDriver = {
    ...fake,
    create: async (o) => strict(await fake.create(o)),
    resume: async (id, n) => {
      if (count.failResume-- > 0) throw new Error("gone");
      await wait(RESUME_MS);
      count.resumes += 1;
      return strict(await fake.resume(id, n));
    },
  };
  return { driver, fake, count };
}

function setup(session: Partial<AgentSession> = {}, onRun?: FakeRun, env: Record<string, string> = {}) {
  const s = { projectId: "p", userId: "owner", turnId: "t1", ownerPaid: true, mode: "mini", ...session } as AgentSession;
  const rows: Record<string, ProjectSandboxRow> = {};
  const store: SandboxStore = { get: async (p) => rows[p] ?? null, hold: async () => true, save: async (r) => void (rows[r.projectId] = { ...r, heldBy: null }), release: async () => {} };
  const d = strictDriver(onRun);
  const log = vi.fn();
  const charge = vi.fn(async (_: { seconds: number }) => 0);
  const o = { local: () => local, projectFiles: async () => ({ "/index.html": "a" }), readOnly: async () => ({}), bridge: async () => ({}), env: { E2B_API_KEY: "k", ...env }, driver: d.driver, store, budgetOk: async () => true, log };
  const open = async () => ((s.terminal = await terminalForTurn(s, o)) as TurnSandbox);
  const close = async (save?: Parameters<typeof closeTurnTerminal>[1]["save"]) => {
    const p = closeTurnTerminal(s, { save, store, charge: charge as never });
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
  };
  return { s, o, ...d, log, charge, open, close, id: "fake-1" };
}

describe("the box rests while Len Spark thinks", () => {
  it("only in Len Spark, and not with the switch off", () => {
    expect(idlePauseOn("mini", {})).toBe(true);
    expect(idlePauseOn("mini", { OPENLEN_SPARK_IDLE_PAUSE: "0" })).toBe(false);
    for (const mode of [undefined, "len", "dynamis"]) expect(idlePauseOn(mode, {})).toBe(false);
  });

  it("pauses after the idle time, resumes for the next command, and charges only what it was on", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS - 1);
    expect(t.fake.paused(t.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(1 + PAUSE_MS);
    expect(t.fake.paused(t.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(100_000);
    const next = box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(RESUME_MS);
    expect((await next).exitCode).toBe(0);
    await t.close(async () => {});
    expect(t.charge).toHaveBeenCalledTimes(1);
    expect(t.charge.mock.calls[0]![0].seconds).toBeCloseTo((IDLE_PAUSE_MS + PAUSE_MS + RESUME_MS) / 1000, 1);
    expect(t.log).toHaveBeenCalledWith(expect.stringMatching(/rested project=p pauses=1 on=15\.0 without=115\.0/));
  });

  it("🔴 Len's own box never pauses in between, and logs nothing new", async () => {
    for (const mode of ["len", "dynamis", undefined] as const) {
      forgetAllBoxes();
      const t = setup({ mode } as Partial<AgentSession>);
      const box = await t.open();
      await box.ejecutar("true");
      await vi.advanceTimersByTimeAsync(300_000);
      expect(t.count.pauses).toBe(0);
      await t.close(async () => {});
      expect(t.charge.mock.calls[0]![0].seconds).toBeCloseTo(300, 1);
      expect(t.log.mock.calls.flat().join("\n")).not.toMatch(/idle|rested/);
    }
  });

  it("a command that arrives while it is pausing waits, resumes and runs", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + 1_000);
    const next = box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(PAUSE_MS + RESUME_MS);
    expect((await next).exitCode).toBe(0);
    expect(t.count).toMatchObject({ pauses: 1, resumes: 1 });
  });

  it("two uses at once resume it once", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS);
    const both = Promise.all([box.readFileBytes("/index.html"), box.fileSize("/index.html")]);
    await vi.advanceTimersByTimeAsync(RESUME_MS);
    expect((await both)[1]).toBe(1);
    expect(t.count.resumes).toBe(1);
  });

  it("never pauses during a long command, nor with one in the background; it does once that one ends", async () => {
    let finished = false;
    const t = setup({}, async (command, files, o) => {
      if (o.background) return { pid: 7 };
      if (command.includes("long")) await wait(200_000);
      if (command.startsWith("kill -0")) return { exitCode: finished ? 1 : 0 };
    });
    const box = await t.open();
    const long = box.ejecutar("long", { timeoutMs: 600_000 });
    await vi.advanceTimersByTimeAsync(200_500);
    await long;
    expect(t.count.pauses).toBe(0);
    await box.ejecutar("server", { background: true });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(t.count.pauses).toBe(0);
    finished = true;
    expect(await box.finishedBackground()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS);
    expect(t.count.pauses).toBe(1);
  });

  it("🔴 doesn't pause over a change nobody saved, and the turn's end saves it", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    t.fake.files(t.id).set("/late.txt", "written by a process of its own");
    await vi.advanceTimersByTimeAsync(200_000);
    expect(t.count.pauses).toBe(0);
    const save = vi.fn(async () => {});
    await settleTurnTerminal(t.s, { save });
    expect(save).toHaveBeenCalledWith({ "/late.txt": "written by a process of its own" }, expect.anything());
  });

  it("the turn's end doesn't wake a resting box", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS + 50_000);
    const save = vi.fn(async () => {});
    await settleTurnTerminal(t.s, { save });
    await t.close(save);
    expect(t.count).toMatchObject({ pauses: 1, resumes: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(t.fake.paused(t.id)).toBe(true);
    expect(t.charge.mock.calls[0]![0].seconds).toBeCloseTo((IDLE_PAUSE_MS + PAUSE_MS) / 1000, 1);
  });

  it("a pause that fails leaves the turn working: the next command resumes and runs", async () => {
    const t = setup();
    t.count.failPause = 1;
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS);
    const next = box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(RESUME_MS);
    expect((await next).exitCode).toBe(0);
    expect(t.s.sandboxNotice).toBeUndefined();
  });

  it("a resume that fails is tried again; a box that is gone falls to the limited terminal, as before", async () => {
    const t = setup();
    const box = await t.open();
    await box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS);
    t.count.failResume = 1;
    const once = box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(RESUME_MS * 2);
    expect((await once).exitCode).toBe(0);
    expect(t.s.sandboxNotice).toBeUndefined();
    await vi.advanceTimersByTimeAsync(IDLE_PAUSE_MS + PAUSE_MS);
    t.count.failResume = 99;
    const gone = box.ejecutar("true");
    await vi.advanceTimersByTimeAsync(60_000);
    await gone;
    expect(t.s.sandboxNotice).toContain("The box stopped");
    expect((await box.ejecutar("true")).stdout).toBe("local\n");
  });

  it("a Len turn that joins a Spark box keeps it on", async () => {
    const t = setup({ terminalHolderId: "sub-1" });
    const box = await t.open();
    await box.ejecutar("true");
    const len = { projectId: "p", userId: "owner", turnId: "t2", ownerPaid: true, mode: "len" } as AgentSession;
    expect(await terminalForTurn(len, t.o)).toBe(box);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(t.count.pauses).toBe(0);
  });
});
