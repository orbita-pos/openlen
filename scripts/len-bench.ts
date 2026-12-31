// scripts/len-bench.ts — corre Len-Bench contra el servidor de Len-Bench.
//
//   npm run bench:len -- --juego=dev --runs=3 --budget-usd=5 --yes
//   npm run bench:len -- --juego=pendientes --solo=taqueria-menu-whatsapp --runs=1 --yes --conservar
//   npm run bench:len -- --juego=dev --solo=encargo-grande --mode=dynamis --runs=3 --budget-usd=… --yes
//
// ⚠️ GASTA DINERO REAL. Mismas guardas que evals:agent: imprime el estimado,
// no arranca sin --yes, y hay TOPE DURO. El gasto REAL acumulado detiene la
// corrida a medias. El sellado sólo se abre con --abrir-sellado (fase 4).

import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { BASE_LEN_BENCH, DIR_CORRIDAS, DIR_GRABACIONES } from "@/lib/len-bench/entorno";
import { poolSql } from "@/lib/len-bench/cold-return/world";
import { measuresFromSteps, preflightSteps } from "@/lib/len-bench/steps-of-run";
import { estimateFromPilot, infraFailures, keptRuns, recordSpend, runKey, runsDirProblem, saveRun, spentSoFar } from "@/lib/len-bench/run-store";
import { arrancarCorredor, TIMEOUT_TURNO_MS } from "@/lib/len-bench/arranque";
import { freshCookie } from "@/lib/len-bench/fresh-cookie";
import { correrEncargo } from "@/lib/len-bench/conductor";
import { lanzarNavegador } from "@/lib/len-bench/navegador";
import { resumenPorVia, resumirCaso, salidaDeLaSuite } from "@/lib/len-bench/puntuar";
import { REGRESION } from "@/lib/len-bench/casos/dev/regresion";
import { cargarEncargos, type Juego } from "@/lib/len-bench/casos/cargar";
import { avisosDelEncargo } from "@/lib/len-bench/avisos";
import { MAX_RESPUESTAS_POR_PASO } from "@/lib/len-bench/cliente-simulado";
import { centimosDelEstimado, estimadoExcedeTope, MARGEN_NO_GRABADO, suiteEstimate, TOPE_POR_DEFECTO_USD } from "@/lib/len-bench/coste";
import { EVALUATOR_SOURCES, evaluatorFingerprint, evaluatorPartsOf, fingerprintProblem, readEvaluatorFile, writeEvaluatorFile } from "@/lib/len-bench/evaluator-fingerprint";
import { judgeIdentity } from "@/lib/len-bench/juez";
import type { ResultadoDeCaso, ResultadoDeCorrida } from "@/lib/len-bench/tipos";
import { agentModelProblem, parseAgentModel } from "@/lib/len-bench/agent-model";

// El estimado (`USD_POR_TURNO_ESTIMADO`, `MARGEN_NO_GRABADO`) y el tope por
// defecto viven en lib/len-bench/coste.ts, y el arranque (identidad de eval,
// saldo, cookie, reloj del turno) en lib/len-bench/arranque.ts: los usa también
// scripts/len-bench-disparos.ts, y dos copias podían dejar de decir lo mismo.

function arg(n: string): string | undefined {
  const a = process.argv.find((x) => x === n || x.startsWith(`${n}=`));
  return a?.includes("=") ? a.slice(a.indexOf("=") + 1) : a ? "" : undefined;
}

