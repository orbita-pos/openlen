import { z } from "zod";
import { ownerReasonFrom } from "@/lib/agent/owner-reason";
import { and, eq } from "drizzle-orm";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { chatForRequest } from "@/lib/agent-chats/access";
import { fallbackChat, findFallbackChat, resolveChat } from "@/lib/agent-chats/store";
import { ASSISTANT_CONVERSATION_PREFIX, isAssistantConversation } from "@/lib/assistants/conversation";
import { assistantById } from "@/lib/assistants/store";
import { db, schema } from "@/lib/db";
import { MAX_PHOTOS_PER_MESSAGE } from "@/lib/projects/chat-photos";
import { todosFrom } from "@/lib/agent/todo-list";
import { deliveredFrom } from "@/lib/agent/skills/present";
import { subagentRefFrom } from "@/lib/agent/subagents/card";
import { recordingFrom, screenshotsFrom } from "@/lib/agent/step-screenshots";
import { sourcesFrom } from "@/lib/agent/web/sources";
import { placesMapFrom } from "@/lib/places/card";
import { widgetFrom } from "@/lib/agent/visuals/widget";
import {
  appendChatMessage,
  CHAT_LIMIT,
  getChatMessages,
  updateChatMessageStatus,
} from "@/lib/projects/chat";
import { exigirAcceso } from "@/lib/projects/acceso";

