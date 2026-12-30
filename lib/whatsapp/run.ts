// A CUSTOMER WRITES TO THE BUSINESS'S WHATSAPP, from the call to the answer. It is written down first; then the turn of
// a page's visitor answers it (lib/assistants/visitor/turn.ts), with its limits, its cap and its place in Conversaciones.
// Each chat goes one thing at a time. When the owner writes there, from their phone or from OpenLen, the assistant stops
// at once and stays quiet for a while: two never answer the same person.
import "server-only";

import { assistantById, type AssistantRow } from "@/lib/assistants/store";
import type { AssistantTone } from "@/lib/assistants/names";
import { visitorMessage } from "@/lib/assistants/visitor/definition";
import { saveVisit, visitOf, type VisitLine } from "@/lib/assistants/visitor/store";
import { kept, runVisitorTurn } from "@/lib/assistants/visitor/turn";
import type { Message } from "@/lib/ai-gateway";
import { checkAndConsume, getUserPlan } from "@/lib/limits";
import { sanitizeUserMessage } from "@/lib/site-assistant/prompt";
import { plainText, splitMessage } from "@/lib/telegram/text";
import { noteWords } from "@/lib/voz/note-words";

import { whatsappEnabled } from "./enabled";
import { downloadAudio, sendText, showTyping, WhatsappError, type WhatsappEvent } from "./kapso";
import { tellOwner } from "./notice";
import { placeOf, type Place } from "./place";
import { chatById, chatWith, countSentPart, forgetOldChats, leftByRestart, markDone, numberOfAssistant, recordEvent, saveReply, setOwnerAt, takeMessages, waitingMessages, type ChatRow, type MessageRow, type NumberRow } from "./store";

/** People write in several short messages: it waits for the rest. */
const GATHER_MS = 2_500;
/** How long the assistant stays quiet in a chat after its owner writes there. */
export const QUIET_MS = 12 * 3_600_000;
/** WhatsApp lets a business write freely this long after the customer's last message. */
export const OPEN_MS = 24 * 3_600_000;
/** After a restart, what has waited longer is left to the owner: a late answer looks like a mistake. */
const STALE_MS = 3_600_000;
const MINUTE = 60_000;
/** Several messages together, or a voice note: longer than what fits the bubble's box. */
const MAX_WORDS = 2_000;
/** The bubble's own limits, by chat: two robots talking to each other stop here. */
const LIMITS = [
  { windowMs: MINUTE, max: 8, label: "burst" },
  { windowMs: 60 * MINUTE, max: 40, label: "hourly" },
  { windowMs: 24 * 60 * MINUTE, max: 120, label: "daily" },
];

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isQuiet = (chat: Pick<ChatRow, "ownerAt">, now: number) => chat.ownerAt !== null && now - chat.ownerAt.getTime() < QUIET_MS;
export const isOpen = (chat: Pick<ChatRow, "lastInboundAt">, now: number) => chat.lastInboundAt !== null && now - chat.lastInboundAt.getTime() < OPEN_MS;

/** What each chat is doing, one thing after another. */
const doing = new Map<string, Promise<void>>();
/** The answer being thought of in a chat. */
const thinking = new Map<string, AbortController>();

function inOrder(chatId: string, work: () => Promise<void>): Promise<void> {
  const next = (doing.get(chatId) ?? Promise.resolve()).then(work).catch((err) => console.error("[whatsapp] a chat could not go on", err));
  doing.set(chatId, next);
  void next.then(() => doing.get(chatId) === next && doing.delete(chatId));
  return next;
}

/** What a call says. Returns once it is safely written down. */
export async function receive(number: NumberRow, events: readonly WhatsappEvent[]): Promise<void> {
  for (const ev of events) {
    // Before it was connected, those chats were only the owner's.
    if (!number.connectedAt || ev.at.getTime() < number.connectedAt.getTime() - MINUTE) continue;
    const chat = await chatWith(number.assistantId, ev.contact, ev.name);
    if (!(await recordEvent(chat.id, ev))) continue;
    if (ev.by === "owner") await ownerWrote(number.assistantId, chat, ev.text, ev.at);
    else void inOrder(chat.id, () => answerChat(chat.id));
  }
}

