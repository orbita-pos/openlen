/**
 * `@Len` DESDE UN HILO DEL CÓDIGO, COMO CLAUDE TAG: el turno arranca EN EL
 * SERVIDOR en cuanto se publica el mensaje —no depende de que el chat esté
 * abierto, ni de que quien lo pidió siga en la página— y Len contesta en el
 * hilo al cerrar (lo escribe la ruta de Len: `respuestaDeLen`).
 *
 * Es el mismo camino que la ronda siguiente de un encargo (pieza 8): se llama
 * al turno sin la puerta HTTP. La ruta de Len (`app/api/agent/route.ts`) se
 * registra aquí al cargarse —una ruta de Next no puede exportar otra cosa que
 * sus métodos— y, si aún no se cargó, se importa.
 *
 * Un turno a la vez por proyecto: si Len ya trabaja en él, el pedido espera en
 * la cola del proyecto. La cola vive en memoria, pero el pedido NO: queda
 * apuntado en su mensaje del hilo (`apuntarPedidoALen`), y al arrancar el
 * servidor `retomarPedidosDelHilo` lo retoma —el que no llegó a empezar se
 * vuelve a lanzar con su misma fila; el que se cortó a medias, Len lo dice en
 * el hilo (pudo dejar cambios hechos: no se repite a ciegas)—. Se llama desde
 * `instrumentation.ts` y, por si acaso, la primera vez que alguien lee los
 * hilos. Supone UN proceso de Next (como la cola y `hayTurnoVivoEnElProyecto`).
 *
 * Si el turno no llega a contestar (sin créditos, el tope de los miembros, un
 * fallo), Len lo dice en el hilo con el motivo, para que nunca se quede en
 * «trabajando».
 */
import type { TurnTeam } from "@/lib/agent/local-team/enabled";
import "server-only";

import { hayTurnoVivoEnElProyecto, hayTurnoVivoEnElChat } from "@/lib/agent/direcciones";
import { chatForServerTurn, type ServerTurnChat } from "@/lib/agent-chats/server-turn";
import type { AssistantRequestOrigin, ChatPeerOrigin, EventTaskOrigin, LenMessageOrigin, LenWatchOrigin, ScheduledOrigin, StoredChatTurn, SubagentOrigin, ToolCreationOrigin } from "@/lib/projects/types";

/** The cards a turn left (`registro.tarjetas`): what a scheduled task's email reads its files and waits from. */
export type Tarjetas = NonNullable<StoredChatTurn["actions"]>;

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://openlen.com";
}
import { fraseDeFalloDelHilo, fraseDeInterrupcionDelHilo, idiomaDelCorreo } from "@/lib/projects/correos-del-proyecto";
import { contextoParaLen, hiloTieneRespuestaDe, listarHilos, pedidosALenSinContestar, respuestaDeLen } from "@/lib/projects/hilos";

export interface OrigenDelHilo {
  readonly hiloId: string;
  readonly ruta: string;
  readonly linea: number;
}

/** Lo que el turno necesita de un hilo: dónde, y lo dicho antes (sólo para el modelo). */
export interface PedidoDelHilo extends OrigenDelHilo {
  /** El contexto que va al MODELO, no a lo que se ve en el chat. */
  readonly contexto: string;
}

/** Un pedido que llegó POR CORREO (lib/len-email): Len contesta por correo al cerrar. */
export interface EmailRequest {
  /** Lo que lee el MODELO delante del pedido; la fila guarda sólo lo escrito. */
  readonly context: string;
  /** Lo que Len dijo al cerrar el turno, y las tarjetas del turno (lo que presentó va adjunto): se le manda a quien escribió. */
  readonly onReply: (text: string, cards: Tarjetas) => Promise<void>;
}

/** A message the person wrote to their own assistant on Telegram (lib/telegram): it runs as if they had written it in the
 *  assistant's chat, and the answer goes back there. */
export interface TelegramRequest {
  /** What the model reads before the message; the row keeps only what they wrote. */
  readonly context: string;
  readonly onReply: (text: string, cards: Tarjetas) => Promise<void>;
}

