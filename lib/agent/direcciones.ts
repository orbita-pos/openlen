// lib/agent/direcciones.ts — corregirle el rumbo al Agente SIN pararlo.
//
// POR QUÉ. Un turno del Agente arranca y corre hasta el final. Si va mal en la
// vuelta 3 de 9, el dueño mira cómo quema las otras seis y las paga. En una
// terminal eso no pasa: escribes a media faena y el agente lo lee antes de su
// siguiente paso. Es lo que hace Claude Code — «escribe una corrección y pulsa
// Enter para mandarla sin parar la herramienta en curso: se lee en cuanto
// termina la acción actual y se ajusta antes de decidir el siguiente paso».
//
// No ahorra tokens en el turno bueno. Los ahorra TODOS en el turno malo, que es
// donde se va el dinero y la paciencia.
//
// POR QUÉ UN MAPA EN PROCESO Y NO LA BASE. El SSE es de una sola dirección
// (servidor→cliente), así que la corrección entra por otra petición y tiene que
// encontrarse con un bucle que ya está corriendo. Con UN solo proceso de Node
// —que es el despliegue: un systemd en la caja— un `Map` basta y no añade
// infraestructura. ⚠️ EL DÍA QUE HAYA DOS INSTANCIAS ESTO SE ROMPE EN SILENCIO:
// la corrección llega a un proceso y el turno vive en el otro. Ése es el
// disparador para moverlo a la base, y no antes ([[no-redis-or-queue-until-trigger]]).

import { QUESTION_DISMISSED, type AskUserResult, type QuestionAnswer, type UserQuestion } from "@/lib/agent/ask-user-question";
import type { HeldVisualState } from "@/lib/agent/visuals/model-context";

/** Cuánto texto se acepta en una corrección en vuelo (suficiente para pegar logs o trazas). */
export const MAX_DIRECCION = 20_000;

/** Turnos que se guardan a la vez. Un turno que muera sin cerrar deja su fila;
 *  el tope y la caducidad impiden que eso crezca sin fin. */
const MAX_ABIERTOS = 200;
/** Cuándo una fila se da por basura. NO es la duración de un turno: desde
 *  2.1 el turno sigue aunque el cliente se vaya, y lo acotan el techo de
 *  dinero y el reloj de silencio, no el reloj de pared. Medido el 28/09: un
 *  turno de producción duró 25 minutos, y con los 10 de antes se habría
 *  quedado sin poder dirigirse ni cancelarse a la mitad. `cerrarTurno` corre
 *  SIEMPRE en el `finally`, así que esto sólo barre lo que deje un fallo raro. */
const CADUCA_MS = 2 * 60 * 60 * 1000;

/** A cross-session peer message injected mid-turn into a busy chat (spec local 2026-12-09-paso-2b-chats-entre-sesiones).
 *  Kept separate from human `pendientes` so peer text is never treated as user authority or user steering. */
export interface PeerDeliveryItem {
  readonly id: string;
  readonly fromChatId: string;
  readonly fromTitle: string;
  readonly fromProjectId?: string;
  readonly fromProjectTitle?: string | null;
  readonly text: string;
  readonly summary?: string | null;
  /** What the chats this one opened did (spec local 2026-12-24-chats-hijos), not a message of theirs. */
  readonly kind?: "report";
  readonly framing: string;
  readonly hopChain: readonly string[];
  /** Called once the loop actually consumes this message into the model's context. */
  readonly onRead?: () => void;
  /** Called if the turn closes before consuming this message, so the caller can wake a new turn. */
  readonly onCloseUnread?: () => void;
}

