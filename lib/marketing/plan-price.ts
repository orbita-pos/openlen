// El precio del plan Pro, en UN sitio.
//
// POR QUÉ EXISTE ESTE FICHERO. El precio ya vivía en cuatro sitios —la tarjeta,
// los Términos, la política de reembolso y la documentación— y el 2026-08-29
// estuvo a punto de vivir en catorce: la celda de la tabla comparativa lo
// llevaba escrito dentro de la cadena traducida, así que bajar el precio habría
// significado editar diez ficheros de idioma y acordarse de los diez.
//
// Las tres páginas de prosa no tienen arreglo —el importe va dentro de una
// frase legal— pero todo lo que PINTA el precio lee de aquí.
//
// 04/10: los planes de pago pasan a DOS, Pro $9.99 y Max $19.99 (Jesús:
// «vender a mayoreo», como los planes de Claude y OpenAI). Los créditos de aquí
// son los que da el cobro: `CREDITS_BY_PLAN` (lib/credits.ts) los lee de este
// fichero. El PRECIO lo cobra Polar (un producto por plan: POLAR_PRODUCT_PRO_ID
// y POLAR_PRODUCT_MAX_ID); la portada, los Términos, el reembolso y la
// documentación lo leen de aquí. Cambiar un precio es cambiar Polar Y este
// fichero: si sólo cambia uno, se vende una cifra y se cobra otra.
//
// 09/10: más créditos por el mismo precio (Pro 200 → 300, Max 500 → 800) y un
// cuarto plan, Ultra $99.99 con 5.000 (Jesús: «dar más crédito y vender a
// mayoría»). Un turno de Len cuesta ~3-4 créditos (medido en producción el
// 09/10, con sólo 12 turnos): Pro son ~75-100 turnos al mes. El crédito sale
// más barato en cada plan (3,3¢ → 2,5¢ → 2¢), y aun quemado entero ninguno
// pierde dinero: la cuenta, con la comisión de Polar, en lib/credits.ts.
//
// 17/10: ~60 % más por el mismo precio (Pro 300 → 500, Max 800 → 1.300, Ultra
// 5.000 → 8.000), con el ahorro de DeepInfra (spec local
// 2026-10-16-second-provider): un turno de Len le cuesta a OpenLen ~45 % de la
// lista con su promoción y ~65 % sin ella. Jesús eligió esta subida y no la
// que no gana menos ni sin promoción (450 / 1.200 / 7.500): «vende más». El
// crédito sigue bajando en cada plan (2¢ → 1,5¢ → 1,25¢), y aun quemado entero
// y todo en Fireworks ninguno pierde dinero (lib/credits.ts).
// 18/12: the free plan, 20 → 50 credits a month (Jesús: «yo prefiero 50 para todos, siento que si te
// alcanza para algo»). With 20, an ambitious first project ran out halfway: 4 of the 16 real people who
// tried Len, measured that day. Burnt whole it is ~$0.50 at the list rate, OpenLen's.
export const FREE_CREDITS = 50;
// 18/12, the same day: «si verifica su correo le das 25 créditos». Once per account (lib/credits.ts).
export const VERIFICATION_BONUS_CREDITS = 25;

export const PRO_PRICE = 9.99;
export const PRO_CREDITS = 500;

export const MAX_PRICE = 19.99;
export const MAX_CREDITS = 1_300;

export const ULTRA_PRICE = 99.99;
export const ULTRA_CREDITS = 8_000;

/** El precio anterior, para tacharlo.
 *
 *  `null`: con Pro a $9.99 no hay rebaja que anunciar. Un tachado tiene que
 *  ser un precio realmente aplicado (directiva Omnibus de la UE; Polar vende
 *  dentro de la UE como merchant of record), y $9.99 es más, no menos, que los
 *  $7 y los $3.99 de antes. */
export const PRO_WAS: number | null = null;

/** Calculado, nunca escrito a mano: un porcentaje literal se queda viejo en
 *  cuanto se toca un precio, y un descuento que no cuadra con sus propias cifras
 *  es el peor tipo de error en una página de precios. */
export const PRO_SAVE_PERCENT =
  PRO_WAS === null ? 0 : Math.round(((PRO_WAS - PRO_PRICE) / PRO_WAS) * 100);

/** Centavos por crédito de cada plan, para decir cuál sale más barato sin
 *  escribir el número a mano. */
export const centsPerCredit = (price: number, credits: number) =>
  Math.round((price / credits) * 1000) / 10;

/** Cuántas veces los créditos de Pro, con un decimal: con los de antes,
 *  800/300 era «2,7», no «2,667». */
export const timesPro = (credits: number) => Math.round((credits / PRO_CREDITS) * 10) / 10;