/** One turn of the messages waiting on Telegram (lib/telegram/run.ts). */
export interface TelegramTurn {
  readonly filaId: string;
  readonly texto: string;
  readonly context: string;
  /** More of the request's body: the photos and files, the language. */
  readonly body: Readonly<Record<string, unknown>>;
  readonly reply: (text: string, cards: Tarjetas) => Promise<void>;
  readonly fail: (fallo: FalloDelTurno | null) => Promise<void>;
}

/** Where a framed server turn came from: every origin the server starts a turn for. */
type FramedOrigin = ScheduledOrigin | LenWatchOrigin | SubagentOrigin | EventTaskOrigin | ToolCreationOrigin | AssistantRequestOrigin | LenMessageOrigin | ChatPeerOrigin;

/** A SCHEDULED TASK's run (spec local 2026-10-29-tareas-programadas, §7.5): the model reads DeepSeek's
 *  `[SCHEDULE REMINDER]` framing instead of the prompt; the row keeps the prompt with its origin. */
export interface ScheduledRequest {
  readonly framing: string;
  /** A scheduled task's run, a Len Watch turn (spec local 2026-10-30-len-watch) or the subagents' notices
   *  (spec local 2026-11-01-subagentes-de-len): all arrive framed. */
  readonly origin: FramedOrigin;
  /** What Len said at the end and the turn's cards (their `present` files go in the email);
   *  `finalText` is only its last message (`RegistroDelTurno.finalText`). */
  readonly onReply: (text: string, cards: Tarjetas, finalText?: string) => Promise<void>;
  /** Whose chat the row goes to, when the tools act on another project: a Len Watch worktree's turn lives in its
   *  parent's chat (spec local 2026-10-30-len-watch, §5.5). */
  readonly chatProjectId?: string;
  /** A lower ceiling than the plan's, in centicredits (a tool's creation: `OPENLEN_TOOL_CREATION_CAP`). */
  readonly ceilingCentis?: number;
  /** What the history keeps as this turn's message instead of `framing` (a tool's creation: a plain account). */
  readonly sentText?: string;
  /** The agents on the person's computer (lib/agent/local-team) the launching turn had: beside the body, never in it,
   *  so no client can write one. */
  readonly team?: TurnTeam;
}

type Corredor = (
  userId: string,
  body: Record<string, unknown>,
  req: { url: string; signal: AbortSignal },
  opts: { hilo?: PedidoDelHilo; email?: EmailRequest; scheduled?: ScheduledRequest; telegram?: TelegramRequest },
) => Promise<Response>;

let corredor: Corredor | null = null;

/** Lo llama la ruta de Len al cargarse. */
export function registrarCorredorDeTurnos(f: Corredor): void {
  corredor = f;
}

const colas = new Map<string, Promise<unknown>>();
const ESPERA_MAX_MS = 30 * 60_000;

/** Waits for Len's live turn in the project to end (up to half an hour); false if it never did. «Traer el arreglo»
 *  waits on it too (lib/len-watch/bring.ts). */
