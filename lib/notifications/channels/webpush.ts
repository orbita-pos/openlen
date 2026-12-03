import webpush from "web-push";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { capPush } from "@/lib/app-ai/cap-messages";
import { quotaPush } from "@/lib/functions/quota-messages";
import { domainNoticePush, quotaNoticePush } from "@/lib/project-email/notices";
import { lenTurnPush } from "../len-turn-push";
import { asleepPush } from "@/lib/assistants/visitor/asleep-messages";
import { summaryPush } from "@/lib/assistants/summary/notice";
import type { AbResultEvent, AppAiCapEvent, EmailDomainEvent, EmailQuotaEvent, FunctionsQuotaEvent, LenAvisoEvent, LenTurnoEvent, LenWatchEvent, NotificationChannel, NotificationEvent } from "../types";

// ── VAPID setup ────────────────────────────────────────────────────────────────
// Called lazily on first use so Next.js build / dev without keys don't crash.
let _vapidReady: boolean | null = null;
let _warnedOnce = false;

function isVapidReady(): boolean {
  if (_vapidReady !== null) return _vapidReady;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subj = process.env.VAPID_SUBJECT;
  if (pub && priv && subj) {
    webpush.setVapidDetails(subj, pub, priv);
    _vapidReady = true;
  } else {
    _vapidReady = false;
  }
  return _vapidReady;
}

// ── Core send helper ───────────────────────────────────────────────────────────

export async function sendPushToUser(
  userId: string,
  payload: object,
): Promise<{ sent: number; failed: number }> {
  if (!isVapidReady()) {
    if (!_warnedOnce) {
      console.warn("[webpush] VAPID keys not configured — push disabled");
      _warnedOnce = true;
    }
    return { sent: 0, failed: 0 };
  }

  const subs = await db
    .select()
    .from(schema.pushSubscriptions)
    .where(eq(schema.pushSubscriptions.userId, userId));

  let sent = 0;
  let failed = 0;

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
      );
      sent++;
      await db
        .update(schema.pushSubscriptions)
        .set({ lastUsedAt: new Date() })
        .where(eq(schema.pushSubscriptions.endpoint, sub.endpoint));
    } catch (err: unknown) {
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await db
          .delete(schema.pushSubscriptions)
          .where(eq(schema.pushSubscriptions.endpoint, sub.endpoint));
      } else {
        failed++;
      }
    }
  }

  return { sent, failed };
}

// ── Len 2.1 · el turno terminó sin nadie mirando ──────────────────────────────

/** Sin prosa nuestra: el servidor no sabe el idioma de quien lo lee. «Len» es
 *  un nombre, el título es el del proyecto, y el cuerpo es lo último que dijo
 *  Len, que ya habla el idioma del usuario. ❓ si terminó preguntando. */
