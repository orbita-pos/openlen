// Per-project Chat-tab transcript — append-only log access.
//
// The transcript is an append-only message log (table projectChatMessages):
// a new turn is an INSERT, so concurrent browser tabs editing the same
// project interleave instead of overwriting a shared blob. Callers verify
// project ownership before invoking append/update — see the chat route.

import { ROW_USER_TEXT_MAX } from "./chat-limits";
import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { isChatPeerOrigin, type StoredChatTurn, type StoredPeerMessage, type TurnOrigin } from "@/lib/projects/types";
import type { FilaDelHistorial, TranscripcionGuardada } from "@/lib/agent/transcripcion";
import type { ChatRowForSearch } from "@/lib/agent/session-query";
import { goalRoundOf, parseGoalSnapshot, type GoalSnapshot } from "@/lib/agent/goal";
import { isQuestionTool } from "@/lib/agent/ask-user-question";
import { goalActivation } from "@/lib/agent/goal-activation";
import { TODO_WRITE, latestTodosOfActions, type TodoItem } from "@/lib/agent/todo-list";
import { photosForRow, type ChatPhoto } from "@/lib/projects/chat-photos";
import type { AttachedFile } from "@/lib/projects/chat-files";
import { ESTADO_EN_CURSO, storedTurnFromRow } from "@/lib/projects/stored-turn";
import { ESTADO_CORTADO } from "@/lib/agent/registro-del-turno";
import { MAX_MENSAJES_DEL_EQUIPO } from "@/lib/agent/equipo";
import { originalRowId } from "@/lib/projects/copied-row";
import { turnosDeshacibles } from "@/lib/projects/deshacer-turno";
import type { CompactionMark } from "@/lib/agent/compaction/mark";
import type { PendingIdleSummary } from "@/lib/agent/idle-summary";
import type { AgentErrorCode } from "@/lib/agent/loop";
import { connectorCallsIn } from "@/lib/mcp-connectors/connector-results";
import { SHOW_WIDGET } from "@/lib/agent/visuals/widget";
import { widgetIdOf } from "@/lib/visuals/widget-id";
import { lacksSources, withSourcesFromResults, type WebResult } from "@/lib/agent/web/sources-in-results";

/** Las columnas de la fila SIN la transcripción (H4): el panel del chat no la
 *  usa, y son los resultados enteros de cada turno. Se calculan al usarse, no
 *  al importar: hay pruebas que simulan un esquema sin esta tabla. Tampoco la
 *  marca de compactación (A11), que lleva el resumen y la cola: de ella el
 *  panel sólo pinta cuántos tokens se resumieron. */
function columnasDelPanel() {
  const { transcript: _transcripcion, compaction: _marca, ...columnas } = getTableColumns(schema.projectChatMessages);
  return {
    ...columnas,
    compactedTokens: sql<number | null>`(${schema.projectChatMessages.compaction}->>'preTokens')::bigint`.mapWith(Number),
  };
}

/** Filas que trae el chat de una vez (A11: ya no es un tope de lo que se guarda;
 *  lo de antes se pide al subir, `getChatMessages` con `before`). */
export const CHAT_LIMIT = 50;

/** A11 · como Claude Code (`cleanupPeriodDays`, 30 por defecto): una charla se
 *  guarda entera 30 días desde su último mensaje, sin tope de filas ni de charlas. */
export const CHAT_RETENTION_DAYS = 30;

// LEN 2.1 · `ESTADO_EN_CURSO` vive con la fila → turno (`stored-turn.ts`, sin
// base: lo usan también las escenas de Len 3.1) y se reexporta desde aquí.
export { ESTADO_EN_CURSO };

/** Load a project's transcript, oldest-first. Ownership is the caller's
 *  responsibility — `getProject` already scoped the project to the user.
 *  A11: the `limit` most recent rows (`CHAT_LIMIT` by default) before the row
 *  `before` (its id); the chat asks for the earlier ones when it reaches the top. */
export async function getChatMessages(
  projectId: string,
  page: { conversationId: string; before?: string; limit?: number },
): Promise<StoredChatTurn[]> {
  const t = schema.projectChatMessages;
  const charla = page.conversationId;
  // El cursor es la FILA, como el `uuid` de cada mensaje de Claude Code: su hora
  // y, a igual hora, su id. Una hora del navegador (milisegundos) no distingue
  // filas que la base guarda con microsegundos. Una fila que no es de esta
  // charla no trae nada (la comparación con NULL no es cierta).
  const antesDe = page.before
    ? sql`(${t.createdAt}, ${t.id}) < (select c."createdAt", c."id" from "projectChatMessages" c where c."id" = ${page.before} and c."projectId" = ${projectId} and c."conversation" = ${charla})`
    : undefined;
  const [rows, estado] = await Promise.all([
    db
      .select(columnasDelPanel())
      .from(t)
      .where(and(enCurso(projectId, charla), antesDe))
      // Las MÁS RECIENTES (antes la poda dejaba 50 y daba igual por dónde se
      // empezara); se ponen de la más vieja a la más reciente abajo.
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(page.limit ?? CHAT_LIMIT)
      .then((filas) => filas.reverse()),
    // El modo plan y el encargo van en el último turno: una página de antes no lo trae. Cada chat tiene los suyos.
    page.before ? Promise.resolve({ planMode: false, goal: null }) : conversationStateOf(projectId, charla),
  ]);
  // Lo que se deshace es lo que cambió un turno de Len; un agente no cambia nada (y no tiene filas que deshacer).
  const conAutor = await conAutores(projectId, rows);
  const turns = await withPeerMessages(projectId, await withOldSources(projectId, await conDeshacibles(projectId, conAutor)));
  // Piezas 7 y 8: la foto va en el último turno cerrado, que es donde la busca
  // el chat (`lastPlanMode`, el encargo).
  if (estado.planMode || estado.goal) {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]!.enCurso) continue;
      turns[i] = {
        ...turns[i]!,
        ...(estado.planMode ? { planMode: true as const } : {}),
        ...(estado.goal ? { goal: conActivacion(projectId, estado.goal) } : {}),
      };
      break;
    }
  }
  return turns;
}

/** Las filas cuyo turno aún se puede deshacer en el servidor, marcadas
 *  (`deshacible`). Si la consulta falla, van como antes: sin la marca. */
async function conDeshacibles(projectId: string, turns: StoredChatTurn[]): Promise<StoredChatTurn[]> {
  const aplicados = turns.filter((t) => t.status === "applied" && !t.enCurso && !t.tipo).map((t) => t.id);
  const ids = await turnosDeshacibles(projectId, aplicados.map(originalRowId)).catch(() => new Set<string>());
  return ids.size === 0 ? turns : turns.map((t) => (ids.has(originalRowId(t.id)) ? { ...t, deshacible: true as const } : t));
}

/** Paso 2b: rehydrates mid-turn / ride-along peer messages delivered during each turn (by `readByRow`).
 *  On turns woken by a peer message (`origen.kind === "chat-peer"`), skips the primary waking message that already
 *  appears as `turn.userText`, keeping only any additional or later mid-turn peer messages. Fail-soft. */