export async function esperarALen(projectId: string): Promise<boolean> {
  const hasta = Date.now() + ESPERA_MAX_MS;
  while (hayTurnoVivoEnElProyecto(projectId)) {
    if (Date.now() > hasta) return false;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return true;
}

/** Waits for the live turn of THIS chat to end (up to half an hour); false if it never did. Chats of one page run at
 *  once (spec local 2026-11-28-varios-chats-como-claude-code, «Dos chats a la vez»): a server-started turn waits only
 *  for its own chat. */
async function esperarAlChat(conversationId: string): Promise<boolean> {
  const hasta = Date.now() + ESPERA_MAX_MS;
  while (hayTurnoVivoEnElChat(conversationId)) {
    if (Date.now() > hasta) return false;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return true;
}

/** The chat a server-started turn runs in, chosen as it is launched (its picker in lib/agent-chats/server-turn.ts). */
async function chatDelTurno(pick: ServerTurnChat, createdBy: string | null): Promise<string> {
  return chatForServerTurn(pick, createdBy);
}

/** Un fallo del turno: su frase y, si la trae, su código (`tope_de_miembros`, `no_credits`…). */
export interface FalloDelTurno {
  readonly motivo: string;
  readonly code?: string;
}

/** Los eventos `error` de un SSE, en orden. */
async function erroresDelStream(res: Response): Promise<FalloDelTurno[]> {
  const errores: FalloDelTurno[] = [];
  if (!res.body) return errores;
  const lector = res.body.getReader();
  const deco = new TextDecoder();
  let resto = "";
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    resto += deco.decode(value, { stream: true });
    const trozos = resto.split("\n\n");
    resto = trozos.pop() ?? "";
    for (const t of trozos) {
      if (!/^event: error$/m.test(t)) continue;
      try {
        const data = JSON.parse(/^data: (.+)$/m.exec(t)?.[1] ?? "{}") as { message?: unknown; code?: unknown };
        if (typeof data.message === "string") errores.push({ motivo: data.message, ...(typeof data.code === "string" ? { code: data.code } : {}) });
      } catch {
        // un evento roto no es un motivo
      }
    }
  }
  return errores;
}

/**
 * Lanza el turno del hilo y vuelve en el acto con su fila (para que el chat lo
 * siga si está abierto). El trabajo —esperar turno, correr, contestar— sigue
 * solo. `fraseDeFallo` arma lo que dice Len cuando el turno no contesta: la
 * pone quien llama, en el idioma de quien escribió (con el código, traduce).
 */
/** Corre el turno y devuelve sus fallos (el HTTP que no fue 200, o los `error` del SSE). */
async function runTurn(
  correr: Corredor,
  p: { userId: string; projectId: string; texto: string; filaId: string; origen: string; body?: Record<string, unknown> },
  opts: { hilo?: PedidoDelHilo; email?: EmailRequest; scheduled?: ScheduledRequest; telegram?: TelegramRequest },
): Promise<FalloDelTurno[]> {
  try {
    const res = await correr(
      p.userId,
      { projectId: p.projectId, prompt: p.texto, turnId: p.filaId, answersQuestions: false, ...p.body },
      { url: p.origen, signal: new AbortController().signal },
      opts,
    );
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
      return [{ motivo: typeof j.error === "string" ? j.error : `HTTP ${res.status}`, ...(typeof j.code === "string" ? { code: j.code } : {}) }];
    }
    return await erroresDelStream(res);
  } catch (err) {
    return [{ motivo: err instanceof Error ? err.message : String(err) }];
  }
}

/** Un turno a la vez por CHAT (spec local 2026-11-28-varios-chats-como-claude-code): `work` corre cuando acabó lo
 *  anterior de la cola de ese chat; los chats de una misma página no se esperan. */
function enqueue(chatId: string, work: () => Promise<void>, label: string): void {
  const projectId = chatId;
  const anterior = colas.get(projectId) ?? Promise.resolve();
  const trabajo = anterior
    .catch(() => undefined)
    .then(work)
    .catch((err) => console.error(`[${label}] el turno falló`, err));
  colas.set(projectId, trabajo);
  void trabajo.finally(() => {
    if (colas.get(projectId) === trabajo) colas.delete(projectId);
  });
}

async function corredorCargado(): Promise<Corredor | null> {
  if (!corredor) await import("@/app/api/agent/route");
  return corredor;
}

/**
 * Lanza el turno del hilo y vuelve en el acto con su fila (para que el chat lo
 * siga si está abierto). El trabajo —esperar turno, correr, contestar— sigue
 * solo. `fraseDeFallo` arma lo que dice Len cuando el turno no contesta: la
 * pone quien llama, en el idioma de quien escribió (con el código, traduce).
 */
