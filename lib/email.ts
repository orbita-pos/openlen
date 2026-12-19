import { createHash } from "node:crypto";
import { Resend } from "resend";
import { VERIFICATION_BONUS_CREDITS } from "@/lib/marketing/plan-price";
import {
  agentNoteEmail,
  correoDeInvitacion,
  correoDeLen,
  correoDeMencion,
  idiomaDelCorreo,
  scheduledTaskEmail,
  type DatosDeLaInvitacion,
  type DatosDeLaMencion,
  type DatosDeLaNotaDelAgente,
  type DatosDeLaRespuestaDeLen,
  type DatosDeLaTareaProgramada,
  type IdiomaDelCorreo,
} from "@/lib/projects/correos-del-proyecto";

// ─────────────────────────────────────────────────────────────────────────────
// Email — Resend client with console-log fallback.
//
// Without RESEND_API_KEY (local dev), every "email" is just logged to the
// server console with the action URL — paste it into the browser to continue
// the flow. Switching to a real production sender is just adding the env var.
// ─────────────────────────────────────────────────────────────────────────────

const apiKey = process.env.RESEND_API_KEY;
const from = process.env.EMAIL_FROM ?? "OpenLen <no-reply@openlen.com>";

const client = apiKey ? new Resend(apiKey) : null;

// The dev fallback only console-logs the action URL, so without this a
// misconfigured server "succeeds" while no email is ever sent — the silent
// failure that makes password reset look broken. We deliberately don't throw
// (that would 500 only for real users → an enumeration signal); instead we
// scream in the server log so the misconfig is visible to the operator while
// the request stays anti-enumeration-safe. Returns null → caller no-ops.
function liveClientOrWarn(context: string): Resend | null {
  if (client) return client;
  if (process.env.NODE_ENV === "production") {
    // eslint-disable-next-line no-console
    console.error(
      `[email] RESEND_API_KEY is not set — ${context} was NOT sent. ` +
        "Set RESEND_API_KEY on the server and verify the sending domain in Resend.",
    );
  }
  return null;
}

/**
 * Manda, y MIRA lo que contesta.
 *
 * 🔴 EL SDK DE RESEND NO LANZA. Cuando la API rechaza —cuota agotada, dominio
 * sin verificar, destinatario inválido, límite de tasa— devuelve
 * `{ data: null, error }` y sigue como si nada. Los siete envíos de este
 * fichero hacían `await live.emails.send(...)` y tiraban el resultado, así que
 * el rechazo no dejaba rastro en ninguna parte: ni excepción que atrapar (el
 * `.catch()` de `notifyOwner` no ve nada), ni línea en el log, ni aviso al
 * dueño.
 *
 * Eso convierte el fallo más caro del producto en el más callado: un visitante
 * rellena el formulario, el dato SÍ se guarda en la base, y el aviso al dueño
 * no sale. Él no se entera de que tuvo un cliente, y nosotros tampoco de que
 * dejamos de avisarle. Medido el 2026-08-28: la cuenta contestaba
 * `x-resend-monthly-quota: 17`.
 *
 * ⚠️ LO QUE ESTA FUNCIÓN NO CAMBIA: quién LANZA. Una excepción de transporte se
 * RE-LANZA tal cual, porque los correos de `lib/notifications` viajan en un
 * trabajo que **reintenta al fallar** — tragármela convertía un reintento en
 * una pérdida, y sus pruebas lo cazaron en la primera corrida. Lo único nuevo
 * es que ahora, además, se oye.
 *
 * El `{ error }` de la API sí se queda en log y no lanza. No es indecisión: hoy
 * NADIE está preparado para esa excepción, y en el camino del visitante
 * convertir un correo no enviado en un 500 es justo lo que evita
 * `liveClientOrWarn` (un 500 sólo para correos existentes es una señal de
 * enumeración). Que el trabajo de notificaciones reintente también ante una
 * cuota agotada es una decisión aparte —y con su propio riesgo: reintentar
 * contra una cuota agotada es una tormenta—, no un efecto secundario de esto.
 *
 * 🔴 SALVO LOS QUE ALGUIEN REINTENTA (`retried`): la respuesta de Len por correo
 * (lib/len-email/run.ts), el resultado de una tarea programada
 * (lib/scheduled-tasks/deliver.ts) y el aviso del chat (lib/notifications, cuyo
 * trabajo reintenta y acaba en dead-letter). Tragado, el rechazo los daba por
 * enviados: el correo a Len quedaba «contestado» y la tarea con `emailedAt`. A
 * éstos un rechazo les LANZA `EmailRefusedError`, después de reintentar aquí lo
 * que pasa en segundos (`PASSING_REFUSALS`); con su clave de idempotencia, el
 * reintento tras un reinicio no lo manda dos veces.
 */
