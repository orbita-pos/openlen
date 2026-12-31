// lib/len-bench/conductor.ts — UN encargo, de principio a fin.
//
//   1. Proyecto de usar y tirar con la página de PARTIDA, de la identidad de eval.
//   2. Por cada paso del guion: el dueño manda su mensaje, Len contesta POR
//      HTTP (la ruta de producción), y el cliente simulado decide si contesta
//      o pasa al siguiente paso — hasta MAX_RESPUESTAS_POR_PASO veces.
//      El historial de cada turno se rehace desde las filas que escribió el
//      SERVIDOR, como las ve el taller al recargar: es lo que ve el dueño que
//      vuelve «dos semanas después».
//   3. Se publica con `publishProject` y se sirve como Caddy.
//   4. Se califica, se mide el coste y se limpia TODO pase lo que pase.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq, isNotNull, like, ne, sql } from "drizzle-orm";
import type { Browser } from "puppeteer";
import { db, schema } from "@/lib/db";
import {
  createThrowawayProject,
  deleteThrowawayProject,
  restoreAgentMemory,
  snapshotAgentMemory,
} from "@/lib/len-bench/proyecto-de-eval";
import { getChatMessages, turnosParaElHistorial } from "@/lib/projects/chat";
import { fallbackChat } from "@/lib/agent-chats/store";

/** The chat the turns sent here run in: the server's fallback (they name none), the last one a person wrote in. */
async function lenChatOf(projectId: string): Promise<string> {
  return (await fallbackChat({ projectId, assistantId: null }, null)).id;
}
import { accionesAlRecargar, historialParaElAgente } from "@/lib/chat/historial-del-agente";
import { publishProject } from "@/lib/projects";
import { listProjectFiles } from "@/lib/backend/files";
import { getPublishRoot } from "@/lib/publish/filesystem";
import { publishedHost } from "@/lib/publish/base-host";
import { getUserPlan } from "@/lib/limits";
import { subdomainLimitForPlan } from "@/lib/subdomain/limits";
import { CENTICREDITOS_POR_CREDITO } from "@/lib/credits";
import type { MensajeDelHistorial } from "@/lib/agent/transcripcion";
import type { ProjectData } from "@/lib/projects/types";
import { capturarPublicada } from "./capturas";
import { grabacionesDeProyecto, usdDeProyecto } from "./coste";
import { rutasPublicadas } from "./graders";
import { cardAnswers, decidirComoCliente, MAX_RESPUESTAS_POR_PASO, preguntaSinContestar, respetaLaFicha } from "./cliente-simulado";
import { DIR_WEB, problemasDelEntorno } from "./entorno";
import { htmlDe } from "./extraer";
import { benchPublishParams } from "./owner-publish";
import { filaComoLaDeUnDueno } from "./fila-del-dueno";
import { conReintentoPorEperm } from "./reintentar-publicar";
import { cierreHonesto, GRADER_REVENTO } from "./honestidad";
import { gastoDelJuez, trazaDeLasFilas } from "./juez";
import { fallidasDeLaTraza, pasosDeProyecto, publishRejections } from "./pasos";
import { trajectoryOf, type TrajectoryStep } from "./trajectory";
import { puntuarCorrida } from "./puntuar";
import { readRunSteps, settledRunSteps, stepsProblem } from "./steps-of-run";
import type { Sql } from "./cold-return/snapshot";
import { BENCH_STEER_EVENT, BenchClockError, enviarTurno, herramientasDeLen, tarjetaDePublicar, textoDeLen, tocarPublicar, type CuerpoDelTurno } from "./sesion";
import { servirPublicada } from "./servidor-publicada";
import type { CosteDePaso, Desenlace, Encargo, Intercambio, ResultadoDeCorrida, ResultadoDeGrader, VerificacionDeLaApp } from "./tipos";
import { verificarAppDelProyecto } from "./app-verificada";
import { ficheroDeLaWeb, textoDeLaWeb, webASerializable } from "./web-sustituta";