export async function lanzarTurnoDelHilo(p: {
  readonly userId: string;
  readonly projectId: string;
  readonly texto: string;
  readonly hilo: PedidoDelHilo;
  readonly origen: string;
  readonly fraseDeFallo: (fallo: FalloDelTurno | null) => string;
  /** La fila del turno, si ya se apuntó con el pedido (`apuntarPedidoALen`). */
  readonly filaId?: string;
  /** El título del chat nuevo donde corre (spec local 2026-11-28-varios-chats-como-claude-code): el hilo. */
  readonly tituloDelChat?: string;
}): Promise<{ readonly filaId: string }> {
  const correr = await corredorCargado();
  const filaId = p.filaId ?? crypto.randomUUID();
  // A code thread's @Len opens a NEW chat with the thread's title; the answer still goes to the thread.
  const chat = await chatDelTurno({ kind: "new", owner: { projectId: p.projectId, assistantId: null }, title: p.tituloDelChat ?? `${p.hilo.ruta}:${p.hilo.linea}` }, p.userId);
  enqueue(
    chat,
    async () => {
      if (!correr) throw new Error("la ruta de Len no se registró");
      if (!(await esperarAlChat(chat))) {
        await respuestaDeLen({ projectId: p.projectId, hiloId: p.hilo.hiloId, texto: p.fraseDeFallo(null), filaId });
        return;
      }
      const errores = await runTurn(correr, { ...p, filaId, body: { conversationId: chat } }, { hilo: p.hilo });
      // Si Len no contestó en el hilo, lo dice con el motivo: nunca se queda «trabajando».
      if (!(await hiloTieneRespuestaDe(p.hilo.hiloId, filaId))) {
        await respuestaDeLen({ projectId: p.projectId, hiloId: p.hilo.hiloId, texto: p.fraseDeFallo(errores.at(-1) ?? null), filaId });
      }
    },
    "hilos",
  );
  return { filaId };
}

/**
 * LEN POR CORREO (lib/len-email): el mismo camino que un `@Len` de un hilo,
 * pero Len contesta POR CORREO. `reply` manda lo que Len dijo al cerrar; si el
 * turno no llegó a contestar, se manda `fraseDeFallo` con el motivo, para que
 * quien escribió nunca se quede sin respuesta. La cola vive en memoria, pero el
 * pedido no: lo apunta quien llama (`lenEmailRequests`, con su `filaId`) y
 * `resumeEmailRequests` (lib/len-email/run.ts) lo retoma tras un reinicio.
 */
export async function launchEmailTurn(p: {
  readonly userId: string;
  readonly projectId: string;
  readonly texto: string;
  readonly context: string;
  readonly origen: string;
  /** Lo que Len dijo, con las tarjetas del turno (lo que presentó va adjunto); sin ellas, la frase de fallo. */
  readonly reply: (text: string, cards?: Tarjetas) => Promise<void>;
  readonly fraseDeFallo: (fallo: FalloDelTurno | null) => string;
  /** La fila del turno: el id del correo apuntado. */
  readonly filaId?: string;
}): Promise<{ readonly filaId: string }> {
  const correr = await corredorCargado();
  const filaId = p.filaId ?? crypto.randomUUID();
  // An email to Len lands in the chat a person wrote in last (spec local 2026-11-28-varios-chats-como-claude-code).
  const chat = await chatDelTurno({ kind: "fallback", owner: { projectId: p.projectId, assistantId: null } }, p.userId);
  enqueue(
    chat,
    async () => {
      if (!correr) throw new Error("la ruta de Len no se registró");
      if (!(await esperarAlChat(chat))) {
        await p.reply(p.fraseDeFallo(null));
        return;
      }
      let replied = false;
      const email: EmailRequest = {
        context: p.context,
        onReply: async (text, cards) => {
          replied = true;
          await p.reply(text, cards);
        },
      };
      const errores = await runTurn(correr, { ...p, filaId, body: { conversationId: chat } }, { email });
      if (!replied) await p.reply(p.fraseDeFallo(errores.at(-1) ?? null));
    },
    "len-email",
  );
  return { filaId };
}

/**
 * WHAT THE PERSON WROTE TO THEIR ASSISTANT ON TELEGRAM (lib/telegram/run.ts): turns of the assistant in the chat they
 * wrote in last, one after another while `next` brings messages. `next` takes them when the turn starts, so what they
 * write while one runs is answered together by the following one. Returns at once; the messages are written down.
 */
