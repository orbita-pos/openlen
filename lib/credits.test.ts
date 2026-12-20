import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TARIFAS_POR_MILLON } from "@/lib/ai/tarifas";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  selectLimit: vi.fn(),
  update: vi.fn(),
  updateSet: vi.fn(),
  updateWhere: vi.fn(),
  updateReturning: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("drizzle-orm", () => ({
  and: (...conditions: unknown[]) => ({ op: "and", conditions }),
  eq: (left: unknown, right: unknown) => ({ op: "eq", left, right }),
  isNull: (value: unknown) => ({ op: "is-null", value }),
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }),
}));

vi.mock("@/lib/db", () => {
  const users = {
    id: "users.id",
    plan: "users.plan",
    credits: "users.credits",
    creditsRefreshedAt: "users.creditsRefreshedAt",
  };
  mocks.select.mockImplementation(() => ({
    from: () => ({
      where: () => ({ limit: mocks.selectLimit }),
    }),
  }));
  mocks.update.mockImplementation(() => ({
    set: (values: unknown) => {
      mocks.updateSet(values);
      return {
        where: (condition: unknown) => {
          mocks.updateWhere(condition);
          return { returning: mocks.updateReturning };
        },
      };
    },
  }));
  return { db: { select: mocks.select, update: mocks.update, execute: mocks.execute }, schema: { users } };
});

import {
  CENTICREDITOS_POR_CREDITO,
  CREDITS_BY_PLAN,
  NEAR_TURN_CAP_RATIO,
  REFILL_MS,
  creditRate,
  formatCredits,
  creditRefillAt,
  creditsAtCost,
  creditsForTurnMode,
  creditsForUsage,
  getCreditState,
  noCreditsMessage,
  returnCredits,
  techoDelTurno,
  VERIFICATION_BONUS,
  type CreditState,
} from "./credits";
import { MODEL_POLICY } from "@/lib/generation/model-policy";

const STATE: CreditState = {
  plan: "free",
  balance: 0,
  allotment: CREDITS_BY_PLAN.free,
  refillsAt: new Date("2026-09-23T12:00:00.000Z"),
};