// ─────────────────────────────────────────────────────────────────────────────
// Chat transcript — append-only log endpoints.
//
// POST appends one settled turn; PATCH flips a turn's status (Undo). Reads go
// through GET /api/projects/[id] (getProject bundles the latest turns); GET here
// pages back through the earlier ones (A11: the chat shows the whole
// conversation and asks for what came before when it reaches the top). The
// append-only model is what makes the same project safe in two browser tabs:
// concurrent POSTs interleave, never clobber.
// ─────────────────────────────────────────────────────────────────────────────

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// F2-T11: agent-mode tool card, final states only. Optional on TurnSchema —
// old clients/rows never send this, so omission must validate identically to
// today (backward compat is the point of this schema).
const ActionSchema = z.object({
  tool: z.string().min(1).max(40),
  // `warning` desde el 2026-09-04 (ver `agent-action-card.tsx`). Sin añadirlo
  // aquí, una tarjeta con ese estado hace 400 a TODO el turno y el turno
  // desaparece al recargar, en silencio — el modo de fallo que el comentario de
  // abajo describe para el `summary` largo.
  status: z.enum(["running", "done", "warning", "error"]),
  // Truncate, don't reject: a model-written summary that runs long must not
  // 400 the whole turn (which vanishes silently on reload). `tool` stays a
  // hard structural reject; the actions count truncates too (see TurnSchema).
  summary: z.string().transform((s) => s.slice(0, 200)),
  /** El porqué de una tarjeta ámbar (lo que midieron los ojos); las rojas de
   *  antes del 03/10 traen aquí lo que leyó el modelo (N41). Se TRUNCA, no se
   *  rechaza, por el mismo motivo que el `summary`: un motivo largo haría 400 a
   *  todo el turno y el turno desaparecería al recargar, en silencio. */
  motivo: z
    .string()
    .transform((s) => s.slice(0, 200))
    .optional(),
  /** N41 · el motivo del DUEÑO de una tarjeta roja (código + datos). Lo que no
   *  tenga la forma se QUITA, no se rechaza: un código desconocido haría 400 a
   *  todo el turno, que desaparecería al recargar. Ver `lib/agent/owner-reason.ts`. */
  ownerReason: z.unknown().transform(ownerReasonFrom).optional(),
  /** Cuántas ediciones aplicó esta llamada. */
  edits: z.number().int().min(0).max(10_000).optional(),
  /** Los valores que aplicó la llamada, para el historial (H08-b). Se TRUNCA,
   *  no se rechaza, como el `summary`. Y tiene que estar AQUÍ: `z.object`
   *  descarta en silencio lo que no nombra, así que sin esta línea el campo
   *  llegaría y se perdería al guardar. */
  valores: z
    .string()
    .transform((s) => s.slice(0, 200))
    .optional(),
  /**
   * LO QUE VIERON LOS OJOS, y CUÁNTAS páginas miraron de las que tocó el turno.
   *
   * 🔴 Tienen que estar AQUÍ por lo mismo que `valores`: el servidor escribe
   * la fila primero y CON ellos (`registrarTurnoDelServidor`), pero el guardado
   * del navegador llega después y reescribe `actions` entero con lo que deja
   * pasar este esquema. Sin estas líneas se veían en vivo y desaparecían al
   * recargar, justo lo que los comentarios de `AgentAction` dan por arreglado.
   *
   * La observación se TRUNCA, no se rechaza, como el `motivo`; el tope es más
   * largo porque junta hasta cuatro frases del modelo con visión, y a 200 se
   * cortaría una observación normal.
   */
  observacion: z
    .string()
    .transform((s) => s.slice(0, 1000))
    .optional(),
  paginasMiradas: z.number().int().min(0).max(1000).optional(),
  paginasTocadas: z.number().int().min(0).max(1000).optional(),
  /** La pregunta de `preguntar`, para la tarjeta del chat nuevo
   *  (plans/new-chat/). Aquí por lo mismo que `valores`: lo que este esquema no
   *  nombra se pierde al guardar. Se TRUNCA al tope de la herramienta (600). */
  pregunta: z
    .string()
    .transform((s) => s.slice(0, 600))
    .optional(),
  /** Pieza 3 de Len 2.5: las preguntas de `ask_user_question` con sus opciones,
   *  y lo que contestó el dueño dentro del turno. Con los topes de
   *  `lib/agent/ask-user-question.ts`, recortando y no rechazando: un campo largo
   *  haría 400 al guardado ENTERO y el turno se perdería al recargar. */
  preguntas: z
    .array(
      z.object({
        id: z.string().transform((s) => s.slice(0, 80)),
        question: z.string().transform((s) => s.slice(0, 600)),
        header: z.string().transform((s) => s.slice(0, 40)).optional(),
        options: z
          .array(
            z.object({
              label: z.string().transform((s) => s.slice(0, 120)),
              description: z.string().transform((s) => s.slice(0, 300)).optional(),
            }),
          )
          .transform((a) => a.slice(0, 10))
          .optional(),
        multiSelect: z.boolean().optional(),
        // Pieza 7: la revisión del plan o el consentimiento (`QuestionIntent`),
        // para que la tarjeta se pinte igual al recargar. Una que no vale se cae
        // sola, sin tirar el guardado.
        intent: z
          .union([
            z.object({ kind: z.literal("plan-review"), plan: z.string().min(1) }),
            z.object({ kind: z.literal("plan-consent") }),
            // Edge Functions: los secretos que pidió `request_secrets`. Sólo
            // nombre, para qué y dónde (zod quita lo demás): nunca un valor.
            z.object({
              kind: z.literal("secrets"),
              secrets: z
                .array(z.object({ name: z.string().min(1).max(256), description: z.string().max(300), url: z.string().max(500).optional() }))
                .min(1)
                .max(5),
            }),
          ])
          .optional()
          .catch(undefined),
      }),
    )
    .transform((a) => a.slice(0, 20))
    .optional(),
  respuesta: z
    .string()
    .transform((s) => s.slice(0, 200))
    .optional(),
  // Alinear con DeepSeek: la pregunta descartada se queda «cancelada» al recargar.
  dismissed: z.literal(true).optional().catch(undefined),
  /** La lista de progreso de `todo_write` (spec local 2026-10-15). Aquí por lo
   *  mismo que `valores`: el guardado del navegador reescribe `actions` con lo
   *  que este esquema deja pasar. Se LIMPIA, no se rechaza (`todosFrom`
   *  recorta y quita lo mal formado): una lista rara haría 400 al turno entero. */
  todos: z
    .unknown()
    .transform((v) => todosFrom(v) ?? undefined)
    .optional(),
  /** El visual de `show_widget` (spec local 2026-10-16-len-inline-visuals) y su
   *  punto del texto. Aquí por lo mismo que `todos`. Un código de más o mal
   *  formado se QUITA (`widgetFrom` da null): recortarlo lo rompería, y
   *  rechazarlo haría 400 al turno entero. */
  widget: z
    .unknown()
    .transform((v) => widgetFrom(v) ?? undefined)
    .optional(),
  textOffset: z.number().int().min(0).max(1_000_000).optional().catch(undefined),
  /** Lo que entregó `present` (spec local 2026-10-26-len-skills): se LIMPIA (`deliveredFrom`), no se
   *  rechaza, por lo mismo que `todos`. */
  delivered: z
    .unknown()
    .transform((v) => deliveredFrom(v) ?? undefined)
    .optional(),
  /** The run a `subagent` call started (spec local 2026-11-01-subagentes-de-len): cleaned, like the others. */
  subagent: z
    .unknown()
    .transform((v) => subagentRefFrom(v) ?? undefined)
    .optional(),
  /** Lo que vio Len: las capturas del paso. Se LIMPIAN (`screenshotsFrom`): sólo pasan las nuestras. */
  screenshots: z
    .unknown()
    .transform((v) => screenshotsFrom(v) ?? undefined)
    .optional(),
  /** `use_page record: true`: the visit's GIF for the owner. Cleaned (`recordingFrom`). */
  recording: z
    .unknown()
    .transform((v) => recordingFrom(v) ?? undefined)
    .optional(),
  /** The pages `web_search` or `web_fetch` looked at: cleaned, like the others. */
  sources: z.unknown().transform(sourcesFrom).optional(),
  /** The places a `places_search` found: cleaned, like the others. */
  placesMap: z
    .unknown()
    .transform((v) => placesMapFrom(v) ?? undefined)
    .optional(),
  /**
   * QUÉ cambió, resuelto por el servidor mientras los `data-op-id` valían.
   *
   * 🔴 VA EN LA ACCIÓN Y NO EN EL TURNO porque `actions` es la única parte del
   * turno que se guarda como JSON: `appendChatMessage` escribe COLUMNAS
   * explícitas, así que un campo nuevo a nivel de turno se pierde sin decir
   * nada. Se pintaba en vivo y desaparecía al recargar — cazado probándolo en
   * el navegador, no por los tipos.
   */
  ops: z
    .array(
      z.object({
        tipo: z.enum(["replace", "insert_before", "insert_after", "delete", "attrs", "text"]),
        donde: z.enum(["documento", "estilos", "cabecera", "comportamiento"]),
        // Recortar, no rechazar: una etiqueta larga no puede tirar el turno.
        etiqueta: z.string().transform((v) => v.slice(0, 120)),
        indice: z.number().int().min(-1).max(10_000),
      }),
    )
    .max(24)
    .optional(),
})
  // El recuento va los dos juntos o ninguno: la tarjeta sólo lo pinta con los
  // dos. Uno suelto se DESCARTA en vez de tirar el turno entero con un 400.
  .transform(({ paginasMiradas, paginasTocadas, ...resto }) =>
    paginasMiradas !== undefined && paginasTocadas !== undefined
      ? { ...resto, paginasMiradas, paginasTocadas }
      : resto,
  );