export async function launchTelegramTurns(p: { readonly userId: string; readonly projectId: string; readonly assistantId: string; readonly next: () => Promise<TelegramTurn | null> }): Promise<void> {
  const correr = await corredorCargado();
  if (!correr) throw new Error("la ruta de Len no se registró");
  const one = async (chat: string): Promise<boolean> => {
    const free = await esperarAlChat(chat);
    const turn = await p.next();
    if (!turn) return false;
    if (!free) {
      await turn.fail(null);
      return true;
    }
    let replied = false;
    const telegram: TelegramRequest = {
      context: turn.context,
      onReply: async (text, cards) => {
        replied = true;
        await turn.reply(text, cards);
      },
    };
    const errores = await runTurn(
      correr,
      { userId: p.userId, projectId: p.projectId, texto: turn.texto, filaId: turn.filaId, origen: `${siteUrl()}/api/agent`, body: { ...turn.body, assistantId: p.assistantId, conversationId: chat } },
      { telegram },
    );
    if (!replied) await turn.fail(errores.at(-1) ?? null);
    return true;
  };
  // Its own queue around the chat's: the person may open another chat meanwhile, and two turns must not take the same messages.
  enqueue(
    `telegram:${p.assistantId}`,
    async () => {
      for (let more = true; more; ) {
        more = false;
        const chat = await chatDelTurno({ kind: "fallback", owner: { projectId: p.projectId, assistantId: p.assistantId } }, p.userId);
        await new Promise<void>((done) =>
          enqueue(
            chat,
            async () => {
              try {
                more = await one(chat);
              } finally {
                done();
              }
            },
            "telegram",
          ),
        );
      }
    },
    "telegram",
  );
}

/**
 * A SCHEDULED TASK (spec local 2026-10-29-tareas-programadas, §7.5): the same road as an email to
 * Len, started by the scheduler (lib/scheduled-tasks/scheduler.ts) instead of a person. It runs as
 * whoever created the task, in the task's zone and language, and waits its turn in the project's
 * queue. `reply` gets what Len said and the turn's cards; with no reply (no credits, the members'
 * cap, a failure, Len busy for too long) `fail` gets the reason — never silence. Returns at once.
 */
export function launchScheduledTurn(p: FramedTurn<ScheduledOrigin>): void {
  launchFramedTurn(p, "scheduled-task");
}

/**
 * A LEN WATCH TURN (spec local 2026-10-30-len-watch, §5.4): the published site stopped loading and the
 * owner let Len fix it on its own (or pressed «Fix with Len»). The same road as a scheduled task:
 * it runs as the owner, waits its turn in the project's queue, and says why when it can't reply.
 */
export function launchLenWatchTurn(p: FramedTurn<LenWatchOrigin>): void {
  launchFramedTurn(p, "len-watch");
}

/**
 * «HAZLO» ON AN EVENT TASK'S CARD (spec local 2026-11-03-len-que-avisa, §7.7): the proposed action, approved by the
 * press, runs in the project chat — where the task was created, with its code and its history (DeepSeek) — as
 * whoever pressed, waiting its turn in the project's queue like a scheduled task.
 */
export function launchEventTaskTurn(p: FramedTurn<EventTaskOrigin>): void {
  launchFramedTurn(p, "event-task");
}

/**
 * «LUCÍA, DILE A LEN…» (spec local 2026-11-06-asistente-propio, §4.2): the person's own assistant passes on what its
 * owner asked to be built (`ask_len`, lib/assistants/ask-len.ts). The owner's words, so it runs at once like «Hazlo»:
 * as the owner, in the project's chat, waiting its turn in the project's queue.
 *
 * It is also how an agent's MESSAGE wakes Len (spec local 2026-11-21-len-y-el-agente-conversan, §2): `resolveAtStart`
 * claims what is waiting when the turn starts, and `quietWhenNoReply` keeps a turn that read it and wrote nothing from
 * being reported as one that didn't run.
 */
