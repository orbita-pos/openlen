// KAPSO, THE COMPANY BETWEEN OPENLEN AND WHATSAPP: everything that knows it is in this file, so another one (or Meta
// itself) can take its place. OpenLen has one account there; each assistant is a «customer» of it. Meta's own fees are the
// business's, paid to Meta (`customer_managed`). https://docs.kapso.ai
import { createHmac, timingSafeEqual } from "node:crypto";

const API = "https://api.kapso.ai";
const PLATFORM = `${API}/platform/v1`;
const META = `${API}/meta/whatsapp/v24.0`;
const TIMEOUT_MS = 30_000;
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
/** The languages of its connection page; any other follows the browser's. */
const PAGE_LOCALES = ["en", "es", "pt"];

export class WhatsappError extends Error {
  constructor(
    /** The HTTP status, or 0 when it didn't answer. */
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

async function call(method: string, url: string, body?: unknown): Promise<Raw> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "x-api-key": process.env.KAPSO_API_KEY?.trim() ?? "", ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new WhatsappError(0, `${method} ${new URL(url).pathname}: no answer`);
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) throw new WhatsappError(res.status, `${method} ${new URL(url).pathname}: ${res.status} ${text.slice(0, 200)}`);
  try {
    return obj(JSON.parse(text || "{}"));
  } catch {
    return {};
  }
}

function idOf(answer: Raw): string {
  const id = str(obj(answer.data).id);
  if (!id) throw new WhatsappError(0, "an answer without an id");
  return id;
}

/** The assistant's customer there, made the first time. */
export async function customerFor(assistantId: string, name: string): Promise<string> {
  const found = await call("GET", `${PLATFORM}/customers?external_customer_id=${encodeURIComponent(assistantId)}`);
  const id = Array.isArray(found.data) ? str(obj(found.data[0]).id) : null;
  return id ?? idOf(await call("POST", `${PLATFORM}/customers`, { customer: { name, external_customer_id: assistantId } }));
}

/** Where the person signs in to Meta and scans the code. Only a number that stays in their WhatsApp Business app. */
export async function connectionPage(o: { customerId: string; backTo: string; locale: string }): Promise<string> {
  const answer = await call("POST", `${PLATFORM}/customers/${encodeURIComponent(o.customerId)}/setup_links`, {
    setup_link: {
      success_redirect_url: o.backTo,
      failure_redirect_url: o.backTo,
      allowed_connection_types: ["coexistence"],
      meta_billing_mode: "customer_managed",
      ...(PAGE_LOCALES.includes(o.locale) ? { language: o.locale } : {}),
    },
  });
  const url = str(obj(answer.data).url);
  if (!url || !/^https:\/\/([a-z0-9-]+\.)*kapso\.(ai|com)\//.test(url)) throw new WhatsappError(0, "a connection page with no address of theirs");
  return url;
}

export interface ConnectedNumber {
  readonly id: string;
  /** As people write it. */
  readonly display: string;
}

/** The number that customer connected; null while there is none. */
export async function numberOf(customerId: string): Promise<ConnectedNumber | null> {
  const answer = await call("GET", `${PLATFORM}/whatsapp/phone_numbers?customer_id=${encodeURIComponent(customerId)}`);
  const n = Array.isArray(answer.data) ? obj(answer.data[0]) : {};
  const id = str(n.phone_number_id);
  return id ? { id, display: str(n.display_phone_number) ?? str(n.name) ?? id } : null;
}

/** From now on it calls that address with what is written to the number and what its owner writes from their phone. */
export async function listen(numberId: string, url: string, secret: string): Promise<void> {
  await call("POST", `${PLATFORM}/whatsapp/phone_numbers/${encodeURIComponent(numberId)}/webhooks`, {
    whatsapp_webhook: { url, secret_key: secret, events: ["whatsapp.message.received", "whatsapp.message.sent"], active: true },
  });
}

/** Nothing of that assistant stays there. What is already gone is fine. */
export async function forget(customerId: string, numberId: string | null): Promise<void> {
  const gone = (err: unknown) => {
    if (!(err instanceof WhatsappError) || err.status !== 404) throw err;
  };
  if (numberId) await call("DELETE", `${PLATFORM}/whatsapp/phone_numbers/${encodeURIComponent(numberId)}`).catch(gone);
  await call("DELETE", `${PLATFORM}/customers/${encodeURIComponent(customerId)}`).catch(gone);
}

/** Who wrote: by phone, or by the id WhatsApp gives a business when the person hides it. One of them is always there. */
export interface Contact {
  readonly phone: string | null;
  readonly userId: string | null;
}

export async function sendText(numberId: string, to: Contact, text: string): Promise<void> {
  await call("POST", `${META}/${encodeURIComponent(numberId)}/messages`, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    ...(to.phone ? { to: to.phone } : { recipient: to.userId }),
    type: "text",
    text: { body: text },
  });
}

