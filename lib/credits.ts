import { and, eq, isNull, sql as sqlOp } from "drizzle-orm";
import { tokenCostMicroUsd, type CostProvider } from "@/lib/ai/cost-rates";
import { TARIFAS_POR_MILLON, tarifaDe, type CreditRate } from "@/lib/ai/tarifas";
import type { AgentMode } from "@/lib/agent/dynamis";
import { db, schema } from "@/lib/db";
import {
  serverErrorCode,
  writeLedgerMovement,
  writeLedgerUncharged,
  writeVerificationBonus,
  type LedgerEntry,
} from "@/lib/credit-ledger";
import { planFromDb, type Plan } from "@/lib/plan";
import { FREE_CREDITS, MAX_CREDITS, PRO_CREDITS, ULTRA_CREDITS, VERIFICATION_BONUS_CREDITS } from "@/lib/marketing/plan-price";
// La unidad y su formateo viven en el módulo CLIENT-SAFE: los pintan
// componentes de cliente (la píldora de créditos), y este fichero importa la
// base de datos. Mismo criterio que `lib/templates/families.ts`.
import {
  CENTICREDITOS_POR_CREDITO,
  USD_PER_CREDIT,
  formatCredits,
  usdDeCenticreditos,
} from "@/lib/credits-client";
export { CENTICREDITOS_POR_CREDITO, USD_PER_CREDIT, formatCredits, usdDeCenticreditos };

// ─────────────────────────────────────────────────────────────────────────────
// Credit accounting for AI operations.
//
// Every AI call (page generation, chat edit, autofill) debits credits. One
// credit ≈ $0.01 at the billing (list) rate, `lib/ai/tarifas.ts` — what OpenLen
// actually pays is the cost rate, `lib/ai/cost-rates.ts` — and the charge is computed from the real
// token volume, so a big page costs more credits than a small one. The plan
// PRICE embeds the markup: Pro is $9.99/mo for 500 credits (≈$5 at the list
// rate if fully spent), Max $19.99 for 1,300 (≈$13) and Ultra $99.99 for 8,000
// (≈$80) — the figures live in
// lib/marketing/plan-price.ts; a free user is capped at 50
// credits (~$0.50, 20 until 18/12) — the "try-it" funnel before the upgrade.
//
// 🔴 EL MARGEN, CON LA COMISIÓN REAL DE POLAR (Starter: 5% + 50¢, y +1.5% si
// la tarjeta no es de EE.UU., que es el caso normal aquí). Rehecho el
// 2026-10-09 con los créditos de ese día (más créditos al mismo precio, y
// Ultra): Pro $9.99 deja $8.84 neto, y quien queme sus 300 créditos deja $5.84
// (el modelo se lleva el 34%); Max $19.99 deja $18.19, y con sus 800 quemados
// $10.19 (el 44%); Ultra $99.99 deja $92.99, y con sus 5.000 quemados $42.99
// (el 54%). Con $3.99 por 150 el modelo se llevaba el 46%. Es el PEOR caso —la
// prueba que importa; casi nadie quema el plan entero—: subir un
// allotment sin rehacer esta cuenta es lo que lo rompe (y ahora la vigila una
// prueba: «ningún plan de pago pierde dinero…», lib/credits.test.ts).
//
// Rehecho el 2026-10-17 con Pro 500, Max 1.300 y Ultra 8.000 (lib/marketing/
// plan-price.ts). A la tarifa de LISTA —todo en Fireworks— quemados enteros
// dejan $3.84 (el modelo se lleva el 57%), $5.19 (71%) y $12.99 (86%): ajustado,
// pero ninguno pierde. Lo normal ya no es eso: el turno de Len va a DeepInfra
// (spec local 2026-10-16-second-provider), que cuesta ~45% de la lista con su
// promoción —dejan $6.59, $12.34 y $56.99, más que con los créditos de antes en
// Fireworks— y ~65% sin ella —$5.59, $9.74 y $40.99, casi lo de antes—. Las
// imágenes, la voz y la búsqueda no se abaratan: un plan quemado sólo en eso
// es el caso de lista. Los 50¢ fijos son el 5%
// de Pro: por eso el plan ANUAL, cuando exista, no es sólo un descuento, es la
// misma venta pagando el fijo una vez.
//
// Las cifras de páginas salen de las tarifas corregidas el 2026-08-28: crear
// una página son ~2 créditos. Las viejas («10 generaciones Pro», «~1 Pro» en
// el plan gratis) estaban calibradas para Gemini Pro y sobrevivieron al cambio
// de proveedor — la landing las estuvo vendiendo así hasta hoy.
//
// v1 is a monthly RESET (no rollover): the first balance read after 30 days
// sets the balance back to the plan allotment. Rollover-with-expiry would
// need a per-grant ledger — deferred to v2.
// ─────────────────────────────────────────────────────────────────────────────