interface TurnoAbierto {
  readonly userId: string;
  readonly abiertoEn: number;
  /** En cola: si el usuario escribe dos veces antes de la siguiente vuelta, se
   *  leen las dos, en orden. Perder la primera sería peor que juntarlas.
   *  `append` (the visual-states reminder) is model-only and never leaks into the user's text. */
  readonly pendientes: { readonly texto: string; readonly append?: string }[];
  /** Cross-session messages from sibling chats waiting for this turn's next step (never mixed with human `pendientes`). */
  readonly pendientesDePar: PeerDeliveryItem[];
  /** The fallbacks of corrections that must not be lost (her `ask_len`, spec local 2026-11-16-movil-es-tu-asistente,
   *  §5.4.8): if the turn closes with them unread, each runs with its text. Read with the rest, they are dropped. */
  readonly respaldos?: { readonly texto: string; readonly alCerrarSinLeer: (texto: string) => void }[];
  /** Para el cancelar EXPLÍCITO (`cancelar`). Desde 2.1 cerrar la conexión ya
   *  no corta el turno, así que ésta es la única forma de pararlo. */
  readonly abortar?: () => void;
  /** La fila de la conversación que escribe este turno (el id que eligió el
   *  cliente). Con ella se sabe si una fila `en_curso` sigue viva. */
  readonly filaId?: string;
  /** Pieza 8: el proyecto del turno — quitar un encargo no puede pisar una
   *  ronda que sigue viva (`turnoVivoDelProyecto`). */
  readonly projectId?: string;
  /** The chat the turn writes in (an `agentChats` id), for what the visuals shared (spec local
   *  2026-11-22-visuales-de-verdad): a correction's states are checked against that conversation's visuals. */
  readonly conversation?: string;
  /** False for a read-only turn (an agent's): it can't overwrite files, so it isn't «another chat working». */
  readonly writes?: boolean;
  /** What the visuals shared with the person's message, replaced by a correction or an answer that brings new ones;
   *  `read_widget_context` reads what is here now. */
  visualStates?: readonly HeldVisualState[];
  /** The visuals this turn drew, id → title: a correction may report on one before its card is stored. */
  readonly drawnWidgets: Map<string, string | null>;
  /** Pieza 3 de Len 2.5: la pregunta de `ask_user_question` que ESPERA
   *  respuesta ahora mismo (como mucho una: la herramienta es exclusiva), y si
   *  la última ya se contestó — para que un doble clic no la resuelva dos veces. */
  readonly pregunta: {
    resolver?: (r: AskUserResult) => void;
    respondida: boolean;
    /** Lo que se preguntó, mientras espera: el reenganche lo devuelve para
     *  volver a pintar la tarjeta (`preguntaPendiente`). */
    preguntas?: readonly UserQuestion[];
  };
}

// 🔴 EN `globalThis`, NO en un `const` del módulo. MEDIDO el 2026-09-03 con el
// dev levantado: el POST a /api/agent/dirigir devolvía 404 en 45-70 ms —rápido,
// o sea con la ruta ya compilada— mientras un turno corría de verdad.
//
// La causa: en desarrollo, Next compila cada ruta por separado y recompila al
// vuelo, así que este módulo se instancia MÁS DE UNA VEZ. `/api/agent` escribía
// en un Map y `/api/agent/dirigir` leía otro. Dos almacenes, cero correcciones.
//
// En producción (standalone, un solo registro de módulos) un `const` habría
// funcionado — que es lo que lo hace peligroso: pasa la prueba en la caja y
// falla en la máquina de quien desarrolla, o al revés el día que cambie el
// empaquetado. Colgarlo de `globalThis` lo hace cierto en los dos sitios.
const CLAVE = Symbol.for("openlen.agente.direcciones");
type Global = typeof globalThis & { [CLAVE]?: Map<string, TurnoAbierto> };
const abiertos: Map<string, TurnoAbierto> =
  (globalThis as Global)[CLAVE] ?? ((globalThis as Global)[CLAVE] = new Map());

function barrer(ahora: number): void {
  for (const [id, t] of abiertos) {
    if (ahora - t.abiertoEn > CADUCA_MS) abiertos.delete(id);
  }
  // Si aun así sobra, cae el más viejo. Nunca se deja crecer sin techo.
  while (abiertos.size > MAX_ABIERTOS) {
    const primero = abiertos.keys().next();
    if (primero.done) break;
    abiertos.delete(primero.value);
  }
}

/** El turno empieza y queda disponible para recibir correcciones y para que
 *  lo cancelen (`abortar`). */