async function withPeerMessages(projectId: string, turns: StoredChatTurn[]): Promise<StoredChatTurn[]> {
  const ids = turns.filter((t) => !t.tipo).map((t) => t.id);
  if (ids.length === 0) return turns;
  let byRow: Map<string, StoredPeerMessage[]>;
  try {
    const { deliveredPeerMessagesByRow } = await import("@/lib/agent-chats/peer-messages/store");
    byRow = await deliveredPeerMessagesByRow(ids, projectId);
  } catch {
    return turns;
  }
  if (byRow.size === 0) return turns;
  return turns.map((turn) => {
    const raw = byRow.get(turn.id);
    if (!raw || raw.length === 0) return turn;
    let items = raw;
    if (turn.origen && isChatPeerOrigin(turn.origen)) {
      const originChatId = turn.origen.fromChatId;
      let skippedPrimary = false;
      items = raw.filter((pm) => {
        if (!skippedPrimary && pm.fromChatId === originChatId && pm.text === turn.userText) {
          skippedPrimary = true;
          return false;
        }
        return true;
      });
    }
    return items.length > 0 ? { ...turn, peerMessages: items } : turn;
  });
}

/** The turns saved before their cards carried the pages Len looked at, with those pages read from their transcripts:
 *  only those rows, and of each only the start of its web results. If it fails, they go without logos, as before. */
export async function withOldSources(projectId: string, turns: StoredChatTurn[]): Promise<StoredChatTurn[]> {
  const old = turns.filter((t) => !t.enCurso && t.actions?.some(lacksSources)).map((t) => t.id);
  if (old.length === 0) return turns;
  const t = schema.projectChatMessages;
  try {
    const rows = await db
      .select({
        id: t.id,
        results: sql<WebResult[] | null>`(
          select jsonb_agg(jsonb_build_object('name', x.r->>'name', 'text', left(x.r->'response'->>'tool_result', 12000)) order by x.n)
          from jsonb_path_query(${t.transcript}, '$.mensajes[*].functionResponses[*] ? (@.name == "web_search" || @.name == "web_fetch")') with ordinality as x(r, n)
          where x.r->'response'->>'tool_result' is not null)`,
      })
      .from(t)
      .where(and(eq(t.projectId, projectId), inArray(t.id, old)));
    const results = new Map(rows.map((r) => [r.id, r.results]));
    return turns.map((turn) => {
      const found = results.get(turn.id);
      return found && turn.actions ? { ...turn, actions: withSourcesFromResults(turn.actions, found) } : turn;
    });
  } catch (err) {
    console.warn("[chat] could not read the pages of older turns", err);
    return turns;
  }
}

/** Las filas, con quién pidió cada turno (compartir el proyecto): `autorId`
 *  si fue un miembro, el dueño si es NULL. Una consulta para todos; si falla,
 *  van sin autor y el chat pinta la inicial de quien mira, como antes. */
async function conAutores(
  projectId: string,
  rows: (Omit<typeof schema.projectChatMessages.$inferSelect, "transcript" | "compaction"> & { compactedTokens: number | null })[],
): Promise<StoredChatTurn[]> {
  const turns = rows.map(storedTurnFromRow);
  if (rows.length === 0) return turns;
  try {
    // Los que pidieron y los mencionados (el chat del equipo): de quien ya no es
    // del proyecto también hace falta el nombre.
    const miembros = [
      ...new Set(rows.flatMap((r) => [r.autorId, ...(r.menciones ?? [])]).filter((x): x is string => Boolean(x))),
    ];
    // UNA consulta, sin `limit`: el dueño del proyecto y los miembros que pidieron algo.
    const gente = await db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, duenoId: schema.projects.userId })
      .from(schema.projects)
      .innerJoin(
        schema.users,
        or(eq(schema.users.id, schema.projects.userId), miembros.length > 0 ? inArray(schema.users.id, miembros) : undefined),
      )
      .where(eq(schema.projects.id, projectId));
    const duenoId = gente[0]?.duenoId;
    const nombre = new Map(gente.map((u) => [u.id, u.name?.trim() || u.email]));
    return turns.map((t, i) => {
      const autorId = rows[i]!.autorId ?? duenoId ?? undefined;
      const autor = nombre.get(autorId ?? "");
      const nombres = Object.fromEntries(
        (rows[i]!.menciones ?? []).flatMap((id) => (nombre.has(id) ? [[id, nombre.get(id)!]] : [])),
      );
      return {
        ...t,
        ...(autor ? { autor } : {}),
        ...(autorId ? { autorId } : {}),
        ...(Object.keys(nombres).length > 0 ? { nombres } : {}),
      };
    });
  } catch (err) {
    console.warn("[chat] no se pudo leer quién pidió cada turno", err);
    return turns;
  }
}

/** El encargo con la activación de ESTE proceso (tras un reinicio, desarmado). */
function conActivacion(projectId: string, goal: GoalSnapshot): StoredChatTurn["goal"] {
  return { ...goal, activation: goalActivation(projectId, goal.id) };
}

/**
 * PIEZAS 7 Y 8 · EL ESTADO DE LA CHARLA: si sigue en modo plan y su encargo. Lo
 * que pliega el servidor al empezar el turno (`planModeFromRows`,
 * `goalFromRows`): la última fila cerrada CON transcripción. De UNA fila, y es
 * a propósito: leer `transcript->>'planMode'` obliga a Postgres a descomprimir
 * la transcripción entera (hasta `TOPE_TRANSCRIPCION`), y en las 50 filas del
 * panel eran megas en cada carga de proyecto. Si falla, la charla se carga
 * igual, sin los dos: el turno siguiente los dice (`plan`, `goal`).
 */
async function conversationStateOf(projectId: string, conversationId: string): Promise<{ planMode: boolean; goal: GoalSnapshot | null }> {
  const t = schema.projectChatMessages;
  try {
    const rows = await db
      .select({
        planMode: sql<string | null>`${t.transcript}->>'planMode'`,
        goal: sql<unknown>`${t.transcript}->'goal'`,
      })
      .from(t)
      .where(and(enCurso(projectId, conversationId), ne(t.status, ESTADO_EN_CURSO), sql`jsonb_typeof(${t.transcript}) = 'object'`))
      .orderBy(desc(t.createdAt))
      .limit(1);
    return { planMode: rows[0]?.planMode === "true", goal: parseGoalSnapshot(rows[0]?.goal) };
  } catch (err) {
    console.warn("[chat] no se pudo leer el estado de la charla", err);
    return { planMode: false, goal: null };
  }
}

/**
 * The goal of the project's conversation and when its row was saved (spec local 2026-10-31-len-movil,
 * §5.4): the same fold as `conversationStateOf`, for the phone's «Tareas». Null without one.
 */
export async function goalOfProject(projectId: string, conversationId: string): Promise<{ goal: GoalSnapshot; at: Date } | null> {
  const t = schema.projectChatMessages;
  const rows = await db
    .select({ goal: sql<unknown>`${t.transcript}->'goal'`, at: t.createdAt })
    .from(t)
    .where(and(enCurso(projectId, conversationId), ne(t.status, ESTADO_EN_CURSO), sql`jsonb_typeof(${t.transcript}) = 'object'`))
    .orderBy(desc(t.createdAt))
    .limit(1);
  const goal = parseGoalSnapshot(rows[0]?.goal);
  return goal && rows[0] ? { goal, at: rows[0].at } : null;
}