/** Monthly credit allotment per plan. Los de pago salen de la MISMA cifra que
 *  pinta la portada (lib/marketing/plan-price.ts): hasta el 04/10 eran dos
 *  números, la portada decía 200 y el cobro daba 150. */
export const CREDITS_BY_PLAN: Record<Plan, number> = {
  free: FREE_CREDITS * CENTICREDITOS_POR_CREDITO,
  pro: PRO_CREDITS * CENTICREDITOS_POR_CREDITO,
  max: MAX_CREDITS * CENTICREDITOS_POR_CREDITO,
  ultra: ULTRA_CREDITS * CENTICREDITOS_POR_CREDITO,
};

/**
 * LO QUE PUEDE GASTAR ESTE TURNO: el saldo con el que empieza, y nada más.
 *
 * 🔴 SIN TECHO POR TURNO (Jesús, 2026-11-06: «ya no debería de parar, Claude
 * Code o DeepSeek no paran»). Del 30/09 al 06/11 hubo uno por plan (30 créditos
 * de pago, 10 free), fijado cuando el turno más caro medido costaba 23. Con los
 * subagentes, que cuentan contra el mismo techo (`lib/agent/subagents/spend.ts`),
 * un juego con tres en paralelo lo pasaba en un turno normal: el 06/11 dos turnos
 * del mismo proyecto pararon con Len a 12 y 17 créditos y sus hijos completando
 * 34 y 40. Como en Claude Code (su `maxBudgetUsd` sólo existe si alguien lo pone)
 * y en DeepSeek (no tiene), el turno para cuando se acaba el saldo o lo para el
 * usuario; un turno colgado lo sigue cortando el reloj de silencio.
 *
 * Con el saldo dentro, el turno para donde se acaba el dinero en vez de dejar
 * que el recorte a 0 de `debitCredits` lo regale.
 */
export function techoDelTurno(state: Pick<CreditState, "plan" | "balance">): number {
  return Math.max(0, state.balance);
}

/** LA LISTA DE PROGRESO (spec local 2026-10-15): pasado este tanto del techo
 *  del turno, Len recibe UN aviso para cerrar entre pasos. Un solo número, aquí. */
export const NEAR_TURN_CAP_RATIO = 0.7;

/** Flat charge for an autofill / style-match run. Cheap + occasional, so it
 *  isn't token-metered like generate / chat. */
export const AUTOFILL_CREDIT_COST = 5 * CENTICREDITOS_POR_CREDITO;

/** Cargo PLANO por una edición de imagen con IA. Se cobra sólo si la edición
 *  sale bien.
 *
 *  Plano y no por tokens porque la salida de imagen se factura por IMAGEN, no
 *  por las tarifas de texto. Eso no ha cambiado; el número sí.
 *
 *  🔴 CORREGIDO el 2026-08-28: eran 4, calibrados para «Gemini 2.5 Flash Image»
 *  —lo decía el propio comentario— y el editor corre `gpt-image-2` desde este
 *  mismo día. Cuarta vez en la sesión que la tarifa no seguía a quien corre.
 *
 *  gpt-image-2 en calidad `medium`, 1024²: $0.053 por la tabla por imagen de
 *  OpenAI, $0.032 derivado de tokens ($30/1M × ~1.056). Las dos fuentes no
 *  cuadran, así que se toma la CARA — y encima editar factura la imagen de
 *  origen como entrada de alta fidelidad, que va sobre cualquiera de las dos.
 *  A 4 créditos ($0.040) esto perdía dinero en cada edición.
 *
 *  Y NO SE BAJA LA CALIDAD PARA ABARATARLO. Se midió `low` ($0.006, 1 crédito)
 *  con la misma foto y la misma instrucción: es 2x más rápida y no sirve.
 *  Reimagina en vez de editar — la instrucción decía «conservando las tres
 *  formas exactamente donde están» y las movió todas, deformando la esfera. En
 *  una herramienta de EDICIÓN la fidelidad al original es el trabajo entero:
 *  devolverle a alguien su producto redibujado no es haberle editado la foto.
 *  Ver `.claude/qa/calidad-low.webp` contra `calidad-media.webp`. */
export const AI_IMAGE_EDIT_CREDIT_COST = 6 * CENTICREDITOS_POR_CREDITO;

/** Flat charge for one 3D scene spec generation via Gemini. The Gemini call
 *  is a short structured-JSON output (~800 tokens total) — cost is well under
 *  1 credit, rounded up to 3 to cover variance and future model upgrades.
 *  Debited only on a successful live (gemini) generation; mock is free. */
