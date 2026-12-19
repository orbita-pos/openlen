// lib/agent/dynamis.ts — LEN ODYSSEY (`mode: "dynamis"`): el modo con modelo frontier, elegido turno a turno.
//
// 🔴 EVOLUCIÓN (2026-11-25, Jesús): el experimento del 03/10 corría el mismo `DeepSeek V4.1 Flash` que Len
// quitándole Read/Edit/Write («Minimal Mode»: empató en `encargo-grande` y cayó de 3/3 a 1/3 en `hard`,
// editando con heredocs de Python y sin vista previa de `Write`). Ahora Len Odyssey es un SALTO REAL DE MODELO:
//
//   - PAPEL PROPIO `odyssey` en `lib/generation/model-policy.ts`: `Kimi K3.1 Pro` (2,8T total / 104B activos,
//     1M contexto, visión nativa MoonViT-V2), en DeepInfra (`moonshotai/Kimi-K3.1-Pro`, `is_partner: false`)
//     con respaldo en Fireworks (`accounts/fireworks/models/kimi-k3p1-pro`), cobrado a su tarifa real.
//   - HERRAMIENTAS COMPLETAS (Standard Mode, como Kimi Code y Claude Code): conserva Read, Edit, MultiEdit y
//     Write junto con `bash` y los subagentes — así el lienzo sigue pintando en vivo cada `Write`, los tipos y
//     el lint revisan al guardar, y se puede alternar entre Len y Len Odyssey en la misma conversación sin
//     cambiar ni un byte del prompt de sistema, el manual ni las herramientas.
//   - TEMPERATURA 1,0, `top_p` 0,95 (`DYNAMIS_TOP_P`: Fireworks no admite otro), `reasoning_effort: "max"` fijo todo el turno (en Kimi cambiarlo a mitad de
//     turno invalida la caché KV) y salida de 65.536 en todas sus llamadas, cierre incluido.
//
// 🔴 EL NOMBRE PÚBLICO ES «LEN ODYSSEY» (Jesús, 03/10/2026). «Dynamis» se queda como nombre INTERNO —el valor
// `dynamis` del cuerpo, el tipo, las pruebas y estos comentarios—, y lo que ve el usuario sale de i18n
// (`composer.modeDynamis`). Detrás de `OPENLEN_DYNAMIS=1` mientras se valida en vivo antes de abrirlo a planes
// de pago.

import { PLAN_RANK, type Plan } from "@/lib/plan";
import { miniAvailable } from "./len-mini";
import { terminalEncendida } from "./terminal/declaracion";

export const AGENT_MODES = ["len", "dynamis", "mini"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

/** Plan mínimo que incluye Len Odyssey (Jesús, 25/11/2026: desde Max — Max y Ultra). */
export const ODYSSEY_MIN_PLAN: Plan = "max";

/** ¿El plan incluye Len Odyssey? Max ($19.99, 1.300 cr) y Ultra ($99.99, 8.000 cr) sí; Gratis y Pro no. */
export function odysseyPlanAllowed(plan: Plan): boolean {
  return PLAN_RANK[plan] >= PLAN_RANK[ODYSSEY_MIN_PLAN];
}

function allowlistedForOdyssey(
  userId: string | null | undefined,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (typeof userId !== "string" || userId.length === 0) return false;
  const raw = `${env.OPENLEN_ODYSSEY_ONLY_USERS ?? ""},${env.OPENLEN_SANDBOX_ONLY_USERS ?? ""}`;
  return raw
    .split(",")
    .map((u) => u.trim())
    .some((u) => u.length > 0 && u === userId);
}

/** ¿Puede esta cuenta correr un turno de Len Odyssey? Plan Max/Ultra o cuenta interna de prueba. */
export function odysseyUserAllowed(
  access: { readonly plan?: Plan | null; readonly userId?: string | null },
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (access.plan && odysseyPlanAllowed(access.plan)) return true;
  return allowlistedForOdyssey(access.userId, env);
}

/** ¿Está encendido Len Odyssey en este despliegue? Requiere `OPENLEN_DYNAMIS=1` y la terminal activa. */
export function dynamisAvailable(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.OPENLEN_DYNAMIS?.trim() === "1" && terminalEncendida(env);
}

/** El modo de ESTE turno, saneado en el servidor: `dynamis` requiere `OPENLEN_DYNAMIS=1`, terminal activa
 *  y (cuando se pasa `access`) plan Max/Ultra o cuenta autorizada; `mini` requiere `miniAvailable` (el
 *  despliegue lo enciende o lista la cuenta; no mira el plan). Si no cumple, cae a Len. */
export function modeOfTurn(
  raw: unknown,
  env: Readonly<Record<string, string | undefined>> = process.env,
  access?: { readonly plan?: Plan | null; readonly userId?: string | null },
): AgentMode {
  // Len mini: its own gate (`len-mini.ts`) — no plan, no terminal, no `OPENLEN_DYNAMIS`.
  if (raw === "mini") return miniAvailable({ userId: access?.userId }, env) ? "mini" : "len";
  if (raw !== "dynamis" || !dynamisAvailable(env)) return "len";
  if (access !== undefined && !odysseyUserAllowed(access, env)) return "len";
  return "dynamis";
}

/** La temperatura de la ficha de V4.1. Len usa la misma desde el 21/10 (`brain.ts`, con su porqué). */
export const DYNAMIS_TEMPERATURE = 1.0;

/** La palabra, no un presupuesto: ver la cabecera. */
export const DYNAMIS_REASONING_EFFORT = "max";

/** El techo de salida de cada llamada de un turno Dynamis, cierre incluido. */
export const DYNAMIS_MAX_OUTPUT_TOKENS = 65_536;

/**
 * TOP_P 0,95: el único que Fireworks admite para Kimi K3 pensando (medido el 2026-11-26). Con 1,0, el de Len,
 * TODA primera llamada de un turno Odyssey daba 400 en Fireworks y el turno entero caía a DeepInfra. Fireworks lo
 * dice («Parameter 'top_p' is immutable for kimi_k3 and must be 0.95 (thinking mode). Got 1.0.») sólo desde
 * alguna réplica: según el `user` de afinidad, las demás contestan «Request failed with HTTP status 400.», y eso
 * es lo que veía el servidor. Va igual a los dos proveedores, para que un turno que cae al respaldo muestree igual.
 */
export const DYNAMIS_TOP_P = 0.95;