/** The owner's words, wherever they wrote them: the assistant steps aside and will know what was said. */
export async function ownerWrote(assistantId: string, chat: ChatRow, text: string, at: Date): Promise<void> {
  await setOwnerAt(chat.id, at);
  thinking.get(chat.id)?.abort(new Error("the owner is answering"));
  await inOrder(chat.id, () => keepLines(assistantId, chat.visitorId, [{ role: "assistant", by: "owner", text, at: at.toISOString() }]));
}

/** Adds to the visit what was said without the assistant. */
async function keepLines(assistantId: string, visitorId: string, lines: VisitLine[]): Promise<void> {
  const projectId = (await placeOf(assistantId))?.projectId ?? (await assistantById(assistantId))?.homeProjectId;
  if (!projectId) return;
  const prior = ((await visitOf(assistantId, projectId, visitorId))?.transcript ?? []) as Message[];
  const said = lines.map((l): Message => (l.role === "visitor" ? { role: "user", content: visitorMessage(l.text) } : { role: "assistant", content: l.text }));
  await saveVisit({
    assistantId,
    projectId,
    visitorId,
    transcript: kept([...prior, ...said]),
    newLines: lines,
    centicredits: 0,
    handedOff: false,
    at: new Date(),
    messages: lines.filter((l) => l.role === "visitor").length,
  });
}

async function wordsOf(number: NumberRow, rows: readonly MessageRow[], locale: string): Promise<string> {
  const texts: string[] = [];
  for (const row of rows) {
    const audio = row.audioId && number.numberId ? await downloadAudio(number.numberId, row.audioId).catch(() => null) : null;
    const words = audio ? await noteWords(audio.bytes, audio.mime, locale) : null;
    texts.push(words ? `🎤 ${words}` : row.text);
  }
  return sanitizeUserMessage(texts.join("\n"), MAX_WORDS);
}

async function answerChat(chatId: string): Promise<void> {
  if ((await waitingMessages(chatId)).length === 0) return;
  await pause(GATHER_MS);
  const chat = await chatById(chatId);
  const number = chat && (await numberOfAssistant(chat.assistantId));
  const assistant = chat && (await assistantById(chat.assistantId));
  const rows = await waitingMessages(chatId);
  const first = rows[0];
  if (!chat || !number?.numberId || !assistant || !first) return;
  await takeMessages(rows.map((r) => r.id), first.id);
  void forgetOldChats(assistant.id).catch(() => {});

  const place = await placeOf(assistant.id);
  const message = await wordsOf(number, rows, place?.locale ?? number.locale);
  const at = rows[rows.length - 1]!.at;
  const alone = async (tell: boolean) => {
    await keepLines(assistant.id, chat.visitorId, [{ role: "visitor", text: message, at: at.toISOString() }]);
    await markDone(first.id);
    if (tell) await tellOwner(assistant, number, chat);
  };
  if (!message) return markDone(first.id);
  // Read again: the owner may have written while the voice note became words.
  const quiet = isQuiet((await chatById(chatId)) ?? chat, Date.now());
  if (quiet || !whatsappEnabled(assistant.personId) || (await getUserPlan(assistant.personId)) === "free") return alone(false);
  if (!place || Date.now() - at.getTime() > STALE_MS) return alone(true);
  if (!(await checkAndConsume(`whatsapp:${chatId}`, LIMITS)).ok) return alone(false);
  await think(assistant, number, chat, place, rows, message, alone);
}