export function launchAssistantRequestTurn(p: FramedTurn<AssistantRequestOrigin>, o: { readonly quietWhenNoReply?: boolean } = {}): void {
  launchFramedTurn(p, "assistant-request", o);
}

/**
 * LEN'S MESSAGE TO AN AGENT (spec local 2026-11-21-len-y-el-agente-conversan, §2): the agent's turn it woke, as the
 * agent — `extraBody: { assistantId }` is how the route knows, as for its scheduled tasks — in its own conversation, in
 * the queue of its home. `resolveAtStart` claims the messages waiting for the agent when the turn starts, and a turn
 * that read them and left no reply is not a failure: the agent answers Len with its tool and keeps its final text empty.
 */
export function launchLenMessageTurn(p: FramedTurn<LenMessageOrigin>): void {
  launchFramedTurn(p, "len-message", { quietWhenNoReply: true });
}

/**
 * «CREAR» ON A TOOL CARD (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the host turn in the person's tool
 * project. It calls no model: the route launches the `creator` child with DeepSeek's `delivery: "caller"` and closes,
 * charging nothing; the child spends within `ceilingCentis`. With no reply (no credits, subagents off, the queue)
 * `fail` gets the reason, and the card says it.
 */
export function launchToolCreationHost(p: {
  readonly userId: string;
  readonly projectId: string;
  readonly texto: string;
  readonly framing: string;
  readonly sentText: string;
  readonly origin: ToolCreationOrigin;
  readonly timeZone: string;
  readonly locale: string;
  readonly filaId: string;
  readonly ceilingCentis: number;
  readonly fail: (reason: string | null) => Promise<void>;
}): void {
  launchFramedTurn<ToolCreationOrigin>(
    {
      userId: p.userId,
      projectId: p.projectId,
      texto: p.texto,
      framing: p.framing,
      origin: p.origin,
      timeZone: p.timeZone,
      locale: p.locale,
      filaId: p.filaId,
      ceilingCentis: p.ceilingCentis,
      sentText: p.sentText,
      // A NEW chat in the tool's project (spec local 2026-11-28-varios-chats-como-claude-code).
      chat: { kind: "new", owner: { projectId: p.projectId, assistantId: null }, title: p.texto.slice(0, 80) },
      reply: async () => {},
      fail: (fallo) => p.fail(fallo?.code ?? fallo?.motivo ?? null),
      onStart: async () => {},
    },
    "tool-creation",
  );
}

/**
 * THE TURN THAT WAKES LEN WITH ITS SUBAGENTS' NOTICES (spec local 2026-11-01-subagentes-de-len, §4.6): a child
 * finished while no Len turn was alive in the project. As DeepSeek's notice reaching an idle parent starts one
 * model request, this starts one turn: it waits its turn in the project's queue and, when it starts, takes
 * every notice still waiting — the ones that arrived meanwhile too. If another turn already took them, it does
 * not run. It runs as whoever launched the child; the chat shows it, so there is nothing to send back.
 */
export function launchSubagentNoticeTurn(p: {
  readonly userId: string;
  readonly projectId: string;
  readonly filaId: string;
  readonly timeZone: string;
  readonly locale: string;
  /** The launching turn's effort and mode (its pins): the turn that carries their results runs as it did. */
  readonly effort?: string | null;
  readonly mode?: string;
  readonly team?: TurnTeam;
  readonly takeNotices: () => readonly { readonly id: string; readonly text: string }[];
  readonly onStart: () => Promise<void>;
  readonly fail: (fallo: FalloDelTurno | null) => Promise<void>;
  /** The chat of the turn that launched the children (spec local 2026-11-28-varios-chats-como-claude-code); none →
   *  the fallback chat (a notice left from before a restart). */
  readonly chat?: ServerTurnChat;
}): void {
  launchFramedTurn<SubagentOrigin>(
    {
      userId: p.userId,
      projectId: p.projectId,
      texto: "",
      framing: "",
      origin: { kind: "subagents", ids: [] },
      resolveAtStart: () => {
        const notices = p.takeNotices();
        if (notices.length === 0) return null;
        return { framing: notices.map((n) => n.text).join("\n\n"), origin: { kind: "subagents", ids: notices.map((n) => n.id) } };
      },
      timeZone: p.timeZone,
      locale: p.locale,
      filaId: p.filaId,
      extraBody: { ...(p.effort ? { esfuerzo: p.effort } : {}), ...(p.mode !== undefined ? { mode: p.mode } : {}) },
      ...(p.chat ? { chat: p.chat } : {}),
      ...(p.team ? { team: p.team } : {}),
      reply: async () => {},
      fail: (fallo) => p.fail(fallo),
      onStart: p.onStart,
    },
    "subagents",
    { quietWhenNoReply: true },
  );
}

