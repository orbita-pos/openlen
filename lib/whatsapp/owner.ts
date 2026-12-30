// THE OWNER IN A CHAT, from Conversaciones: what the page knows of it, answering there, and giving it back.
import "server-only";

import { and, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { MAX_MESSAGE } from "@/lib/telegram/text";

import { sendText, WhatsappError } from "./kapso";
import { isOpen, isQuiet, ownerWrote } from "./run";
import { chatsOfVisitors, numberOfAssistant, setOwnerAt, type ChatRow } from "./store";

export interface WhatsappChatView {
  readonly name: string | null;
  readonly phone: string | null;
  /** The assistant is staying quiet: its owner wrote there. */
  readonly quiet: boolean;
  /** WhatsApp still lets the business write to them. */
  readonly open: boolean;
}

export async function whatsappChats(assistantId: string, visitorIds: readonly string[], now = Date.now()): Promise<Map<string, WhatsappChatView>> {
  const chats = await chatsOfVisitors(assistantId, visitorIds);
  return new Map([...chats].map(([id, c]) => [id, { name: c.name, phone: c.phone ? `+${c.phone}` : null, quiet: isQuiet(c, now), open: isOpen(c, now) }]));
}

async function chatOfVisit(assistantId: string, visitId: string): Promise<ChatRow | null> {
  const v = schema.assistantVisits;
  const [visit] = await db.select({ visitorId: v.visitorId }).from(v).where(and(eq(v.id, visitId), eq(v.assistantId, assistantId))).limit(1);
  return visit ? ((await chatsOfVisitors(assistantId, [visit.visitorId])).get(visit.visitorId) ?? null) : null;
}

export type OwnerReply = "sent" | "not_found" | "empty" | "closed" | "whatsapp_down";

export async function ownerReplies(assistantId: string, visitId: string, typed: string): Promise<OwnerReply> {
  const text = typed.trim();
  if (!text || text.length > MAX_MESSAGE) return "empty";
  const chat = await chatOfVisit(assistantId, visitId);
  const number = chat && (await numberOfAssistant(assistantId));
  if (!chat || !number?.numberId) return "not_found";
  if (!isOpen(chat, Date.now())) return "closed";
  try {
    await sendText(number.numberId, chat, text);
  } catch (err) {
    if (!(err instanceof WhatsappError)) throw err;
    console.error("[whatsapp] the owner's message did not go", err.message);
    return "whatsapp_down";
  }
  await ownerWrote(assistantId, chat, text, new Date());
  return "sent";
}

/** The assistant answers there again. */
export async function giveBack(assistantId: string, visitId: string): Promise<boolean> {
  const chat = await chatOfVisit(assistantId, visitId);
  if (!chat) return false;
  await setOwnerAt(chat.id, null);
  return true;
}