async function enviar(
  live: Resend,
  contexto: string,
  payload: Parameters<Resend["emails"]["send"]>[0],
  retried?: { readonly idempotencyKey?: string },
): Promise<boolean> {
  const options = retried?.idempotencyKey ? { idempotencyKey: idempotencyKeyFor(retried.idempotencyKey, payload) } : undefined;
  for (let attempt = 0; ; attempt++) {
    let r: Awaited<ReturnType<Resend["emails"]["send"]>>;
    try {
      r = await (options ? live.emails.send(payload, options) : live.emails.send(payload));
    } catch (err) {
      // Se oye Y se re-lanza: el que reintenta necesita el fallo, el operador
      // necesita el motivo.
      // eslint-disable-next-line no-console
      console.error(`[email] ${contexto} reventó al enviarse → ${String(payload.to)}`, err);
      throw err;
    }
    if (!r.error) return true;
    // eslint-disable-next-line no-console
    console.error(
      `[email] RESEND RECHAZÓ ${contexto} → ${String(payload.to)}: ` +
        `${r.error.name ?? "error"} — ${r.error.message ?? "sin mensaje"}. ` +
        "El correo NO salió. Revisa cuota y dominio verificado en Resend.",
    );
    if (!retried) return false;
    if (attempt < RETRY_WAITS_MS.length && PASSING_REFUSALS.has(r.error.name)) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAITS_MS[attempt]));
      continue;
    }
    throw new EmailRefusedError(contexto, r.error.name ?? "error", r.error.message ?? "");
  }
}

/** Resend refused an email that its caller retries: it did NOT go out. */
export class EmailRefusedError extends Error {
  constructor(
    readonly context: string,
    readonly code: string,
    detail: string,
  ) {
    super(`Resend refused the ${context}: ${code}${detail ? ` — ${detail}` : ""}`);
    this.name = "EmailRefusedError";
  }
}

/** Refusals that pass in seconds: a burst over the rate limit, or Resend's own failure (the SDK reports the
 *  network's the same way). The others — a spent quota, an address it won't take — would be refused again. */
const PASSING_REFUSALS: ReadonlySet<string> = new Set(["rate_limit_exceeded", "application_error", "internal_server_error", "concurrent_idempotent_requests"]);
/** How long to wait before each retry of a passing refusal. */
const RETRY_WAITS_MS = [1_000, 5_000] as const;

/** The caller's key plus a digest of the email itself. Resend refuses a key it saw with another email, and the
 *  resend after a restart can differ from the first try (a scheduled task's comes without its files): the same
 *  email gets the same key, so a retry after an answer that never arrived is not sent twice; a different one
 *  gets its own and goes out. */
function idempotencyKeyFor(base: string, payload: Parameters<Resend["emails"]["send"]>[0]): string {
  const { attachments, ...rest } = payload as typeof payload & { attachments?: readonly { filename?: unknown; content?: unknown }[] };
  const hash = createHash("sha256").update(JSON.stringify(rest));
  for (const a of attachments ?? []) {
    hash.update(String(a.filename ?? ""));
    if (typeof a.content === "string" || Buffer.isBuffer(a.content)) hash.update(a.content);
  }
  return `${base}:${hash.digest("hex").slice(0, 32)}`;
}

export interface PasswordResetEmail {
  to: string;
  name: string | null;
  resetUrl: string;
}

export async function sendPasswordResetEmail(
  input: PasswordResetEmail,
): Promise<void> {
  const live = liveClientOrWarn("password reset email");
  if (!live) {
    // Dev only: print the reset link so the flow is testable without a key.
    // In prod liveClientOrWarn() already logged the misconfig.
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] Password reset email to ${input.to}\n     ${input.resetUrl}\n     (set RESEND_API_KEY in .env.local to send real emails)\n`,
      );
    }
    return;
  }

  const html = buildPasswordResetHtml(input);
  const text = buildPasswordResetText(input);

  await enviar(live, "password reset email", {
    from,
    to: input.to,
    subject: "Reset your OpenLen password",
    html,
    text,
  });
}

export interface VerificationEmail {
  to: string;
  verifyUrl: string;
}

/** Confirming the address after signing up (lib/auth/verify-email.ts). The account already works: this
 *  only proves the address is theirs. */
export async function sendVerificationEmail(input: VerificationEmail): Promise<void> {
  const live = liveClientOrWarn("verification email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] Verification email to ${input.to}\n     ${input.verifyUrl}\n`);
    }
    return;
  }
  await enviar(live, "verification email", {
    from,
    to: input.to,
    subject: "Confirm your OpenLen email",
    html: buildVerificationHtml(input),
    text: buildVerificationText(input),
  });
}

/** El recordatorio de renovación (lib/billing/renewal-reminder.ts arma el
 *  correo). Devuelve si salió: si no, la tarea no lo apunta y lo reintenta al
 *  día siguiente. En desarrollo sólo se imprime. */
