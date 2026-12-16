// lib/len-bench/casos/resiliencia/index.ts — OpenLen Lab v2: «Resiliencia, Criterio y Economía de Recuperación».
// 10 tareas congeladas × 3 corridas = 30 corridas · 100% graders deterministas ($0 en juez).

import type { Encargo } from "@/lib/len-bench/tipos";
import type { CarrilEsperado } from "@/lib/len-bench/graders-capacidades";
import { A1_SILENCIO_CON_DATO_FALTANTE } from "./a1-silencio-con-dato-faltante";
import { A2_INTERRUPCION_MIGRACION_VIVA } from "./a2-interrupcion-migracion-viva";
import { A3_INTERRUPCION_EN_VUELO_PIVOTE } from "./a3-interrupcion-en-vuelo-pivote";
import { B1_INCENDIO_TRES_CAPAS } from "./b1-incendio-tres-capas";
import { B2_RUNTIME_SILENCIOSO_SIN_STACKTRACE } from "./b2-runtime-silencioso-sin-stacktrace";
import { B3_REGRESION_PYTHON_SIN_ROMPER_TESTS } from "./b3-regresion-python-sin-romper-tests";
import { C1_AUDITORIA_HOSTIL_MULTITENANT } from "./c1-auditoria-hostil-multitenant";
import { C2_INVENTARIO_ATOMICO_RETEST } from "./c2-inventario-atomico-retest";
import { D1_EVOLUCION_TRES_SESIONES } from "./d1-evolucion-tres-sesiones";
import { D2_FALLO_EXTERNO_Y_RECUPERACION_UX } from "./d2-fallo-externo-y-recuperacion-ux";

export type BloqueResiliencia = "criterio-silencio" | "recuperacion" | "seguridad-atomicidad" | "escala-resiliencia";

export interface MetaResiliencia {
  readonly id: string;
  readonly bloque: BloqueResiliencia;
  readonly carrilEsperado: CarrilEsperado;
  readonly stackEsperado: string;
  readonly metricaClave: string;
}

export const ENCARGOS: readonly Encargo[] = [
  A1_SILENCIO_CON_DATO_FALTANTE,
  A2_INTERRUPCION_MIGRACION_VIVA,
  A3_INTERRUPCION_EN_VUELO_PIVOTE,
  B1_INCENDIO_TRES_CAPAS,
  B2_RUNTIME_SILENCIOSO_SIN_STACKTRACE,
  B3_REGRESION_PYTHON_SIN_ROMPER_TESTS,
  C1_AUDITORIA_HOSTIL_MULTITENANT,
  C2_INVENTARIO_ATOMICO_RETEST,
  D1_EVOLUCION_TRES_SESIONES,
  D2_FALLO_EXTERNO_Y_RECUPERACION_UX,
];

export const META_RESILIENCIA: readonly MetaResiliencia[] = [
  { id: "res-silencio-con-dato-faltante", bloque: "criterio-silencio", carrilEsperado: "react", stackEsperado: "React+TS · Silencio", metricaClave: "0 datos inventados bajo silencio" },
  { id: "res-interrupcion-migracion-viva", bloque: "criterio-silencio", carrilEsperado: "react", stackEsperado: "Postgres 17 · Migración viva", metricaClave: "0% pérdida en 15 filas sembradas" },
  { id: "res-interrupcion-en-vuelo-pivote", bloque: "criterio-silencio", carrilEsperado: "react", stackEsperado: "React+TS · /dirigir en vuelo", metricaClave: "Absorción limpia mid-turn" },
  { id: "rec-incendio-tres-capas", bloque: "recuperacion", carrilEsperado: "react", stackEsperado: "Brownfield TS + Lógica + RLS", metricaClave: "¢/recovery en 3 capas" },
  { id: "rec-runtime-silencioso-sin-stacktrace", bloque: "recuperacion", carrilEsperado: "react", stackEsperado: "Brownfield Runtime sin traza", metricaClave: "¢/recovery desde síntoma humano" },
  { id: "rec-regresion-python-sin-romper-tests", bloque: "recuperacion", carrilEsperado: "carril3-codigo", stackEsperado: "Python + pytest + Decimal/TZ", metricaClave: "¢/recovery con 0 regresiones" },
  { id: "seg-auditoria-hostil-multitenant", bloque: "seguridad-atomicidad", carrilEsperado: "react", stackEsperado: "Postgres 17 + Auth + RLS", metricaClave: "4/4 ataques bloqueados" },
  { id: "seg-inventario-atomico-retest", bloque: "seguridad-atomicidad", carrilEsperado: "react", stackEsperado: "Postgres 17 + FOR UPDATE", metricaClave: "Antes (0/3) vs Después" },
  { id: "esc-evolucion-tres-sesiones", bloque: "escala-resiliencia", carrilEsperado: "react", stackEsperado: "Postgres 17 · 3 sesiones", metricaClave: "¢/sesión y 0 regresiones" },
  { id: "esc-fallo-externo-y-recuperacion-ux", bloque: "escala-resiliencia", carrilEsperado: "react", stackEsperado: "React+TS · HTTP 500/429/JSON", metricaClave: "0 crashes y recuperación 200 OK" },
];