/** Tarjetas que se guardan por turno. Era 40 «por encima de lo que el bucle
 *  produce (26 llamadas como mucho)», y Len 2.0 quitó ese tope: el 2026-09-28
 *  un turno de producción hizo 93 llamadas, se guardaron 40 y al recargar la
 *  lista acababa en una tarjeta roja de la mitad del turno. El bucle ya no
 *  tiene techo, así que la red no sale de él sino del TAMAÑO de la fila: cada
 *  campo de la tarjeta ya viene recortado, y mil tarjetas normales ocupan lo
 *  que una transcripción (`TOPE_TRANSCRIPCION`). */
const MAX_TARJETAS_GUARDADAS = 1000;

const TurnSchema = z.object({
  id: z.string().min(1).max(100),
  userText: z.string().min(1).max(4000),
  attachedImage: z
    .object({
      url: z.string().max(2000),
      alt: z.string().max(1000).optional(),
    })
    .optional(),
  // Crear es Len: con dos o más fotos, todas (la primera va también arriba).
  attachedImages: z
    .array(
      z.object({
        url: z.string().max(2000),
        alt: z.string().max(1000).optional(),
      }),
    )
    .max(MAX_PHOTOS_PER_MESSAGE)
    .optional(),
  assistantReasoning: z.string().max(20000),
  status: z.enum(["applied", "reverted"]),
  page: z.string().max(200).nullable().optional(),
  // F2-T11: both optional/backward-compatible — see ActionSchema comment.
  // Confirm cards are deliberately never part of this shape (never sent by
  // the panel) — see chat-panel.tsx's persistTurn comment for why.
  //
  // 🔴 SE RECORTA, NO SE RECHAZA. Esto era `.max(12)`, y el bucle deja hacer
  // hasta 26 llamadas por turno: un turno de 14 tarjetas respondía 400 y el
  // navegador no guardaba NADA (comprobado en el navegador el 2026-09-22; en
  // producción, 2 de los 22 turnos con tarjetas de los 14 días anteriores
  // pasaban de 12). Por encima de lo que el bucle puede producir se recorta,
  // como el `summary`; sólo lo que no puede venir de un turno se rechaza.
  // Y sin `.max()`: sin tope de pasos, ningún número de tarjetas es imposible,
  // y el `.max(200)` que quedaba habría repetido el 400 de arriba.
  actions: z
    .array(ActionSchema)
    .transform((a) => a.slice(0, MAX_TARJETAS_GUARDADAS))
    .optional(),
  noDocChange: z.boolean().optional(),
});