async function main(): Promise<number> {
  const juego = (arg("--juego") ?? "dev") as Juego;
  if (juego === "sellado" && arg("--abrir-sellado") === undefined) {
    throw new Error("el sellado sólo se abre en la fase 4, con --abrir-sellado (plans/len-2/diseno.md §3.5 regla 4)");
  }
  const runs = Number(arg("--runs") ?? "3");
  const solo = arg("--solo")?.split(",").filter(Boolean);
  const tope = arg("--budget-usd") !== undefined ? Number(arg("--budget-usd")) : TOPE_POR_DEFECTO_USD;
  const base = arg("--base") ?? BASE_LEN_BENCH;
  const etiqueta = arg("--etiqueta") ?? juego;
  const conservar = arg("--conservar") !== undefined;
  // Cada corrida se guarda al acabar (`run-store.ts`); `--reanudar=<carpeta>` salta las que Len terminó y
  // vuelve a correr las que el arnés no pudo medir. Sin él, una carpeta con corridas no se reutiliza.
  const reanudar = arg("--reanudar");
  const dir = reanudar ?? path.join(DIR_CORRIDAS, `${new Date().toISOString().slice(0, 10)}-${etiqueta}`);
  const problemaDeCarpeta = runsDirProblem(dir, reanudar !== undefined);
  if (problemaDeCarpeta) throw new Error(problemaDeCarpeta);
  const guardadas = reanudar !== undefined ? keptRuns(dir) : new Map<string, ResultadoDeCorrida>();
  // Len Dynamis, Len Spark (`mini`) y Len mini (`free`): cada turno lo manda en el cuerpo,
  // como el panel, y el servidor del banco tiene que ofrecerlo.
  const modeArg = arg("--mode");
  const MODE_NAMES = { dynamis: "Len Dynamis", mini: "Len Spark", free: "Len mini" } as const;
  const mode = (Object.keys(MODE_NAMES) as (keyof typeof MODE_NAMES)[]).find((m) => m === modeArg);
  if (modeArg !== undefined && modeArg !== "len" && !mode) {
    throw new Error(`--mode=${modeArg}: sólo «len», «mini», «free» o «dynamis»`);
  }
  const modeName = mode && MODE_NAMES[mode];
  // LEN VS OPUS, ARM B (plans/len-vs-opus): the bench SERVER serves Len's turns with this model
  // (`OPENLEN_BENCH_AGENT_MODEL`); the runner prices it and checks each run's recordings say so.
  const agentModel = parseAgentModel(arg("--modelo-agente"));
  if (agentModel && mode) throw new Error("--modelo-agente no va con --mode: el modo no cambia de modelo");

  let encargos = await cargarEncargos(juego);
  const encargosDelJuego = encargos;
  if (solo) encargos = encargos.filter((e) => solo.includes(e.id));
  if (encargos.length === 0) throw new Error(`no hay encargos que correr en «${juego}»${solo ? ` con --solo=${solo.join(",")}` : ""}`);
  // Como el corredor de Claude Code al cargar: avisa, no para.
  for (const e of encargos) for (const a of avisosDelEncargo(e)) console.log(`⚠ encargo «${e.id}»: ${a}`);

  const turnos = encargos.reduce((s, e) => s + e.guion.length * (1 + MAX_RESPUESTAS_POR_PASO), 0) * runs;
  // El estimado, desde el piloto cuando lo hay (`--estimado-desde=<carpeta del piloto>`, `run-store.ts`); un
  // juego que sólo se corre tras un piloto («clientes») sin él sólo admite el piloto (`suiteEstimate`).
  const desdeElPiloto = arg("--estimado-desde");
  const estimacion = suiteEstimate({
    juego,
    cases: encargos.length,
    runs,
    turns: turnos,
    ...(agentModel ? { agentModel } : {}),
    ...(desdeElPiloto ? { pilot: estimateFromPilot(desdeElPiloto) } : {}),
  });
  if (!estimacion.ok) throw new Error(estimacion.reason);
  const estimado = estimacion.usd;
  // En céntimos y hacia arriba: ver `estimadoExcedeTope`. Se imprime la MISMA
  // cifra que se compara, así que declarar lo que se lee siempre pasa.
  const estimadoImpreso = (centimosDelEstimado(estimado) / 100).toFixed(2);
  console.log(`Len-Bench · juego=${juego} · ${encargos.length} encargo(s) × ${runs} corrida(s)${modeName ? ` · ${modeName}` : ""}${agentModel ? ` · agente=${agentModel}` : ""}`);
  if (agentModel) console.log(`El servidor del banco tiene que arrancar con OPENLEN_BENCH_AGENT_MODEL=${agentModel} (y ANTHROPIC_API_KEY); cada corrida se comprueba en sus grabaciones.`);
  console.log(`Estimado PESIMISTA: ~$${estimadoImpreso} (${estimacion.how})`);
  console.log(`Tope de gasto: $${tope.toFixed(2)}`);
  if (estimadoExcedeTope(estimado, tope)) throw new Error(`RECHAZADO: el estimado ($${estimadoImpreso}) excede el tope. Decláralo: --budget-usd=${estimadoImpreso}`);

  // LA HUELLA DEL EVALUADOR (`evaluator-fingerprint.ts`): dos columnas de la tabla de Len 3.1 sólo se comparan
  // si las calificó el mismo evaluador. Se compara con la de la columna base (`--base-de=<carpeta>`) y, al
  // reanudar, con la de la propia carpeta; `--aprobar-evaluador` lo acepta a propósito (una persona, nunca una
  // corrida desatendida, como `--approve-harness` de Claude Code).
  const juezDeLaSuite = judgeIdentity();
  const huella = evaluatorFingerprint(evaluatorPartsOf(encargos, juezDeLaSuite, EVALUATOR_SOURCES.map((f) => fs.readFileSync(f, "utf8"))));
  const aprobada = arg("--aprobar-evaluador") !== undefined;
  const baseDe = arg("--base-de");
  if (baseDe !== undefined && readEvaluatorFile(baseDe) === undefined) throw new Error(`la columna base ${baseDe} no tiene evaluador.json: no se puede comparar`);
  // Resuming with --solo picks cases of a folder graded by the WHOLE game's evaluator: what it must match is
  // that one, not the fingerprint of the cases picked (Len vs Opus, 04/12: the extra runs were refused for it).
  const huellaDelJuego = solo
    ? evaluatorFingerprint(evaluatorPartsOf(encargosDelJuego, juezDeLaSuite, EVALUATOR_SOURCES.map((f) => fs.readFileSync(f, "utf8"))))
    : huella;
  const huellaDeLaCarpeta = reanudar !== undefined ? readEvaluatorFile(dir) : undefined;
  const carpetaDelJuegoEntero = huellaDeLaCarpeta !== undefined && huellaDeLaCarpeta === huellaDelJuego && huellaDelJuego !== huella;
  for (const esperada of [huellaDeLaCarpeta, baseDe !== undefined ? readEvaluatorFile(baseDe) : undefined]) {
    const actual = carpetaDelJuegoEntero && esperada === huellaDeLaCarpeta ? huellaDelJuego : huella;
    const problema = fingerprintProblem({ ...(esperada !== undefined ? { expected: esperada } : {}), actual, approved: aprobada });
    if (problema) throw new Error(problema);
  }
  console.log(`Evaluador: ${huella} (juez ${juezDeLaSuite.model})`);
  if (arg("--yes") === undefined) {
    console.log("Esto GASTA dinero real del proveedor. Vuelve a correr con --yes.");
    return 0;
  }
  if (!carpetaDelJuegoEntero) writeEvaluatorFile(dir, { huella, judgeModel: juezDeLaSuite.model, cases: encargos.length });

  const { owner, cookie } = await arrancarCorredor(base);
  const mintCookie = freshCookie(owner);
  // 🔴 Sin la terminal en el servidor, la ruta convierte Dynamis en Len SIN
  // DECIRLO, y el brazo mediría a Len con otro nombre. Se pregunta antes de gastar.
  if (mode) {
    const r = await fetch(`${base}/api/agent/esfuerzo`, { headers: { cookie } });
    const d = (r.ok ? await r.json().catch(() => null) : null) as { dynamis?: boolean; mini?: boolean; free?: object } | null;
    if (mode !== "dynamis" && !d?.[mode]) throw new Error(`el servidor no ofrece ${modeName}: arráncalo con OPENLEN_LEN_MINI=1 y OPENLEN_FREE_LEN=1`);
    if (mode === "dynamis" && d?.dynamis !== true) throw new Error("el servidor no ofrece Len Dynamis (aparcado): arráncalo con OPENLEN_TERMINAL=1 y OPENLEN_DYNAMIS=1");
  }

  // The graders' Chromium lives for the whole pass (hours). When it dies («Connection closed»), every grader
  // after it crashed and was scored as zero (Len vs Opus, 04/12: 5 of ~190 runs, always the long cases): it is
  // said when it happens, and a dead one is launched again before the next run.
  let navegador = await lanzarNavegador();
  const avisarSiMuere = (b: typeof navegador) => {
    // How it ended says who ended it: a crash code (0xC0000005…) is Chromium's own; a signal or 1, someone killed it.
    let salida = "";
    b.process()?.once("exit", (code, signal) => (salida = ` código ${code ?? "-"} señal ${signal ?? "-"}`));
    b.on("disconnected", () =>
      setTimeout(() => console.log(`  ⚠ el Chromium de los graders se cerró (${new Date().toISOString()})${salida}`), 500),
    );
  };
  avisarSiMuere(navegador);
  const relanzar = async () => {
    navegador.removeAllListeners("disconnected");
    await navegador.close().catch(() => undefined);
    navegador = await lanzarNavegador();
    avisarSiMuere(navegador);
    console.log("  ↻ Chromium de los graders relanzado");
    return navegador;
  };
  // La batería de Len 3.1 (o `--medir-desde-la-base`) se mide desde `agentRequestSteps` de la base del banco
  // (steps-of-run.ts): su columna base corre en otra carpeta, con sus grabaciones en ella. Los demás juegos
  // siguen con las grabaciones y el respaldo de Fireworks, como se tomaron sus números.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const medirDesdeLaBase = measuresFromSteps(juego, arg("--medir-desde-la-base") !== undefined);
  if (agentModel && medirDesdeLaBase) {
    // The steps path stops on any provider but DeepInfra (steps-of-run.ts), and the customer cases are not sent
    // to Anthropic (plans/len-vs-opus): the Opus arm runs on the recordings path only.
    await Promise.all([navegador.close(), pool.end()]);
    throw new Error(`--modelo-agente no va con «${juego}» ni con --medir-desde-la-base: sólo los juegos sintéticos, medidos por grabaciones`);
  }
  if (medirDesdeLaBase) {
    const problema = await preflightSteps(poolSql(pool));
    if (problema) {
      await Promise.all([navegador.close(), pool.end()]);
      throw new Error(problema);
    }
  }
  const dirGrabaciones = path.resolve(DIR_GRABACIONES);
  // La página final de cada corrida, en escritorio y en móvil, junto a sus
  // resultados (lib/len-bench/capturas.ts). `--sin-capturas` para no hacerlas.
  const capturasEn = arg("--sin-capturas") === undefined ? path.join(dir, "capturas") : undefined;
  const archivarEn = arg("--archivar") !== undefined ? path.join(dir, "artefactos") : undefined;
  const opciones = {
    base,
    cookie,
    owner,
    navegador,
    dirGrabaciones,
    ...(medirDesdeLaBase ? { sql: poolSql(pool) } : {}),
    conservar,
    // Len Dynamis piensa ×11 por llamada (sonda del 03/10: 14 min un solo turno
    // de `encargo-grande`). El reloj del banco es un tope de SEGURIDAD que un turno
    // sano no toca, y producción no corta a los 20 min: con Dynamis, el doble.
    timeoutTurnoMs: mode === "dynamis" ? 2 * TIMEOUT_TURNO_MS : TIMEOUT_TURNO_MS,
    ...(capturasEn ? { capturasEn } : {}),
    ...(archivarEn ? { archivarEn } : {}),
    ...(mode ? { mode } : {}),
  };
  // El tope es de la PASADA (spec local 2026-11-12-len-3-1-ruta, §7.5): al reanudar se sigue contando desde lo
  // que la carpeta ya gastó (`gasto.json`, run-store.ts), corridas del arnés incluidas.
  let gastado = spentSoFar(dir);
  if (gastado > 0) console.log(`Gastado ya en esta carpeta: $${gastado.toFixed(3)}`);
  // Como el corredor de Claude Code: el tope se mira ANTES de cada corrida, las
  // que salta no se corren ni se apuntan, y la suite queda «a medias». Sin
  // reintentos en la misma pasada: lo que el arnés no pudo medir sale de la media,
  // va a infraestructura.json y deja la suite en error (`salidaDeLaSuite`) hasta
  // que `--reanudar` lo vuelve a correr.
  let parcial = false;
  const casos: ResultadoDeCaso[] = [];
  const subs: string[] = [];
  try {
    for (const e of encargos) {
      const corridas: ResultadoDeCorrida[] = [];
      for (let i = 0; i < runs; i++) {
        const guardada = guardadas.get(runKey(e.id, i + 1));
        if (guardada) {
          corridas.push(guardada);
          console.log(`  ${e.id} #${i + 1}: ya estaba (${guardada.desenlace}, score=${guardada.score.toFixed(2)}): no se vuelve a correr`);
          continue;
        }
        if (gastado * MARGEN_NO_GRABADO >= tope) {
          if (!parcial) console.log(`⚠ tope de gasto $${tope.toFixed(2)} alcanzado: se saltan las corridas que quedan`);
          parcial = true;
          break;
        }
        // A cookie per run: the one minted at start lives 6 h and a column runs ~9 (fresh-cookie.ts, 16/11).
        if (!navegador.connected) await relanzar();
        const r = await correrEncargo(e, { ...opciones, navegador, relanzarNavegador: relanzar, cookie: await mintCookie() });
        gastado += r.usd;
        recordSpend(dir, r.usd);
        corridas.push(r);
        saveRun(dir, e.id, i + 1, r);
        if (conservar && r.sub) subs.push(r.sub);
        if (agentModel) {
          const problema = agentModelProblem(agentModel, r.modelosDelAgente);
          if (problema) throw new Error(`${e.id} #${i + 1}: ${problema}`);
        }
        console.log(
          // El juez, dentro del total y dicho aparte (su `judge_cost_usd`).
          // Pasos y `Edit` fallidos: lo que se espera que baje con la terminal (plans/len-agente-2026, F1).
          `  ${e.id} #${i + 1}: score=${r.score.toFixed(2)} ${r.desenlace} turnos=${r.turnosDeLen} pasos=${r.pasos ?? "?"} edit✗=${r.editFallidos ?? "?"} ` +
            `$${r.usd.toFixed(3)}${r.usdJuez ? ` (juez $${r.usdJuez.toFixed(3)})` : ""} ` +
            `${r.creditos.toFixed(2)} cr ${r.segundos.toFixed(0)} s${conservar && r.sub ? ` sub=${r.sub}` : ""}${r.error ? `\n      error: ${r.error}` : ""}`,
        );
      }
      casos.push(resumirCaso(e.id, e.nivel, corridas));
    }
  } finally {
    navegador.removeAllListeners("disconnected");
    await navegador.close().catch(() => undefined);
    await pool.end();
  }

  console.log(`\n${"CASO".padEnd(36)} NIVEL SCORE  PASS%  RUNS  COSTE    NOTAS`);
  for (const c of casos) {
    const coste = c.corridas.reduce((s, r) => s + r.usd, 0);
    console.log(
      `${c.id.padEnd(36)} ${c.nivel}    ${c.score.toFixed(2)}  ${(c.passRate * 100).toFixed(0).padStart(4)}%  ${String(c.corridas.length).padStart(4)}  $${coste.toFixed(3)}  ${c.notas}`,
    );
  }
  const media = casos.reduce((s, c) => s + c.passRate, 0) / casos.length;
  console.log(
    `\nPASS medio: ${(media * 100).toFixed(1)}% · gasto grabado $${gastado.toFixed(3)} (× ${MARGEN_NO_GRABADO} con lo no grabado ≈ $${(gastado * MARGEN_NO_GRABADO).toFixed(3)})`,
  );
  // Decisión 9: la vara del 20–40 % es la media de CAPACIDAD; la regresión se
  // cuenta aparte. Sólo dev tiene vía de regresión (el sellado no se ha corrido).
  const vias = resumenPorVia(casos, new Set(juego === "dev" ? Object.keys(REGRESION) : []));
  console.log(`PASS medio de CAPACIDAD (${vias.capacidad.casos} casos): ${(vias.capacidad.passMedio * 100).toFixed(1)}% — la vara de la fase 0 (20–40 %)`);
  if (vias.regresion.casos > 0) {
    const caidos = vias.regresion.caidos.length > 0 ? ` · caídos: ${vias.regresion.caidos.join(", ")}` : "";
    console.log(`REGRESIÓN: ${vias.regresion.alCien} de ${vias.regresion.casos} al 100 %${caidos}`);
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "resultados.json"), JSON.stringify({ comando: process.argv.slice(2), huella, casos, vias, gastado, parcial }, null, 2));
  // Lo que el arnés no pudo medir, fuera de la media y por (caso, corrida): lo vuelve a correr `--reanudar`.
  fs.writeFileSync(path.join(dir, "infraestructura.json"), JSON.stringify(infraFailures(casos), null, 2));
  console.log(`Resultados: ${dir}/resultados.json`);
  if (capturasEn && fs.existsSync(capturasEn)) {
    console.log(`Capturas: ${fs.readdirSync(capturasEn).length} en ${capturasEn} (el nombre lleva el sub de cada corrida)`);
  }
  // Antes de leer ningún número, se mira la página (memoria `show-the-page-before-measuring`).
  for (const s of subs) console.log(`Ver la página: npm run bench:len:ver -- --sub=${s}`);
  const salida = salidaDeLaSuite(casos, parcial);
  if (salida.aviso) console.log(`\n${salida.aviso}`);
  return salida.codigo;
}

void main().then(
  (codigo) => process.exit(codigo),
  (e: unknown) => {
    console.error(`len-bench: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
