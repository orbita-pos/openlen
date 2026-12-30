export interface ChatMessageEvent {
  type: "chat_message";
  projectId: string;
  conversationId: string;
  recipientUserId: string;
  senderName: string;
  preview: string;
}

// ⚰️ Aquí vivía `LiveSheetBrokenEvent` (`live_sheet_broken`, «tu Sheet dejó de
// leerse»), el aviso de datos vivos. Se retiró con la función en Len 2.1
// (2026-09-30); en producción quedaban 17 avisos, todos ya enviados.

/** LEN 2.1 · un turno de Len terminó SIN NADIE MIRANDO: el cliente se fue y
 *  el turno siguió (ver `lib/agent/aviso-del-turno.ts`). Sólo push: un correo
 *  por cada turno terminado sería ruido. */
export interface LenTurnoEvent {
  type: "len_turno";
  projectId: string;
  recipientUserId: string;
  /** Lo último que dijo Len, recortado. Va en SU idioma, que es el del
   *  usuario: el servidor no sabe el de quien lo lee. */
  preview: string;
  /** Terminó preguntando (`preguntar`): sin respuesta, Len no sigue. */
  pregunta: boolean;
  /** A file Len delivered in the turn (its delivery URL): tapping the push opens it (spec local
   *  2026-10-31-len-movil, §5.4). Absent when nothing was delivered. */
  abrir?: string;
  /** The turn was the person's own assistant's, not Len's (lib/assistants/): the push names it and opens its place.
   *  Absent on Len's turns. */
  /** Phase 5: `id` rides to the phone, which opens her tab. */
  asistente?: { id?: string; name: string; slug: string };
}

/** HILOS EN EL CÓDIGO: alguien te mencionó en una línea de un fichero de un
 *  proyecto compartido (`lib/projects/hilos.ts`). Push y correo. */
export interface MencionEvent {
  type: "mencion";
  projectId: string;
  recipientUserId: string;
  /** Quien te mencionó: su nombre o su correo. */
  quien: string;
  preview: string;
  /** Desde un hilo del código. */
  ruta?: string;
  linea?: number;
  /** Desde el chat del proyecto (el chat del equipo). */
  donde?: "chat";
  /** El idioma de la interfaz de quien mencionó (el del correo). */
  idioma?: string | null;
}

/** EDGE FUNCTIONS: las llamadas del mes de un proyecto llegaron al 80 % o al
 *  100 % de las de su plan (spec local 2026-10-11, Parte 6). Push y correo. */
export interface FunctionsQuotaEvent {
  type: "functions_quota";
  projectId: string;
  recipientUserId: string;
  percent: 80 | 100;
  calls: number;
  limit: number;
}

/** LA IA DE LAS APPS: lo que gastaron este mes las apps de una cuenta llegó al
 *  80 % o al 100 % de su tope (spec local 2026-10-15). Push y correo. El
 *  proyecto es el de la llamada que lo cruzó: el enlace abre su Base de datos. */
export interface AppAiCapEvent {
  type: "app_ai_cap";
  projectId: string;
  recipientUserId: string;
  percent: 80 | 100;
  spent: number;
  cap: number;
}

/** THE PERSON'S OWN ASSISTANT FELL ASLEEP (spec local 2026-11-06-asistente-propio, §4.7; phase 2A): the account's
 *  visitors used the month's cap, or the account ran out of credits; the bubble now offers a contact form. Once per
 *  month and reason. Push and email, to the owner only. */
export interface AssistantAsleepEvent {
  type: "assistant_asleep";
  projectId: string;
  recipientUserId: string;
  assistantName: string;
  assistantSlug: string;
  reason: "cap" | "credits";
  /** The month's visitor spend and cap, in centicredits. */
  spent: number;
  cap: number;
}

/** THE PERSON'S OWN ASSISTANT'S MORNING SUMMARY (spec local 2026-11-06-asistente-propio, §6.9; phase 4D): at 8 in the
 *  owner's zone, what happened yesterday, only when something did. Counts, no model. Its texts come written, in the
 *  language it was turned on in; push and, if no push went, email. `assistantId` rides to the phone (phase 5). Also carries «a
 *  customer is waiting for you» on WhatsApp (lib/whatsapp/notice.ts), so the phones already installed show it. */