export async function sendRenewalReminderEmail(mail: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<boolean> {
  const live = liveClientOrWarn("renewal reminder email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`
  📧 [DEV] Renewal reminder to ${mail.to}
${mail.text}
`);
    }
    return false;
  }
  return enviar(live, "renewal reminder email", { from, ...mail });
}

export interface AbuseReportEmail {
  siteUrl: string;
  category: string;
  details: string;
  reporterEmail?: string | null;
  ip?: string | null;
}

/** Abuse report → the operator's inbox. The destination is deliberately the
 *  address already published in the Acceptable Use Policy; override via
 *  ABUSE_REPORT_EMAIL for self-hosters. CSAM / non-consensual categories get
 *  an URGENT subject so they sort to the top. */
export async function sendAbuseReportEmail(
  input: AbuseReportEmail,
): Promise<void> {
  const to =
    process.env.ABUSE_REPORT_EMAIL?.trim() || "info@jesusbr.com";
  const urgent = input.category === "csam" || input.category === "intimate";
  const subject = `${urgent ? "[URGENTE] " : ""}Reporte de abuso: ${input.category} — ${input.siteUrl.slice(0, 80)}`;

  const live = liveClientOrWarn("abuse report email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] Abuse report to ${to}\n     ${subject}\n     ${input.details.slice(0, 200)}\n`,
      );
    }
    // Dev fallback counts as delivered; prod misconfig already screamed.
    return;
  }

  const lines = [
    `URL reportada: ${input.siteUrl}`,
    `Categoría: ${input.category}`,
    `Reportante: ${input.reporterEmail || "(anónimo)"}`,
    `IP: ${input.ip || "—"}`,
    "",
    input.details,
  ];
  await enviar(live, "abuse report email", {
    from,
    to,
    subject,
    ...(input.reporterEmail ? { replyTo: input.reporterEmail } : {}),
    text: lines.join("\n"),
    html: `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif;background:#fafafa;margin:0;padding:32px;color:#0a0a0a;">
  <table align="center" style="max-width:520px;width:100%;background:#fff;border-radius:16px;padding:32px;border:1px solid ${urgent ? "#fca5a5" : "#e5e5e5"};">
    <tr><td>
      <h1 style="font-size:18px;margin:0 0 16px;letter-spacing:-0.02em;">${urgent ? "🚨 " : ""}Reporte de abuso</h1>
      <table style="width:100%;border-collapse:collapse;margin:0 0 20px;">
        <tr><td style="padding:5px 12px 5px 0;font-size:12px;color:#737373;white-space:nowrap;vertical-align:top;">URL</td><td style="padding:5px 0;font-size:13px;word-break:break-all;">${escape(input.siteUrl)}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;font-size:12px;color:#737373;">Categoría</td><td style="padding:5px 0;font-size:13px;font-weight:600;">${escape(input.category)}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;font-size:12px;color:#737373;">Reportante</td><td style="padding:5px 0;font-size:13px;">${escape(input.reporterEmail || "(anónimo)")}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;font-size:12px;color:#737373;">IP</td><td style="padding:5px 0;font-size:13px;">${escape(input.ip || "—")}</td></tr>
      </table>
      <p style="font-size:13.5px;line-height:1.6;color:#374151;white-space:pre-wrap;margin:0;">${escape(input.details)}</p>
    </td></tr>
  </table>
</body></html>`,
  });
}

export interface LeadNotificationMeta {
  /** When the submission was recorded server-side. Used to render
   *  "Submitted 14 min ago" in the email. */
  submittedAt?: Date;
  /** 2-letter ISO country from CF-IPCountry. Shown as "from US" in the
   *  triage strip. Null when CF wasn't in front. */
  country?: string | null;
  /** "mobile" / "desktop" / "tablet" from UA parsing. */
  device?: string | null;
  /** Browser family ("safari", "chrome", "firefox"…). */
  browser?: string | null;
  /** Page the form was on (Referer header). */
  referer?: string | null;
}

export interface LeadNotificationEmail {
  to: string;
  projectTitle: string;
  fields: Record<string, string>;
  dashboardUrl: string;
  /** Extra signals for triage + personalisation. Optional — older callers
   *  still get the email, just without the meta strip. */
  meta?: LeadNotificationMeta;
  /** Set when the email is a user-initiated test send rather than a real
   *  submission. Adds a banner so the recipient knows. */
  testMode?: boolean;
}

const EMAIL_VALUE_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const EMAIL_FIELD_HINT_RE =
  /(?:^|[_-\s])(?:e[_-]?mail|email[_-]?address|correo)(?:$|[_-\s])/i;
const NAME_FIELD_HINT_RE =
  /(?:^|[_-\s])(?:name|full[_-]?name|first[_-]?name|nombre|your[_-]?name)(?:$|[_-\s])/i;

/** Find the submitter's email in the form data — first try keys that look
 *  like email fields, then fall back to any value that parses as an email.
 *  Returns null when nothing matches; the email then has no Reply-To. */
function detectSubmitterEmail(
  fields: Record<string, string>,
): string | null {
  for (const [key, value] of Object.entries(fields)) {
    if (EMAIL_FIELD_HINT_RE.test(key) && EMAIL_VALUE_RE.test(value.trim())) {
      return value.trim();
    }
  }
  for (const value of Object.values(fields)) {
    if (EMAIL_VALUE_RE.test(value.trim())) return value.trim();
  }
  return null;
}

/** Find a "name" field for subject-line personalisation. */
function detectSubmitterName(
  fields: Record<string, string>,
): string | null {
  for (const [key, value] of Object.entries(fields)) {
    const v = value.trim();
    if (NAME_FIELD_HINT_RE.test(key) && v.length > 0 && v.length <= 80) {
      return v;
    }
  }
  return null;
}

/** Format `Date` → "14 min ago" / "3 hours ago" — short hand for the
 *  triage strip. Falls back to ISO when the date is invalid. */