export function abrirTurno(
  turnoId: string,
  userId: string,
  ahora = Date.now(),
  extra: { readonly abortar?: () => void; readonly filaId?: string; readonly projectId?: string; readonly conversation?: string; readonly writes?: boolean } = {},
): void {
  barrer(ahora);
  abiertos.set(turnoId, {
    userId,
    abiertoEn: ahora,
    pendientes: [],
    pendientesDePar: [],
    pregunta: { respondida: false },
    drawnWidgets: new Map(),
    ...(extra.conversation !== undefined ? { conversation: extra.conversation } : {}),
    ...(extra.writes !== undefined ? { writes: extra.writes } : {}),
    ...(extra.abortar ? { abortar: extra.abortar } : {}),
    ...(extra.filaId ? { filaId: extra.filaId } : {}),
    ...(extra.projectId ? { projectId: extra.projectId } : {}),
  });
}

/** WHAT THE VISUALS SHARED (spec local 2026-11-22-visuales-de-verdad, §2), held by the open turn: the message brings
 *  them, a correction or an answer replaces them. An unknown turn holds nothing and takes nothing. */
export function setVisualStates(turnoId: string, states: readonly HeldVisualState[]): void {
  const turno = abiertos.get(turnoId);
  if (turno) turno.visualStates = [...states];
}

export function visualStatesOf(turnoId: string): readonly HeldVisualState[] {
  return abiertos.get(turnoId)?.visualStates ?? [];
}

/** A visual this turn drew, under the id its screen will report (`widgetIdOf(filaId, k)`). */
export function noteWidgetDrawn(turnoId: string, widgetId: string, title: string | null): void {
  abiertos.get(turnoId)?.drawnWidgets.set(widgetId, title);
}

export function widgetsDrawnBy(turnoId: string): ReadonlyMap<string, string | null> {
  return abiertos.get(turnoId)?.drawnWidgets ?? new Map();
}

/** The project and conversation of a turn its `userId` opened; null for an unknown turn or another user's. */
export function openTurnOf(turnoId: string, userId: string): { readonly projectId: string | null; readonly conversation: string | null } | null {
  const turno = abiertos.get(turnoId);
  if (!turno || turno.userId !== userId) return null;
  return { projectId: turno.projectId ?? null, conversation: turno.conversation ?? null };
}

/** Pieza 8: ¿corre ahora un turno de este usuario en este proyecto? */
export function turnoVivoDelProyecto(projectId: string, userId: string): boolean {
  for (const t of abiertos.values()) {
    if (t.projectId === projectId && t.userId === userId) return true;
  }
  return false;
}

/** The turns running now in a project, of anyone (spec local 2026-10-31-len-movil, §5.4: the phone's
 *  «Tareas · Trabajando»). A turn opened without a project is left out. */
export function liveTurns(ahora = Date.now()): { projectId: string; userId: string; rowId: string | null; startedAt: number }[] {
  barrer(ahora);
  const out: { projectId: string; userId: string; rowId: string | null; startedAt: number }[] = [];
  for (const t of abiertos.values()) {
    if (t.projectId) out.push({ projectId: t.projectId, userId: t.userId, rowId: t.filaId ?? null, startedAt: t.abiertoEn });
  }
  return out;
}

/** ¿Corre ahora un turno en este proyecto, de quien sea? (un `@Len` desde un
 *  hilo del código espera a que acabe: dos Len a la vez editarían lo mismo). */
export function hayTurnoVivoEnElProyecto(projectId: string): boolean {
  for (const t of abiertos.values()) if (t.projectId === projectId) return true;
  return false;
}

/** Is a turn of ANOTHER chat of this project running now? Chats of one page run at once, as Claude Code's sessions
 *  in one folder (spec local 2026-11-28-varios-chats-como-claude-code): the turn is told so, never stopped. */
export function otherLiveChatOfProject(projectId: string, conversationId: string): boolean {
  // Claude Code's «another WRITE-CAPABLE agent is already running in this same working directory»: a read-only turn
  // (an agent's) never counts.
  for (const t of abiertos.values()) {
    if (t.projectId === projectId && t.conversation !== undefined && t.conversation !== conversationId && t.writes !== false) return true;
  }
  return false;
}

