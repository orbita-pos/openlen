// lib/len-bench/coste.test.ts
// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rateFor, usdDeTurno } from "@/lib/ai/tarifas-eval";
import { MODEL_POLICY } from "@/lib/generation/model-policy";
import {
  centimosDelEstimado,
  esperarUsdDeProyecto,
  estimadoExcedeTope,
  MARGEN_NO_GRABADO,
  PILOT_USD_PER_CASE_RUN,
  suiteEstimate,
  tarifaDelModelo,
  USD_POR_TURNO_ESTIMADO,
  usdDeGrabacion,
  usdDeProyecto,
} from "./coste";

describe("suiteEstimate — what a suite may cost, before it starts", () => {
  it("with a pilot: its cost per case run × cases × runs × the margin", () => {
    const r = suiteEstimate({ juego: "clientes", cases: 25, runs: 3, turns: 999, pilot: { usdPerCaseRun: 0.04 } });
    expect(r.ok).toBe(true);
    expect(r.ok && r.usd).toBeCloseTo(0.04 * 25 * 3 * MARGEN_NO_GRABADO, 12);
    expect(r.ok && r.how).toMatch(/piloto: \$0\.0400 por corrida × 25 casos × 3 corridas/);
  });
  it("a pilot-only game without a pilot runs only the pilot (≤ 5 cases × 1 run), at $0.09 a case run (spec §7.3)", () => {
    const piloto = suiteEstimate({ juego: "clientes", cases: 5, runs: 1, turns: 999 });
    expect(piloto.ok && piloto.usd).toBeCloseTo(5 * PILOT_USD_PER_CASE_RUN, 12);
    expect(PILOT_USD_PER_CASE_RUN).toBe(0.09);
    expect(suiteEstimate({ juego: "clientes", cases: 6, runs: 1, turns: 999 }).ok).toBe(false);
    const r = suiteEstimate({ juego: "clientes", cases: 5, runs: 3, turns: 999 });
    expect(r.ok === false && r.reason).toMatch(/--estimado-desde/);
  });
  it("any other game, as before: turns × the per-turn estimate × the margin", () => {
    const r = suiteEstimate({ juego: "dev", cases: 4, runs: 3, turns: 48 });
    expect(r.ok && r.usd).toBeCloseTo(48 * USD_POR_TURNO_ESTIMADO * MARGEN_NO_GRABADO, 12);
  });
});

const T = () => rateFor(MODEL_POLICY.agent.modelId);

const uso = (inputTokens: number, cachedTokens: number, outputTokens: number) =>
  ({ type: "usage", inputTokens, cachedTokens, outputTokens, thinkingTokens: 0 }) as const;

const grabacion = (modelId: string, turnos: unknown[][]) => ({
  formato: 1,
  grabadoEn: "2026-09-24T00:00:00.000Z",
  meta: { modelId, requestId: "p1" },
  messages: [],
  turnos,
});

describe("tarifaDelModelo", () => {
  it("es la tarifa del modelo que grabó el turno", () => {
    expect(tarifaDelModelo(MODEL_POLICY.agent.modelId)).toEqual(T());
  });
  it("un modelo sin tarifa se DENUNCIA: un informe no puede cobrar al más caro en silencio", () => {
    expect(() => tarifaDelModelo("accounts/fireworks/models/otro")).toThrow(/no tiene tarifa/);
    expect(() => tarifaDelModelo("deepseek-ai/otro")).toThrow(/no tiene tarifa/);
  });
  // EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider §3.5): el brazo
  // de DeepInfra dice lo que costó de verdad, a su tarifa de costo.
  it("a DeepInfra recording is priced at its cost rate", () => {
    expect(tarifaDelModelo("deepseek-ai/DeepSeek-V4.1-Flash")).toEqual({ input: 0.14, cached: 0.004, output: 0.42 });
    expect(tarifaDelModelo("deepseek-ai/DeepSeek-V4.1-Flash-1017")).toEqual({ input: 0.098, cached: 0.003, output: 0.294 });
    expect(tarifaDelModelo("deepseek-ai/DeepSeek-V4.1-Flash-1214")).toEqual({ input: 0.098, cached: 0.003, output: 0.294 });
  });
});

describe("usdDeGrabacion / usdDeProyecto", () => {
  it("suma los eventos de uso de todas las llamadas, cierre incluido", () => {
    const id = MODEL_POLICY.agent.modelId;
    const g = { ...grabacion(id, [[uso(1000, 0, 100)], [uso(2000, 1000, 50)]]), cierre: [uso(500, 0, 10)] };
    const esperado =
      usdDeTurno({ entrada: 1000, cacheada: 0, salida: 100 }, T()) +
      usdDeTurno({ entrada: 2000, cacheada: 1000, salida: 50 }, T()) +
      usdDeTurno({ entrada: 500, cacheada: 0, salida: 10 }, T());
    expect(usdDeGrabacion(g as never)).toBeCloseTo(esperado, 12);
  });
  it("sólo lee las grabaciones de ESE proyecto", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-coste-"));
    const id = MODEL_POLICY.agent.modelId;
    fs.writeFileSync(path.join(dir, "2026-a-proyectoA.json"), JSON.stringify(grabacion(id, [[uso(1000, 0, 0)]])));
    fs.writeFileSync(path.join(dir, "2026-b-proyectoB.json"), JSON.stringify(grabacion(id, [[uso(9000, 0, 0)]])));
    const r = usdDeProyecto(dir, "proyectoA");
    expect(r.grabaciones).toBe(1);
    expect(r.usd).toBeCloseTo(usdDeTurno({ entrada: 1000, cacheada: 0, salida: 0 }, T()), 12);
  });
});