export const SCENE_3D_CREDIT_COST = 3 * CENTICREDITOS_POR_CREDITO;

// ⚰️ `REFERENCE_IMAGE_CREDIT_OVERHEAD` y `REGEN_CREDIT_OVERHEAD` documentaban
// lo que costaban la referencia multimodal y la pasada extra del crítico en
// `/api/generate` (no cobraban nada por sí mismas). Se fueron con Crear el
// 2026-10-06 (plans/crear-es-len, tarea 12).



/** Rough chars-per-token (code/HTML is dense). Only used by the
 *  estimateCredits fallback — the real path counts exact tokens. */
const CHARS_PER_TOKEN = 3;

// Real provider pricing in USD per 1M tokens. Credits are billed from the
// EXACT token usage the provider reports (creditsForUsage), so these are
// honest per-token prices — verify them against the providers' pricing pages.
//
// 🔴 LAS TRES DE FIREWORKS SE VERIFICARON CONTRA LA TABLA CANÓNICA el
// 2026-08-28 (docs.fireworks.ai/serverless/pricing, nivel Standard), y DOS
// estaban mal en direcciones opuestas: DeepSeek Flash cobraba de menos y Qwen
// de más. Una tarifa equivocada no se ve nunca — el redondeo a crédito la tapa
// en los turnos chicos y sólo asoma en uno concreto—, así que hay una prueba
// que las fija con su fuente y su fecha. Si Fireworks mueve el precio, la
// prueba no se entera: lo que impide es que las movamos NOSOTROS sin querer.
//
// ⚠️ CADUCÓ. Este párrafo decía que la entrada CACHEADA «no entra en el cobro a
// propósito» y que eso «nos da margen». Ya no es cierto: `creditsForUsage`
// RESTA los cacheados y los cobra a su tarifa —lo hace ahí abajo, y su propio
// comentario lo explica—. Lo que queda en pie es la advertencia de al lado: los
// cacheados son un SUBCONJUNTO de la entrada, no un extra.
//
// Se corrige el 2026-08-30 porque este texto costó una tarde. Cuadrando el
// gasto del día contra la factura de Fireworks —4,35M tokens nuestros contra
// 4,7M suyos, y $2,54 reales contra $5,90 declarados— llegué a sospechar que la
// TABLA estaba al doble. No lo estaba: el error vivía en el medidor
// (`scripts/agent-eval.ts`, que cobraba la entrada entera sin descontar), y
// este comentario apuntaba en la dirección equivocada mientras tanto.
// The /generate and /ai-design routes log the real token counts per call:
// if a known-cost run doesn't line up, adjust the numbers here.
// 🔴 LAS CIFRAS YA NO ESTÁN AQUÍ. Viven en `lib/ai/tarifas.ts`, que es puro y
// no importa nada, y de ahí las lee TAMBIÉN el guardia de presupuesto
// (`lib/generation/page-generation-budget.ts`). Extraídas el 2026-09-20.
//
// Estaban escritas a mano en los dos sitios, atadas por una prueba que las
// comparaba ENTRE SÍ. El 2026-09-12 los papeles `agent` y `visualCritic`
// pasaron a `deepseek-v4p1-flash` y se les dejó la tarifa de V4 Flash «porque
// cuesta lo mismo» — no cuesta lo mismo, la salida es 1,82x— y la prueba
// siguió VERDE, porque las dos copias decían el mismo número equivocado.
// Comparar dos copias no comprueba ninguna. Una sola copia no se puede
// separar de sí misma.
//
// El guardia contra que el número se quede viejo NO puede vivir en el repo:
// lo comprueba `npm run modelos:comprobar`, preguntándole a Fireworks.
//
// ─────────────────────────────────────────────────────────────────────────────
// LO QUE SÍ ES ASUNTO DE ESTE FICHERO: qué hacen esas tarifas con el cobro.
//
// Existe una tarifa por proveedor porque el Chat y el Agente pasaron a DeepSeek
// y seguían cobrándose a tarifa de Gemini, donde la salida cuesta casi NUEVE
// veces más. Un crédito vale un centavo y el cargo se redondea hacia arriba,
// así que el error no se ve en los turnos cortos —el de una herramienta suelta
// cae en 1 crédito por cualquiera de las dos tarifas— y aparece justo en los
// que escriben HTML: con ~20k de entrada, a partir de ~1,600 tokens de salida
// Gemini cobra 2 créditos donde DeepSeek cobra 1. Editar una sección pasa ese
// umbral. El proveedor que corrió el turno es el que tiene que pagar el turno.
//
// 🔴 CORREGIDA el 2026-08-28. Decía 0.14/0.28 y lo real es 0.22/0.66: la
// salida se cobraba a MENOS DE LA MITAD. El efecto no se reparte parejo —
// el redondeo a crédito lo absorbe casi todo— y cae entero en un sitio:
//
//     crear una página (~22k in, ~9k out)   1 crédito  ->  2
//     editar por Chat  (~20k in, ~3k out)   1          ->  1
//     turno pesado     (~60k in, ~8k out)   2          ->  2
//
// O sea que el plan FREE de 20 créditos no daba 20 páginas al mes, daba 10.
// La cifra de "1 crédito por página" que se midió en su día salía de esa
// tarifa equivocada.
//
// ⚠️ Y VUELVE A APLICAR CON V4.1. Crear corre en `visual_critic` desde el
// 2026-09-14, o sea en `deepseek-flash-4p1`, cuya salida es 1,82x la de V4
// Flash. La medida que respaldó aquella decisión (0,142 → 0,192 MXN por
// página, +35%) se tomó con las DOS tarifas iguales, así que ese +35% es sólo
// el volumen de tokens: el coste real por página sube bastante más. No
// re-decide nada —la decisión fue de Jesús y sigue siendo suya— pero el número
// con el que se tomó estaba corto.
//
// ⚰️ AQUÍ VIVÍA `qwen-vision` (0.40/1.60/0.08), la tarifa del papel con
// visión mientras lo corría Qwen. Retirada el 2026-09-13, cuando ese papel
// pasó a `deepseek-v4p1-flash`. Se conservó un día «porque es un PRECIO, no
// una palanca» — y era un mal argumento: `CreditRate` es un tipo, así que
// mientras la fila esté, el compilador ACEPTA `creditRate("qwen-vision")` en
// cualquier sitio nuevo. Quitarla convierte a ese nombre en un error de
// compilación, que es una garantía de verdad y no un comentario pidiendo que
// nadie lo use. (Las dos filas de Gemini siguen vivas y son el mismo caso:
// están marcadas como tal en `lib/ai/tarifas.ts`.)
const RATES = TARIFAS_POR_MILLON;