/** Is a turn of this chat running now? What the server starts waits for its own chat only. */
export function hayTurnoVivoEnElChat(conversationId: string): boolean {
  for (const t of abiertos.values()) if (t.conversation === conversationId) return true;
  return false;
}

/** All conversation IDs currently running a live turn (optionally narrowed to `projectIds`). Used by `list_chats` to
 *  report live `busy` vs `idle` status. */
export function liveConversations(projectIds?: ReadonlySet<string>, ahora = Date.now()): Set<string> {
  barrer(ahora);
  const out = new Set<string>();
  for (const t of abiertos.values()) {
    if (!t.conversation) continue;
    if (projectIds && (!t.projectId || !projectIds.has(t.projectId))) continue;
    out.add(t.conversation);
  }
  return out;
}

/** Queues a cross-session peer message for the live turn of `conversationId`, if one is running right now.
 *  Never crosses into human `pendientes`. Returns `{ delivered: false }` if the chat is currently idle. */
export function inyectarMensajeDeChat(
  conversationId: string,
  item: PeerDeliveryItem,
): { readonly delivered: true; readonly turnoId: string; readonly rowId: string | null } | { readonly delivered: false } {
  for (const [turnoId, turno] of abiertos) {
    if (turno.conversation === conversationId) {
      turno.pendientesDePar.push(item);
      return { delivered: true, turnoId, rowId: turno.filaId ?? null };
    }
  }
  return { delivered: false };
}

/** Consumes any peer chat messages waiting for `turnoId` (invoking `onRead` on each) before the next model step. */
export function leerMensajesDeChat(turnoId: string): PeerDeliveryItem[] {
  const turno = abiertos.get(turnoId);
  if (!turno || turno.pendientesDePar.length === 0) return [];
  const items = turno.pendientesDePar.splice(0);
  for (const item of items) {
    try {
      item.onRead?.();
    } catch (err) {
      console.warn("[direcciones] a peer message's onRead callback failed", err);
    }
  }
  return items;
}

export type ResultadoDirigir = "ok" | "no_existe" | "ajeno" | "vacio";

/**
 * Deja una corrección para un turno en marcha.
 *
 * 🔴 EL `userId` NO ES DECORATIVO. El id del turno viaja al cliente por el SSE,
 * y sin comprobar el dueño cualquiera que adivine uno podría inyectar texto en
 * la conversación de otro — que en este producto significa escribir en su
 * página. Se comprueba aquí, en el almacén, y no sólo en la ruta: es el único
 * sitio por el que pasan TODOS los caminos.
 */
export function dirigir(
  turnoId: string,
  userId: string,
  texto: string,
  /** A correction that must not be lost: `alCerrarSinLeer` runs with it if the turn closes before reading it.
   *  `append`: what the server adds after the person's words (the line naming what the visuals shared, spec local
   *  2026-11-22-visuales-de-verdad), outside their cap. */
  o: { readonly alCerrarSinLeer?: (texto: string) => void; readonly append?: string } = {},
): ResultadoDirigir {
  const limpio = texto.trim().slice(0, MAX_DIRECCION);
  if (!limpio) return "vacio";
  const turno = abiertos.get(turnoId);
  if (!turno) return "no_existe";
  if (turno.userId !== userId) return "ajeno";
  turno.pendientes.push({ texto: limpio, ...(o.append !== undefined ? { append: o.append } : {}) });
  if (o.alCerrarSinLeer) {
    const lista = turno.respaldos ?? [];
    lista.push({ texto: limpio, alCerrarSinLeer: o.alCerrarSinLeer });
    abiertos.set(turnoId, { ...turno, respaldos: lista });
  }
  return "ok";
}

/** How many messages the person sent while this turn runs, not yet read: DeepSeek's queued count, which keeps a
 *  «Crear» card from showing (spec local 2026-11-04-herramientas-hechas-por-len, §4.10). */
export function queuedDirections(turnoId: string): number {
  return abiertos.get(turnoId)?.pendientes.length ?? 0;
}