/**
 * The last finished turn a person started in the project's conversation (spec local
 * 2026-10-31-len-movil, §5.4), with its cards, to see whether Len waits for them. The owner's rows may
 * carry no author (older rows, and the owner's own); a member only ever gets rows with their id.
 * Only `actions` and `createdAt`: never the transcript.
 */
export async function lastFinishedTurnOf(projectId: string, conversationId: string, userId: string, isOwner: boolean): Promise<{ id: string; actions: StoredChatTurn["actions"] | null; createdAt: Date } | null> {
  const t = schema.projectChatMessages;
  const mine = isOwner ? or(eq(t.autorId, userId), isNull(t.autorId)) : eq(t.autorId, userId);
  const [row] = await db
    .select({ id: t.id, actions: t.actions, createdAt: t.createdAt })
    .from(t)
    .where(and(enCurso(projectId, conversationId), ne(t.status, ESTADO_EN_CURSO), mine))
    .orderBy(desc(t.createdAt))
    .limit(1);
  return row ? { id: row.id, actions: (row.actions as StoredChatTurn["actions"]) ?? null, createdAt: row.createdAt } : null;
}

/**
 * PIEZA 8 · QUITAR EL ENCARGO de la charla en curso (`POST /api/agent/encargo`).
 * Lo duradero es la foto de la última fila cerrada con transcripción (la que
 * pliega el servidor), así que se escribe `goal: null` en ESA fila: el pliegue
 * deja de verlo. Comprueba el dueño del proyecto; quien llama comprueba que no
 * corre ningún turno (que al cerrar escribiría su foto).
 */
export async function quitarEncargo(projectId: string, conversationId: string, userId: string): Promise<"ok" | "no_encontrado"> {
  const t = schema.projectChatMessages;
  const propio = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)))
    .limit(1);
  if (!propio[0]) return "no_encontrado";
  const ultima = await db
    .select({ id: t.id })
    .from(t)
    .where(and(enCurso(projectId, conversationId), ne(t.status, ESTADO_EN_CURSO), sql`jsonb_typeof(${t.transcript}) = 'object'`))
    .orderBy(desc(t.createdAt))
    .limit(1);
  if (ultima[0]) {
    await db
      .update(t)
      .set({ transcript: sql`jsonb_set(${t.transcript}, '{goal}', 'null'::jsonb)` })
      .where(eq(t.id, ultima[0].id));
  }
  return "ok";
}

/** Un turno de Len de la charla en curso que ya es historia: cerrado (un turno
 *  que sigue trabajando no lo es: otra pestaña leería su texto a medias como lo
 *  que Len contestó) y no un mensaje entre personas (lib/projects/chat-equipo.ts:
 *  si los miembros se fueron, siguen en la base y no deben volver a Len). */
function turnoDeLaHistoria(projectId: string, charla: string) {
  return and(enCurso(projectId, charla), ne(schema.projectChatMessages.status, ESTADO_EN_CURSO), isNull(schema.projectChatMessages.tipo));
}

/** A11 · desde cuándo cuenta el historial: la fila de la ÚLTIMA marca de resumen
 *  (el `compact_boundary` de Claude Code), o `null` = desde el principio. */
async function desdeLaUltimaMarca(projectId: string, charla: string): Promise<Date | null> {
  const [fila] = await db
    .select({ at: schema.projectChatMessages.createdAt })
    .from(schema.projectChatMessages)
    .where(and(turnoDeLaHistoria(projectId, charla), isNotNull(schema.projectChatMessages.compaction)))
    .orderBy(desc(schema.projectChatMessages.createdAt))
    .limit(1);
  return fila?.at ?? null;
}

/** WHAT THE OWNER HAS SAID IN THIS CONVERSATION, oldest first: what they wrote and what they answered on Len's question
 *  cards. Every row counts, not only since the last summary. Left out: a member's turns, the ones the server started
 *  (only one from a code thread was written by a person) and goal rounds, whose objective may be Len's. */
export async function ownerWordsOfConversation(projectId: string, charla: string): Promise<string[]> {
  const rows = await db
    .select({ userText: schema.projectChatMessages.userText, actions: schema.projectChatMessages.actions, origen: schema.projectChatMessages.origen })
    .from(schema.projectChatMessages)
    .where(and(turnoDeLaHistoria(projectId, charla), isNull(schema.projectChatMessages.autorId)))
    .orderBy(asc(schema.projectChatMessages.createdAt));
  return rows.flatMap(wordsOfRow);
}

function wordsOfRow(row: Pick<typeof schema.projectChatMessages.$inferSelect, "userText" | "actions" | "origen">): string[] {
  const answers = ((row.actions ?? []) as NonNullable<StoredChatTurn["actions"]>).flatMap((a) => (isQuestionTool(a.tool) && a.respuesta ? [a.respuesta] : []));
  const written = (row.origen === null || !("kind" in row.origen)) && goalRoundOf(row.userText) === null;
  return written ? [row.userText, ...answers] : answers;
}

/** What people wrote or answered in ANY of the project's chats, members included: where a fact on its page may come from
 *  (`lib/projects/fact-sources.ts`). Left out, as above: what the server or another chat wrote, and goal rounds. */
export async function ownerWordsOfProject(projectId: string): Promise<string[]> {
  const rows = await db
    .select({ userText: schema.projectChatMessages.userText, actions: schema.projectChatMessages.actions, origen: schema.projectChatMessages.origen })
    .from(schema.projectChatMessages)
    .where(eq(schema.projectChatMessages.projectId, projectId))
    .orderBy(asc(schema.projectChatMessages.createdAt));
  return rows.flatMap(wordsOfRow);
}

/** THE VISUALS A CONVERSATION DREW (spec local 2026-11-22-visuales-de-verdad, §2): id → title of every `show_widget`
 *  card with a `widget` in its rows, the id as the screens compute it (`widgetIdOf(row, k)`, k counting only those
 *  cards). Every row counts, not only since the last summary: the person still sees those visuals. Ownership, as
 *  everywhere here, is the caller's. */
export async function widgetsOfConversation(projectId: string, charla: string): Promise<Map<string, string | null>> {
  const rows = await db
    .select({ id: schema.projectChatMessages.id, actions: schema.projectChatMessages.actions })
    .from(schema.projectChatMessages)
    .where(turnoDeLaHistoria(projectId, charla))
    .orderBy(asc(schema.projectChatMessages.createdAt));
  const known = new Map<string, string | null>();
  for (const row of rows) {
    const actions = (row.actions ?? []) as NonNullable<StoredChatTurn["actions"]>;
    const cards = actions.filter((a) => a.tool === SHOW_WIDGET && a.widget);
    cards.forEach((a, k) => known.set(widgetIdOf(row.id, k), a.widget?.title ?? null));
  }
  return known;
}

/** The last finished turn of the current conversation, for Len's time context (lib/agent/time-context.ts). */
export async function lastTurnOfTheConversation(projectId: string, charla: string): Promise<{ createdAt: Date; durationMs: number | null } | null> {
  const [fila] = await db
    .select({ createdAt: schema.projectChatMessages.createdAt, durationMs: schema.projectChatMessages.durationMs })
    .from(schema.projectChatMessages)
    .where(turnoDeLaHistoria(projectId, charla))
    .orderBy(desc(schema.projectChatMessages.createdAt))
    .limit(1);
  return fila ?? null;
}