describe("credit refill contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is a rolling 30-day interval, not a calendar-month guess", () => {
    const refreshedAt = new Date("2026-08-24T12:00:00.000Z");

    expect(REFILL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(creditRefillAt(refreshedAt).toISOString()).toBe(
      "2026-09-23T12:00:00.000Z",
    );
  });

  it("tells an existing-page user that the page is saved and names the UTC day", () => {
    expect(noCreditsMessage(STATE, "existing")).toBe(
      "Te quedaste sin créditos. Tu página está guardada y puedes publicarla ahora. Vuelven el 23 de septiembre de 2026 (UTC) — o pásate a Pro para seguir hoy.",
    );
  });

  it("does not claim /api/generate saved a page it never created", () => {
    expect(noCreditsMessage(STATE, "create")).toBe(
      "Te quedaste sin créditos. Aún no se creó una página nueva; tus páginas existentes siguen guardadas y puedes publicarlas. Vuelven el 23 de septiembre de 2026 (UTC) — o pásate a Pro para seguir hoy.",
    );
  });

  it("falls back honestly if an authenticated user row is unexpectedly missing", () => {
    expect(noCreditsMessage({ ...STATE, refillsAt: null }, "existing")).toBe(
      "Te quedaste sin créditos. Tu página está guardada y puedes publicarla ahora. Se renuevan cada 30 días — o pásate a Pro para seguir hoy.",
    );
  });

  // LA PARTE QUE NO PUEDE PERDERSE en un retoque de redacción. Las tres de
  // arriba fijan la cadena entera, así que cualquier cambio las rompe y hay
  // que mirarlas; ésta dice QUÉ es lo que no se puede caer.
  //
  // El mensaje decía cuándo vuelven los créditos y nada más: un callejón
  // justo en el momento en que alguien quiere seguir. Pro existe y su checkout
  // está cableado, así que callarlo no protegía a nadie.
  it.each(["existing", "create"] as const)(
    "en %s, el muro de créditos ofrece una salida de HOY, no sólo una fecha",
    (contexto) => {
      const m = noCreditsMessage(STATE, contexto);
      expect(m, `el muro de créditos volvió a ser un callejón: ${m}`).toContain("Pro");
      // Y sigue diciendo que el trabajo está a salvo — el orden importa:
      // primero se tranquiliza, después se ofrece.
      expect(m).toMatch(/guardad/);
    },
  );

  it("at the exact boundary atomically resets and anchors the next 30 days to now", async () => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    vi.setSystemTime(now);
    mocks.selectLimit.mockResolvedValue([
      {
        plan: "free",
        credits: 2,
        refreshedAt: new Date(now.getTime() - REFILL_MS),
      },
    ]);
    mocks.updateReturning.mockResolvedValue([
      { plan: "free", credits: 20, refreshedAt: now },
    ]);

    await expect(getCreditState("u1")).resolves.toEqual({
      plan: "free",
      balance: 20,
      allotment: CREDITS_BY_PLAN.free,
      refillsAt: new Date("2026-09-23T12:00:00.000Z"),
    });
    expect(mocks.updateReturning).toHaveBeenCalledOnce();
    expect(mocks.updateSet).toHaveBeenCalledWith({
      // La recarga escribe la CIFRA DE LA BASE, o sea centicréditos: 2.000, no
      // 20. Ponerlo a mano aquí volvería a colar un 20 que la app leería como
      // 0,20 créditos y dejaría a todo el mundo sin saldo.
      credits: CREDITS_BY_PLAN.free,
      creditsRefreshedAt: now,
    });
  });

  it("one millisecond before the boundary keeps the persisted balance and anchor", async () => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    const refreshedAt = new Date(now.getTime() - REFILL_MS + 1);
    vi.setSystemTime(now);
    mocks.selectLimit.mockResolvedValue([
      { plan: "free", credits: 2, refreshedAt },
    ]);

    await expect(getCreditState("u1")).resolves.toEqual({
      plan: "free",
      balance: 2,
      allotment: CREDITS_BY_PLAN.free,
      refillsAt: new Date(now.getTime() + 1),
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("a concurrent refill loser re-reads instead of restoring credits spent after the winner", async () => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    const expiredAt = new Date(now.getTime() - REFILL_MS);
    const winnerAnchor = new Date(now.getTime() + 5);
    vi.setSystemTime(now);
    mocks.selectLimit
      .mockResolvedValueOnce([
        { plan: "free", credits: 0, refreshedAt: expiredAt },
      ])
      .mockResolvedValueOnce([
        { plan: "free", credits: 19, refreshedAt: winnerAnchor },
      ]);
    // Another request changed the anchor first, so this compare-and-swap lost.
    mocks.updateReturning.mockResolvedValue([]);

    await expect(getCreditState("u1")).resolves.toEqual({
      plan: "free",
      balance: 19,
      allotment: CREDITS_BY_PLAN.free,
      refillsAt: creditRefillAt(winnerAnchor),
    });
    expect(mocks.selectLimit).toHaveBeenCalledTimes(2);
    expect(mocks.updateReturning).toHaveBeenCalledOnce();
    expect(mocks.updateWhere).toHaveBeenCalledWith({
      op: "and",
      conditions: [
        { op: "eq", left: "users.id", right: "u1" },
        { op: "eq", left: "users.plan", right: "free" },
        {
          op: "eq",
          left: "users.creditsRefreshedAt",
          right: expiredAt,
        },
      ],
    });
  });

  it("the first refill compares a null anchor with IS NULL", async () => {
    const now = new Date("2026-08-24T12:00:00.000Z");
    vi.setSystemTime(now);
    mocks.selectLimit.mockResolvedValue([
      { plan: "free", credits: 0, refreshedAt: null },
    ]);
    mocks.updateReturning.mockResolvedValue([
      { plan: "free", credits: 20, refreshedAt: now },
    ]);

    await getCreditState("u1");

    expect(mocks.updateWhere).toHaveBeenCalledWith({
      op: "and",
      conditions: [
        { op: "eq", left: "users.id", right: "u1" },
        { op: "eq", left: "users.plan", right: "free" },
        { op: "is-null", value: "users.creditsRefreshedAt" },
      ],
    });
  });
});