describe("esperarUsdDeProyecto — la ruta graba DESPUÉS de cerrar el stream", () => {
  const id = MODEL_POLICY.agent.modelId;
  const rapido = { plazoMs: 400, pausaMs: 20 };
  const usd1000 = () => usdDeTurno({ entrada: 1000, cacheada: 0, salida: 0 }, T());

  it("espera a que aparezca la grabación y la cuenta", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-espera-"));
    setTimeout(() => fs.writeFileSync(path.join(dir, "2026-a-p1.json"), JSON.stringify(grabacion(id, [[uso(1000, 0, 0)]]))), 60);
    const r = await esperarUsdDeProyecto(dir, "p1", rapido);
    expect(r.aviso).toBeUndefined();
    expect(r.usd).toBeCloseTo(usd1000(), 12);
  });

  it("un JSON a medio escribir se vuelve a mirar, no se cuenta como roto", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-espera-"));
    const f = path.join(dir, "2026-a-p1.json");
    const entero = JSON.stringify(grabacion(id, [[uso(1000, 0, 0)]]));
    fs.writeFileSync(f, entero.slice(0, 20));
    setTimeout(() => fs.writeFileSync(f, entero), 60);
    expect((await esperarUsdDeProyecto(dir, "p1", rapido)).usd).toBeCloseTo(usd1000(), 12);
  });

  it("si no aparece, cuenta el estimado y lo DICE: el tope no se puede quedar corto en silencio", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-espera-"));
    const r = await esperarUsdDeProyecto(dir, "p1", rapido);
    expect(r.usd).toBe(USD_POR_TURNO_ESTIMADO);
    expect(r.aviso).toMatch(/no apareció la grabación del turno/);
  });

  it("un modelo sin tarifa no se espera: falla ruidoso, como en el informe", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-espera-"));
    fs.writeFileSync(path.join(dir, "2026-a-p1.json"), JSON.stringify(grabacion("accounts/fireworks/models/otro", [[uso(1, 0, 0)]])));
    await expect(esperarUsdDeProyecto(dir, "p1", rapido)).rejects.toThrow(/no tiene tarifa/);
  });
});

// El estimado del corredor es `turnos × 0,01 × 1,5`, y así se calcula aquí:
// con la MISMA aritmética de coma flotante, no con el número ya limpio.
const estimadoDe = (turnos: number) => turnos * 0.01 * 1.5;

describe("el estimado contra el tope, en céntimos", () => {
  // El caso del 2026-09-30: 4 encargos, 5 pasos, 20 turnos → 0,30000000000000004.
  it("🔴 un tope IGUAL al estimado que se imprime pasa", () => {
    expect(estimadoDe(20)).toBeGreaterThan(0.3); // el ruido existe
    expect(estimadoExcedeTope(estimadoDe(20), 0.3)).toBe(false);
  });

  // CONTRA-PRUEBA: el arreglo no puede dejar pasar un tope que SÍ se queda corto.
  it("un tope un céntimo por debajo sigue rechazándose", () => {
    expect(estimadoExcedeTope(estimadoDe(20), 0.29)).toBe(true);
  });

  // 3 turnos = 0,045, que `toFixed(2)` imprime 0,04: el pesimista salía a la baja.
  it("el medio céntimo se redondea hacia ARRIBA", () => {
    expect(centimosDelEstimado(estimadoDe(3))).toBe(5);
    expect(estimadoExcedeTope(estimadoDe(3), 0.04)).toBe(true);
    expect(estimadoExcedeTope(estimadoDe(3), 0.05)).toBe(false);
  });

  it("y el ruido de la coma flotante no inventa un céntimo", () => {
    expect(centimosDelEstimado(estimadoDe(20))).toBe(30);
    expect(centimosDelEstimado(estimadoDe(36))).toBe(54);
  });
});

describe("the Opus arm (plans/len-vs-opus)", () => {
  it("prices Opus from its cost row and adds the cache-write premium", () => {
    const g = grabacion("claude-opus-5-5", [[{ ...uso(10_000, 6_000, 1_000), cacheWriteTokens: 2_000 }]]);
    // 10k input of which 6k read from cache: 4k at $4, 6k at $0.20, 1k out at $20; 2k of the 4k were written at $5.
    const esperado = (4_000 * 4 + 6_000 * 0.2 + 1_000 * 20 + 2_000 * (5 - 4)) / 1e6;
    expect(usdDeGrabacion(g as never)).toBeCloseTo(esperado, 12);
  });
  it("estimate: $2 a case run, and only the pilot until a pilot has measured it", () => {
    const r = suiteEstimate({ juego: "dev", cases: 5, runs: 1, turns: 999, agentModel: "claude-opus-5-5" });
    expect(r.ok && r.usd).toBe(10);
    expect(suiteEstimate({ juego: "dev", cases: 34, runs: 3, turns: 999, agentModel: "claude-opus-5-5" }).ok).toBe(false);
    const medido = suiteEstimate({ juego: "dev", cases: 34, runs: 3, turns: 999, agentModel: "claude-opus-5-5", pilot: { usdPerCaseRun: 1 } });
    expect(medido.ok && medido.usd).toBeCloseTo(34 * 3 * MARGEN_NO_GRABADO, 12);
  });
});