const StatusSchema = z.object({
  turnId: z.string().min(1).max(100),
  status: z.enum(["applied", "reverted"]),
});

async function ownsProject(
  projectId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: schema.projects.id })
    .from(schema.projects)
    .where(
      and(
        eq(schema.projects.id, projectId),
        eq(schema.projects.userId, userId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

// GET /api/projects/[id]/chat?before=<turn id>&limit=<n> — the `limit` turns
// before that one (oldest first) and whether there are earlier ones. Reading is «ver».
export const GET = paraLaApp(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  const url = new URL(req.url);
  const before = url.searchParams.get("before") ?? "";
  if (before === "" || before.length > 100) return json({ error: "before must be a turn id" }, 400);
  const pedido = Number(url.searchParams.get("limit") ?? CHAT_LIMIT);
  const limit = Number.isInteger(pedido) ? Math.min(Math.max(pedido, 1), CHAT_LIMIT) : CHAT_LIMIT;
  // WHICH CHAT (spec local 2026-11-28-varios-chats-como-claude-code): `?conversation=<chat id>`, one the caller may use
  // and whose rows live here; an old tab's `assistant:<id>` → that agent's chat a person wrote in last; none → Len's.
  const conversation = url.searchParams.get("conversation");
  let charla: string | null = null;
  if (conversation !== null && isAssistantConversation(conversation)) {
    const asistente = await assistantById(conversation.slice(ASSISTANT_CONVERSATION_PREFIX.length)).catch(() => null);
    if (!asistente || asistente.personId !== userId || asistente.homeProjectId !== id) return json({ error: "not_found" }, 404);
    charla = (await findFallbackChat({ projectId: id, assistantId: asistente.id }))?.id ?? null;
    if (!charla) return json({ turns: [], hasMore: false }, 200);
  } else if (conversation !== null) {
    const chat = await chatForRequest(userId, conversation.slice(0, 100));
    if (!chat || chat.projectId !== id) return json({ error: "not_found" }, 404);
    charla = chat.id;
  }
  const acceso = await exigirAcceso(id, userId, "ver");
  if (acceso instanceof Response) return acceso;
  if (!(await ownsProject(id, acceso.duenoId))) {
    return json({ error: "not_found" }, 404);
  }
  try {
    charla ??= (await findFallbackChat({ projectId: id, assistantId: null }))?.id ?? null;
    if (!charla) return json({ turns: [], hasMore: false }, 200);
    // Una de más: si llega, queda algo antes de esta página.
    const turns = await getChatMessages(id, { conversationId: charla, before, limit: limit + 1 });
    return json({ turns: turns.slice(-limit), hasMore: turns.length > limit }, 200);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[projects/chat] page failed", err);
    return json({ error: "db_error" }, 500);
  }
});

// POST /api/projects/[id]/chat — append one settled turn to the transcript.
export const POST = paraLaApp(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  const acceso = await exigirAcceso(id, userId, "editar");
  if (acceso instanceof Response) return acceso;
  const duenoId = acceso.duenoId;
  if (!(await ownsProject(id, duenoId))) {
    return json({ error: "not_found" }, 404);
  }
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = TurnSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "invalid" }, 400);
  }
  // The chat it goes in (spec local 2026-11-28-varios-chats-como-claude-code): the one the panel has open, Len's of this
  // project; an old tab that names none → the chat a person wrote in last.
  const pedido = typeof raw?.conversationId === "string" && raw.conversationId ? raw.conversationId.slice(0, 100) : undefined;
  const chat = pedido
    ? await resolveChat({ projectId: id, assistantId: null }, pedido, userId)
    : await fallbackChat({ projectId: id, assistantId: null }, userId);
  if (!chat) return json({ error: "not_found" }, 404);
  try {
    await appendChatMessage(id, chat.id, parsed.data);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[projects/chat] append failed", err);
    return json({ error: "db_error" }, 500);
  }
  return json({ ok: true }, 200);
});

// PATCH /api/projects/[id]/chat — flip a turn's status (Undo → reverted).
export const PATCH = paraLaApp(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  const acceso = await exigirAcceso(id, userId, "editar");
  if (acceso instanceof Response) return acceso;
  const duenoId = acceso.duenoId;
  if (!(await ownsProject(id, duenoId))) {
    return json({ error: "not_found" }, 404);
  }
  const parsed = StatusSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "invalid" }, 400);
  }
  try {
    await updateChatMessageStatus(id, parsed.data.turnId, parsed.data.status);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[projects/chat] status update failed", err);
    return json({ error: "db_error" }, 500);
  }
  return json({ ok: true }, 200);
});

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export const OPTIONS = respuestaPrevia;