export type { CreditRate };

/** La tarifa en dólares por millón de tokens, de la MISMA tabla con la que se
 *  cobra. La exponían `scripts/evals-pages.ts` (retirado con Crear el
 *  2026-10-06) y `scripts/agent-eval.ts` para calcular lo que cuesta una
 *  corrida: los dos tenían las cifras cableadas —y las de OTRO proveedor—, así
 *  que su tope de gasto estaba calculado sobre un precio que no era el real. Un tope con la tarifa equivocada no es un tope.
 *
 *  Devuelve la tarifa ENTERA, `cached` incluida. El tipo la recortaba, y eso
 *  no es un detalle de tipos: un llamador que calcula gasto sin la cacheada lo
 *  sobreestima entre 5x y 31x en la parte que sí se cachea. `cached?` es
 *  opcional porque las entradas de Gemini no la llevan. */
export function creditRate(
  rate: CreditRate,
): { input: number; output: number; cached?: number } {
  // Pasa por `tarifaDe`, que REVIENTA nombrando la clave si no está o si le
  // falta un eje. Antes esto devolvía `undefined` y el fallo aparecía dentro de
  // la aritmética del cargo, sin decir qué tarifa era.
  return tarifaDe(rate);
}

/** Credits renew on a rolling 30-day window anchored to creditsRefreshedAt. */
export const REFILL_MS = 30 * 24 * 60 * 60 * 1000;

export function creditRefillAt(refreshedAt: Date): Date {
  return new Date(refreshedAt.getTime() + REFILL_MS);
}

export interface CreditState {
  plan: Plan;
  balance: number;
  /** The month's allotment: the plan's, plus the credits for a confirmed email when given this month. */
  allotment: number;
  /** Exact instant when the current rolling 30-day window renews. */
  refillsAt: Date | null;
}

export type CreditGateContext = "create" | "existing";

const CREDIT_REFILL_DATE = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** One source of truth for the three AI-surface credit gates. */
export function noCreditsMessage(
  state: Pick<CreditState, "refillsAt">,
  context: CreditGateContext,
): string {
  const savedCopy =
    context === "create"
      ? "Aún no se creó una página nueva; tus páginas existentes siguen guardadas y puedes publicarlas."
      : "Tu página está guardada y puedes publicarla ahora.";
  const refillCopy = state.refillsAt
    ? `Vuelven el ${CREDIT_REFILL_DATE.format(state.refillsAt)} (UTC)`
    : "Se renuevan cada 30 días";
  // LA SALIDA DE HOY, no sólo la fecha. Este mensaje decía cuándo vuelven los
  // créditos y nada más: un callejón, justo en el momento en que alguien
  // quiere seguir. Pro existe y su checkout está cableado
  // (`/api/billing/checkout`), así que callarlo no protegía a nadie.
  //
  // Ojo con el alcance: esto es el RESPALDO para clientes que no son el
  // nuestro. El nuestro localiza por `code: "no_credits"` + `refillsAt` y
  // compone en el idioma del usuario (`lib/credits-client.ts`), que es donde
  // vive la copia que la gente lee de verdad.
  return `Te quedaste sin créditos. ${savedCopy} ${refillCopy} — o pásate a Pro para seguir hoy.`;
}