/** A mid-turn correction split into what the person wrote (`texto`, for the bubble, saved `userText`, `userPrompt`,
 *  and language detection) and what the model reads (`paraElModelo`, which may end with the visual-states reminder). */
export interface DireccionLeida {
  readonly texto: string;
  readonly paraElModelo: string;
}

/**
 * Lo que haya pendiente, y se CONSUME, separando las palabras de la persona del
 * aviso de visuales que sólo lee el modelo.
 */
export function leerDireccionConAviso(turnoId: string): DireccionLeida | null {
  const turno = abiertos.get(turnoId);
  if (!turno || turno.pendientes.length === 0) return null;
  const items = turno.pendientes.splice(0);
  // Read: nothing of it is lost any more.
  turno.respaldos?.splice(0);
  const texto = items.map((x) => x.texto).join("\n");
  // Only the latest explicit append applies: a later correction replaced (or cleared, with `""`) the held visual states.
  let ultimoAppend = "";
  for (const x of items) if (x.append !== undefined) ultimoAppend = x.append;
  return { texto, paraElModelo: ultimoAppend ? `${texto}${ultimoAppend}` : texto };
}

/**
 * Lo que haya pendiente (sólo las palabras de la persona), y se CONSUME.
 *
 * Consumir es lo correcto: si se quedara, el bucle lo reinyectaría en cada
 * vuelta y el modelo leería la misma corrección cinco veces, cada una como si
 * fuera nueva.
 */
export function leerDireccion(turnoId: string): string | null {
  return leerDireccionConAviso(turnoId)?.texto ?? null;
}

/** Lo que acepta una respuesta: lo que el dueño escribe en «otra» es DATO para
 *  el modelo, nunca una orden, y se mantiene acotado. */
export const MAX_RESPUESTA_LIBRE = 2000;
const MAX_RESPUESTAS = 20;
const MAX_ELEGIDAS = 10;
const MAX_ETIQUETA = 120;

/**
 * PIEZA 3 DE LEN 2.5 · ESPERAR LA RESPUESTA DENTRO DEL TURNO, como
 * `ask_user_question` de DeepSeek (`ctx.userQuestions.ask`): la herramienta se
 * queda esperando aquí y la respuesta entra por otra petición
 * (`POST /api/agent/responder` → `responder`), igual que una corrección.
 *
 * Resuelve con las respuestas, o con `null` si vence `timeoutMs` (el límite de
 * espera: Len corre en un servidor, no en una terminal abierta), con el ■ o si
 * el turno se cierra. `null` NUNCA es una aprobación: la herramienta cierra el
 * turno con la pregunta y la respuesta abre el siguiente. Lote 7-8: o con el
 * descarte del dueño (`QUESTION_DISMISSED`, `dismissQuestion`).
 */
export function esperarRespuesta(
  turnoId: string,
  o: { readonly timeoutMs: number; readonly signal?: AbortSignal; readonly preguntas?: readonly UserQuestion[] },
): Promise<AskUserResult> {
  const turno = abiertos.get(turnoId);
  if (!turno || o.signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const alAbortar = () => terminar(null);
    function terminar(r: AskUserResult): void {
      if (turno!.pregunta.resolver !== terminar) return;
      turno!.pregunta.resolver = undefined;
      turno!.pregunta.preguntas = undefined;
      if (reloj) clearTimeout(reloj);
      o.signal?.removeEventListener("abort", alAbortar);
      resolve(r);
    }
    turno.pregunta.respondida = false;
    turno.pregunta.resolver = terminar;
    turno.pregunta.preguntas = o.preguntas;
    reloj = setTimeout(() => terminar(null), o.timeoutMs);
    (reloj as { unref?: () => void }).unref?.();
    o.signal?.addEventListener("abort", alAbortar, { once: true });
  });
}

export type ResultadoResponder = "ok" | "no_existe" | "ajeno" | "sin_pregunta" | "ya_respondida" | "invalida";