async function think(assistant: AssistantRow, number: NumberRow, chat: ChatRow, place: Place, rows: readonly MessageRow[], message: string, alone: (tell: boolean) => Promise<void>): Promise<void> {
  const turnId = rows[0]!.id;
  void showTyping(number.numberId!, rows[rows.length - 1]!.waId).catch(() => {});
  const stop = new AbortController();
  thinking.set(chat.id, stop);
  try {
    const r = await runVisitorTurn({
      projectId: place.projectId,
      ownerId: assistant.personId,
      // What an agent with a file remembers is its owner's; its customers hear what it may tell them (as in the bubble).
      assistant: { id: assistant.id, name: assistant.name, slug: assistant.slug, tone: assistant.tone as AssistantTone, memory: assistant.agentType ? assistant.customerNote : assistant.memory },
      businessName: place.businessName,
      knowledge: place.knowledge,
      siteLocale: place.locale,
      visitorId: chat.visitorId,
      message,
      handoffAvailable: false,
      publicData: place.publicData,
      ...(place.otherSites.length ? { otherSites: place.otherSites } : {}),
      whatsapp: { site: place.site },
      signal: stop.signal,
    });
    // Out of credits or over the month's cap: its owner was told already, and WhatsApp is still in their hand.
    if (r.kind !== "reply") return await alone(r.kind === "busy");
    if (stop.signal.aborted) return await markDone(turnId);
    const text = plainText(r.text);
    if (!text) return await markDone(turnId).then(() => tellOwner(assistant, number, chat));
    await saveReply(turnId, text);
    const arrived = await send(number, chat, turnId, text, 0);
    if (r.intent !== "answer" || !arrived) await tellOwner(assistant, number, chat);
  } catch (err) {
    if (!stop.signal.aborted) console.error("[whatsapp] a customer could not be answered", err);
    await alone(!stop.signal.aborted);
  } finally {
    thinking.delete(chat.id);
  }
}

const RETRY_AFTER_MS = [2_000, 10_000];
/** It may work in a moment; anything else is a refusal. */
const later = (err: unknown) => !(err instanceof WhatsappError) || err.status === 0 || err.status === 429 || err.status >= 500;

/** Sends the answer, or what was missing of it, and closes the turn. False when it couldn't go whole. */
async function send(number: NumberRow, chat: ChatRow, turnId: string, text: string, from: number): Promise<boolean> {
  try {
    for (const part of splitMessage(text).slice(from)) {
      for (const wait of [...RETRY_AFTER_MS, null]) {
        try {
          await sendText(number.numberId!, chat, part);
          break;
        } catch (err) {
          if (wait === null || !later(err)) throw err;
          await pause(wait);
        }
      }
      await countSentPart(turnId);
    }
    return true;
  } catch (err) {
    console.error("[whatsapp] the answer did not go whole", err);
    return false;
  } finally {
    await markDone(turnId);
  }
}

/** When this process began: what was written before, nobody here is answering. */
const STARTED_AT = new Date();
let resuming: Promise<void> | null = null;

/** What a restart left on its way goes on. Once per process; never throws. */
export function resumeWhatsapp(): Promise<void> {
  if (!process.env.KAPSO_API_KEY?.trim() || process.env.OPENLEN_WHATSAPP?.trim() === "0") return Promise.resolve();
  resuming ??= (async () => {
    const { replies, chats } = await leftByRestart(STARTED_AT);
    for (const row of replies) {
      const chat = await chatById(row.chatId);
      const number = chat && (await numberOfAssistant(chat.assistantId));
      if (!chat || !number?.numberId) continue;
      void inOrder(chat.id, async () => {
        const fresh = Date.now() - row.at.getTime() < STALE_MS && !isQuiet(chat, Date.now());
        if (fresh) await send(number, chat, row.turnId!, row.reply!, row.sentParts);
        else await markDone(row.turnId!);
      });
    }
    for (const id of chats) void inOrder(id, () => answerChat(id));
  })().catch((err) => console.error("[whatsapp] what a restart left could not be resumed", err));
  return resuming;
}