interface FramedTurn<O extends FramedOrigin> {
  readonly userId: string;
  readonly projectId: string;
  /** What the chat row shows as the person's message. */
  readonly texto: string;
  /** What the model reads instead. */
  readonly framing: string;
  readonly origin: O;
  readonly timeZone: string;
  readonly locale: string;
  /** The chat row's id: the run's id. */
  readonly filaId: string;
  readonly reply: (text: string, cards: Tarjetas, finalText?: string) => Promise<void>;
  readonly fail: (fallo: FalloDelTurno | null, cut: boolean) => Promise<void>;
  readonly onStart: () => Promise<void>;
  /** The chat the row goes to when `projectId` is a worktree (`ScheduledRequest.chatProjectId`). */
  readonly chatProjectId?: string;
  /** Read right after `onStart` instead of `framing` and `origin` (the subagents' notices, taken when the
   *  turn starts; the messages between Len and an agent, claimed from the mailbox — a database call, so it may
   *  return a promise); `null`: the turn does not run. */
  readonly resolveAtStart?: () => { framing: string; origin: O } | null | Promise<{ framing: string; origin: O } | null>;
  /** More of the request's body (the subagents' turn: the launching turn's effort and mode). */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** `ScheduledRequest.ceilingCentis`. */
  readonly ceilingCentis?: number;
  /** `ScheduledRequest.sentText`. */
  readonly sentText?: string;
  /** `ScheduledRequest.team`. */
  readonly team?: TurnTeam;
  /** THE CHAT it runs in (spec local 2026-11-28-varios-chats-como-claude-code, decision 5): where it was born. None →
   *  the chat a person wrote in last, of Len — or of the agent `extraBody.assistantId` names. */
  readonly chat?: ServerTurnChat;
  /** Told the chat's id as soon as it is chosen, before the turn waits its turn (a scheduled run records it). */
  readonly onChat?: (conversationId: string) => Promise<void>;
}

/** A cross-session peer message waking another chat (Paso 2b, spec local 2026-12-09-paso-2b-chats-entre-sesiones):
 *  runs in that exact chat (`chat: { kind: "exact" }`), queued behind any live turn of that chat only. */
export function launchChatPeerTurn(
  p: Omit<FramedTurn<ChatPeerOrigin>, "chatProjectId" | "ceilingCentis" | "sentText">,
  o: { readonly quietWhenNoReply?: boolean } = {},
): void {
  launchFramedTurn(p, "chat-peer", o);
}

function launchFramedTurn<O extends FramedOrigin>(
  p: FramedTurn<O>,
  label: string,
  o: { readonly quietWhenNoReply?: boolean } = {},
): void {
  const assistantId = typeof p.extraBody?.assistantId === "string" ? p.extraBody.assistantId : null;
  const pick: ServerTurnChat = p.chat ?? { kind: "fallback", owner: { projectId: p.chatProjectId ?? p.projectId, assistantId } };
  void chatDelTurno(pick, p.userId)
    .then(async (chat) => {
      await p.onChat?.(chat).catch((err: unknown) => console.warn(`[${label}] the turn's chat could not be recorded`, err));
      enqueueFramedTurn(p, chat, label, o);
    })
    .catch(async (err) => {
      console.error(`[${label}] no chat for the turn`, err);
      await p.fail(null, false).catch(() => {});
    });
}