/**
 * LA CHARLA ENTERA PARA EL HISTORIAL DEL AGENTE (H4; A11: sin ventana, como
 * Claude Code), de la más vieja a la más reciente, con su transcripción: desde
 * la fila de la última marca de resumen, incluida, o desde el principio. Sale de
 * la base y lo escribió el servidor: nada de aquí lo pone el navegador.
 * Ownership, como arriba, del llamador.
 */
export async function turnosParaElHistorial(projectId: string, charla: string): Promise<FilaDelHistorial[]> {
  const desde = await desdeLaUltimaMarca(projectId, charla);
  const rows = await db
    .select({
      userText: schema.projectChatMessages.userText,
      assistantReasoning: schema.projectChatMessages.assistantReasoning,
      transcript: schema.projectChatMessages.transcript,
      compaction: schema.projectChatMessages.compaction,
      // La foto del turno sigue en la conversación (`historialDesdeLaBase`).
      attachedImage: schema.projectChatMessages.attachedImage,
      // Y sus PDF (26/10): su nota, y Read los abre (`session.attachments`).
      attachedFiles: schema.projectChatMessages.attachedFiles,
      // Y si se cortó: sin transcripción, el historial lo dice (`CUT_OFF_TURN_MARK`).
      status: schema.projectChatMessages.status,
      // Cuándo acabó el turno, para la vuelta en frío (`lastModelCallEndedAt`).
      createdAt: schema.projectChatMessages.createdAt,
      durationMs: schema.projectChatMessages.durationMs,
      // Quién lo pidió: su contexto privado es suyo (`withoutPersonalContext`).
      autorId: schema.projectChatMessages.autorId,
    })
    .from(schema.projectChatMessages)
    .where(and(turnoDeLaHistoria(projectId, charla), desde ? gte(schema.projectChatMessages.createdAt, desde) : undefined))
    .orderBy(asc(schema.projectChatMessages.createdAt));
  return rows.map((r) => ({
    userText: r.userText,
    assistantReasoning: r.assistantReasoning,
    transcript: r.transcript ?? null,
    compaction: r.compaction ?? null,
    attachedImage: r.attachedImage ?? null,
    attachedFiles: r.attachedFiles ?? null,
    endedAt: endedAtOf(r),
    authorId: r.autorId ?? null,
    ...cutOffOf(r.status),
  }));
}

/** When a row's turn ended: when it started plus how long it took (a row that never closed: when it started). */
function endedAtOf(r: { readonly createdAt: Date; readonly durationMs: number | null }): number {
  return r.createdAt.getTime() + (r.durationMs ?? 0);
}

/** `cutOff` sólo en la fila cortada: las demás salen como antes, byte a byte. */
function cutOffOf(status: string): { cutOff?: true } {
  return status === ESTADO_CORTADO ? { cutOff: true } : {};
}

/**
 * LA ÚLTIMA LISTA DE PROGRESO DE LA CHARLA (spec local 2026-10-15): la de la
 * fila más reciente que tiene una tarjeta de `todo_write`, fuera de la ventana
 * del historial si hace falta. Ni de un turno en curso ni de uno DESHECHO: su
 * trabajo ya no está, y su lista tampoco vale.
 */
export async function latestTodoListForChat(projectId: string, charla: string): Promise<TodoItem[] | null> {
  const t = schema.projectChatMessages;
  const rows = await db
    .select({ actions: t.actions })
    .from(t)
    .where(
      and(
        enCurso(projectId, charla),
        ne(t.status, ESTADO_EN_CURSO),
        ne(t.status, "reverted"),
        isNull(t.tipo),
        sql`${t.actions} @> ${JSON.stringify([{ tool: TODO_WRITE }])}::jsonb`,
      ),
    )
    .orderBy(desc(t.createdAt))
    .limit(1);
  return rows[0] ? latestTodosOfActions(rows[0].actions) : null;
}

/** Una fila de la charla en curso con lo que hace falta para plegar el equipo. */
export interface FilaCruda {
  readonly tipo: string | null;
  readonly autorId: string | null;
  readonly menciones: string[] | null;
  readonly createdAt: Date;
  readonly fila: FilaDelHistorial;
}

/** Como `turnosParaElHistorial`, con las filas de persona incluidas (el chat del
 *  equipo): desde la última marca de resumen, de la más vieja a la más reciente. */
export async function filasParaElHistorialConEquipo(projectId: string, charla: string): Promise<FilaCruda[]> {
  const t = schema.projectChatMessages;
  const columnas = {
    tipo: t.tipo,
    autorId: t.autorId,
    menciones: t.menciones,
    createdAt: t.createdAt,
    userText: t.userText,
    assistantReasoning: t.assistantReasoning,
    transcript: t.transcript,
    compaction: t.compaction,
    attachedImage: t.attachedImage,
    attachedFiles: t.attachedFiles,
    status: t.status,
    durationMs: t.durationMs,
  };
  // Los turnos de Len, como siempre (`turnosParaElHistorial`): los mensajes del
  // equipo NO cuentan para la marca —si contaran, una charla larga entre
  // personas le quitaría a Len su historial, su modo plan y su encargo—.
  const desdeLaMarca = await desdeLaUltimaMarca(projectId, charla);
  const turnos = await db
    .select(columnas)
    .from(t)
    .where(and(turnoDeLaHistoria(projectId, charla), desdeLaMarca ? gte(t.createdAt, desdeLaMarca) : undefined))
    .orderBy(asc(t.createdAt));
  // Y aparte, los mensajes del equipo desde la marca (los de antes ya van
  // resumidos; sin marca, los de toda la charla), con el tope del sobre.
  const personas = await db
    .select(columnas)
    .from(t)
    .where(and(enCurso(projectId, charla), eq(t.tipo, "persona"), desdeLaMarca ? gte(t.createdAt, desdeLaMarca) : undefined))
    .orderBy(desc(t.createdAt))
    .limit(MAX_MENSAJES_DEL_EQUIPO);
  return [...turnos, ...personas]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((r) => ({
      tipo: r.tipo ?? null,
      autorId: r.autorId ?? null,
      menciones: r.menciones ?? null,
      createdAt: r.createdAt,
      fila: {
        endedAt: endedAtOf(r),
        userText: r.userText,
        assistantReasoning: r.assistantReasoning,
        transcript: r.transcript ?? null,
        compaction: r.compaction ?? null,
        attachedImage: r.attachedImage ?? null,
        attachedFiles: r.attachedFiles ?? null,
        authorId: r.autorId ?? null,
        ...cutOffOf(r.status),
      },
    }));
}

/**
 * PIEZA 5 DE LEN 2.5 · las filas del proyecto para buscar en sus charlas
 * (`session_search`, `lib/agent/session-query.ts`): la en curso y las
 * archivadas, de la más vieja a la más reciente, SIN la transcripción — pesa, y
 * sólo hace falta al leer un evento (`transcripcionDeLaFila`). El turno que
 * corre viene con su estado y lo descarta el módulo. Ownership, del llamador.
 */