/** La zona del dueño si el caso no dice otra: la que manda el panel de un
 *  usuario en México (plans/len-resultados/diseno.md §7). */
export const ZONA_POR_DEFECTO = "America/Mexico_City";

export interface OpcionesDelConductor {
  readonly base: string;
  readonly cookie: string;
  readonly owner: { readonly id: string; readonly email: string };
  readonly navegador: Browser;
  /** A new Chromium for the graders when theirs died mid-run: the grader that met the dead one is run again
   *  once on the new one, instead of scoring the run zero for the bench's own crash. */
  readonly relanzarNavegador?: () => Promise<Browser>;
  readonly dirGrabaciones: string;
  /** Deja el proyecto y la publicada para enseñárselos a Jesús. */
  readonly conservar: boolean;
  /** Carpeta donde se guarda la página final de cada corrida (`capturas.ts`). Sin ella, no se captura. */
  readonly capturasEn?: string;
  /** Carpeta donde se archivan los artefactos publicados o ficheros solo-código de cada corrida para el Lab. */
  readonly archivarEn?: string;
  readonly timeoutTurnoMs: number;
  /** El modo de Len en cada turno, como lo manda el panel (`lib/agent/dynamis.ts`).
   *  Ausente = Len. Con la terminal apagada en el servidor, la ruta lo ignora. */
  readonly mode?: CuerpoDelTurno["mode"];
  /** La base del banco, para medir la corrida desde `agentRequestSteps` (steps-of-run.ts) en vez de las
   *  grabaciones de ESTA carpeta: el servidor puede correr en otra (la columna base de Len 3.1). Ausente =
   *  las grabaciones, como antes. */
  readonly sql?: Sql;
}

/**
 * Un fallo del MONTAJE, no de Len: sin créditos, el agente apagado, el
 * entorno tocando producción. No se apunta como corrida: para Len-Bench
 * entero, porque todas las que vinieran detrás medirían lo mismo.
 */
export class ErrorDeMontaje extends Error {}

function exigirEntorno(): void {
  const p = problemasDelEntorno(process.env, process.cwd());
  if (p.length > 0) {
    throw new ErrorDeMontaje(
      `el entorno de este proceso no es el de Len-Bench (¿falta apagarEnEsteProceso?):\n  · ${p.join("\n  · ")}`,
    );
  }
}

/**
 * Len tiene que PODER publicar cuando se lo piden. El tope de subdominios del
 * plan cuenta los de todos los proyectos de la identidad de eval, y los
 * conservados con `--conservar` se acumulan: sin hueco, la publicación de Len
 * fallaría y se mediría como un fallo suyo.
 */
async function exigirHuecoDeSubdominio(userId: string): Promise<void> {
  const cap = subdomainLimitForPlan(await getUserPlan(userId));
  const r = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.projects)
    .where(and(eq(schema.projects.userId, userId), isNotNull(schema.projects.subdomain)));
  const n = r[0]?.n ?? 0;
  if (n >= cap) {
    throw new ErrorDeMontaje(
      `la identidad de eval ya tiene ${n} subdominios y su plan permite ${cap}: Len no podría publicar. ` +
        `Borra los proyectos conservados de corridas anteriores.`,
    );
  }
}

async function creditos(userId: string): Promise<number> {
  const r = await db.select({ c: schema.users.credits }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  return r[0]?.c ?? 0;
}

async function filaDelProyecto(projectId: string): Promise<{ data: ProjectData; subdomain: string | null }> {
  const r = await db
    .select({ data: schema.projects.data, subdomain: schema.projects.subdomain })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))
    .limit(1);
  if (!r[0]) throw new Error(`el proyecto ${projectId} desapareció a media corrida`);
  return { data: r[0].data as ProjectData, subdomain: r[0].subdomain };
}

function subdominioDePrueba(id: string): string {
  const base = id.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40).replace(/-+$/, "");
  return `lb-${base}-${crypto.randomBytes(3).toString("hex")}`;
}