/**
 * THE CREDITS FOR A CONFIRMED EMAIL (Jesús, 18/12/2026: «si verifica su correo le das 25 créditos»), once
 * per account and whatever its plan. Given lazily, like the monthly refill, on the first balance read after
 * the address is proven — the emailed link, Google's sign-up, Google taking over an unconfirmed account —
 * so none of those three roads has to give them itself, and accounts confirmed before today get them too.
 * They join the month's balance and go with it at the next refill: v1 has no rollover.
 */
export const VERIFICATION_BONUS = VERIFICATION_BONUS_CREDITS * CENTICREDITOS_POR_CREDITO;

interface CreditRow {
  readonly plan: string;
  readonly credits: number;
  readonly refreshedAt: Date | null;
  readonly emailVerified?: Date | null;
  readonly hasPassword?: boolean | null;
  readonly verificationBonusAt?: Date | null;
}

/** Proven as lib/auth/verify-email.ts decides whether to offer «Resend»: the link was opened, or there is no
 *  password (a Google account, proven by Google). */
function verificationBonusDue(row: CreditRow): boolean {
  return row.verificationBonusAt === null && (row.emailVerified instanceof Date || row.hasPassword === false);
}

/** The allotment of the month that started at `refreshedAt`: the plan's, plus the bonus if it came in it. */
function monthAllotment(plan: Plan, row: CreditRow, refreshedAt: Date): number {
  const bonusAt = row.verificationBonusAt;
  const bonusThisMonth = bonusAt instanceof Date && bonusAt.getTime() >= refreshedAt.getTime();
  return CREDITS_BY_PLAN[plan] + (bonusThisMonth ? VERIFICATION_BONUS : 0);
}

/**
 * Read the user's credit balance, lazily resetting it to the plan allotment
 * when a month has elapsed (or on the very first read of a fresh account),
 * and giving the credits for a confirmed email when they are due.
 * Returns the post-refill state.
 */
export async function getCreditState(userId: string): Promise<CreditState> {
  const read = await readCreditState(userId);
  if (!read.bonusDue) return read.state;
  let given: { readonly balanceAfter: number } | null;
  try {
    given = await writeVerificationBonus(userId, VERIFICATION_BONUS, new Date());
  } catch (err) {
    // Never a balance read that fails because of a gift: the column is still null, the next read tries again.
    console.error(`[credits] the credits for a confirmed email were not given to user=${userId} — ${err instanceof Error ? err.message : String(err)}`);
    return read.state;
  }
  if (!given) return read.state;
  return { ...read.state, balance: given.balanceAfter, allotment: read.state.allotment + VERIFICATION_BONUS };
}