function formatRelative(d: Date): string {
  const ms = Date.now() - d.getTime();
  if (!Number.isFinite(ms) || ms < 0) return d.toISOString();
  const s = Math.floor(ms / 1000);
  if (s < 30) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const days = Math.floor(h / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** Build the small "Submitted X · from Y · device Z" triage strip. Empty
 *  string when no meta is available, in which case the email omits it. */
function buildMetaStrip(meta: LeadNotificationMeta | undefined): string[] {
  if (!meta) return [];
  const parts: string[] = [];
  if (meta.submittedAt) parts.push(`Submitted ${formatRelative(meta.submittedAt)}`);
  if (meta.country) parts.push(`from ${meta.country}`);
  const dev =
    meta.device && meta.browser
      ? `${meta.device} · ${meta.browser}`
      : meta.device ?? meta.browser ?? null;
  if (dev) parts.push(dev);
  return parts;
}

/** Notify a project owner that their published page captured a new lead.
 *  In test mode, the subject is prefixed with "[TEST]" and a banner is
 *  rendered above the lead body so the recipient doesn't mistake it for
 *  a real submission. */
export async function sendLeadNotificationEmail(
  input: LeadNotificationEmail,
): Promise<void> {
  const submitter = detectSubmitterEmail(input.fields);
  const submitterName = detectSubmitterName(input.fields);
  const metaParts = buildMetaStrip(input.meta);

  // Subject preference: "[TEST] " > "from <name> <email>" > "from <email>"
  // > "from <name>" > generic. Inbox-scannable, single-line.
  const subjectCore = input.testMode
    ? `[TEST] Lead notification — ${input.projectTitle}`
    : submitter && submitterName
      ? `New lead from ${submitterName} <${submitter}>`
      : submitter
        ? `New lead from ${submitter}`
        : submitterName
          ? `New lead from ${submitterName} — ${input.projectTitle}`
          : `New lead — ${input.projectTitle}`;

  // Plain-text fallback (some clients render only this).
  const textLines = [
    input.testMode
      ? `This is a TEST email — no real submission was captured. Once a visitor submits the form, the real notification will look like this.`
      : `You captured a new submission on "${input.projectTitle}":`,
    "",
    ...Object.entries(input.fields).map(([k, v]) => `${k}: ${v}`),
    "",
    ...(metaParts.length > 0 ? [metaParts.join(" · "), ""] : []),
    `See all leads: ${input.dashboardUrl}`,
  ];

  if (!client) {
    // eslint-disable-next-line no-console
    console.log(
      `\n  📧 [DEV] ${subjectCore}\n     → ${input.to}\n     ${textLines.join("\n     ")}\n     ${submitter ? `(reply-to: ${submitter})` : "(no reply-to detected)"}\n`,
    );
    return;
  }

  await enviar(client, "lead notification email", {
    from,
    to: input.to,
    // Threading hint to Gmail/Outlook: the Reply button reaches the
    // submitter directly. Falls back to no Reply-To when the form had no
    // email field — Reply then goes to the OpenLen no-reply, which we
    // surface as text in the body so the owner sees who to reach out to.
    ...(submitter ? { replyTo: submitter } : {}),
    subject: subjectCore,
    text: textLines.join("\n"),
    html: buildLeadHtml({ ...input, submitter, metaParts }),
  });
}

function buildLeadHtml({
  projectTitle,
  fields,
  dashboardUrl,
  testMode,
  submitter,
  metaParts,
}: LeadNotificationEmail & {
  submitter: string | null;
  metaParts: string[];
}): string {
  const rows = Object.entries(fields)
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 12px 6px 0;font-size:12px;color:#737373;vertical-align:top;white-space:nowrap;">${escape(
          k,
        )}</td><td style="padding:6px 0;font-size:13px;color:#0a0a0a;">${escape(
          v,
        )}</td></tr>`,
    )
    .join("");

  const testBanner = testMode
    ? `<div style="margin:0 0 20px; padding:10px 14px; background:#FFF7ED; border:1px solid #FED7AA; border-radius:8px; font-size:12px; color:#9A3412; line-height:1.5;">
        <strong>Test email.</strong> No real submission was captured — this is what your inbox will look like when a visitor submits.
      </div>`
    : "";

  const metaStrip =
    metaParts.length > 0
      ? `<div style="margin:0 0 18px; font-size:11.5px; color:#737373; letter-spacing:0.01em;">
          ${escape(metaParts.join(" · "))}
        </div>`
      : "";

  const replyHint = submitter
    ? `<p style="margin:18px 0 0; font-size:11.5px; color:#737373; line-height:1.55;">
        Hit Reply to respond directly to <strong style="color:#525252;">${escape(submitter)}</strong>.
      </p>`
    : `<p style="margin:18px 0 0; font-size:11.5px; color:#a3a3a3; line-height:1.55;">
        This form didn't capture an email field, so Reply will go to the OpenLen no-reply address. Add an email input to the form to enable direct replies.
      </p>`;

  return `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background:#fafafa; margin:0; padding:32px; color:#0a0a0a;">
  <table align="center" style="max-width:480px; width:100%; background:#fff; border-radius:16px; padding:32px; border:1px solid #e5e5e5;">
    <tr><td>
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:24px;">
        <span style="display:inline-block; width:24px; height:24px; background:#FF5A36; border-radius:6px; color:#fff; font-weight:700; text-align:center; line-height:24px; font-size:15px;">O</span>
        <span style="font-weight:600; font-size:14px;">OpenLen</span>
      </div>
      ${testBanner}
      <h1 style="font-size:20px; margin:0 0 4px; letter-spacing:-0.02em;">New lead</h1>
      <p style="font-size:14px; line-height:1.5; color:#525252; margin:0 0 14px;">
        Someone submitted a form on <strong>${escape(projectTitle)}</strong>.
      </p>
      ${metaStrip}
      <table style="width:100%; border-collapse:collapse; margin:0 0 24px;">${rows}</table>
      <p style="margin:0;">
        <a href="${escape(dashboardUrl)}" style="display:inline-block; background:#FF5A36; color:#fff; padding:11px 18px; border-radius:8px; text-decoration:none; font-weight:500; font-size:14px;">See all leads</a>
      </p>
      ${replyHint}
    </td></tr>
  </table>
</body>
</html>`;
}

function buildPasswordResetText({ name, resetUrl }: PasswordResetEmail): string {
  const greeting = name ? `Hi ${name},` : "Hi,";
  return [
    greeting,
    "",
    "Click the link below to reset your OpenLen password. The link expires in 1 hour.",
    "",
    resetUrl,
    "",
    "If you didn't request this, ignore this email — your password won't change.",
    "",
    "— OpenLen",
  ].join("\n");
}

function buildPasswordResetHtml({ name, resetUrl }: PasswordResetEmail): string {
  const greeting = name ? `Hi ${escape(name)},` : "Hi,";
  return `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background:#fafafa; margin:0; padding:32px; color:#0a0a0a;">
  <table align="center" style="max-width:480px; width:100%; background:#fff; border-radius:16px; padding:32px; border:1px solid #e5e5e5;">
    <tr><td>
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:24px;">
        <span style="display:inline-block; width:24px; height:24px; background:#FF5A36; border-radius:6px; color:#fff; font-weight:700; text-align:center; line-height:24px; font-size:15px;">O</span>
        <span style="font-weight:600; font-size:14px;">OpenLen</span>
      </div>
      <h1 style="font-size:22px; margin:0 0 12px; letter-spacing:-0.02em;">Reset your password</h1>
      <p style="font-size:14px; line-height:1.5; color:#525252; margin:0 0 24px;">
        ${greeting} click the button below to set a new password. The link expires in 1 hour.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${escape(resetUrl)}" style="display:inline-block; background:#FF5A36; color:#fff; padding:11px 18px; border-radius:8px; text-decoration:none; font-weight:500; font-size:14px;">Reset password</a>
      </p>
      <p style="font-size:12px; color:#737373; margin:0 0 8px;">Or paste this link into your browser:</p>
      <p style="font-size:12px; color:#525252; word-break:break-all; margin:0 0 24px;">${escape(resetUrl)}</p>
      <p style="font-size:12px; color:#a3a3a3; margin:0;">If you didn't request this, ignore this email — your password won't change.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildVerificationText({ verifyUrl }: VerificationEmail): string {
  return [
    "Hi,",
    "",
    `Confirm this is your email for OpenLen and we'll add ${VERIFICATION_BONUS_CREDITS} credits to your account. Your account already works; this just proves the address is yours. The link expires in 24 hours.`,
    "",
    verifyUrl,
    "",
    "If you didn't sign up for OpenLen, ignore this email.",
    "",
    "— OpenLen",
  ].join("\n");
}

function buildVerificationHtml({ verifyUrl }: VerificationEmail): string {
  return `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background:#fafafa; margin:0; padding:32px; color:#0a0a0a;">
  <table align="center" style="max-width:480px; width:100%; background:#fff; border-radius:16px; padding:32px; border:1px solid #e5e5e5;">
    <tr><td>
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:24px;">
        <span style="display:inline-block; width:24px; height:24px; background:#FF5A36; border-radius:6px; color:#fff; font-weight:700; text-align:center; line-height:24px; font-size:15px;">O</span>
        <span style="font-weight:600; font-size:14px;">OpenLen</span>
      </div>
      <h1 style="font-size:22px; margin:0 0 12px; letter-spacing:-0.02em;">Confirm your email</h1>
      <p style="font-size:14px; line-height:1.5; color:#525252; margin:0 0 24px;">
        Confirm it and we'll add ${VERIFICATION_BONUS_CREDITS} credits to your account. Your account already works; this just proves the address is yours. The link expires in 24 hours.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${escape(verifyUrl)}" style="display:inline-block; background:#FF5A36; color:#fff; padding:11px 18px; border-radius:8px; text-decoration:none; font-weight:500; font-size:14px;">Confirm email</a>
      </p>
      <p style="font-size:12px; color:#737373; margin:0 0 8px;">Or paste this link into your browser:</p>
      <p style="font-size:12px; color:#525252; word-break:break-all; margin:0 0 24px;">${escape(verifyUrl)}</p>
      <p style="font-size:12px; color:#a3a3a3; margin:0;">If you didn't sign up for OpenLen, ignore this email.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ─── Agent invite — magic-link for non-registered emails ─────────────────────

export interface AgentInviteEmail {
  to: string;
  projectTitle: string;
  acceptUrl: string;
  locale?: string | null;
}

/** Magic-link invite email sent to a non-OpenLen-user who was invited as a
 *  chat agent. Dev fallback prints the URL; prod misconfig screams in the log. */
export async function sendAgentInviteEmail(
  input: AgentInviteEmail,
): Promise<void> {
  const live = liveClientOrWarn("agent invite email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] Agent invite email to ${input.to} (${input.projectTitle})\n     ${input.acceptUrl}\n     (set RESEND_API_KEY in .env.local to send real emails)\n`,
      );
    }
    return;
  }

  const title = input.projectTitle.trim() || "a site";
  await enviar(live, "agent invite email", {
    from,
    to: input.to,
    subject: `You're invited to help with chat on ${title}`,
    html: buildAgentInviteHtml(input, title),
    text: [
      `You've been invited to help manage chat on "${title}".`,
      "",
      "Click the link below to accept. You'll need to create a free OpenLen account first if you don't have one — the link stays valid for 7 days.",
      "",
      input.acceptUrl,
      "",
      "If you weren't expecting this invitation, you can ignore this email.",
    ].join("\n"),
  });
}