/** Techo de filas de una búsqueda. Desde A11 lo que se guarda lo acota el tiempo
 *  (`CHAT_RETENTION_DAYS`) y no un número de filas, así que el techo es amplio y
 *  sólo de seguridad. 🔴 Sin `statement_timeout` en la base, y es a propósito: la app
 *  no hace ninguna `db.transaction()` para que los dos conductores (Neon y pg)
 *  sigan intercambiables, y un SET de sesión se quedaría en la conexión del pool.
 *  Lo que la deja sin riesgo es su forma: igualdad por `projectId` (con índice),
 *  sin regex (la lección de la consulta que corrió 17 h) y con este LIMIT. */
const MAX_FILAS_PARA_BUSCAR = 5_000;

export async function filasParaBuscar(projectId: string): Promise<ChatRowForSearch[]> {
  const t = schema.projectChatMessages;
  const rows = await db
    .select({
      id: t.id,
      conversation: t.conversation,
      userText: t.userText,
      assistantReasoning: t.assistantReasoning,
      actions: t.actions,
      createdAt: t.createdAt,
      status: t.status,
      tipo: t.tipo,
      autorNombre: schema.users.name,
      autorCorreo: schema.users.email,
    })
    .from(t)
    // EL CHAT DEL EQUIPO: sus mensajes también se buscan —es como Len lee
    // entero lo que el sobre recortó—, con quién los escribió.
    .leftJoin(schema.users, eq(schema.users.id, t.autorId))
    // Never the person's own assistant's conversation: it is theirs, and members talk to Len too.
    .where(and(eq(t.projectId, projectId), noEsDelAsistente(t.conversation)))
    .orderBy(desc(t.createdAt))
    .limit(MAX_FILAS_PARA_BUSCAR);
  // Las más recientes si hubiera de más; el módulo las ordena por fecha.
  return rows.map(({ tipo, autorNombre, autorCorreo, ...r }) => ({
    ...r,
    actions: r.actions ?? null,
    ...(tipo === "persona" ? { equipo: { autor: autorNombre?.trim() || autorCorreo || "someone" } } : {}),
  }));
}

/** La transcripción de UNA fila del proyecto, para `session_event_read`. */
export async function transcripcionDeLaFila(projectId: string, id: string): Promise<TranscripcionGuardada | null> {
  const t = schema.projectChatMessages;
  const rows = await db
    .select({ transcript: t.transcript })
    .from(t)
    .where(and(eq(t.projectId, projectId), eq(t.id, id), noEsDelAsistente(t.conversation)))
    .limit(1);
  return rows[0]?.transcript ?? null;
}

/** A row of one of Len's chats — never an agent's (spec local 2026-11-28-varios-chats-como-claude-code: the chat says
 *  whose it is, `agentChats.assistantId`). */
function noEsDelAsistente(conversation: typeof schema.projectChatMessages.conversation) {
  return sql`exists (select 1 from "agentChats" a where a."id" = ${conversation} and a."assistantId" is null)`;
}

/**
 * Whether the chats a project's members read (Len's current and archived ones, never an assistant's) carry a connector's
 * results — what Len read from the owner's calendar or email before the project was shared (spec local
 * 2026-11-24-servidor-de-google-calendar, §5.6). The invite dialog says so, as Claude Code says plainly when something is
 * «visible to everyone with access … not private».
 */
export async function chatCarriesConnectorResults(projectId: string): Promise<boolean> {
  const t = schema.projectChatMessages;
  const carries = sql.raw(`(${connectorCallsIn(`"transcript"`)} or ${connectorCallsIn(`"actions"`)})`);
  const rows = await db.select({ id: t.id }).from(t).where(and(eq(t.projectId, projectId), noEsDelAsistente(t.conversation), carries)).limit(1);
  return rows.length > 0;
}

/** Las fotos de un turno del cliente, como se guardan (`photosForRow`). Con
 *  dos o más vienen en `attachedImages`: escribir sólo `attachedImage` pisaría
 *  la lista que la ruta de Len guardó al abrir la fila. */
function fotosDelTurno(turn: Pick<StoredChatTurn, "attachedImage" | "attachedImages">): ChatPhoto | ChatPhoto[] | null {
  return photosForRow(turn.attachedImages ?? (turn.attachedImage ? [turn.attachedImage] : []));
}

/** Append one settled turn. The turn id is the PK, so a retried append is an
 *  idempotent no-op. Then drops the conversations older than CHAT_RETENTION_DAYS (A11). */
export async function appendChatMessage(
  projectId: string,
  conversationId: string,
  turn: StoredChatTurn,
): Promise<void> {
  await db
    .insert(schema.projectChatMessages)
    .values({
      id: turn.id,
      projectId,
      // Only on insert: a row the turn already opened keeps its chat.
      conversation: conversationId,
      userText: turn.userText.slice(0, ROW_USER_TEXT_MAX),
      attachedImage: fotosDelTurno(turn),
      assistantReasoning: turn.assistantReasoning.slice(0, 20_000),
      page: turn.page ?? null,
      actions: turn.actions ?? null,
      noDocChange: turn.noDocChange ?? null,
      status: turn.status === "reverted" ? "reverted" : "applied",
    })
    // ANTES ERA `onConflictDoNothing`, y con el registro del servidor eso se
    // convertía en una CARRERA: los dos escriben al cerrar el stream, y si
    // ganaba el servidor se perdían el texto y las tarjetas del cliente (que
    // los tiene más completos); si ganaba el cliente se perdía el diario.
    // Cada uno actualiza SUS columnas y el orden deja de importar.
    //
    // `status` NO está en el set a propósito: lo pone el insert y lo mueve
    // `updateChatMessageStatus` (Deshacer). Reescribirlo aquí resucitaría un
    // turno ya revertido si alguna vez hubiera un reintento de append.
    // `toolResults` tampoco: es del servidor.
    .onConflictDoUpdate({
      target: schema.projectChatMessages.id,
      set: {
        userText: turn.userText.slice(0, ROW_USER_TEXT_MAX),
        attachedImage: fotosDelTurno(turn),
        assistantReasoning: turn.assistantReasoning.slice(0, 20_000),
        page: turn.page ?? null,
        actions: turn.actions ?? null,
        noDocChange: turn.noDocChange ?? null,
      },
    });
  await chatWasActive(conversationId);
  await pruneOldConversations(projectId);
}

/** The chat had a row just now: what the list orders by and the retention counts from. */
async function chatWasActive(conversationId: string): Promise<void> {
  await db.update(schema.agentChats).set({ lastActiveAt: new Date() }).where(eq(schema.agentChats.id, conversationId));
}

/**
 * EL SERVIDOR REGISTRA EL TURNO. Lo llama `app/api/agent/route.ts` desde su
 * `finally`, o sea SIEMPRE — también cuando el turno revienta, que es
 * justamente el que hoy se perdía entero.
 *
 * 🔴 POR QUÉ NO ES `appendChatMessage`. Ése lo llama el NAVEGADOR al terminar
 * de leer el stream: si el socket muere fuera de banda, no llega nunca y el
 * turno desaparece aunque sus cambios ya vivan en la base. La vara es
 * Claude Code, que escribe cada entrada de su transcripción desde el proceso
 * que corre el bucle, entrada a entrada — nunca desde la vista.
 *
 * CONVIVEN A PROPÓSITO, y sin pisarse:
 *  · Fila nueva (el cliente no llegó) → se inserta lo que el servidor tiene.
 *  · Fila ya puesta por el cliente → se actualiza SÓLO `toolResults`. Las
 *    tarjetas y el texto los sigue escribiendo el cliente, que los tiene más
 *    completos; el diario no lo tiene nadie más. Sin esto habría una carrera
 *    —los dos escriben al cerrar el stream— y el ganador decidiría si el
 *    motivo del fallo se guarda o se pierde.
 */