export interface AssistantSummaryEvent {
  type: "assistant_summary";
  /** Her home. */
  projectId: string;
  recipientUserId: string;
  assistantId: string;
  assistantName: string;
  assistantSlug: string;
  locale: string;
  title: string;
  /** One line under 200 characters. */
  push: string;
  emailSubject: string;
  emailText: string;
}

/** PROJECT EMAIL: a project's sending domain became ready, or stopped verifying
 *  (spec local 2026-10-22-email-integration, 6.1). Push and email. */
export interface EmailDomainEvent {
  type: "email_domain";
  projectId: string;
  recipientUserId: string;
  domain: string;
  status: "ready" | "offline";
}

/** PROJECT EMAIL: an account's emails reached 80 % or 100 % of the month's
 *  allowance, or one was refused for lack of credits (spec 6.6). Push and email. */
export interface EmailQuotaEvent {
  type: "email_quota";
  projectId: string;
  recipientUserId: string;
  percent: 80 | 100;
  sent: number;
  included: number;
  noCredits: boolean;
}

/** LEN WATCH (spec local 2026-10-30-len-watch): a published site stopped loading, and where its fix
 *  stands. Push and email. The texts come already written, in the owner's language
 *  (lib/len-watch/texts.ts): the channels only carry them. */
export type LenWatchPhase = "down" | "fixing" | "fix_ready" | "fixed" | "fix_failed" | "needs_owner" | "recovered";

export interface LenWatchEvent {
  type: "len_watch";
  projectId: string;
  recipientUserId: string;
  incidentId: string;
  phase: LenWatchPhase;
  title: string;
  body: string;
  emailSubject: string;
  emailText: string;
}

/** «LEN QUE AVISA» (spec local 2026-11-03-len-que-avisa, §7.6): an event task's judge called `automation_notify`.
 *  Push and email, held by quiet hours (it is not urgent). Its texts come written, in the creator's language, by
 *  lib/event-tasks/cards.ts: the channels only carry them. */
export interface LenAvisoEvent {
  type: "len_aviso";
  projectId: string;
  recipientUserId: string;
  cardId: string;
  /** The person's own assistant's request notice (phase 5): her id, for her tab on the phone. */
  assistantId?: string;
  /** The task's name: the push's title. */
  title: string;
  /** One line under 200 characters, without markdown (Claude Code's PushNotification rules). */
  push: string;
  emailSubject: string;
  emailText: string;
}

/** EDGE A/B TESTING (Plan 3): an experiment reached a verdict (winner, inconclusive, or auto-stopped for harm).
 *  When the owner has an assistant with morning summary enabled, winner/inconclusive wait for the 8 a.m. summary;
 *  harm_stop and projects without morning summary notify directly. Texts come pre-localized in `lib/ab/texts.ts`. */
export interface AbResultEvent {
  type: "ab_result";
  projectId: string;
  recipientUserId: string;
  experimentId: string;
  assistantId?: string;
  assistantSlug?: string;
  locale: string;
  /** `closed_by_system` / `promoted_by_system`: what the reconcile pass did on its own (the live release no longer carried the split). */
  verdict: "winner_b" | "winner_a" | "inconclusive" | "harm_stop" | "closed_by_system" | "promoted_by_system";
  title: string;
  push: string;
  emailSubject: string;
  emailText: string;
}

export type NotificationEvent = ChatMessageEvent | LenTurnoEvent | MencionEvent | FunctionsQuotaEvent | AppAiCapEvent | EmailDomainEvent | EmailQuotaEvent | LenWatchEvent | LenAvisoEvent | AssistantAsleepEvent | AssistantSummaryEvent | AbResultEvent;

export interface NotificationPrefs {
  webPushEnabled: boolean;
  emailEnabled: boolean;
  quietFrom: string | null;
  quietUntil: string | null;
  timezone: string;
}

export type DeliveryResult = "sent" | "skipped" | "failed";

export interface NotificationChannel {
  id: "webpush" | "fcm" | "email";
  isEnabled(prefs: NotificationPrefs): boolean;
  send(event: NotificationEvent): Promise<DeliveryResult>;
}
