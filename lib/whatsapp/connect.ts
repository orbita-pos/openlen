// CONNECTING A BUSINESS'S WHATSAPP TO ITS ASSISTANT: the person signs in to Meta in the intermediary's page and scans a
// code with WhatsApp Business, which they keep using. OpenLen is told by nobody but the intermediary itself: what comes
// in the address on the way back only says to go and look.
import "server-only";

import { randomBytes } from "node:crypto";

import type { AssistantRow } from "@/lib/assistants/store";
import { decryptToken, encryptToken } from "@/lib/integrations/crypto";
import { getUserPlan } from "@/lib/limits";

import { connectionPage, customerFor, forget, listen, numberOf, WhatsappError } from "./kapso";
import { placeOf } from "./place";
import { beginNumber, deleteNumber, finishNumber, numberOfAssistant } from "./store";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://openlen.com").replace(/\/+$/, "");

export interface WhatsappView {
  /** NULL while it isn't finished. */
  readonly number: string | null;
}

export async function whatsappView(assistantId: string): Promise<WhatsappView | null> {
  const row = await numberOfAssistant(assistantId);
  return row ? { number: row.numberId ? (row.number ?? row.numberId) : null } : null;
}

export type ConnectError = "plan_required" | "not_published" | "number_taken" | "whatsapp_down";

function down(err: unknown): { readonly error: ConnectError } {
  if (!(err instanceof WhatsappError)) throw err;
  console.error("[whatsapp] the intermediary refused", err.message);
  return { error: "whatsapp_down" };
}

/** Where to send the person to connect. */
export async function startConnecting(assistant: AssistantRow, locale: string): Promise<{ readonly url: string } | { readonly error: ConnectError }> {
  if ((await getUserPlan(assistant.personId)) === "free") return { error: "plan_required" };
  if (!(await placeOf(assistant.id))) return { error: "not_published" };
  try {
    const customerId = (await numberOfAssistant(assistant.id))?.customerId ?? (await customerFor(assistant.id, assistant.name));
    await beginNumber({ assistantId: assistant.id, customerId, hookKey: randomBytes(24).toString("base64url"), hookSecret: encryptToken(randomBytes(32).toString("base64url")), locale });
    return { url: await connectionPage({ customerId, backTo: `${siteUrl()}/${locale}/assistant/${encodeURIComponent(assistant.slug)}`, locale }) };
  } catch (err) {
    return down(err);
  }
}

/** Looks whether the person finished, and starts listening if so. */
export async function finishConnecting(assistantId: string): Promise<{ readonly view: WhatsappView | null } | { readonly error: ConnectError }> {
  const row = await numberOfAssistant(assistantId);
  if (!row || row.numberId) return { view: await whatsappView(assistantId) };
  try {
    const number = await numberOf(row.customerId);
    if (!number) return { view: { number: null } };
    await listen(number.id, `${siteUrl()}/api/whatsapp/${row.hookKey}`, decryptToken(row.hookSecret));
    if (!(await finishNumber(assistantId, number, new Date()))) return { error: "number_taken" };
    return { view: { number: number.display } };
  } catch (err) {
    return down(err);
  }
}

/** It stops answering at once; the intermediary is told after, best effort. */
export async function disconnectWhatsapp(assistantId: string): Promise<void> {
  const row = await numberOfAssistant(assistantId);
  if (!row) return;
  await deleteNumber(assistantId);
  await forget(row.customerId, row.numberId).catch((err) => console.error(`[whatsapp] customer ${row.customerId} is still at the intermediary, where it costs`, err));
}