// ───────────────────────────────────────────────────────────────────────────
// LAS TARIFAS, FIJADAS A SU FUENTE.
//
// El 2026-08-28 se verificaron las tres de Fireworks contra la tabla canónica
// (docs.fireworks.ai/serverless/pricing, nivel Standard) y DOS estaban mal, en
// direcciones OPUESTAS: DeepSeek Flash cobraba de menos (0.14/0.28 contra
// 0.22/0.66) y Qwen de más (0.50/3.00 contra 0.40/1.60).
//
// Ninguna de las dos se veía. El redondeo a crédito tapa una tarifa equivocada
// en casi todos los turnos —de ahí que vivieran meses— y sólo asoma en uno
// concreto: crear una página costaba 1 crédito con la tarifa mala y cuesta 2
// con la buena. O sea que el plan FREE no daba 20 páginas al mes, daba 10.
//
// Esta prueba NO detecta que Fireworks suba el precio; eso no lo puede saber.
// Lo que impide es que los movamos NOSOTROS sin querer, y deja escrito de dónde
// salió cada número para que el siguiente que los revise sepa contra qué.
describe("las tarifas de cobro, contra su fuente", () => {
  const FIREWORKS = "docs.fireworks.ai/serverless/pricing · Standard · verificado 2026-08-28";

  // Las TRES cifras, cacheada incluida. La entrada cacheada es la que más se
  // olvida y la que más cambia el número: es entre 5x y 31x más barata, y
  // durante meses se midió sin cobrarse.
  it.each([
    ["deepseek-flash", 0.22, 0.66, 0.007, FIREWORKS],
    ["deepseek-pro", 1.32, 3.96, 0.044, FIREWORKS],
  ] as const)("%s cobra lo que cuesta", (rate, input, output, cached, fuente) => {
    expect(creditRate(rate), `fuente: ${fuente}`).toEqual({ input, output, cached });
  });

  // EL PAPEL Y SU TARIFA, ATADOS. Es el mismo fallo que la guarda de
  // brain.test.ts: mover el modelo de un papel sin mover su tarifa esconde el
  // múltiplo entero. Aquí se fija que Pro cuesta 6x Flash, que es la razón por
  // la que el Agente tiene entrada propia.
  it("Pro cuesta 6x Flash — por eso no comparten tarifa", () => {
    const flash = creditRate("deepseek-flash");
    const pro = creditRate("deepseek-pro");
    expect(pro.input / flash.input).toBeCloseTo(6, 1);
    expect(pro.output / flash.output).toBeCloseTo(6, 1);
  });

  // ⚰️ AQUÍ VIVÍA «Qwen es ~2.4x Flash en salida, no 10x». Se va con la tarifa
  // `qwen-vision` el 2026-09-13, pero la lección se queda escrita porque es la
  // que importa: el «~10x» venía de un COMENTARIO que justificaba darle tarifa
  // propia, y nadie lo había dividido. Era 2.4x. Un múltiplo escrito a mano en
  // una justificación es una cifra que nadie comprueba — por eso la prueba de
  // arriba fija a Pro contra Flash con una división de verdad.

  // LO QUE ESTA TABLA CUESTA EN CRÉDITOS, escrito para que un cambio de tarifa
  // enseñe su efecto en el usuario y no sólo en un decimal.
  //
  // ⬇️ EN CENTICRÉDITOS desde el 2026-08-30. Los tres números de antes eran el
  // `Math.ceil` de éstos, y la diferencia es lo que se cobraba de más: crear
  // una página costaba 1,08 y se cobraban 2 — un 85%.
  it("crear una página cuesta 1,08 créditos (se cobraban 2)", () => {
    expect(creditsForUsage(22_000, 9_000, "deepseek-flash")).toBe(108);
    expect(formatCredits(108)).toBe("1.08");
  });

  // 🔴 ADJUNTAR UNA REFERENCIA SÍ TIENE RECARGO, y esta línea es la única del
  // repo que lo cazó. Su versión anterior decía «ya no tiene recargo: cuesta lo
  // mismo que escribir», con este aviso debajo:
  //
  //   «Se pregunta a la política a propósito: si mañana el papel con visión
  //    vuelve a un modelo caro, esta línea tiene que MOVERSE y enseñar el
  //    recargo, no seguir verde afirmando que no lo hay.»
  //
  // Pasó. No porque el papel volviera a un modelo caro, sino porque el modelo
  // al que se movió el 2026-09-12 (`deepseek-v4p1-flash`) SIEMPRE fue más caro
  // y estaba tarificado al precio de V4 Flash por un comentario que afirmaba
  // que costaban lo mismo. Al corregir la tarifa (0.30/0.006/1.20 contra
  // 0.22/0.007/0.66) esta prueba se puso roja sola — todas las demás guardas
  // del gasto pasaron en verde, porque comparaban copias del mismo número.
  //
  // Preguntar a la POLÍTICA en vez de cablear un nombre de tarifa es lo que hizo
  // que funcionara. Se conserva tal cual, con el recargo ahora escrito.
  // 🔴 SE PREGUNTA A LA POLÍTICA, y por eso esta prueba sigue el precio real del
  // papel con visión: en V4.1 inicial y 1017 (0.30/1.20) subió a 147 frente a los
  // 95 de V4 Flash (0.22/0.66); el 2026-12-15, con `deepseek-v4p1-flash-1214`,
  // Fireworks rebajó la tarifa Standard a la mitad (0.15/0.003/0.60), dejando
  // 25k × 0.15 + 6k × 0.60 = 7.350 µ$ → 74 centicréditos (0,74 créditos), igual
  // que el razonador (que comparte modelo y tarifa).
  it("el papel con visión cobra la tarifa real de la política (1214 a 0,15/0,60)", () => {
    const v4Historico = creditsForUsage(25_000, 6_000, "deepseek-flash");
    const conReferencia = creditsForUsage(25_000, 6_000, MODEL_POLICY.visualCritic.creditRate);
    const sinReferenciaHoy = creditsForUsage(25_000, 6_000, MODEL_POLICY.reasoner.creditRate);
    expect(v4Historico).toBe(95); // 0,95 créditos (V4 Flash histórico)
    expect(conReferencia).toBe(74); // 0,74 créditos (V4.1 Flash 1214)
    expect(conReferencia).toBe(sinReferenciaHoy);
  });

  it("un turno pesado del Agente en Pro cuesta 11,09 (se cobraban 12)", () => {
    expect(creditsForUsage(60_000, 8_000, "deepseek-pro")).toBe(1109);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// LA ENTRADA CACHEADA SE DESCUENTA.
//
// Fireworks cachea el prefijo y lo cobra entre 5x y 31x más barato. OpenLen lo
// MEDÍA en cada turno (`cachedTokens` llega en el evento de uso desde siempre) y
// lo facturaba como si nunca se hubiera cacheado. No era un agujero — era
// margen — pero significaba que lo que un usuario GASTA no era lo que nos
// CUESTA, y con el Agente en Pro esa diferencia pasó a ser de 4x.
describe("la entrada cacheada se descuenta", () => {
  // Los cacheados son un SUBCONJUNTO de la entrada, no un extra: lo fija el
  // validador de fireworks-client.ts, que RECHAZA cachedTokens > inputTokens.
  it("cachear todo el prompt cuesta casi nada, no lo mismo", () => {
    const sinCache = creditsForUsage(200_000, 0, "deepseek-pro", 0);
    const todoCacheado = creditsForUsage(200_000, 0, "deepseek-pro", 200_000);
    expect(sinCache).toBe(2640); // 200k × $1.32/M = $0.264 = 26,40 créditos
    // 200k × $0.044/M = $0.0088 = 0,88 créditos. Antes el suelo de 1 CRÉDITO lo
    // subía a 1 —un 14% de más—; ahora el suelo vale 0,01 y no toca nada.
    expect(todoCacheado).toBe(88);
  });

  it("un turno pesado del Agente baja de 33 créditos a 12", () => {
    // El caso medido: 6 vueltas sobre una página mediana. El prefijo fijo son
    // 13.036 tokens que se repiten idénticos, así que 5 de las 6 pasadas por
    // ese trozo son lecturas de caché.
    const entrada = 226_770;
    const salida = 6_000;
    expect(creditsForUsage(entrada, salida, "deepseek-pro", 0)).toBe(3231);
    const cacheado = Math.round(entrada * 0.75);
    expect(creditsForUsage(entrada, salida, "deepseek-pro", cacheado)).toBeLessThan(
      15 * CENTICREDITOS_POR_CREDITO,
    );
  });

  // ⚰️ AQUÍ ESTABA «sin tarifa cacheada NO se inventa un descuento», con
  // `gemini-flash` de sujeto: era la única fila sin cifra cacheada. Las dos
  // filas de Gemini se retiraron el 2026-09-20 (nadie las cobraba desde el
  // 2026-08-28) y con ellas ese caso, así que la prueba se quedó sin sujeto.
  //
  // No se sustituye por la misma prueba con otro modelo: ya no hay ninguno sin
  // cacheada, y fabricar una tarifa falsa para probar una rama que el tipo
  // prohíbe sería probar el andamio. Lo que queda por afirmar es que la rama
  // NO PUEDE volver, y eso se afirma sobre la tabla.
  // 🔴 UNA TARIFA QUE NO ESTÁ SE DENUNCIA, NO SE CONVIERTE EN `NaN`.
  //
  // El tipo `CreditRate` protege lo que ve el compilador, y la clave llega a la
  // tabla desde sitios que no mira: un `as CreditRate` en la política, un valor
  // de la base de datos, un papel nuevo sin fila. Por ahí, el índice devolvía
  // `undefined` y el fallo aparecía DENTRO de la aritmética del cargo, sin
  // decir qué tarifa era — o salía como `NaN` créditos.
  //
  // La forma es la de Claude Code: al montar la tarifa
  // comprueba que estén todos los medidores y, si falta uno, lanza NOMBRANDO la
  // entrada en vez de devolver un objeto a medias.
  it("una clave que no existe revienta diciendo cuál, no devuelve NaN", () => {
    const inventada = "gemini-flash" as unknown as Parameters<typeof creditsForUsage>[2];
    expect(() => creditsForUsage(1000, 1000, inventada)).toThrow(/gemini-flash/);
    // Y dice cuáles SÍ hay: sin eso, quien lo vea no sabe qué escribir.
    expect(() => creditsForUsage(1000, 1000, inventada)).toThrow(/deepseek-flash/);
  });

  it("toda tarifa tiene cifra cacheada: la rama sin descuento no puede volver", () => {
    for (const [nombre, t] of Object.entries(TARIFAS_POR_MILLON)) {
      expect(typeof t.cached, `${nombre} no declara cacheada`).toBe("number");
      // Y cacheada por DEBAJO de la entrada, que es lo que la hace un
      // descuento y no un recargo. Si un proveedor invirtiera eso algún día,
      // el cálculo seguiría corriendo y cobraría de más en silencio.
      expect(t.cached, `${nombre}: la cacheada no puede costar más que la entrada`)
        .toBeLessThanOrEqual(t.input);
    }
  });

  it("el defecto es 0: quien no lo pase cobra lo de siempre", () => {
    // Un llamador que se olvide no rompe ni regala: cobra como antes. Por eso
    // hay una guarda aparte, abajo, que comprueba que NADIE se olvidó.
    expect(creditsForUsage(50_000, 2_000, "deepseek-flash")).toBe(
      creditsForUsage(50_000, 2_000, "deepseek-flash", 0),
    );
  });

  it.each([
    ["negativo", -5_000],
    ["mayor que la entrada", 999_999],
    ["NaN", Number.NaN],
    ["infinito", Number.POSITIVE_INFINITY],
  ])("un cachedTokens %s no se convierte en un descuento", (_n, valor) => {
    const normal = creditsForUsage(50_000, 2_000, "deepseek-pro", 0);
    const raro = creditsForUsage(50_000, 2_000, "deepseek-pro", valor);
    // Nunca por debajo de cobrar TODO cacheado, nunca por encima de cobrarlo
    // todo sin cachear. Un número imposible no puede salirse de ese rango.
    expect(raro).toBeGreaterThanOrEqual(creditsForUsage(50_000, 2_000, "deepseek-pro", 50_000));
    expect(raro).toBeLessThanOrEqual(normal);
  });
});

// LA GUARDA QUE FALTÓ EN EL PASO ANTERIOR: la función correcta y el cable
// suelto. Aquí el riesgo es el mismo — `cachedTokens` tiene defecto 0, así que
// un llamador que no lo pase sigue cobrando de más EN SILENCIO y ninguna prueba
// de la función lo notaría.
describe("todos los llamadores pasan los tokens cacheados", () => {
  it("ninguna ruta viva llama a creditsForUsage con 3 argumentos", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const infractores: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".next") continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
        if (full.endsWith(join("lib", "credits.ts"))) continue;
        const src = readFileSync(full, "utf8");
        // Con conteo de paréntesis, no con un regex: `brain.creditRate()` es un
        // argumento que CONTIENE paréntesis, y una expresión perezosa se corta
        // ahí y cuenta tres donde hay cuatro. La primera versión de esta guarda
        // señaló al Agente por eso — un falso positivo que habría mandado a
        // arreglar código correcto.
        for (const inicio of [...src.matchAll(/creditsForUsage\(/g)].map((m) => m.index!)) {
          let i = inicio + "creditsForUsage(".length;
          let hondo = 1;
          let comas = 0;
          for (; i < src.length && hondo > 0; i++) {
            const c = src[i];
            if (c === "(" || c === "[" || c === "{") hondo += 1;
            else if (c === ")" || c === "]" || c === "}") hondo -= 1;
            else if (c === "," && hondo === 1) comas += 1;
          }
          const cuerpo = src.slice(inicio, i);
          // 3 comas = 4 argumentos.
          if (comas < 3) infractores.push(`${full}: ${cuerpo.replace(/\s+/g, " ").slice(0, 90)}`);
        }
      }
    };
    walk(join(process.cwd(), "app"));
    walk(join(process.cwd(), "lib"));
    expect(
      infractores,
      `estas llamadas cobran la entrada cacheada a precio sin cachear:\n${infractores.join("\n")}`,
    ).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DEVOLVER LO COBRADO POR ALGO QUE NO SE ENTREGÓ.
//
// 🔴 POR QUÉ HACE FALTA. El cargo de una generación se hace DENTRO del stream,
// en el evento `usage`, y la puerta del documento (`preparePage`) corre DESPUÉS,
// en la ruta. Una página que la puerta rechaza ya está cobrada cuando se decide
// no guardarla: el usuario paga y no recibe nada.
describe("returnCredits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // La sentencia del libro (`creditLedger`) se prueba contra Postgres en
  // lib/credit-ledger.pg.test.ts. Aquí, la VUELTA ATRÁS: si el libro falla con
  // un código de Postgres, se devuelve con la sentencia de siempre.
  it("SUMA al saldo — no resta con signo (vuelta atrás sin libro)", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    mocks.execute.mockRejectedValueOnce(Object.assign(new Error("Failed query"), { cause: { code: "42P01", severity: "ERROR" } }));
    await returnCredits("u1", 3, { surface: "app_ai", outcome: "settle" });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    // Lo que importa es el sentido de la operación: `debitCredits` corta en
    // `amount <= 0`, así que «devolver» pasándole un negativo habría sido un
    // no-op SILENCIOSO — cobrado y sin devolver, y sin un solo error.
    const set = mocks.updateSet.mock.calls[0]![0] as { credits: { strings: string[] } };
    expect(set.credits.strings.join("")).toContain("+");
  });

  it("cero o negativo no toca la base", async () => {
    await returnCredits("u1", 0, { surface: "app_ai", outcome: "settle" });
    await returnCredits("u1", -5, { surface: "app_ai", outcome: "settle" });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

// LOS CRÉDITOS DE CADA PLAN SON LOS QUE VENDE LA PORTADA (04/10). La portada
// lee lib/marketing/plan-price.ts; el cobro, CREDITS_BY_PLAN. Hasta hoy eran
// dos cifras (200 en la portada, 150 en el cobro) y nada las ataba.
describe("los créditos de los planes de pago, contra la portada", () => {
  it("🔴 Pro da los créditos que dice la portada", async () => {
    const { PRO_CREDITS } = await import("@/lib/marketing/plan-price");
    expect(CREDITS_BY_PLAN.pro).toBe(PRO_CREDITS * CENTICREDITOS_POR_CREDITO);
  });

  it("🔴 Max también", async () => {
    const { MAX_CREDITS } = await import("@/lib/marketing/plan-price");
    expect((CREDITS_BY_PLAN as Record<string, number>).max).toBe(MAX_CREDITS * CENTICREDITOS_POR_CREDITO);
  });

  it("🔴 Ultra también", async () => {
    const { ULTRA_CREDITS } = await import("@/lib/marketing/plan-price");
    expect((CREDITS_BY_PLAN as Record<string, number>).ultra).toBe(ULTRA_CREDITS * CENTICREDITOS_POR_CREDITO);
  });

  // Jesús, 18/12/2026: «yo prefiero 50 para todos, siento que si te alcanza para algo». With 20, an
  // ambitious first project ran out halfway (4 of the 16 real people who tried Len).
  it("🔴 the free plan gives 50, from the same file as the front page", async () => {
    const { FREE_CREDITS } = await import("@/lib/marketing/plan-price");
    expect(FREE_CREDITS).toBe(50);
    expect(CREDITS_BY_PLAN.free).toBe(FREE_CREDITS * CENTICREDITOS_POR_CREDITO);
  });

  // Jesús, 17/10/2026: con el ahorro de DeepInfra (spec local
  // 2026-10-16-second-provider) los planes dan ~60 % más al mismo precio.
  it("🔴 Pro 500, Max 1.300, Ultra 8.000", async () => {
    const pp = await import("@/lib/marketing/plan-price");
    expect([pp.PRO_CREDITS, pp.MAX_CREDITS, pp.ULTRA_CREDITS]).toEqual([500, 1_300, 8_000]);
  });

  // EL PEOR CASO (el comentario de márgenes de lib/credits.ts): quien se gasta el
  // plan entero, a la tarifa de LISTA —todo en Fireworks, sin el ahorro de
  // DeepInfra— y con la comisión de Polar (5 % + 50¢, +1,5 % tarjeta no de EE. UU.).
  // Subir un plan sin rehacer esta cuenta es lo que lo rompe.
  // Y TODO EL CORREO INCLUIDO (spec local 2026-10-22-email-integration, 0.4): lo que
  // cuesta en Resend mandar el mes entero de su plan, encima del peor caso de arriba.
  it("🔴 ningún plan de pago pierde dinero aunque todo vaya a Fireworks, se gaste entero y mande todo su correo", async () => {
    const pp = await import("@/lib/marketing/plan-price");
    const { USD_PER_CREDIT } = await import("@/lib/credits-client");
    const { EMAIL_LIMITS, RESEND_COST_USD_PER_EMAIL } = await import("@/lib/project-email/limits");
    for (const [plan, price, credits] of [
      ["pro", pp.PRO_PRICE, pp.PRO_CREDITS],
      ["max", pp.MAX_PRICE, pp.MAX_CREDITS],
      ["ultra", pp.ULTRA_PRICE, pp.ULTRA_CREDITS],
    ] as const) {
      const net = price * (1 - 0.05 - 0.015) - 0.5;
      const email = EMAIL_LIMITS[plan].includedPerMonth * RESEND_COST_USD_PER_EMAIL;
      expect(net - credits * USD_PER_CREDIT - email, `$${price} con ${credits} créditos`).toBeGreaterThan(0);
    }
  });

  it("🔴 lo que se cobra de correo de más cubre lo que cuesta en Resend", async () => {
    const { USD_PER_CREDIT, CENTICREDITOS_POR_CREDITO } = await import("@/lib/credits-client");
    const { EXTRA_CENTICREDITS_PER_EMAIL, RESEND_COST_USD_PER_EMAIL } = await import("@/lib/project-email/limits");
    expect((EXTRA_CENTICREDITS_PER_EMAIL / CENTICREDITOS_POR_CREDITO) * USD_PER_CREDIT).toBeGreaterThanOrEqual(RESEND_COST_USD_PER_EMAIL);
  });

  // LA CAJA (spec local 2026-10-21-real-terminal-e2b, §8): un crédito gastado en la
  // caja tiene que valer al menos lo que cuesta en E2B. Con eso y la prueba de
  // arriba, ningún plan pierde aunque se gaste entero en caja.
  it("🔴 lo que se cobra de caja cubre lo que cuesta en E2B", async () => {
    const { USD_PER_CREDIT, CENTICREDITOS_POR_CREDITO } = await import("@/lib/credits-client");
    const { SANDBOX_USD_PER_SECOND, sandboxCenticredits } = await import("@/lib/agent/sandbox/billing");
    for (const seconds of [1, 59, 60, 3_600]) {
      const cobrado = (sandboxCenticredits(seconds) / CENTICREDITOS_POR_CREDITO) * USD_PER_CREDIT;
      expect(cobrado, `${seconds} s`).toBeGreaterThanOrEqual(seconds * SANDBOX_USD_PER_SECOND);
    }
  });

  it("🔴 cada plan da más créditos que el de abajo, y cada crédito sale más barato", async () => {
    const pp = await import("@/lib/marketing/plan-price");
    const planes = [
      [pp.PRO_PRICE, pp.PRO_CREDITS],
      [pp.MAX_PRICE, pp.MAX_CREDITS],
      [pp.ULTRA_PRICE, pp.ULTRA_CREDITS],
    ] as const;
    for (let i = 1; i < planes.length; i++) {
      expect(planes[i][1]).toBeGreaterThan(planes[i - 1][1]);
      expect(planes[i][0] / planes[i][1]).toBeLessThan(planes[i - 1][0] / planes[i - 1][1]);
    }
  });

  it("🔴 un Max que recarga recibe los créditos de Max, no los de Gratis", async () => {
    const now = new Date("2026-10-10T12:00:00.000Z");
    vi.setSystemTime(now);
    mocks.selectLimit.mockResolvedValue([{ plan: "max", credits: 0, refreshedAt: null }]);
    mocks.updateReturning.mockResolvedValue([{ plan: "max", credits: 1, refreshedAt: now }]);
    const st = await getCreditState("u1");
    expect(st.plan).toBe("max");
    expect(st.allotment).toBe((CREDITS_BY_PLAN as Record<string, number>).max);
  });
});

describe("la lista de progreso (spec local 2026-10-15)", () => {
  it("el aviso de la lista de progreso va al 70 % del techo", () => {
    expect(NEAR_TURN_CAP_RATIO).toBe(0.7);
  });
});

describe("sin techo por turno (06/11, como Claude Code y DeepSeek)", () => {
  it("el turno puede gastar todo el saldo, en cualquier plan", () => {
    const c = CENTICREDITOS_POR_CREDITO;
    expect(techoDelTurno({ plan: "pro", balance: 400 * c })).toBe(400 * c);
    expect(techoDelTurno({ plan: "free", balance: 20 * c })).toBe(20 * c);
    expect(techoDelTurno({ plan: "ultra", balance: 8000 * c })).toBe(8000 * c);
  });
  it("un saldo negativo no da un techo negativo", () => {
    expect(techoDelTurno({ plan: "pro", balance: -5 })).toBe(0);
  });
});

// THE 25 CREDITS FOR A CONFIRMED EMAIL (Jesús, 18/12/2026: «si verifica su correo le das 25 créditos»).
describe("🔴 the credits for a confirmed email", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const lastWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const c = CENTICREDITOS_POR_CREDITO;
  const row = (over: Record<string, unknown>) => ({
    plan: "free",
    credits: 30 * c,
    refreshedAt: lastWeek,
    emailVerified: null,
    hasPassword: true,
    verificationBonusAt: null,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is 25 credits", () => {
    expect(VERIFICATION_BONUS).toBe(25 * c);
  });

  it("an account whose link was opened gets them on its next balance read, and this month counts them", async () => {
    mocks.selectLimit.mockResolvedValue([row({ emailVerified: lastWeek })]);
    mocks.execute.mockResolvedValue([{ centicredits: -25 * c, balanceAfter: 55 * c }]);
    await expect(getCreditState("u1")).resolves.toEqual({
      plan: "free",
      balance: 55 * c,
      allotment: CREDITS_BY_PLAN.free + VERIFICATION_BONUS,
      refillsAt: creditRefillAt(lastWeek),
    });
    expect(mocks.execute).toHaveBeenCalledOnce();
  });

  it("an account with no password signed up with Google, which proved the address", async () => {
    mocks.selectLimit.mockResolvedValue([row({ hasPassword: false })]);
    mocks.execute.mockResolvedValue([{ centicredits: -25 * c, balanceAfter: 55 * c }]);
    expect((await getCreditState("u1")).balance).toBe(55 * c);
  });

  it("a brand-new confirmed account starts its month with the plan's credits plus the 25", async () => {
    mocks.selectLimit.mockResolvedValue([row({ hasPassword: false, credits: 0, refreshedAt: null })]);
    mocks.updateReturning.mockResolvedValue([{ plan: "free", credits: CREDITS_BY_PLAN.free, refreshedAt: now }]);
    mocks.execute.mockResolvedValue([{ centicredits: -25 * c, balanceAfter: CREDITS_BY_PLAN.free + VERIFICATION_BONUS }]);
    const st = await getCreditState("u1");
    expect(st.balance).toBe(CREDITS_BY_PLAN.free + VERIFICATION_BONUS);
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free + VERIFICATION_BONUS);
  });

  it("an account with a password that hasn't opened its link gets nothing yet", async () => {
    mocks.selectLimit.mockResolvedValue([row({})]);
    const st = await getCreditState("u1");
    expect(st.balance).toBe(30 * c);
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("given this month: never twice, and the month's allotment still counts them", async () => {
    mocks.selectLimit.mockResolvedValue([row({ emailVerified: lastWeek, verificationBonusAt: new Date(lastWeek.getTime() + 1) })]);
    const st = await getCreditState("u1");
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free + VERIFICATION_BONUS);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("given before the last refill: they went with it, the allotment is the plan's again", async () => {
    mocks.selectLimit.mockResolvedValue([row({ emailVerified: lastWeek, verificationBonusAt: new Date(lastWeek.getTime() - 1) })]);
    expect((await getCreditState("u1")).allotment).toBe(CREDITS_BY_PLAN.free);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("another read gave them first: nothing moves here", async () => {
    mocks.selectLimit.mockResolvedValue([row({ emailVerified: lastWeek })]);
    mocks.execute.mockResolvedValue([]);
    const st = await getCreditState("u1");
    expect(st.balance).toBe(30 * c);
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free);
  });

  it("if giving them fails, the balance read still answers (the next read tries again)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.selectLimit.mockResolvedValue([row({ emailVerified: lastWeek })]);
    mocks.execute.mockRejectedValue(new Error("connection reset"));
    expect((await getCreditState("u1")).balance).toBe(30 * c);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// A LEN MINI TURN IS PRICED AT WHAT OPENLEN PAYS (spec 2026-12-18-len-mini §5).
//
// «El proveedor que corrió el turno es el que lo paga»: the list rate
// (`creditsForUsage`) is what Len and Odyssey charge; mini charges the real
// cost of whichever provider served the turn, and when more than one could have
// (a fallback), the dearest of them prices the usage it is given. That is the
// billed usage, as with Len: the failed attempts after a fallback stay OpenLen's
// cost, so such a turn can be charged below what it really cost. 1 credit = 100
// centicredits = $0.01, so one centicredit is 100 micro-USD.
describe("a Len mini turn is priced at what OpenLen pays", () => {
  // A Tuesday 10:00 UTC: no peak band can move these figures.
  const AT = new Date("2026-12-15T10:00:00.000Z");
  const DEEPINFRA = { provider: "deepinfra", model: "deepseek-ai/DeepSeek-V4.1-Flash-1214" } as const;
  const FIREWORKS = {
    provider: "fireworks",
    model: "accounts/fireworks/models/deepseek-v4p1-flash-1214",
  } as const;
  const UNKNOWN = { provider: "deepinfra", model: "nobody/Not-A-Model" } as const;
  // cost-rates.ts on 18/12: DeepInfra 1214 at 0.098 / 0.003 / 0.294 per M,
  // Fireworks 1214 at 0.15 / 0.003 / 0.60.
  const USAGE = { inputTokens: 100_000, cachedTokens: 90_000, outputTokens: 10_000 };

  it("DeepInfra: 10k fresh + 90k cached + 10k out = 4.190 micro-USD = 42 centicredits", () => {
    // 10.000 × 0,098 + 90.000 × 0,003 + 10.000 × 0,294 = 980 + 270 + 2.940.
    expect(creditsAtCost(USAGE, [DEEPINFRA], AT)).toBe(42);
  });

  it("served by two providers it costs the dearest one (Fireworks): 7.770 micro-USD = 78", () => {
    // 10.000 × 0,15 + 90.000 × 0,003 + 10.000 × 0,60 = 1.500 + 270 + 6.000.
    expect(creditsAtCost(USAGE, [DEEPINFRA, FIREWORKS], AT)).toBe(78);
    // The order of servedBy makes no difference.
    expect(creditsAtCost(USAGE, [FIREWORKS, DEEPINFRA], AT)).toBe(78);
  });

  it("an unknown model has no cost: null, and mini falls back to the list rate", () => {
    expect(creditsAtCost(USAGE, [UNKNOWN], AT)).toBeNull();
    // One unknown among known ones is still unknown: no guessing at the others.
    expect(creditsAtCost(USAGE, [DEEPINFRA, UNKNOWN], AT)).toBeNull();
    expect(creditsForTurnMode("mini", USAGE, "deepseek-flash-4p1", [UNKNOWN], AT)).toBe(
      creditsForUsage(100_000, 10_000, "deepseek-flash-4p1", 90_000),
    );
  });

  it("no provider recorded is a list, not a zero: null, and mini falls back", () => {
    expect(creditsAtCost(USAGE, [], AT)).toBeNull();
    expect(creditsForTurnMode("mini", USAGE, "deepseek-flash-4p1", [], AT)).toBe(
      creditsForUsage(100_000, 10_000, "deepseek-flash-4p1", 90_000),
    );
  });

  it("len and dynamis keep the list rate exactly, whoever served them", () => {
    const list = creditsForUsage(100_000, 10_000, "deepseek-flash-4p1", 90_000);
    for (const mode of ["len", "dynamis"] as const) {
      expect(creditsForTurnMode(mode, USAGE, "deepseek-flash-4p1", [DEEPINFRA], AT)).toBe(list);
      expect(creditsForTurnMode(mode, USAGE, "deepseek-flash-4p1", [], AT)).toBe(list);
    }
  });

  it("mini with a known provider charges the cost, not the list rate", () => {
    expect(creditsForTurnMode("mini", USAGE, "deepseek-flash-4p1", [DEEPINFRA], AT)).toBe(42);
    expect(creditsForTurnMode("mini", USAGE, "deepseek-flash-4p1", [DEEPINFRA, FIREWORKS], AT)).toBe(78);
  });

  it("a single token is the floor of 1 centicredit, never 0", () => {
    expect(creditsAtCost({ inputTokens: 1, cachedTokens: 0, outputTokens: 0 }, [DEEPINFRA], AT)).toBe(1);
    expect(creditsAtCost({ inputTokens: 0, cachedTokens: 0, outputTokens: 1 }, [FIREWORKS], AT)).toBe(1);
  });

  it("an impossible cachedTokens is not a discount (same guard as the list rate)", () => {
    const noCache = { inputTokens: 100_000, cachedTokens: 0, outputTokens: 10_000 };
    const allCached = { inputTokens: 100_000, cachedTokens: 100_000, outputTokens: 10_000 };
    for (const cachedTokens of [-5_000, 999_999, Number.NaN]) {
      const oddCache = creditsAtCost({ ...noCache, cachedTokens }, [DEEPINFRA], AT) as number;
      expect(oddCache).toBeGreaterThanOrEqual(creditsAtCost(allCached, [DEEPINFRA], AT) as number);
      expect(oddCache).toBeLessThanOrEqual(creditsAtCost(noCache, [DEEPINFRA], AT) as number);
    }
  });
});