function enqueueFramedTurn<O extends FramedOrigin>(
  p: FramedTurn<O>,
  chat: string,
  label: string,
  o: { readonly quietWhenNoReply?: boolean },
): void {
  enqueue(
    chat,
    async () => {
      const correr = await corredorCargado();
      if (!correr) throw new Error("la ruta de Len no se registró");
      if (!(await esperarAlChat(chat))) {
        await p.fail(null, false);
        return;
      }
      await p.onStart();
      const resolved = p.resolveAtStart ? await p.resolveAtStart() : { framing: p.framing, origin: p.origin };
      if (!resolved) return;
      let replied = false;
      const scheduled: ScheduledRequest = {
        framing: resolved.framing,
        origin: resolved.origin,
        onReply: async (text, cards, finalText) => {
          replied = true;
          await p.reply(text, cards, finalText);
        },
        ...(p.chatProjectId ? { chatProjectId: p.chatProjectId } : {}),
        ...(p.ceilingCentis !== undefined ? { ceilingCentis: p.ceilingCentis } : {}),
        ...(p.sentText !== undefined ? { sentText: p.sentText } : {}),
        ...(p.team ? { team: p.team } : {}),
      };
      const errores = await runTurn(
        correr,
        { userId: p.userId, projectId: p.projectId, texto: p.texto, filaId: p.filaId, origen: `${siteUrl()}/api/agent`, body: { conversationId: chat, zonaHoraria: p.timeZone, idioma: p.locale, ...p.extraBody } },
        { scheduled },
      );
      // A turn with nothing to deliver (the subagents') only reports a real failure.
      if (!replied && !(o.quietWhenNoReply && errores.length === 0)) await p.fail(errores.at(-1) ?? null, false);
    },
    label,
  );
}

/** Cuándo arrancó este proceso: lo pedido antes, nadie de aquí lo corre. */
const ARRANQUE = new Date();
/** Pasado esto, un pedido que no empezó ya no se lanza solo (sorprendería): Len
 *  dice en el hilo que no llegó. */
const RETOMAR_HASTA_MS = 24 * 3_600_000;

let retomando: Promise<number> | null = null;

/**
 * Los pedidos a `@Len` que un reinicio dejó sin contestar: los que no llegaron
 * a empezar se lanzan otra vez (con su misma fila, como si nada); los que se
 * cortaron a medias, o son de hace más de un día, Len lo dice en el hilo. Una
 * vez por proceso; devuelve cuántos atendió. Nunca lanza.
 */
export function retomarPedidosDelHilo(): Promise<number> {
  retomando ??= retomar().catch((err) => {
    console.error("[hilos] no se pudieron retomar los pedidos a Len", err);
    return 0;
  });
  return retomando;
}

async function retomar(): Promise<number> {
  const pendientes = await pedidosALenSinContestar(ARRANQUE);
  for (const p of pendientes) {
    const idioma = idiomaDelCorreo(p.pedido.idioma);
    const viejo = ARRANQUE.getTime() - p.createdAt.getTime() > RETOMAR_HASTA_MS;
    if (p.empezado || viejo) {
      const texto = p.empezado ? fraseDeInterrupcionDelHilo(idioma) : fraseDeFalloDelHilo(idioma, null);
      await respuestaDeLen({ projectId: p.projectId, hiloId: p.hiloId, texto, filaId: p.filaId });
      continue;
    }
    const hilo = (await listarHilos(p.projectId, p.autorId)).find((h) => h.id === p.hiloId);
    if (!hilo) continue;
    await lanzarTurnoDelHilo({
      userId: p.autorId,
      projectId: p.projectId,
      texto: p.texto,
      filaId: p.filaId,
      hilo: { hiloId: hilo.id, ruta: hilo.ruta, linea: hilo.linea, contexto: contextoParaLen(hilo, p.mensajeId) },
      origen: p.pedido.url,
      fraseDeFallo: (fallo) => fraseDeFalloDelHilo(idioma, fallo),
    });
  }
  if (pendientes.length > 0) console.info(`[hilos] ${pendientes.length} pedido(s) a Len retomados tras el reinicio`);
  return pendientes.length;
}