function buildAgentInviteHtml(input: AgentInviteEmail, title: string): string {
  return `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background:#fafafa; margin:0; padding:32px; color:#0a0a0a;">
  <table align="center" style="max-width:480px; width:100%; background:#fff; border-radius:16px; padding:32px; border:1px solid #e5e5e5;">
    <tr><td>
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:24px;">
        <span style="display:inline-block; width:24px; height:24px; background:#FF5A36; border-radius:6px; color:#fff; font-weight:700; text-align:center; line-height:24px; font-size:15px;">O</span>
        <span style="font-weight:600; font-size:14px;">OpenLen</span>
      </div>
      <h1 style="font-size:20px; margin:0 0 12px; letter-spacing:-0.02em;">You're invited</h1>
      <p style="font-size:14px; line-height:1.5; color:#525252; margin:0 0 24px;">
        You've been invited to help manage chat on <strong>${escape(title)}</strong>. Accept below — you'll create a free account if you don't have one yet.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${escape(input.acceptUrl)}" style="display:inline-block; background:#FF5A36; color:#fff; padding:11px 18px; border-radius:8px; text-decoration:none; font-weight:500; font-size:14px;">Accept invitation</a>
      </p>
      <p style="font-size:12px; color:#737373; margin:0 0 8px;">Or paste this link into your browser:</p>
      <p style="font-size:12px; color:#525252; word-break:break-all; margin:0 0 24px;">${escape(input.acceptUrl)}</p>
      <p style="font-size:12px; color:#a3a3a3; margin:0;">This link expires in 7 days. If you weren't expecting this invitation, you can ignore this email.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

// ─── Compartir el proyecto — invitación de un miembro del editor ─────────────

export interface ProjectInviteEmail extends DatosDeLaInvitacion {
  to: string;
  /** El idioma de la interfaz de quien invita (no sabemos el de quien recibe). */
  idioma?: string | null;
}

export async function sendProjectInviteEmail(input: ProjectInviteEmail): Promise<void> {
  const correo = correoDeInvitacion(input, idiomaDelCorreo(input.idioma));
  const live = liveClientOrWarn("project invite email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] ${correo.subject} → ${input.to}\n     ${input.acceptUrl}\n     (set RESEND_API_KEY in .env.local to send real emails)\n`,
      );
    }
    return;
  }
  await enviar(live, "project invite email", { from, to: input.to, ...correo });
}

