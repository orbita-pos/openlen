import { describe, expect, it } from "vitest";
import type { TerminalBackend } from "./backend";
import type { SalidaDeUnComando } from "./terminal";
import { defersTheBox, openTheDeferredBox, terminalForCommand, type DeferredBoxSession } from "./deferred-box";

/** A terminal that remembers what it ran and what it was given; `pwd` and `find /tmp` answer from its state. */
function fakeTerminal(name: string, state: { cwd?: string; tmp?: Record<string, string> } = {}) {
  const ran: string[] = [];
  const put: Record<string, string | null>[] = [];
  let closed = false;
  const t: TerminalBackend & { name: string; ran: string[]; put: typeof put; closed: () => boolean } = {
    name,
    ran,
    put,
    closed: () => closed,
    arrancada: true,
    async ejecutar(command: string): Promise<SalidaDeUnComando> {
      ran.push(command);
      let stdout = "";
      if (command === "pwd") stdout = `${state.cwd ?? "/"}\n`;
      else if (command.startsWith("find /tmp")) stdout = Object.keys(state.tmp ?? {}).map((p) => `${p}\n`).join("");
      else if (command.startsWith("cat ")) stdout = state.tmp?.[command.slice(4).replace(/'/g, "")] ?? "";
      return { stdout, stderr: "", exitCode: 0 } as SalidaDeUnComando;
    },
    async refrescarPerezosos() {},
    async poner(f) {
      put.push({ ...f });
    },
    async cerrar() {
      closed = true;
    },
  };
  return t;
}

const mini = (): DeferredBoxSession => ({ mode: "mini" });

describe("defersTheBox", () => {
  const box = { E2B_API_KEY: "e2b_test" };
  it("defers in a Len mini turn when the box is on", () => {
    expect(defersTheBox({ mode: "mini" }, box)).toBe(true);
  });
  it("BRAZO DE CONTROL: never in a Len turn", () => {
    expect(defersTheBox({ mode: "len" }, box)).toBe(false);
    expect(defersTheBox({}, box)).toBe(false);
  });
  it("never for the user's own terminal, nor with the box off", () => {
    expect(defersTheBox({ mode: "mini", autor: "usuario" }, box)).toBe(false);
    expect(defersTheBox({ mode: "mini" }, { E2B_API_KEY: "e2b_test", OPENLEN_SANDBOX: "0" })).toBe(false);
  });
});

describe("terminalForCommand", () => {
  it("a mini turn's grep runs on the interpreted terminal and opens no box", async () => {
    const session = mini();
    const local = fakeTerminal("local");
    let opened = 0;
    const t = await terminalForCommand(session, "grep -n x /index.html", { defers: true, local: () => local, turn: async () => (opened++, fakeTerminal("box")) });
    expect(t).toBe(local);
    expect(opened).toBe(0);
    expect(session.boxDeferred).toBe(true);
  });

  it("the next simple command stays on the same interpreted terminal", async () => {
    const session = mini();
    const local = fakeTerminal("local");
    const o = { defers: true, local: () => local, turn: async () => fakeTerminal("box") };
    await terminalForCommand(session, "ls /", o);
    expect(await terminalForCommand(session, "wc -l /index.html", o)).toBe(local);
  });

  it("the first command that needs a process opens the box, closes the interpreted one and never goes back", async () => {
    const session = mini();
    const local = fakeTerminal("local");
    const box = fakeTerminal("box");
    const o = {
      defers: true,
      local: () => local,
      turn: async () => {
        session.terminal ??= box;
        return session.terminal;
      },
    };
    await terminalForCommand(session, "grep x /index.html", o);
    const t = await terminalForCommand(session, "python3 script.py", o);
    expect(t).toBe(box);
    expect(local.closed()).toBe(true);
    expect(session.boxDeferred).toBeUndefined();
    expect(await terminalForCommand(session, "grep x /index.html", o)).toBe(box);
  });

  it("BRAZO DE CONTROL: without deferring, a grep goes to the turn's terminal as today", async () => {
    const session: DeferredBoxSession = { mode: "len" };
    const box = fakeTerminal("box");
    const t = await terminalForCommand(session, "grep x /index.html", { defers: false, local: () => fakeTerminal("local"), turn: async () => box });
    expect(t).toBe(box);
    expect(session.boxDeferred).toBeUndefined();
  });

  it("a turn whose terminal is already open is not deferred", async () => {
    const box = fakeTerminal("box");
    const session: DeferredBoxSession = { mode: "mini", terminal: box };
    const t = await terminalForCommand(session, "grep x /index.html", { defers: true, local: () => fakeTerminal("local"), turn: async () => box });
    expect(t).toBe(box);
  });
});

describe("openTheDeferredBox", () => {
  it("carries the directory and what was left in /tmp into the box", async () => {
    const local = fakeTerminal("local", { cwd: "/src", tmp: { "/tmp/tool-results/1.txt": "long output", "/tmp/.len-directorio": "/src" } });
    const box = fakeTerminal("box");
    const session: DeferredBoxSession = { mode: "mini", terminal: local, boxDeferred: true, fotoDeLaTerminal: { "/index.html": "x" } };
    const t = await openTheDeferredBox(session, async () => {
      expect(session.terminal).toBeUndefined();
      expect(session.fotoDeLaTerminal).toBeUndefined();
      session.terminal = box;
      return box;
    });
    expect(t).toBe(box);
    expect(box.put).toEqual([{ "/tmp/tool-results/1.txt": "long output" }]);
    expect(box.ran).toEqual(["cd '/src'"]);
    expect(local.closed()).toBe(true);
  });

  it("from / with nothing in /tmp, the box gets nothing extra", async () => {
    const local = fakeTerminal("local");
    const box = fakeTerminal("box");
    const session: DeferredBoxSession = { mode: "mini", terminal: local, boxDeferred: true };
    await openTheDeferredBox(session, async () => box);
    expect(box.put).toEqual([]);
    expect(box.ran).toEqual([]);
  });
});