interface PushPayload {
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

async function avisoDeLen(event: LenTurnoEvent): Promise<PushPayload> {
  const filas = await db
    .select({ title: schema.projects.title })
    .from(schema.projects)
    .where(eq(schema.projects.id, event.projectId))
    .limit(1);
  return lenTurnPush(event, filas[0]?.title ?? null);
}

// ── Edge Functions · la cuota del mes ─────────────────────────────────────────

async function avisoDeCuota(event: FunctionsQuotaEvent): Promise<PushPayload> {
  const [p] = await db.select({ title: schema.projects.title }).from(schema.projects).where(eq(schema.projects.id, event.projectId)).limit(1);
  return quotaPush({ projectId: event.projectId, projectTitle: p?.title ?? null, percent: event.percent, calls: event.calls, limit: event.limit });
}

// ── La IA de las apps · el tope del mes de la cuenta ──────────────────────────

/** PROJECT EMAIL (spec local 2026-10-22-email-integration): no prose, like the other pushes. */
async function projectEmailPush(event: EmailDomainEvent | EmailQuotaEvent): Promise<PushPayload> {
  const [p] = await db.select({ title: schema.projects.title }).from(schema.projects).where(eq(schema.projects.id, event.projectId)).limit(1);
  const projectTitle = p?.title ?? null;
  return event.type === "email_quota" ? quotaNoticePush({ ...event, projectTitle }) : domainNoticePush({ projectId: event.projectId, projectTitle, domain: event.domain, status: event.status });
}

async function appAiCapPush(event: AppAiCapEvent): Promise<PushPayload> {
  const [p] = await db.select({ title: schema.projects.title }).from(schema.projects).where(eq(schema.projects.id, event.projectId)).limit(1);
  return capPush({ projectId: event.projectId, projectTitle: p?.title ?? null, percent: event.percent, spent: event.spent, cap: event.cap });
}

/** LEN WATCH (spec local 2026-10-30-len-watch): its texts come written; it opens the project's chat. */
/** An event task's card, opened in the chat (spec local 2026-11-03-len-que-avisa, §7.6). */
export function lenAvisoPush(event: LenAvisoEvent): PushPayload {
  return { title: event.title, body: event.push, url: `${urlDelChat(event.projectId)}&card=${encodeURIComponent(event.cardId)}` };
}

export function lenWatchPush(event: LenWatchEvent): PushPayload {
  return { title: event.title, body: event.body, url: urlDelChat(event.projectId) };
}

/** EDGE A/B TESTING (Plan 3): verdict or harm auto-stop push. Opens her place if she serves it, else project chat. */
export function abResultPush(event: AbResultEvent): PushPayload {
  const url = event.assistantSlug
    ? `/${event.locale}/assistant/${encodeURIComponent(event.assistantSlug)}?tab=requests&ab=${encodeURIComponent(event.experimentId)}`
    : `${urlDelChat(event.projectId)}&ab=${encodeURIComponent(event.experimentId)}`;
  return { title: event.title, body: event.push, url };
}

/** Al fichero del hilo, en la lente «Código» (`?codigo=` lo abre `/new`). */
export function urlDelHilo(projectId: string, ruta: string): string {
  return `/new?project=${encodeURIComponent(projectId)}&codigo=${encodeURIComponent(ruta)}`;
}

/** Al chat del proyecto (`?chat=1` lo abre `/new`); con `conversationId`, a ESE chat (`?conversation=`). */
export function urlDelChat(projectId: string, conversationId?: string | null): string {
  const chat = conversationId ? `&conversation=${encodeURIComponent(conversationId)}` : "";
  return `/new?project=${encodeURIComponent(projectId)}&chat=1${chat}`;
}

// ── Channel object ─────────────────────────────────────────────────────────────

export const webPushChannel: NotificationChannel = {
  id: "webpush",

  isEnabled: (prefs) => prefs.webPushEnabled,

  async send(event: NotificationEvent) {
    const payload =
      event.type === "len_turno"
        ? await avisoDeLen(event)
        : event.type === "mencion"
          ? {
              title: `@ ${event.quien}`,
              body: event.donde === "chat" || !event.ruta ? event.preview : `${event.ruta.replace(/^\/+/, "")}:${event.linea ?? 1} — ${event.preview}`,
              url: event.donde === "chat" || !event.ruta ? urlDelChat(event.projectId) : urlDelHilo(event.projectId, event.ruta),
            }
          : event.type === "functions_quota"
            ? await avisoDeCuota(event)
            : event.type === "app_ai_cap"
              ? await appAiCapPush(event)
              : event.type === "email_domain" || event.type === "email_quota"
                ? await projectEmailPush(event)
                : event.type === "len_watch"
                  ? lenWatchPush(event)
                  : event.type === "len_aviso"
                    ? lenAvisoPush(event)
                  : event.type === "assistant_asleep"
                    ? asleepPush(event)
                  : event.type === "assistant_summary"
                    ? summaryPush(event)
                  : event.type === "ab_result"
                    ? abResultPush(event)
                  : {
                  title: event.senderName,
                  body: event.preview,
                  url: "/inbox?conv=" + event.conversationId,
                };

    const { sent, failed } = await sendPushToUser(event.recipientUserId, payload);

    if (sent > 0) return "sent";
    if (sent === 0 && failed > 0) {
      throw new Error("[webpush] All deliveries failed — will retry");
    }
    return "skipped"; // no subscriptions at all
  },
};