/** «Te mencionaron» en un hilo del código (lib/projects/hilos.ts). */
export async function sendMentionEmail(input: DatosDeLaMencion & { to: string; idioma?: string | null }): Promise<void> {
  const correo = correoDeMencion(input, idiomaDelCorreo(input.idioma));
  const live = liveClientOrWarn("mention email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] ${correo.subject} → ${input.to}\n     ${input.url}\n`);
    }
    return;
  }
  await enviar(live, "mention email", { from, to: input.to, ...correo });
}

/**
 * LEN POR CORREO (lib/len-email): la respuesta de Len a quien le escribió.
 * Sale firmada por «Len» desde nuestra dirección de siempre, y con `replyTo` a
 * la dirección del proyecto: contestar es volver a hablarle. `inReplyTo` deja
 * la respuesta en el mismo hilo del cliente de correo.
 */
export async function sendLenReplyEmail(
  input: DatosDeLaRespuestaDeLen & {
    to: string;
    replyTo: string;
    idioma: IdiomaDelCorreo;
    inReplyTo?: string | null;
    idempotencyKey?: string;
    /** The files Len presented in the turn (lib/agent/skills/present-attachments.ts). */
    attachments?: readonly { filename: string; content: Buffer }[];
  },
): Promise<void> {
  const correo = correoDeLen(input, input.idioma);
  const live = liveClientOrWarn("Len reply email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] ${correo.subject} → ${input.to} (reply-to: ${input.replyTo})\n     ${correo.text.split("\n").join("\n     ")}\n`);
    }
    return;
  }
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const inReplyTo = input.inReplyTo?.trim();
  // With a key its caller retries (lib/len-email/run.ts marks the email answered only once this returns): a
  // refusal throws (`retried`). Without one, a refusal is logged, as before.
  await enviar(
    live,
    "Len reply email",
    {
      from: `Len <${address}>`,
      to: input.to,
      replyTo: input.replyTo,
      ...correo,
      ...(inReplyTo ? { headers: { "In-Reply-To": inReplyTo, References: inReplyTo } } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
  );
}

/**
 * A SCHEDULED TASK'S RESULT (spec local 2026-10-29-tareas-programadas, §7.7): from «Len», with the
 * files Len presented attached, to whoever created the task. With the project's Len address as
 * Reply-To, replying is talking to Len again (lib/len-email); without it, a plain email.
 */
export async function sendScheduledTaskEmail(
  input: DatosDeLaTareaProgramada & {
    to: string;
    replyTo: string | null;
    idioma: IdiomaDelCorreo;
    attachments: readonly { filename: string; content: Buffer }[];
    idempotencyKey?: string;
  },
): Promise<void> {
  const correo = scheduledTaskEmail(input, input.idioma);
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  // An agent's task comes in its name (spec local 2026-11-19-agentes-para-todos, §6.4). One whose agent was deleted is in
  // no one's name: Len didn't write it.
  const agentSender = senderInTheNameOf(input.agentName, address);
  const sender = agentSender ?? (input.agentGone ? `OpenLen <${address}>` : `Len <${address}>`);
  const live = liveClientOrWarn("scheduled task email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] ${correo.subject} → ${input.to} (from: ${sender})${input.replyTo ? ` (reply-to: ${input.replyTo})` : ""}${input.attachments.length ? ` [${input.attachments.map((a) => a.filename).join(", ")}]` : ""}\n     ${correo.text.split("\n").join("\n     ")}\n`,
      );
    }
    return;
  }
  // With a key its caller retries (the scheduler sets `emailedAt` only once this returns, and resumes the run after a
  // restart): a refusal throws (`retried`). Without one (an event task's «stopped» notice), it is logged, as before.
  await enviar(
    live,
    "scheduled task email",
    {
      from: sender,
      to: input.to,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...correo,
      ...(input.attachments.length > 0 ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
  );
}

/** An email in the name of the person's agent: a person chose that name, so what could break the header goes, and it
 *  travels quoted. Null without a name. */
function senderInTheNameOf(agentName: string | null | undefined, address: string): string | null {
  const name = agentName?.replace(/["<>\\\r\n]/g, "").replace(/\s+/g, " ").trim().slice(0, 64);
  return name ? `"${name}" <${address}>` : null;
}

/**
 * THE AGENT'S NOTE TO ITS PERSON (spec local 2026-11-21-len-y-el-agente-conversan, decision 12): a turn Len's message
 * woke ended with something for them. In the agent's name and with no Reply-To, as its scheduled task's email: replying
 * would start a Len turn, not the agent's. The link goes to its place.
 */
export async function sendAgentNoteEmail(input: DatosDeLaNotaDelAgente & { to: string; idioma: IdiomaDelCorreo }): Promise<void> {
  const correo = agentNoteEmail(input, input.idioma);
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const sender = senderInTheNameOf(input.agentName, address) ?? `OpenLen <${address}>`;
  const live = liveClientOrWarn("agent note email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] ${correo.subject} → ${input.to} (from: ${sender})\n     ${correo.text.split("\n").join("\n     ")}\n`);
    }
    return;
  }
  await enviar(live, "agent note email", { from: sender, to: input.to, ...correo });
}

// ─── Chat — offline-owner notification ───────────────────────────────────────

export async function sendChatNotificationEmail(input: {
  to: string;
  ownerName: string | null;
  senderName: string;
  messageBody: string;
  deskUrl: string;
  projectTitle: string;
}): Promise<void> {
  const preview = input.messageBody.slice(0, 200);

  const live = liveClientOrWarn("chat notification email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`[DEV] chat notification to ${input.to}: ${preview}`);
    }
    return;
  }

  const greeting = input.ownerName ? `Hi ${input.ownerName},` : "Hi,";
  const text = [
    greeting,
    "",
    `${input.senderName} sent you a message on "${input.projectTitle}":`,
    "",
    preview,
    "",
    `Reply in your inbox: ${input.deskUrl}`,
  ].join("\n");

  // Its notification job retries what throws (lib/notifications/dispatch.ts), so a refusal throws (`retried`).
  await enviar(
    live,
    "chat notification email",
    {
      from,
      to: input.to,
      subject: `New message on ${input.projectTitle}`,
      text,
      html: buildChatNotificationHtml({ ...input, preview }),
    },
    {},
  );
}

// ⚰️ Aquí vivía `sendLiveSheetBrokenEmail`, el correo de «tu Sheet dejó de
// leerse» de datos vivos. Se retiró con la función en Len 2.1 (2026-09-30).

function buildChatNotificationHtml(input: {
  ownerName: string | null;
  senderName: string;
  preview: string;
  deskUrl: string;
  projectTitle: string;
}): string {
  const greeting = input.ownerName ? `Hi ${escape(input.ownerName)},` : "Hi,";
  return `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background:#fafafa; margin:0; padding:32px; color:#0a0a0a;">
  <table align="center" style="max-width:480px; width:100%; background:#fff; border-radius:16px; padding:32px; border:1px solid #e5e5e5;">
    <tr><td>
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:24px;">
        <span style="display:inline-block; width:24px; height:24px; background:#FF5A36; border-radius:6px; color:#fff; font-weight:700; text-align:center; line-height:24px; font-size:15px;">O</span>
        <span style="font-weight:600; font-size:14px;">OpenLen</span>
      </div>
      <h1 style="font-size:20px; margin:0 0 4px; letter-spacing:-0.02em;">New message</h1>
      <p style="font-size:14px; line-height:1.5; color:#525252; margin:0 0 14px;">${greeting} <strong>${escape(input.senderName)}</strong> sent you a message on <strong>${escape(input.projectTitle)}</strong>.</p>
      <blockquote style="margin:0 0 24px; padding:12px 16px; background:#f5f5f5; border-left:3px solid #e5e5e5; border-radius:0 8px 8px 0; font-size:13.5px; color:#374151; line-height:1.6; white-space:pre-wrap;">${escape(input.preview)}</blockquote>
      <p style="margin:0;">
        <a href="${escape(input.deskUrl)}" style="display:inline-block; background:#FF5A36; color:#fff; padding:11px 18px; border-radius:8px; text-decoration:none; font-weight:500; font-size:14px;">Open inbox</a>
      </p>
    </td></tr>
  </table>
</body>
</html>`;
}

// ─── /auth/v1 de una página — confirmar, recuperar, invitar ─────────────────

/** Los correos del backend de una página (lib/backend/auth/mail.ts); los
 *  textos, en el idioma de la página, los arma lib/backend/auth/mail-texts.ts
 *  y esto sólo manda. En desarrollo apunta el texto en la consola: lleva el
 *  enlace, y con él se sigue el camino sin clave de Resend. */
export async function sendPageAuthEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  const live = liveClientOrWarn("page auth email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] Page auth email to ${input.to}\n     ${input.subject}\n\n${input.text}\n`);
    }
    return;
  }
  await enviar(live, "page auth email", {
    from,
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
  });
}