async function readCreditState(userId: string): Promise<{ readonly state: CreditState; readonly bonusDue: boolean }> {
  const rows: CreditRow[] = await db
    .select({
      plan: schema.users.plan,
      credits: schema.users.credits,
      refreshedAt: schema.users.creditsRefreshedAt,
      emailVerified: schema.users.emailVerified,
      hasPassword: sqlOp<boolean>`${schema.users.passwordHash} IS NOT NULL`,
      verificationBonusAt: schema.users.verificationBonusAt,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  const row = rows[0];
  const plan: Plan = planFromDb(row?.plan);
  const allotment = CREDITS_BY_PLAN[plan];
  if (!row) return { state: { plan, balance: 0, allotment, refillsAt: null }, bonusDue: false };
  const bonusDue = verificationBonusDue(row);

  const now = new Date();
  const refreshedAt = row.refreshedAt;
  if (
    refreshedAt === null ||
    now.getTime() - refreshedAt.getTime() >= REFILL_MS
  ) {
    // Compare-and-swap the anchor. Two gates can arrive at the same expired
    // row; only one may refill it. Without this condition, the loser can run
    // after the winner's turn debits and silently restore the spent credits.
    const [refilled] = await db
      .update(schema.users)
      .set({ credits: allotment, creditsRefreshedAt: now })
      .where(
        and(
          eq(schema.users.id, userId),
          eq(schema.users.plan, row.plan),
          refreshedAt === null
            ? isNull(schema.users.creditsRefreshedAt)
            : eq(schema.users.creditsRefreshedAt, refreshedAt),
        ),
      )
      .returning({
        plan: schema.users.plan,
        credits: schema.users.credits,
        refreshedAt: schema.users.creditsRefreshedAt,
      });
    if (!refilled) {
      // A concurrent refill (or plan change) won. Read its post-change state;
      // never manufacture the allotment from our stale snapshot.
      return readCreditState(userId);
    }
    const refilledPlan: Plan = planFromDb(refilled.plan);
    return {
      state: {
        plan: refilledPlan,
        balance: refilled.credits,
        allotment: CREDITS_BY_PLAN[refilledPlan],
        refillsAt: creditRefillAt(refilled.refreshedAt ?? now),
      },
      bonusDue,
    };
  }
  return {
    state: {
      plan,
      balance: row.credits,
      allotment: monthAllotment(plan, row, refreshedAt),
      refillsAt: creditRefillAt(refreshedAt),
    },
    bonusDue,
  };
}

/**
 * Debit credits, clamped at zero. The pre-call check only guarantees ≥1
 * credit (the real cost isn't known until the call finishes), so a single
 * operation can legitimately spend a balance down to 0.
 */
async function debitCredits(
  userId: string,
  amount: number,
): Promise<void> {
  if (amount <= 0) return;
  await db
    .update(schema.users)
    .set({ credits: sqlOp`GREATEST(0, ${schema.users.credits} - ${amount})` })
    .where(eq(schema.users.id, userId));
}

/**
 * LA IA DE LAS APPS (lib/app-ai): cobrar el peor caso SÓLO si el saldo lo
 * cubre. `debitCredits` corta en 0 porque ahí el trabajo ya se hizo; aquí
 * todavía no se ha llamado al modelo, y sin saldo la respuesta es un 402. UNA
 * sentencia con la condición en el WHERE: dos llamadas a la vez no pasan las dos.
 */
async function debitCreditsIfEnough(userId: string, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  const rows = await db
    .update(schema.users)
    .set({ credits: sqlOp`${schema.users.credits} - ${amount}` })
    .where(and(eq(schema.users.id, userId), sqlOp`${schema.users.credits} >= ${amount}`))
    .returning({ id: schema.users.id });
  return rows.length > 0;
}

/**
 * DEVOLVER LO COBRADO POR ALGO QUE NO SE ENTREGÓ.
 *
 * 🔴 POR QUÉ HACE FALTA. El cargo de una generación se hace DENTRO del stream,
 * en el evento `usage`, y la puerta del documento (`preparePage`) corre DESPUÉS,
 * en la ruta. Así que una página que la puerta rechaza —marcadores de modo
 * editor, invariantes rotos— ya está cobrada cuando se decide no guardarla: el
 * usuario paga y no recibe nada. Cobrar por lo que no se entrega es la versión
 * de caja del defecto que este repo persigue en todas partes.
 *
 * SUMA, no resta con signo: `debitCredits` corta en `amount <= 0`, así que
 * pasarle un negativo no devuelve nada — se quedaría en un no-op silencioso.
 *
 * No lleva tope por arriba a propósito. Lo que se devuelve se acaba de restar
 * del mismo contador y hace un instante, así que el único escenario en el que
 * sobrepasaría el saldo del plan es una recarga concurrente en esa ventana —
 * que se corrige sola en el siguiente refill y cuyo coste medido es de céntimos
 * (una página entera vale 1 crédito). Poner un `LEAST` exigiría leer el plan
 * aquí, y un cobro indebido que no se devuelve es peor que un céntimo de más.
 */
async function refundCredits(
  userId: string,
  amount: number,
): Promise<void> {
  if (amount <= 0) return;
  await db
    .update(schema.users)
    .set({ credits: sqlOp`${schema.users.credits} + ${amount}` })
    .where(eq(schema.users.id, userId));
}

// ─────────────────────────────────────────────────────────────────────────────
// EL LIBRO DE GASTO (spec local 2026-10-16-credit-ledger). Cobrar, cobrar si
// alcanza, devolver y anotar lo no cobrado, cada uno con su fila en
// `creditLedger` EN LA MISMA SENTENCIA que mueve el saldo (lib/credit-ledger.ts).
//
// 🔴 SI EL LIBRO FALLA, SE COBRA IGUAL. Un error que devuelve Postgres con su
// código (la tabla sin migrar, `42P01`) cae a la sentencia de siempre y se dice
// con `[ledger]`: el saldo es la fuente de verdad y un fallo del libro no regala
// ni bloquea turnos. Un error SIN código (la red) se relanza como hasta hoy y NO
// se reintenta: la sentencia pudo guardarse antes del corte, y reintentar
// cobraría dos veces.
// ─────────────────────────────────────────────────────────────────────────────

function ledgerFailed(what: string, userId: string, err: unknown, code: string | null): void {
  console.error(
    `[ledger] ${code ?? "error"}: ${what} for user=${userId} without a ledger row — ${err instanceof Error ? err.message : String(err)}`,
  );
}

/** Cobra, recortado en 0 (el trabajo ya se hizo), y anota la fila. Devuelve lo
 *  que de verdad bajó el saldo. */
export async function chargeCredits(userId: string, centicredits: number, entry: LedgerEntry): Promise<number> {
  if (centicredits <= 0) return 0;
  try {
    return (await writeLedgerMovement("clamp", userId, centicredits, entry))?.moved ?? 0;
  } catch (err) {
    const code = serverErrorCode(err);
    if (!code) throw err;
    ledgerFailed(`charge of ${centicredits}`, userId, err, code);
    await debitCredits(userId, centicredits);
    return centicredits;
  }
}

/** Cobra SÓLO si el saldo lo cubre (la IA de las apps reserva el peor caso). */
export async function chargeCreditsIfEnough(userId: string, centicredits: number, entry: LedgerEntry): Promise<boolean> {
  if (centicredits <= 0) return true;
  try {
    return (await writeLedgerMovement("if_enough", userId, centicredits, entry)) !== null;
  } catch (err) {
    const code = serverErrorCode(err);
    if (!code) throw err;
    ledgerFailed(`conditional charge of ${centicredits}`, userId, err, code);
    return debitCreditsIfEnough(userId, centicredits);
  }
}

/** Devuelve créditos (la fila lleva el importe en negativo). */
export async function returnCredits(userId: string, centicredits: number, entry: LedgerEntry): Promise<void> {
  if (centicredits <= 0) return;
  try {
    await writeLedgerMovement("return", userId, centicredits, entry);
  } catch (err) {
    const code = serverErrorCode(err);
    if (!code) throw err;
    ledgerFailed(`return of ${centicredits}`, userId, err, code);
    await refundCredits(userId, centicredits);
  }
}

/** Anota trabajo que no movió el saldo (lo paga OpenLen, o el turno cobra 0),
 *  con su costo. Nunca lanza: anotar no puede tumbar a quien llama. */
export async function recordUncharged(userId: string, entry: LedgerEntry): Promise<void> {
  try {
    await writeLedgerUncharged(userId, entry);
  } catch (err) {
    ledgerFailed(`uncharged ${entry.surface}`, userId, err, serverErrorCode(err));
  }
}

/** Token usage as reported by an OpenAI-compatible streaming API. */
export interface TokenUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

/**
 * Exact credit charge from the token usage the provider reports — no
 * chars→tokens estimation. This is the real billing path. Rounded up, min 1.
 */
// 🔴 `model` YA NO TIENE DEFECTO, y quitarlo es media razón para haber
// retirado Gemini. El defecto era `"gemini-pro"`: quien llamara sin pasar
// tarifa cobraba a la más cara de un proveedor que no corre desde el
// 2026-08-28, en silencio y sin que nada se pusiera rojo. Un cargo no puede
// tener un valor por omisión — obligatorio, y el compilador pregunta.
export function creditsForUsage(
  promptTokens: number,
  completionTokens: number,
  model: CreditRate,
  cachedTokens = 0,
): number {
  // Éste es EL sitio del cargo, así que es donde más importa que una tarifa
  // incompleta se denuncie en vez de convertirse en `NaN` créditos.
  const rate = tarifaDe(model);
  // LOS CACHEADOS SON UN SUBCONJUNTO de la entrada, no un extra. Lo fija el
  // propio validador de `fireworks-client.ts`, que RECHAZA una respuesta con
  // `cachedTokens > inputTokens`. Restarlos mal en el otro sentido cobraría dos
  // veces la misma parte del prompt.
  //
  // ⚰️ AQUÍ HABÍA UNA RAMA PARA LAS TARIFAS SIN CACHEADA («sin tarifa cacheada
  // (Gemini) no se descuenta nada»). Se va con las filas de Gemini el
  // 2026-09-20: `cached` es obligatoria en `TarifaPorMillon`, así que el caso
  // no puede existir. Una rama que no puede correr se lee como un caso que
  // existe, y el `?? rate.input` de aquí abajo hacía creer que hay tarifas que
  // cobran la caché a precio de entrada.
  const cacheados = clampCached(cachedTokens, promptTokens);
  const sinCachear = promptTokens - cacheados;
  const usd =
    (sinCachear * rate.input
      + cacheados * rate.cached
      + completionTokens * rate.output) / 1_000_000;
  // En CENTICRÉDITOS: se divide por lo que vale uno, no por lo que vale un
  // crédito. El suelo de 1 sigue siendo un suelo — pero de 0,01 créditos.
  return Math.max(1, Math.ceil(usd / (USD_PER_CREDIT / CENTICREDITOS_POR_CREDITO)));
}

// ⚰️ Y AQUÍ VIVÍA `tarifaCached(r)`, que estrechaba la unión con `"cached" in
// r` para las filas de Gemini. Sin esas filas no hay unión que estrechar.

/** Un `cachedTokens` imposible (negativo, mayor que la entrada, NaN) no puede
 *  convertirse en un descuento. El validador del cliente ya lo rechaza aguas
 *  arriba, pero esta función la llaman cuatro rutas y una de ellas podría
 *  pasarle cualquier cosa el día que alguien cambie el transporte. */
function clampCached(cached: number, prompt: number): number {
  if (!Number.isFinite(cached) || cached <= 0) return 0;
  return Math.min(Math.floor(cached), Math.max(0, prompt));
}

/** What one turn consumed, as the provider reported it. `cachedTokens` is a SUBSET of `inputTokens`. */
export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

/** A provider and the model id it was called with: the key of `TOKEN_COST_RATES`. */
export interface ServedBy {
  provider: CostProvider;
  model: string;
}

// 1 centicredit = $0.0001 = 100 micro-USD. Derived from the unit constants, so a
// change of the credit's value moves it too; rounded because the product of two
// decimals is not an exact integer in floating point.
const MICRO_USD_PER_CENTICREDIT = Math.round((USD_PER_CREDIT * 1_000_000) / CENTICREDITOS_POR_CREDITO);

/**
 * A Len mini turn priced at what OpenLen PAYS (spec local
 * `2026-12-18-len-mini` §5), not at the list rate of `creditsForUsage`.
 *
 * 🔴 THE PROVIDER THAT RAN THE TURN IS THE ONE THAT PAYS IT: the cost comes from
 * the row of `TOKEN_COST_RATES` of each provider/model in `servedBy`, never from
 * the model the policy names. When more than one served the turn (a fallback
 * took over midway, and the usage does not say which tokens went where), the
 * WHOLE usage is priced under each one and the dearest wins, not the cheapest.
 *
 * The usage priced is the BILLED usage, as with Len: the failed attempts and the
 * cold re-read after a provider fallback (`billedUsage`) stay OpenLen's cost, and
 * so does the idle summary's warm price, so a turn that fell back can be charged
 * below what it really cost us.
 *
 * `null` when there is nothing to price it by — no provider recorded, or one
 * whose cost is unknown. Never 0: the caller falls back to the list rate
 * (`creditsForTurnMode`), as a cost of 0 would read as "free".
 *
 * In CENTICREDITS, rounded up, min 1: the same floor as `creditsForUsage`.
 * `at` is the time the turn ran, for a provider's peak band.
 */
export function creditsAtCost(
  usage: TurnUsage,
  servedBy: readonly ServedBy[],
  at: Date = new Date(),
): number | null {
  if (servedBy.length === 0) return null;
  let dearest = 0;
  for (const served of servedBy) {
    const micro = tokenCostMicroUsd({
      provider: served.provider,
      model: served.model,
      inputTokens: usage.inputTokens,
      cachedTokens: usage.cachedTokens,
      outputTokens: usage.outputTokens,
      at,
    });
    // An unknown cost, or one that came out as NaN, makes the whole thing unknown.
    if (micro === null || !Number.isFinite(micro)) return null;
    dearest = Math.max(dearest, micro);
  }
  return Math.max(1, Math.ceil(dearest / MICRO_USD_PER_CENTICREDIT));
}

/**
 * The charge of a turn, by the mode it ran in. Len and Odyssey charge the list
 * rate (`creditsForUsage`) — exactly as before this existed. Mini charges what
 * OpenLen pays for the usage it is given (`creditsAtCost`; the billed usage, as
 * with Len) and, when that cannot be known, the list rate: never 0.
 */
export function creditsForTurnMode(
  mode: AgentMode,
  usage: TurnUsage,
  rate: CreditRate,
  servedBy: readonly ServedBy[],
  at: Date = new Date(),
): number {
  if (mode === "mini") {
    const atCost = creditsAtCost(usage, servedBy, at);
    if (atCost !== null) return atCost;
  }
  return creditsForUsage(usage.inputTokens, usage.outputTokens, rate, usage.cachedTokens);
}

/**
 * Fallback charge for when the provider omits a usage report — estimates
 * token counts from text length, then prices them via creditsForUsage. With
 * stream usage enabled this should rarely run.
 */
export function estimateCredits(
  inputChars: number,
  outputChars: number,
  model: CreditRate,
): number {
  return creditsForUsage(
    Math.round(inputChars / CHARS_PER_TOKEN),
    Math.round(outputChars / CHARS_PER_TOKEN),
    model,
  );
}