/** La forma de DeepSeek (`{ id, selected, custom? }`), validada y acotada. */
function respuestasValidas(raw: unknown): QuestionAnswer[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RESPUESTAS) return null;
  const out: QuestionAnswer[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") return null;
    const { id, selected, custom } = a as { id?: unknown; selected?: unknown; custom?: unknown };
    if (typeof id !== "string" || !id.trim()) return null;
    if (!Array.isArray(selected) || !selected.every((x) => typeof x === "string")) return null;
    if (custom !== undefined && typeof custom !== "string") return null;
    const libre = typeof custom === "string" ? custom.trim().slice(0, MAX_RESPUESTA_LIBRE) : "";
    out.push({
      id: id.trim(),
      selected: (selected as string[]).slice(0, MAX_ELEGIDAS).map((x) => x.trim().slice(0, MAX_ETIQUETA)).filter(Boolean),
      ...(libre ? { custom: libre } : {}),
    });
  }
  return out;
}

/**
 * La respuesta del dueño a la pregunta que espera. Mismo control de dueño que
 * `dirigir` y por lo mismo. Se resuelve UNA vez: la segunda respuesta (doble
 * clic, dos pestañas) es `ya_respondida` y no toca nada.
 */
export function responder(
  turnoId: string,
  userId: string,
  raw: unknown,
  o: { readonly visualStates?: readonly HeldVisualState[] } = {},
): ResultadoResponder {
  const turno = abiertos.get(turnoId);
  if (!turno) return "no_existe";
  if (turno.userId !== userId) return "ajeno";
  const resolver = turno.pregunta.resolver;
  if (!resolver) return turno.pregunta.respondida ? "ya_respondida" : "sin_pregunta";
  const respuestas = respuestasValidas(raw);
  if (!respuestas) return "invalida";
  turno.pregunta.respondida = true;
  // Apply updated visual states atomically before resolving so the resumed `ask_user_question` sees them immediately.
  if (o.visualStates) turno.visualStates = [...o.visualStates];
  resolver(respuestas);
  return "ok";
}

/**
 * LOTE 7-8 · DESCARTAR LA PREGUNTA QUE ESPERA (el `dismiss` de DeepSeek): el
 * dueño quiere hablar en vez de elegir. Mismo control de dueño que `responder`.
 * 🔴 NO la marca como respondida: un «Aprobar» que llegue en el milisegundo
 * entre el descarte y el cierre no es `ya_respondida` (se ignoraría), es
 * `sin_pregunta` y sale como mensaje.
 */
export function dismissQuestion(turnoId: string, userId: string): Exclude<ResultadoResponder, "invalida"> {
  const turno = abiertos.get(turnoId);
  if (!turno) return "no_existe";
  if (turno.userId !== userId) return "ajeno";
  const resolver = turno.pregunta.resolver;
  if (!resolver) return turno.pregunta.respondida ? "ya_respondida" : "sin_pregunta";
  resolver(QUESTION_DISMISSED);
  return "ok";
}

export type ResultadoCancelar = "ok" | "no_existe" | "ajeno";

/**
 * PARAR EL TURNO A PROPÓSITO (■, o el plazo de Len-Bench).
 *
 * Hasta 2.1 cancelar era cerrar la conexión: el `cancel()` del stream abortaba
 * el modelo. Eso también mataba el turno cuando se cerraba la pestaña, se caía
 * la red o se dormía el móvil (diagnóstico de 2.1, §3.1). Ahora la conexión es
 * sólo la vista, y parar es una petición aparte, como `dirigir`.
 *
 * Mismo control de dueño que `dirigir`, y por lo mismo: el id viaja al cliente
 * por el SSE. Parar no borra la fila: el `finally` del turno la cierra.
 */
export function cancelar(turnoId: string, userId: string): ResultadoCancelar {
  const turno = abiertos.get(turnoId);
  if (!turno) return "no_existe";
  if (turno.userId !== userId) return "ajeno";
  turno.abortar?.();
  return "ok";
}