/** Marks it read and shows «typing…» for some 25 seconds. */
export async function showTyping(numberId: string, messageId: string): Promise<void> {
  await call("POST", `${META}/${encodeURIComponent(numberId)}/messages`, {
    messaging_product: "whatsapp",
    status: "read",
    message_id: messageId,
    typing_indicator: { type: "text" },
  });
}

/** A voice note's bytes; null when it is too big or can't be had. */
export async function downloadAudio(numberId: string, mediaId: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const media = await call("GET", `${META}/${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(numberId)}`);
  const url = str(media.download_url);
  if (!url?.startsWith(`${API}/`) || Number(media.file_size ?? 0) > MAX_AUDIO_BYTES) return null;
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if (!res?.ok) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.byteLength > MAX_AUDIO_BYTES ? null : { bytes, mime: str(media.mime_type)?.split(";")[0] ?? "audio/ogg" };
}

/** Whether those exact bytes carry the signature made with the number's secret. */
export function signatureMatches(raw: string, given: string | null, secret: string): boolean {
  if (!given) return false;
  const [a, b] = [Buffer.from(createHmac("sha256", secret).update(raw).digest("hex")), Buffer.from(given)];
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface WhatsappEvent {
  /** Who wrote it: a customer, or the business from its own phone. */
  readonly by: "customer" | "owner";
  /** WhatsApp's id of the message. */
  readonly waId: string;
  /** The customer, whoever wrote. */
  readonly contact: Contact;
  readonly name: string | null;
  /** The words; what isn't words, as the sign WhatsApp shows for it. */
  readonly text: string;
  readonly audioId: string | null;
  readonly at: Date;
}

const SIGNS: Readonly<Record<string, string>> = { image: "📷", video: "🎬", document: "📄", audio: "🎤", voice: "🎤", sticker: "🖼️", location: "📍", contacts: "👤" };

function wordsOf(m: Raw): string | null {
  const type = str(m.type) ?? "";
  if (type === "text") return str(obj(m.text).body);
  if (type === "button") return str(obj(m.button).text);
  if (type === "interactive") {
    const i = obj(m.interactive);
    return str(obj(i.button_reply).title) ?? str(obj(i.list_reply).title);
  }
  const sign = SIGNS[type];
  if (!sign) return null;
  const file = obj(m[type]);
  return [sign, str(file.filename), str(file.caption)].filter(Boolean).join(" ");
}

function readOne(event: string, payload: Raw): WhatsappEvent | null {
  const m = obj(payload.message);
  const kapso = obj(m.kapso);
  const talk = obj(payload.conversation);
  const by = event === "whatsapp.message.received" ? "customer" : event === "whatsapp.message.sent" && kapso.origin === "business_app" ? "owner" : null;
  // What was written before connecting, and what another app answers for, is nobody's to answer here.
  if (!by || kapso.origin === "history_sync" || kapso.passive === true) return null;
  const waId = str(m.id);
  const text = wordsOf(m);
  const phone = (str(by === "customer" ? m.from : m.to) ?? str(talk.phone_number))?.replace(/\D/g, "") || null;
  const userId = (by === "customer" ? str(m.from_user_id) : null) ?? str(talk.business_scoped_user_id);
  const seconds = Number(m.timestamp);
  if (!waId || !text || (!phone && !userId) || !Number.isFinite(seconds)) return null;
  const type = str(m.type) ?? "";
  return {
    by,
    waId,
    contact: { phone, userId },
    name: str(talk.contact_name)?.slice(0, 80) ?? null,
    text,
    audioId: type === "audio" || type === "voice" ? str(obj(m[type]).id) : null,
    at: new Date(seconds * 1000),
  };
}

/** What a call from it says, one message or several. */
export function readEvents(event: string | null, body: unknown): WhatsappEvent[] {
  const b = obj(body);
  const several = b.batch === true && Array.isArray(b.data) ? b.data : [b];
  return several.map((p) => readOne(event ?? str(b.type) ?? "", obj(p))).filter((e): e is WhatsappEvent => e !== null);
}