export async function registrarTurnoDelServidor(
  projectId: string,
  turn: Omit<StoredChatTurn, "status"> & {
    /** `cortado` sólo lo escribe el servidor: ver `corteDelTurno`. */
    status: StoredChatTurn["status"] | "cortado";
    toolResults?: { tool: string; ok?: boolean; respuesta: Record<string, unknown> }[] | null;
    /** H4: lo que vio el modelo. Como el diario, SÓLO lo escribe el servidor. */
    transcript?: TranscripcionGuardada | null;
    /** A11: la marca del resumen de este turno (ver `CompactionMark`). Sólo el servidor. */
    compaction?: CompactionMark | null;
    /** Lo que cobró el turno (centicréditos) y lo que tardó. Sólo el servidor
     *  lo sabe; el cierre del turno lo enseña (plans/new-chat/). */
    centicredits?: number | null;
    durationMs?: number | null;
  },
  /** El chat de la fila si hay que crearla aquí (no se abrió): un id de `agentChats`. */
  charla: string,
): Promise<void> {
  const toolResults = turn.toolResults ?? null;
  const endReason = turn.endReason ?? null;
  const transcript = turn.transcript ?? null;
  const compaction = turn.compaction ?? null;
  const centicredits = enteroONulo(turn.centicredits);
  const durationMs = enteroONulo(turn.durationMs);
  // LEN 2.1 · LA FILA EN CURSO SE CIERRA ENTERA. La abrió este mismo servidor
  // al empezar (`abrirFilaDelTurno`), así que aquí no hay carrera con el
  // cliente: la ruta cierra la fila ANTES de mandar el `done`, y el cliente
  // escribe su versión (con el aviso en su idioma) después. Sólo si sigue en
  // curso: un turno ya cerrado —o una fila que no se llegó a abrir— cae al
  // camino de siempre, de abajo.
  const cerradas = await db
    .update(schema.projectChatMessages)
    .set({
      userText: turn.userText.slice(0, ROW_USER_TEXT_MAX),
      assistantReasoning: turn.assistantReasoning.slice(0, 20_000),
      actions: turn.actions ?? null,
      noDocChange: turn.noDocChange ?? null,
      status: turn.status,
      toolResults,
      transcript,
      compaction,
      centicredits,
      durationMs,
      endReason,
    })
    .where(
      and(
        eq(schema.projectChatMessages.id, turn.id),
        eq(schema.projectChatMessages.projectId, projectId),
        eq(schema.projectChatMessages.status, ESTADO_EN_CURSO),
      ),
    )
    .returning({ id: schema.projectChatMessages.id });
  if (cerradas.length > 0) return;
  await db
    .insert(schema.projectChatMessages)
    .values({
      id: turn.id,
      projectId,
      conversation: charla,
      userText: turn.userText.slice(0, ROW_USER_TEXT_MAX),
      attachedImage: fotosDelTurno(turn),
      assistantReasoning: turn.assistantReasoning.slice(0, 20_000),
      page: turn.page ?? null,
      actions: turn.actions ?? null,
      noDocChange: turn.noDocChange ?? null,
      status: turn.status,
      toolResults,
      transcript,
      compaction,
      centicredits,
      durationMs,
      endReason,
    })
    .onConflictDoUpdate({
      target: schema.projectChatMessages.id,
      set: { toolResults, transcript, compaction, centicredits, durationMs, endReason },
    });
  await chatWasActive(charla);
  await pruneOldConversations(projectId);
}

/**
 * LEN 2.1 · LA FILA DEL TURNO SE ABRE AL EMPEZAR, en curso.
 *
 * Hasta aquí la fila se escribía al final (en el `finally` de la ruta y cuando
 * el navegador terminaba de leer). Desde que el turno no muere con el cliente,
 * quien vuelve a mirarlo —otra pestaña, el móvil, la misma tras perder la red—
 * necesita encontrarlo MIENTRAS trabaja. `avanceDelTurno` la va llenando y
 * `registrarTurnoDelServidor` la cierra.
 *
 * Idempotente por la clave: un reintento con el mismo id no hace nada.
 */
export async function abrirFilaDelTurno(
  projectId: string,
  turn: {
    readonly id: string;
    readonly userText: string;
    readonly page: string | null;
    /** Lo que se guarda tal cual: `photosForRow` (una foto, un objeto). */
    readonly attachedImage?: ChatPhoto | ChatPhoto[] | null;
    /** Los PDF del mensaje (26/10). */
    readonly attachedFiles?: readonly AttachedFile[] | null;
    /** Quién lo pidió, si no fue el dueño (compartir el proyecto). */
    readonly autorId?: string | null;
    /** Pedido con `@Len` desde un hilo del código: de dónde (el chat lo enseña). */
    readonly origen?: TurnOrigin | null;
  },
  /** El chat de la fila: un id de `agentChats` (de Len o de un agente). */
  charla: string,
): Promise<void> {
  await db
    .insert(schema.projectChatMessages)
    .values({
      id: turn.id,
      projectId,
      conversation: charla,
      userText: turn.userText.slice(0, ROW_USER_TEXT_MAX),
      attachedImage: turn.attachedImage ?? null,
      attachedFiles: turn.attachedFiles?.length ? [...turn.attachedFiles] : null,
      autorId: turn.autorId ?? null,
      origen: turn.origen ?? null,
      assistantReasoning: "",
      page: turn.page ?? null,
      status: ESTADO_EN_CURSO,
    })
    .onConflictDoNothing({ target: schema.projectChatMessages.id });
  await chatWasActive(charla);
  await pruneOldConversations(projectId);
}

/** Lo que el turno lleva: su texto, sus tarjetas y —LEN 3.1— lo que lleva visto
 *  el modelo (`partial`), que se queda si el proceso muere antes del cierre. Sólo
 *  si la fila SIGUE en curso — un avance que llegue tarde no puede reabrir un
 *  turno cerrado. */
export async function avanceDelTurno(
  projectId: string,
  id: string,
  avance: {
    readonly userText: string;
    readonly assistantReasoning: string;
    readonly actions: StoredChatTurn["actions"];
    readonly transcript?: TranscripcionGuardada;
  },
): Promise<void> {
  await db
    .update(schema.projectChatMessages)
    .set({
      userText: avance.userText.slice(0, ROW_USER_TEXT_MAX),
      assistantReasoning: avance.assistantReasoning.slice(0, 20_000),
      actions: avance.actions ?? null,
      ...(avance.transcript ? { transcript: avance.transcript } : {}),
    })
    .where(
      and(
        eq(schema.projectChatMessages.id, id),
        eq(schema.projectChatMessages.projectId, projectId),
        eq(schema.projectChatMessages.status, ESTADO_EN_CURSO),
      ),
    );
}