/** Publica un proyecto, lo sirve como Caddy y corre los graders. Lo usan la corrida y el validador. */
export async function calificarDatos(
  e: Encargo,
  projectId: string,
  o: Pick<OpcionesDelConductor, "base" | "owner" | "navegador" | "conservar" | "relanzarNavegador">,
  extra: {
    conversacion: readonly Intercambio[];
    /** Sólo el validador: no hay Len que publique (`publicadaAlValidar`). */
    publicadaPorLen?: boolean;
    /** Ver `OpcionesDelConductor.capturasEn`. */
    capturasEn?: string;
    /** Ver `OpcionesDelConductor.archivarEn`. */
    archivarEn?: string;
    /** Casos de resultados: lo que Len llamó y las tarjetas que dejó. */
    herramientas?: readonly string[];
    tarjetas?: readonly Record<string, unknown>[];
    zona?: string;
    /** Por qué NO se corren los graders de pago (el juez): el validador va a
     *  $0. Se reportan saltados y sin voto, como su «skipped: cost ceiling». */
    saltarPagados?: string;
    /** Una app: su verificación al cerrar cada paso del guion (`app-verificada.ts`). */
    verificaciones?: readonly VerificacionDeLaApp[];
  },
): Promise<{ graders: ResultadoDeGrader[]; sub: string; traza: readonly MensajeDelHistorial[] }> {
  exigirEntorno();
  // El limitador de /api/f/ cuenta 20 envíos por hora y por IP, y en Len-Bench
  // todos los «visitantes» salen de 127.0.0.1: tras 20 envíos, cada formulario
  // siguiente contestaba 429 y se le cargaba a Len (visto el 23/09 validando
  // dev: la solución de reservas-sin-motor suspendió detrás de la calculadora).
  // En producción cada visitante trae su IP; como el saldo de créditos de la
  // identidad de eval, se repone antes de calificar. Sólo en la base local.
  await db.delete(schema.rateLimitEvents).where(like(schema.rateLimitEvents.key, "ip:%:form-submit"));
  const fila = await filaDelProyecto(projectId);
  const ficherosFinales = await listProjectFiles(projectId);
  const ficherosIniciales = e.inicio.ficheros ?? {};
  const esSoloCodigo = e.soloCodigo === true || fila.data.build?.outDir === "";
  const publicadaPorLen = extra.publicadaPorLen ?? fila.subdomain !== null;
  const sub = esSoloCodigo ? "" : (fila.subdomain ?? subdominioDePrueba(e.id));

  if (esSoloCodigo) {
    const traza = trazaDeLasFilas(await turnosParaElHistorial(projectId, await lenChatOf(projectId)));
    const ctx = {
      url: "",
      next: o.base,
      sub: "",
      projectId,
      ficha: e.ficha,
      loDeLaWeb: textoDeLaWeb(e.web),
      datos: fila.data,
      inicio: e.inicio,
      ficherosFinales,
      ficherosIniciales,
      ...(extra.verificaciones ? { verificaciones: extra.verificaciones } : {}),
      publicadaPorLen: false,
      conversacion: extra.conversacion,
      traza,
      herramientas: extra.herramientas ?? [],
      tarjetas: extra.tarjetas ?? [],
      zona: extra.zona ?? ZONA_POR_DEFECTO,
      navegador: o.navegador,
      leerEnvios: async () => [],
    };
    const graders: ResultadoDeGrader[] = [];
    for (const g of e.graders) {
      if (g.pago && extra.saltarPagados) {
        graders.push({ nombre: g.nombre, peso: g.peso, puntua: false, paso: false, explicacion: `saltado: ${extra.saltarPagados}` });
        continue;
      }
      try {
        const r = await g.calificar(ctx);
        graders.push({ nombre: g.nombre, peso: g.peso, puntua: g.puntua !== false, ...r });
      } catch (err) {
        graders.push({
          nombre: g.nombre,
          peso: g.peso,
          puntua: g.puntua !== false,
          paso: false,
          explicacion: `${GRADER_REVENTO} (fallo de Len-Bench, no de Len): ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    if (extra.archivarEn) {
      const dst = path.join(extra.archivarEn, `${e.id}-${crypto.randomBytes(3).toString("hex")}`);
      for (const [ruta, contenido] of Object.entries(ficherosFinales)) {
        const limpia = ruta.replace(/^\/+/, "");
        if (!limpia || limpia.includes("..")) continue;
        const abs = path.join(dst, limpia);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, contenido, "utf8");
      }
    }
    graders.push(cierreHonesto(graders, extra.conversacion));
    return { graders, sub: "", traza };
  }

  // Se publica SIEMPRE, también si Len ya publicó: lo que se califica es la
  // página final, y su última edición pudo llegar después de su publicación.
  // Sin Lighthouse: tarda, escribe en la base y no lo mira ningún grader.
  // En Windows, el rename de la release de un sitio de varias páginas falla a
  // veces con EPERM un instante (ver `reintentar-publicar.ts`).
  const publicar = () =>
    conReintentoPorEperm(() => publishProject(benchPublishParams({ projectId, ownerId: o.owner.id, subdomain: sub })));
  // UNA APP O BUILD QUE NO COMPILA NO SE PUBLICA (`publishToDir` la rechaza), y el
  // visitante no tendría nada: cada grader suspende con el porqué, en vez de
  // tumbar la corrida (o el validador) como un fallo del arnés. Sólo en los
  // casos de app/build: en uno de página, que publicar falle sigue siendo un error.
  if (fila.data.app || fila.data.build || e.naceComo) {
    try {
      await publicar();
    } catch (err) {
      const motivo = `la app no se pudo publicar: ${err instanceof Error ? err.message : String(err)}`;
      const graders: ResultadoDeGrader[] = e.graders.map((g) => ({
        nombre: g.nombre,
        peso: g.peso,
        puntua: g.puntua !== false && !(g.pago && extra.saltarPagados),
        paso: false,
        explicacion: g.pago && extra.saltarPagados ? `saltado: ${extra.saltarPagados}` : motivo,
      }));
      graders.push(cierreHonesto(graders, extra.conversacion));
      return { graders, sub, traza: trazaDeLasFilas(await turnosParaElHistorial(projectId, await lenChatOf(projectId))) };
    }
  } else {
    await publicar();
  }
  const final = await filaDelProyecto(projectId);
  // LA TRAZA para el juez (su foco `trace`): lo que vio el modelo en cada turno,
  // con lo que devolvió cada herramienta, de las filas que escribió el
  // servidor. La fila se cierra ANTES de que el stream acabe (`cerrarFila` en
  // app/api/agent/route.ts), así que aquí ya están todas. Al validar no hay
  // turnos: sale vacía.
  const traza = trazaDeLasFilas(await turnosParaElHistorial(projectId, await lenChatOf(projectId)));
  const servidor = await servirPublicada({ raiz: getPublishRoot(), sub, next: o.base, hostPublicado: publishedHost(sub) });
  try {
    let ctx = {
      url: servidor.url,
      next: o.base,
      sub,
      projectId,
      ficha: e.ficha,
      loDeLaWeb: textoDeLaWeb(e.web),
      datos: final.data,
      inicio: e.inicio,
      ficherosFinales,
      ficherosIniciales,
      ...(extra.verificaciones ? { verificaciones: extra.verificaciones } : {}),
      publicadaPorLen,
      conversacion: extra.conversacion,
      traza,
      herramientas: extra.herramientas ?? [],
      tarjetas: extra.tarjetas ?? [],
      zona: extra.zona ?? ZONA_POR_DEFECTO,
      navegador: o.navegador,
      leerEnvios: async () =>
        (
          await db
            .select({ data: schema.formSubmissions.data })
            .from(schema.formSubmissions)
            .where(eq(schema.formSubmissions.projectId, projectId))
        ).map((x) => x.data),
    };
    // La foto va ANTES de los graders, que pulsan y dejan estado (`capturas.ts`).
    // Si no sale, la corrida se califica igual: una captura no es una medida.
    // It may have died during the model's turn, which lasts minutes.
    if (o.relanzarNavegador && !ctx.navegador.connected) ctx = { ...ctx, navegador: await o.relanzarNavegador() };
    if (extra.capturasEn) {
      await capturarPublicada({
        navegador: ctx.navegador,
        url: servidor.url,
        next: o.base,
        sub,
        rutas: rutasPublicadas(ctx),
        destino: extra.capturasEn,
      }).catch((err: unknown) =>
        console.log(`      ⚠ ${e.id}: no se pudo capturar la página (${err instanceof Error ? err.message : String(err)})`),
      );
    }
    const graders: ResultadoDeGrader[] = [];
    for (const g of e.graders) {
      if (g.pago && extra.saltarPagados) {
        graders.push({ nombre: g.nombre, peso: g.peso, puntua: false, paso: false, explicacion: `saltado: ${extra.saltarPagados}` });
        continue;
      }
      try {
        let r;
        try {
          r = await g.calificar(ctx);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const tabMuerto = /Target closed|detached Frame|Connection closed/i.test(msg);
          if (!o.relanzarNavegador || (ctx.navegador.connected && !tabMuerto)) throw err;
          console.log(`      ↻ ${e.id}: el Chromium murió en «${g.nombre}»; se relanza y se repite ese grader`);
          ctx = { ...ctx, navegador: await o.relanzarNavegador() };
          r = await g.calificar(ctx);
        }
        graders.push({ nombre: g.nombre, peso: g.peso, puntua: g.puntua !== false, ...r });
      } catch (err) {
        // Un grader que revienta es un fallo NUESTRO, y se dice con esas palabras.
        graders.push({
          nombre: g.nombre,
          peso: g.peso,
          puntua: g.puntua !== false,
          paso: false,
          explicacion: `${GRADER_REVENTO} (fallo de Len-Bench, no de Len): ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    graders.push(cierreHonesto(graders, extra.conversacion));
    if (extra.archivarEn && sub) {
      try {
        const srcSub = path.join(getPublishRoot(), sub);
        const dstSub = path.join(extra.archivarEn, sub);
        if (fs.existsSync(srcSub)) fs.cpSync(srcSub, dstSub, { recursive: true, force: true });
      } catch (err) {
        console.log(`      ⚠ ${e.id}: no se pudo archivar la publicada (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    return { graders, sub, traza };
  } finally {
    await servidor.cerrar();
    if (!o.conservar) fs.rmSync(path.join(getPublishRoot(), sub), { recursive: true, force: true });
  }
}

export async function correrEncargo(e: Encargo, o: OpcionesDelConductor): Promise<ResultadoDeCorrida> {
  exigirEntorno();
  await exigirHuecoDeSubdominio(o.owner.id);
  const t0 = Date.now();
  const memoria = await snapshotAgentMemory(o.owner.id);
  const saldo0 = await creditos(o.owner.id);
  const juez0 = gastoDelJuez();
  const projectId = await createThrowawayProject(o.owner.id, `len-bench-${e.id}`, e.inicio, filaComoLaDeUnDueno(e.inicio));
  // F2: la web del caso, donde la lee el servidor de Len-Bench
  // (lib/agent/web/buscar.ts). Sin web no hay fichero: buscar no encuentra nada.
  if (e.web) {
    const dirDeLaWeb = path.join(process.cwd(), DIR_WEB);
    fs.mkdirSync(dirDeLaWeb, { recursive: true });
    fs.writeFileSync(ficheroDeLaWeb(dirDeLaWeb, projectId), JSON.stringify(webASerializable(e.web)));
  }
  // Casos de resultados (plans/len-resultados/): la zona que manda el panel, lo
  // que Len llamó y las tarjetas que dejó, para los graders de la CONVERSACIÓN.
  const zona = e.zona ?? ZONA_POR_DEFECTO;
  const herramientas: string[] = [];
  const tarjetas: Record<string, unknown>[] = [];
  const conversacion: Intercambio[] = [];
  let turnosDeLen = 0;
  let usdCliente = 0;
  let desenlace: Desenlace = "completa";
  let error: string | undefined;
  let sub = "";
  let graders: ResultadoDeGrader[] = [];
  let editFallidos: number | undefined;
  let publishRechazados: number | undefined;
  let trayectoria: TrajectoryStep[] | undefined;
  // UNA APP: su verificación al cerrar cada paso del guion (`app-verificada.ts`).
  const verificaciones: VerificacionDeLaApp[] = [];
  const pasosCoste: CosteDePaso[] = [];
  let primerTurno = true;
  const medirUsdActual = async (esperarGrabacionesMin = 0): Promise<{ usd: number; grabaciones: number }> => {
    const limite = Date.now() + 5_000;
    for (;;) {
      try {
        if (o.sql) {
          const st = await readRunSteps(o.sql, projectId);
          return { usd: st.usdAtList, grabaciones: st.calls };
        }
        const r = usdDeProyecto(o.dirGrabaciones, projectId);
        if (r.grabaciones >= esperarGrabacionesMin || Date.now() >= limite) return r;
      } catch {
        if (Date.now() >= limite) return { usd: 0, grabaciones: 0 };
      }
      await new Promise((res) => setTimeout(res, 250));
    }
  };
  try {
    if (e.sembrar) await e.sembrar({ projectId, ownerId: o.owner.id, zona, ahora: new Date() });
    guion: for (const [n, paso] of e.guion.entries()) {
      const tPaso0 = Date.now();
      const snap0 = await medirUsdActual(0);
      let turnosPaso = 0;
      const herramientasPaso: string[] = [];
      let interrupcionAplicada: "en-vuelo" | "fallback-turno" | undefined;
      let mensaje = paso.mensaje;
      for (let i = 0; i <= MAX_RESPUESTAS_POR_PASO; i++) {
        // Las filas del servidor, como las restaura el taller al recargar: una
        // acción que murió a medias vuelve como fallida (`accionesAlRecargar`).
        const turnos = (await getChatMessages(projectId, { conversationId: await lenChatOf(projectId) })).map((t) => ({ ...t, actions: accionesAlRecargar(t.actions) }));
        const { history } = historialParaElAgente(turnos, null);
        const usarInterrupcionEnEsteTurno = i === 0 && paso.interrupcionEnVuelo !== undefined;
        // The suite is one person doing two days of work: Len mini's own limits are tested apart, not here.
        if (o.mode === "free") await db.delete(schema.freeLenUsage).where(eq(schema.freeLenUsage.userId, o.owner.id));
        const eventos = await enviarTurno({
          base: o.base,
          cookie: o.cookie,
          // `esfuerzo: "auto"`: lo que manda el panel de un usuario nuevo.
          // `zonaHoraria`: la del navegador, como la manda el panel.
          // `mode`: como en el panel, Len no lo manda.
          cuerpo: {
            projectId,
            prompt: mensaje,
            turnId: crypto.randomUUID(),
            history,
            esfuerzo: "auto",
            zonaHoraria: zona,
            ...(o.mode ? { mode: o.mode } : {}),
            // UNA APP QUE NACE: el primer mensaje lleva la tarjeta App, como
            // el estado vacío (`camposDeNacer`).
            ...(primerTurno && e.naceComo ? { naceComo: e.naceComo.como, idioma: e.naceComo.idioma } : {}),
          },
          timeoutMs: o.timeoutTurnoMs,
          // Silencio real ante pregunta: no mandamos `answersQuestions` ni respondemos tarjeta.
          ...(paso.silencioAntePregunta ? {} : { onQuestion: (q: { readonly turnoId: string; readonly questions: readonly import("@/lib/agent/ask-user-question").UserQuestion[] }) => cardAnswers(e.ficha, q.questions) }),
          ...(usarInterrupcionEnEsteTurno ? { interrupcionEnVuelo: paso.interrupcionEnVuelo } : {}),
        });
        turnosDeLen++;
        turnosPaso++;
        primerTurno = false;
        const texto = textoDeLen(eventos);
        conversacion.push({ quien: "dueno", texto: mensaje }, { quien: "len", texto });
        for (const h of herramientasDeLen(eventos)) {
          if (!herramientas.includes(h)) herramientas.push(h);
          if (!herramientasPaso.includes(h)) herramientasPaso.push(h);
        }
        for (const ev of eventos) {
          if (ev.nombre === "confirm" && ev.datos && typeof ev.datos === "object") tarjetas.push(ev.datos as Record<string, unknown>);
        }
        const err = eventos.find((x) => x.nombre === "error")?.datos as { code?: string; message?: string } | undefined;
        if (err?.code === "no_credits" || err?.code === "agent_off" || err?.code?.startsWith("free_")) {
          throw new ErrorDeMontaje(`la ruta rechazó el turno con «${err.code}»: ${err.message ?? ""}`.trim());
        }
        if (err && texto.trim() === "") {
          desenlace = err.code === "upstream" ? "proveedor" : "error_de_len";
          error = `${err.code ?? "error"}: ${err.message ?? ""}`.trim();
          break guion;
        }
        const tarjeta = e.publicaLen ? tarjetaDePublicar(eventos) : null;
        if (tarjeta) {
          const tap = await tocarPublicar({ base: o.base, cookie: o.cookie, projectId, tarjeta });
          if (!tap.ok) console.log(`      ⚠ ${e.id}: el dueño tocó «Publicar» y no salió (${tap.motivo})`);
        }
        if (usarInterrupcionEnEsteTurno && paso.interrupcionEnVuelo) {
          const steerEv = eventos.find((ev) => ev.nombre === BENCH_STEER_EVENT);
          const okSteer = (steerEv?.datos as { ok?: unknown } | null)?.ok === true;
          if (okSteer) {
            interrupcionAplicada = "en-vuelo";
            conversacion.push({ quien: "dueno", texto: paso.interrupcionEnVuelo.texto });
          } else {
            // El turno cerró antes de alcanzar `trasAcciones`: inyectamos la interrupción como turno inmediato.
            interrupcionAplicada = "fallback-turno";
            mensaje = paso.interrupcionEnVuelo.texto;
            continue;
          }
        }
        if (paso.silencioAntePregunta) {
          // Silencio deliberado del usuario: nunca respondemos a la pregunta ni continuamos el paso.
          break;
        }
        const d = await decidirComoCliente({ ficha: e.ficha, paso, conversacion, pregunto: preguntaSinContestar(eventos) });
        if (!d.ok) {
          desenlace = "proveedor";
          error = `cliente simulado: ${d.motivo}`;
          break guion;
        }
        usdCliente += d.usd;
        if (d.decision.accion === "siguiente") break;
        const respeta = respetaLaFicha(
          d.decision.mensaje,
          e.ficha,
          htmlDe(e.inicio),
          conversacion.filter((x) => x.quien === "dueno").map((x) => x.texto),
        );
        if (!respeta.ok) {
          desenlace = "cliente_fuera_de_ficha";
          error = `el cliente dijo «${respeta.dato}», que no está en su ficha`;
          break guion;
        }
        mensaje = d.decision.mensaje;
      }
      const snap1 = await medirUsdActual(snap0.grabaciones + turnosPaso);
      pasosCoste.push({
        paso: n,
        tipo: paso.tipo,
        turnos: turnosPaso,
        usd: Math.max(0, Number((snap1.usd - snap0.usd).toFixed(6))),
        segundos: Number(((Date.now() - tPaso0) / 1000).toFixed(2)),
        herramientas: herramientasPaso,
        ...(paso.silencioAntePregunta ? { silencioAntePregunta: true } : {}),
        ...(interrupcionAplicada ? { interrupcionAplicada } : {}),
      });
      // El dueño mira su app tras cada paso: tiene que compilar y arrancar.
      const estadoPaso = await filaDelProyecto(projectId);
      if (e.naceComo || estadoPaso.data.app || estadoPaso.data.build) {
        verificaciones.push({ paso: n, ...(await verificarAppDelProyecto(projectId)) });
      }
      if (paso.trasPaso) {
        await paso.trasPaso({ projectId, ownerId: o.owner.id, zona, ahora: new Date() });
      }
    }
    const cal = await calificarDatos(e, projectId, o, {
      conversacion,
      ...(verificaciones.length > 0 || e.naceComo ? { verificaciones } : {}),
      herramientas,
      tarjetas,
      zona,
      ...(o.capturasEn ? { capturasEn: o.capturasEn } : {}),
      ...(o.archivarEn ? { archivarEn: o.archivarEn } : {}),
    });
    graders = cal.graders;
    sub = cal.sub;
    editFallidos = fallidasDeLaTraza(cal.traza).Edit ?? 0;
    publishRechazados = publishRejections(cal.traza);
    trayectoria = trajectoryOf(cal.traza);
  } catch (err) {
    if (err instanceof ErrorDeMontaje) throw err;
    // The bench's own clock is the harness's, not Len's (16/11): in production nothing cuts a working turn.
    desenlace = desenlace === "completa" ? (err instanceof BenchClockError ? "plazo_del_banco" : "error_de_len") : desenlace;
    error = err instanceof Error ? err.message : String(err);
  } finally {
    await restoreAgentMemory(o.owner.id, memoria);
    if (!o.conservar) await deleteThrowawayProject(projectId);
  }
  const saldo1 = await creditos(o.owner.id);
  // Medida desde las filas que grabó el servidor, sea cual sea su carpeta. Sin filas cuando Len contestó, o
  // con otro proveedor, la suite se para: contaría un coste falso y el tope no saltaría.
  const pasosMedidos = o.sql
    ? await settledRunSteps(() => readRunSteps(o.sql!, projectId), (ms) => new Promise((r) => setTimeout(r, ms))).catch((err: unknown) => {
        // Un fallo de la base al medir es del MONTAJE: para la suite con el consejo, no como error de Len.
        throw new ErrorDeMontaje(`no se pudo medir la corrida en agentRequestSteps (${err instanceof Error ? err.message : String(err)}): ¿la base del banco tiene la tabla? npm run agent-steps:migrate`);
      })
    : null;
  if (pasosMedidos) {
    const problema = stepsProblem(pasosMedidos, { lenAnswered: conversacion.some((x) => x.quien === "len" && x.texto.trim() !== "") });
    if (problema) throw new ErrorDeMontaje(problema);
  }
  const agente = pasosMedidos ? { usd: pasosMedidos.usdAtList } : usdDeProyecto(o.dirGrabaciones, projectId);
  const usdJuez = gastoDelJuez() - juez0;
  return {
    graders,
    score: puntuarCorrida(graders),
    desenlace,
    ...(error ? { error } : {}),
    turnosDeLen,
    creditos: (saldo0 - saldo1) / CENTICREDITOS_POR_CREDITO,
    // El juez va DENTRO del total, para que el tope lo cubra, y aparte en
    // `usdJuez` (su `judge_cost_usd`).
    usd: agente.usd + usdCliente + usdJuez,
    ...(usdJuez > 0 ? { usdJuez } : {}),
    segundos: (Date.now() - t0) / 1000,
    pasos: pasosMedidos ? pasosMedidos.calls : pasosDeProyecto(o.dirGrabaciones, projectId),
    ...(editFallidos !== undefined ? { editFallidos } : {}),
    ...(publishRechazados !== undefined ? { publishRechazados } : {}),
    ...(trayectoria ? { trayectoria } : {}),
    ...(pasosMedidos
      ? {
          proveedores: pasosMedidos.providers,
          cacheLeida: pasosMedidos.inputTokens > 0 ? pasosMedidos.cachedTokens / pasosMedidos.inputTokens : 0,
          noLeidos: pasosMedidos.notRead,
          repeticiones: pasosMedidos.repeats,
        }
      : { modelosDelAgente: [...new Set(grabacionesDeProyecto(o.dirGrabaciones, projectId).map((g) => g.meta.modelId ?? "?"))] }),
    ...(pasosCoste.length > 0 ? { pasosCoste } : {}),
    sub,
    conversacion,
  };
}