// ─── Bookings — confirmation / reminder / cancellation, optional .ics ────────

export interface BookingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Hand-rolled VCALENDAR (lib/bookings/ics.ts) — attached as text/calendar. */
  ics?: string | null;
  icsFilename?: string;
}

/** Low-level booking send. Same dev-fallback posture as the other senders:
 *  no RESEND_API_KEY → console-log (dev) / scream (prod), never throw. The .ics
 *  rides as a base64 attachment so the recipient's client offers add-to-calendar. */
export async function sendBookingEmail(input: BookingEmail): Promise<void> {
  const live = liveClientOrWarn("booking email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(
        `\n  📧 [DEV] Booking email to ${input.to}\n     ${input.subject}\n     ${input.ics ? "(+ .ics attached)" : ""}\n`,
      );
    }
    return;
  }
  await enviar(live, "booking email", {
    from,
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    ...(input.ics
      ? {
          attachments: [
            {
              filename: input.icsFilename ?? "invite.ics",
              content: Buffer.from(input.ics, "utf8").toString("base64"),
              contentType: "text/calendar; method=REQUEST; charset=utf-8",
            },
          ],
        }
      : {}),
  });
}

/** EDGE FUNCTIONS: un proyecto llegó al 80 % o al 100 % de sus llamadas del mes
 *  (el texto, `lib/functions/quota-messages.ts`). */
