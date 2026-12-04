// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildBlindSheet, scoreBlindSheet, seeded } from "./blind-sheet";
import { classify, diagnose, finished, renderDiagnosis } from "./diagnosis";
import type { RunOfColumn } from "./table";
import type { ResultadoDeCorrida } from "./tipos";
import { ARGS_CHARS, trajectoryOf } from "./trajectory";

function run(o: { pass?: boolean; calls?: number; crash?: boolean; desenlace?: ResultadoDeCorrida["desenlace"]; sub?: string } = {}): ResultadoDeCorrida {
  const pass = o.pass ?? true;
  return {
    graders: [
      { nombre: "datos", peso: 3, puntua: true, paso: pass, explicacion: pass ? "ok" : "falta el precio" },
      { nombre: "movil", peso: 2, puntua: true, paso: !o.crash, explicacion: o.crash ? "EL GRADER REVENTÓ (fallo de Len-Bench, no de Len): Connection closed." : "ok" },
      { nombre: "cierre", peso: 1, puntua: false, paso: false, explicacion: "no vota" },
    ],
    score: pass ? 1 : 0.4,
    desenlace: o.desenlace ?? "completa",
    turnosDeLen: 1,
    creditos: 1,
    usd: 0.1,
    segundos: 30,
    pasos: o.calls ?? 4,
    sub: o.sub ?? "lb-x",
    conversacion: [
      { quien: "dueno", texto: "pon el menú" },
      { quien: "len", texto: "listo" },
    ],
    trayectoria: [{ tool: "Read", args: '{"path":"/index.html"}', ok: true }],
  };
}

const col = (caseId: string, ...results: ResultadoDeCorrida[]): RunOfColumn[] => results.map((result, i) => ({ caseId, run: i + 1, result }));

describe("trajectoryOf — what Len did, from the trace", () => {
  it("matches each call with its response, keeps the failure's reason and cuts long arguments", () => {
    const long = "x".repeat(500);
    const t = trajectoryOf([
      { role: "user", content: "hola" },
      { role: "assistant", content: "", functionCalls: [{ name: "Read", args: { path: "/a" } }, { name: "Edit", args: { old: long } }] },
      { role: "user", content: "", functionResponses: [{ name: "Read", response: { ok: true } }, { name: "Edit", response: { ok: false, error: "text not found" } }] },
      { role: "assistant", content: "", functionCalls: [{ name: "publish", args: {} }] },
    ] as never);
    expect(t).toEqual([
      { tool: "Read", args: '{"path":"/a"}', ok: true },
      { tool: "Edit", args: expect.stringMatching(/…$/), ok: false, note: "text not found" },
      { tool: "publish", args: "{}" },
    ]);
    expect(t[1]!.args.length).toBe(ARGS_CHARS);
  });
});

describe("classify — where the two arms parted", () => {
  const arm = (...runs: ResultadoDeCorrida[]) => ({ runs, finished: runs.filter(finished).length, meanCalls: runs.reduce((s, r) => s + (r.pasos ?? 0), 0) / runs.length, meanUsd: 0, meanSeconds: 0 });
  it("by finished rate, then by calls when both always finish", () => {
    expect(classify(arm(run({ pass: false })), arm(run()))).toBe("b_better");
    expect(classify(arm(run(), run()), arm(run({ pass: false }), run()))).toBe("a_better");
    expect(classify(arm(run({ pass: false })), arm(run({ pass: false })))).toBe("both_fail");
    expect(classify(arm(run({ calls: 9 })), arm(run({ calls: 5 })))).toBe("a_slower");
    expect(classify(arm(run({ calls: 4 })), arm(run({ calls: 5 })))).toBe("tie");
  });
  it("a crashed grader or a harness outcome is the bench's, never Len's", () => {
    expect(classify(arm(run({ crash: true })), arm(run()))).toBe("bench");
    expect(classify(arm(run()), arm(run({ desenlace: "proveedor" })))).toBe("bench");
  });
  it("a non-voting grader does not decide finished", () => {
    expect(finished(run())).toBe(true);
  });
});

describe("the report", () => {
  it("lists the cases to read with the differing graders and both trajectories, ties apart", () => {
    const d = diagnose(
      [...col("menu", run({ pass: false })), ...col("boton", run())],
      [...col("menu", run()), ...col("boton", run()), ...col("solo-b", run())],
      new Map([["menu", "dev"]]),
    );
    expect(d.onlyB).toEqual(["solo-b"]);
    const md = renderDiagnosis(d, { a: "colA", b: "colB" });
    expect(md).toContain("### menu · dev — B termina más que A");
    expect(md).toContain("| ✱ datos | 0/1 — falta el precio | 1/1 |");
    expect(md).toContain("✓ Read {\"path\":\"/index.html\"}");
    expect(md).toMatch(/## Empates \(1\)\n\nboton/);
    expect(md).toContain("_pendiente_");
  });
});

describe("the blind sheet", () => {
  function column(dir: string, cases: readonly string[]) {
    fs.mkdirSync(path.join(dir, "capturas"), { recursive: true });
    return cases.map((caseId) => {
      const sub = `lb-${caseId}-${path.basename(dir)}`;
      for (const v of ["escritorio", "movil"]) fs.writeFileSync(path.join(dir, "capturas", `${sub}-${v}.webp`), `${dir}:${caseId}:${v}`);
      return { caseId, run: 1, result: run({ sub }), dir };
    });
  }

  it("copies both arms under neutral names, keeps the key apart, and scores through it", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lb-hoja-"));
    const a = column(path.join(root, "A"), ["uno", "dos", "tres"]);
    const b = column(path.join(root, "B"), ["uno", "dos"]);
    const out = path.join(root, "hoja");
    const r = buildBlindSheet({ a, b, outDir: out, seed: 7 });
    expect(r.pairs).toHaveLength(2);
    const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
    expect(html).not.toMatch(/clave\.json|"A"|"B"|lb-uno/);
    expect(html).toContain("pon el menú");
    // Side 1 of pair 1 is the arm the key says.
    const side = r.key.sides["1"]!;
    expect(fs.readFileSync(path.join(out, "img", "1-1-escritorio.webp"), "utf8")).toContain(`${path.join(root, side["1"])}:${side.caseId}`);
    // Same seed, same sheet.
    const again = buildBlindSheet({ a, b, outDir: path.join(root, "hoja2"), seed: 7 });
    expect(again.key).toEqual(r.key);
    const t = scoreBlindSheet({ "1": { better: "1", meets1: true }, "2": { better: "igual", meets2: true } }, r.key);
    expect(t[side["1"]]).toBe(1);
    expect(t.igual).toBe(1);
    expect(t.cumpleA + t.cumpleB).toBe(2);
  });

  it("seeded() is deterministic", () => {
    const x = seeded(42);
    const y = seeded(42);
    expect([x(), x(), x()]).toEqual([y(), y(), y()]);
  });
});