/**
 * ¿QUÉ TURNO VIVO ESCRIBE ESTA FILA? Su id, o `null` si ninguno en ESTE
 * proceso.
 *
 * Es cómo se distingue una fila `en_curso` que sigue trabajando de una que se
 * quedó huérfana: el servidor se reinició a mitad (un deploy) y su `finally`
 * no llegó a cerrarla. Con UN proceso —el despliegue de hoy— el mapa es la
 * verdad. ⚠️ Con dos instancias dejaría de serlo, igual que `dirigir`.
 *
 * Mismo control de dueño que todo lo demás: la fila de otro no existe.
 */
/**
 * LA PREGUNTA QUE ESPERA, para quien vuelve a engancharse. Como DeepSeek («a
 * browser that reconnects receives it again and can still complete it»): al
 * recargar con una pregunta en el aire, la tarjeta no salía hasta que vencía la
 * espera (ensayo de caja de crear-es-len, 06/10). `null` si no espera ninguna
 * o el turno es de otro.
 */
export function preguntaPendiente(turnoId: string, userId: string): readonly UserQuestion[] | null {
  const turno = abiertos.get(turnoId);
  if (!turno || turno.userId !== userId || !turno.pregunta.resolver) return null;
  return turno.pregunta.preguntas ?? null;
}

export function turnoDeLaFila(filaId: string, userId: string): string | null {
  for (const [id, t] of abiertos) {
    if (t.filaId === filaId && t.userId === userId) return id;
  }
  return null;
}

/** ¿Alguien corre esta fila, sea quien sea? Un miembro que mira el turno de
 *  otro (compartir el proyecto) no tiene su `turnoId`, pero la fila NO es
 *  huérfana: no se corta. */
export function filaEnMarcha(filaId: string): boolean {
  for (const t of abiertos.values()) if (t.filaId === filaId) return true;
  return false;
}

/** El turno terminó. Se llama SIEMPRE, también cuando revienta. */
export function cerrarTurno(turnoId: string): void {
  const turno = abiertos.get(turnoId);
  // Una pregunta que seguía esperando se suelta: su herramienta cierra el turno
  // como cuando nadie contesta.
  turno?.pregunta.resolver?.(null);
  abiertos.delete(turnoId);
  // A correction accepted after the loop's last look, that must not be lost: it goes on through its fallback.
  for (const r of turno?.respaldos ?? []) {
    try {
      r.alCerrarSinLeer(r.texto);
    } catch (err) {
      console.warn("[direcciones] an unread correction's fallback failed", err);
    }
  }
  // A cross-session peer message accepted right before the turn closed: its fallback wakes a new turn so nothing is lost.
  for (const pm of turno?.pendientesDePar ?? []) {
    try {
      pm.onCloseUnread?.();
    } catch (err) {
      console.warn("[direcciones] an unread peer message's fallback failed", err);
    }
  }
}

// PIEZA 8 DE LEN 2.5 · LA RONDA QUE SIGUE A UNA FILA. Al cerrar una ronda del
// encargo, la ruta abre la siguiente; quien sigue la conversación releyendo la
// fila (el chat, `GET /api/agent/turno/[fila]`) necesita saber a cuál pasar. Es
// del proceso, como lo demás de aquí: tras un reinicio no hay cadena que seguir.
const CLAVE_RONDAS = Symbol.for("openlen.agente.rondas");
type GlobalRondas = typeof globalThis & { [CLAVE_RONDAS]?: Map<string, string> };
const siguientes: Map<string, string> =
  (globalThis as GlobalRondas)[CLAVE_RONDAS] ?? ((globalThis as GlobalRondas)[CLAVE_RONDAS] = new Map());

export function rondaSiguiente(filaId: string, siguiente: string): void {
  siguientes.set(filaId, siguiente);
  while (siguientes.size > MAX_ABIERTOS) {
    const primero = siguientes.keys().next();
    if (primero.done) break;
    siguientes.delete(primero.value);
  }
}

/** La fila de la ronda que siguió a ésta, si la hubo. */
export function siguienteDeLaFila(filaId: string): string | null {
  return siguientes.get(filaId) ?? null;
}

/** Sólo para las pruebas: deja el almacén como recién arrancado. */
export function _vaciarTodo(): void {
  abiertos.clear();
  siguientes.clear();
}