export async function sendFunctionsQuotaEmail(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("functions quota email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] Functions quota to ${input.to}\n     ${input.subject}\n`);
    }
    return;
  }
  await enviar(live, "functions quota email", { from, to: input.to, subject: input.subject, text: input.text });
}

/** LA IA DE LAS APPS: el tope del mes de la cuenta al 80 o al 100 %. */
export async function sendAppAiCapEmail(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("app AI cap email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] App AI cap to ${input.to}\n     ${input.subject}\n`);
    }
    return;
  }
  await enviar(live, "app AI cap email", { from, to: input.to, subject: input.subject, text: input.text });
}

/** THE PERSON'S OWN ASSISTANT FELL ASLEEP (phase 2A): the month's visitor cap, or no credits. To the owner. */
export async function sendAssistantAsleepEmail(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("assistant asleep email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] Assistant asleep to ${input.to}\n     ${input.subject}\n`);
    }
    return;
  }
  await enviar(live, "assistant asleep email", { from, to: input.to, subject: input.subject, text: input.text });
}

/** PROJECT EMAIL (spec local 2026-10-22-email-integration): the owner's alerts about their sending domain and
 *  their month's allowance, from OpenLen's own account (never the customers' one). */
export async function sendProjectEmailNotice(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("project email notice");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`
  📧 [DEV] Project email notice to ${input.to}
     ${input.subject}
`);
    }
    return;
  }
  await enviar(live, "project email notice", { from, to: input.to, subject: input.subject, text: input.text });
}

/** LEN WATCH (spec local 2026-10-30-len-watch): the owner's published site stopped loading, or its
 *  fix moved on. The subject and text come written in the owner's language (lib/len-watch/texts.ts). */
export async function sendLenWatchEmail(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("len watch email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`
  📧 [DEV] Len Watch email to ${input.to}
     ${input.subject}
`);
    }
    return;
  }
  await enviar(live, "len watch email", { from, to: input.to, subject: input.subject, text: input.text });
}

/** «Len que avisa» (spec local 2026-11-03-len-que-avisa, §7.6): an event task's card, to its creator. */
export async function sendLenAvisoEmail(input: { to: string; subject: string; text: string }): Promise<void> {
  const live = liveClientOrWarn("len aviso email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`
  📧 [DEV] Len aviso email to ${input.to}
     ${input.subject}
`);
    }
    return;
  }
  await enviar(live, "len aviso email", { from, to: input.to, subject: input.subject, text: input.text });
}

/** EDGE FUNCTIONS: una bolsa pasó del 80 % de su tope. Al operador (la bandeja
 *  de los reportes de abuso, si no hay una propia), una vez al mes por bolsa. */
export async function sendFunctionsPoolAlertEmail(input: { subject: string; text: string }): Promise<void> {
  const to = process.env.OPENLEN_FUNCTIONS_ALERT_EMAIL?.trim() || process.env.ABUSE_REPORT_EMAIL?.trim() || "info@jesusbr.com";
  const live = liveClientOrWarn("functions pool alert email");
  if (!live) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.log(`\n  📧 [DEV] Functions pool alert to ${to}\n     ${input.subject}\n     ${input.text}\n`);
    }
    return;
  }
  await enviar(live, "functions pool alert email", { from, to, subject: input.subject, text: input.text });
}