/** Un turno que no produjo nada (ni texto, ni tarjetas, ni cambios) no merece
 *  fila —la regla de siempre, `hayAlgo`—; la que se abrió al empezar se quita. */
export async function quitarFilaDelTurno(projectId: string, id: string): Promise<void> {
  await db
    .delete(schema.projectChatMessages)
    .where(
      and(
        eq(schema.projectChatMessages.id, id),
        eq(schema.projectChatMessages.projectId, projectId),
        eq(schema.projectChatMessages.status, ESTADO_EN_CURSO),
      ),
    );
}

/**
 * UN TURNO DE ESTE USUARIO, por el id de su fila, sin la transcripción. Para
 * el reenganche (`GET /api/agent/turno/<fila>`), que lo pide cada pocos
 * segundos: una consulta, sin cargar el proyecto entero. La fila de otro no
 * existe (se cruza con `projects.userId`).
 */
export async function leerTurnoDelUsuario(
  id: string,
  userId: string,
): Promise<StoredChatTurn | null> {
  const rows = await db
    // Pieza 8: y SU encargo (una fila: una sola transcripción que descomprimir),
    // para que el chat que sigue las rondas sondeando vea cómo va.
    .select({ ...columnasDelPanel(), goal: sql<unknown>`${schema.projectChatMessages.transcript}->'goal'` })
    .from(schema.projectChatMessages)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectChatMessages.projectId))
    .where(
      and(
        eq(schema.projectChatMessages.id, id),
        // El dueño, o un miembro del proyecto (compartir el proyecto, lib/projects/acceso.ts) — nunca en la charla del
        // asistente propio del dueño (`assistant:<id>`, spec local 2026-11-06-asistente-propio, §6.12): ésa es sólo
        // de su persona, que siempre es la dueña de su casa.
        or(
          eq(schema.projects.userId, userId),
          and(
            inArray(
              schema.projects.id,
              db.select({ id: schema.projectMembers.projectId }).from(schema.projectMembers).where(eq(schema.projectMembers.userId, userId)),
            ),
            noEsDelAsistente(schema.projectChatMessages.conversation),
          ),
        ),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const { goal: crudo, ...fila } = row;
  // Once it closes, the chat keeps this copy of the turn: it says who asked and whether it can be undone, as the loaded
  // conversation does. Not while it runs: this is polled every few seconds.
  const baseTurns = fila.status === ESTADO_EN_CURSO ? [storedTurnFromRow(fila)] : await conDeshacibles(fila.projectId, await conAutores(fila.projectId, [fila]));
  const [turn] = await withPeerMessages(fila.projectId, baseTurns);
  if (!turn) return null;
  const goal = parseGoalSnapshot(crudo);
  return goal ? { ...turn, goal: conActivacion(fila.projectId, goal) } : turn;
}

/** A11 · la marca del resumen, en la fila del turno EN CURSO en cuanto el bucle
 *  resume: Claude Code anota el `compact_boundary` en la transcripción en ese
 *  momento, no al final, así que un turno que revienta (o un reinicio) no la
 *  pierde. Una fila ya cerrada no se toca: la escribe su cierre. */
export async function guardarMarcaDelTurno(projectId: string, id: string, compaction: CompactionMark): Promise<void> {
  const t = schema.projectChatMessages;
  await db
    .update(t)
    .set({ compaction })
    .where(and(eq(t.id, id), eq(t.projectId, projectId), eq(t.status, ESTADO_EN_CURSO)));
}

/** A finished turn of the conversation whose transcript has messages of its own: the rows
 *  `lastModelCallEndedAt` counts. Not the «published» note, nor a turn that died saving only its state. */
function modelTurn(projectId: string, charla: string) {
  const t = schema.projectChatMessages;
  return and(turnoDeLaHistoria(projectId, charla), sql`jsonb_typeof(${t.transcript}->'mensajes') = 'array'`, sql`jsonb_array_length(${t.transcript}->'mensajes') > 0`);
}

/**
 * THE IDLE SUMMARY (spec local 2026-11-13-conversar-todo-el-mes, piece B; lib/agent/idle-summary.ts): the
 * summary written while the conversation sat idle WAITS on its turn's row, inside the transcript
 * (`idleSummary`). It is not a mark yet: the history keeps sending the conversation whole, so nothing the
 * provider has cached changes. A row with no transcript, or one that already has a mark, is left alone.
 */
export async function savePendingIdleSummary(projectId: string, rowId: string, pending: PendingIdleSummary): Promise<void> {
  const t = schema.projectChatMessages;
  await db
    .update(t)
    .set({ transcript: sql`jsonb_set(${t.transcript}, '{idleSummary}', ${JSON.stringify(pending)}::jsonb)` })
    .where(and(eq(t.id, rowId), eq(t.projectId, projectId), sql`jsonb_typeof(${t.transcript}) = 'object'`, isNull(t.compaction)));
}

/**
 * A turn came back COLD: if the conversation's last model turn — its last finished turn whose transcript has
 * messages, the row `lastModelCallEndedAt` takes — carries a summary that was waiting, the summary becomes
 * that row's compaction mark and leaves the transcript, and the history starts there from now on. One
 * statement. Only that row: a summary waiting on an older turn is not promoted (it no longer covers what
 * came after), and neither is one from a conversation that was archived. Returns whether it promoted.
 */
export async function promoteIdleSummary(projectId: string, charla: string): Promise<boolean> {
  const t = schema.projectChatMessages;
  const lastModelTurn = db
    .select({ id: t.id })
    .from(t)
    .where(modelTurn(projectId, charla))
    .orderBy(desc(t.createdAt))
    .limit(1);
  const promoted = await db
    .update(t)
    .set({ compaction: sql`${t.transcript}->'idleSummary'->'mark'`, transcript: sql`${t.transcript} - 'idleSummary'` })
    .where(
      and(
        inArray(t.id, lastModelTurn),
        isNull(t.compaction),
        // Only something that is a mark: an unrecognized one would start the history at this row with no summary in it.
        sql`jsonb_typeof(${t.transcript}->'idleSummary'->'mark'->'messages') = 'array'`,
        sql`jsonb_array_length(${t.transcript}->'idleSummary'->'mark'->'messages') > 0`,
      ),
    )
    .returning({ id: t.id });
  return promoted.length > 0;
}

/**
 * Asked when a summary's timer fires, before anything is paid for — Claude Code looks again at that moment
 * (its `prefix_changed` and `newer_request`): is `rowId` still the conversation's last model turn, with no
 * mark of its own? No after «start from scratch» (the row is archived), once the project, the assistant or
 * the row is gone, or when a turn came after it — or is running right now — that this process did not
 * cancel the timer for (Len Watch writes its row in the parent's chat).
 */
export async function isLastModelTurn(projectId: string, charla: string, rowId: string): Promise<boolean> {
  const t = schema.projectChatMessages;
  const [running] = await db
    .select({ id: t.id })
    .from(t)
    .where(and(enCurso(projectId, charla), eq(t.status, ESTADO_EN_CURSO), isNull(t.tipo)))
    .limit(1);
  if (running) return false;
  const [last] = await db
    .select({ id: t.id, marked: sql<boolean>`${t.compaction} is not null` })
    .from(t)
    .where(modelTurn(projectId, charla))
    .orderBy(desc(t.createdAt))
    .limit(1);
  return last?.id === rowId && !last.marked;
}

/**
 * The conversation went on: a summary that was waiting and was not used no longer covers what came after,
 * and nothing would ever promote it. It is dropped, as Claude Code drops the one it holds when a newer
 * request arrives — left there, it would be read from the base with every later turn (16.000 tokens or
 * more) for nothing.
 */
export async function clearPendingIdleSummaries(projectId: string, charla: string): Promise<void> {
  const t = schema.projectChatMessages;
  await db
    .update(t)
    .set({ transcript: sql`${t.transcript} - 'idleSummary'` })
    .where(and(enCurso(projectId, charla), sql`jsonb_typeof(${t.transcript}->'idleSummary') is not null`));
}

/** Cómo queda una fila huérfana (nadie la corre: el proceso murió): cortada y
 *  con su motivo, `interrupted` —no `cancelled`: nadie la paró—, que es lo que
 *  pinta el chat al reengancharse o al recargar (`avisoDelTurno`). */
const ORPHAN_CLOSE = { status: ESTADO_CORTADO, endReason: "interrupted" satisfies AgentErrorCode };

/** Una fila que se quedó en curso sin nadie que la corra (el servidor se
 *  reinició a mitad, y su `finally` no llegó) pasa a cortada. Sólo si sigue en
 *  curso: si el turno la cerró entre medias, manda lo suyo. */
export async function marcarCortadaSiSigueEnCurso(id: string): Promise<void> {
  await db
    .update(schema.projectChatMessages)
    .set(ORPHAN_CLOSE)
    .where(and(eq(schema.projectChatMessages.id, id), eq(schema.projectChatMessages.status, ESTADO_EN_CURSO)));
}

/** AL ARRANCAR, las filas que el proceso anterior dejó en curso (un deploy, un
 *  reinicio) pasan a cortadas de una vez, como las cierra el reenganche —
 *  también las que nadie vuelve a mirar: un `@Len` de un hilo, un correo, la
 *  ronda de un encargo—. Una fila abierta antes de que este proceso arrancara
 *  no la corre nadie de aquí: supone UN proceso de Next, como el reenganche y
 *  `retomarPedidosDelHilo`. El corte se calcula con el reloj de la base (ahora
 *  menos lo que lleva vivo el proceso): `createdAt` es un `timestamp` sin zona
 *  que escribe su `now()`, y una fecha de Node se desfasaría con la zona de la
 *  base. Devuelve cuántas cerró. */
export async function cutOffRowsOpenedBeforeBoot(secondsSinceBoot: number): Promise<number> {
  const t = schema.projectChatMessages;
  const cortadas = await db
    .update(t)
    .set(ORPHAN_CLOSE)
    .where(and(eq(t.status, ESTADO_EN_CURSO), sql`${t.createdAt} < now() - (${secondsSinceBoot}::double precision * interval '1 second')`))
    .returning({ id: t.id });
  return cortadas.length;
}

/** Flip a turn's status — the Undo path (applied → reverted). Scoped by
 *  projectId so a turn id from another project can't be touched. */
export async function updateChatMessageStatus(
  projectId: string,
  turnId: string,
  status: "applied" | "reverted",
): Promise<void> {
  await db
    .update(schema.projectChatMessages)
    .set({ status })
    .where(
      and(
        eq(schema.projectChatMessages.id, turnId),
        eq(schema.projectChatMessages.projectId, projectId),
      ),
    );
}

/** A11 · LA RETENCIÓN de Claude Code (`cleanupPeriodDays`): borra entero cada chat del proyecto —de Len o de un
 *  agente, también uno borrado— cuya última actividad (`agentChats.lastActiveAt`) tiene más de `CHAT_RETENTION_DAYS`
 *  días, con sus filas. Nunca uno con una tarea programada viva: la tarea perdería su chat (spec local
 *  2026-11-28-varios-chats-como-claude-code, «Retención»). */
export async function pruneOldConversations(projectId: string, now: Date = new Date()): Promise<void> {
  const corte = new Date(now.getTime() - CHAT_RETENTION_DAYS * 86_400_000);
  const chats = schema.agentChats;
  const viejos = await db
    .select({ id: chats.id, deletedAt: chats.deletedAt })
    .from(chats)
    .where(and(eq(chats.projectId, projectId), sql`${chats.lastActiveAt} < ${corte}`));
  if (viejos.length === 0) return;
  // Only a chat still in the list keeps itself for its task: a deleted one's task already runs in the fallback chat.
  const vivos = viejos.filter((v) => v.deletedAt === null).map((v) => v.id);
  const conTarea = new Set(
    vivos.length === 0
      ? []
      : (
          await db
            .select({ id: schema.scheduledTasks.conversationId })
            .from(schema.scheduledTasks)
            .where(and(inArray(schema.scheduledTasks.conversationId, vivos), eq(schema.scheduledTasks.status, "active")))
        ).map((r) => r.id),
  );
  const ids = viejos.map((v) => v.id).filter((id) => !conTarea.has(id));
  if (ids.length === 0) return;
  await db.delete(schema.projectChatMessages).where(and(eq(schema.projectChatMessages.projectId, projectId), inArray(schema.projectChatMessages.conversation, ids)));
  await db.delete(chats).where(inArray(chats.id, ids));
}

function enteroONulo(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** Las filas de UN chat del proyecto (un id de `agentChats`, de Len o de un agente). */
function enCurso(projectId: string, charla: string) {
  return and(eq(schema.projectChatMessages.projectId, projectId), eq(schema.projectChatMessages.conversation, charla));
}

/** Is a turn working in this chat right now? While one is, the chat is not deleted (spec local
 *  2026-11-28-varios-chats-como-claude-code, «APIs»). */
export async function chatHasRunningTurn(projectId: string, conversationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.projectChatMessages.id })
    .from(schema.projectChatMessages)
    .where(and(enCurso(projectId, conversationId), eq(schema.projectChatMessages.status, ESTADO_EN_CURSO)))
    .limit(1);
  return rows.length > 0;
}

/** The first thing a person wrote in each chat: the list's title until one is generated (Claude Code's `firstPrompt`). */
export async function firstPromptsOf(projectId: string, conversationIds: readonly string[]): Promise<Map<string, string>> {
  if (conversationIds.length === 0) return new Map();
  const t = schema.projectChatMessages;
  const rows = await db
    .select({
      id: t.conversation,
      first: sql<string | null>`coalesce((array_agg(${t.userText} ORDER BY ${t.createdAt}) FILTER (WHERE ${t.tipo} IS NULL))[1], (array_agg(${t.userText} ORDER BY ${t.createdAt}))[1])`,
    })
    .from(t)
    .where(and(eq(t.projectId, projectId), inArray(t.conversation, [...conversationIds])))
    .groupBy(t.conversation);
  return new Map(rows.flatMap((r) => (r.id && r.first ? [[r.id, r.first] as const] : [])));
}

/** ¿Es este proyecto de este usuario? Las rutas de las charlas y del 👍/👎 lo
 *  preguntan antes de tocar nada (la misma consulta que `ownsProject` de la
 *  ruta del chat). */
export async function isProjectOwner(projectId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)))
    .limit(1);
  return rows.length > 0;
}
