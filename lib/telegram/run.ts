// A MESSAGE WRITTEN TO AN ASSISTANT ON TELEGRAM, from Telegram's call to its answer. It is written down first, then the
// assistant's turn runs in its own chat, as if its owner had written there; what they write meanwhile waits and is
// answered together, as Claude Code does with what arrives while it works. The answer is saved before it is sent and its
// pieces are counted, so a restart sends what was missing and never runs a turn twice.
import "server-only";

import { asksTheOwner } from "@/lib/agent/ask-user-question";
import { deliveryStore } from "@/lib/agent/skills/deliveries";
import { presentedAttachments } from "@/lib/agent/skills/present-attachments";
import { launchTelegramTurns, type FalloDelTurno, type Tarjetas, type TelegramTurn } from "@/lib/agent/turnos-desde-el-servidor";
import { assistantById } from "@/lib/assistants/store";
import { decryptToken } from "@/lib/integrations/crypto";
import { AUTHENTICATE_TOOL, SUGGEST_CONNECTORS_TOOL } from "@/lib/mcp-connectors/tool-names";
import { MAX_FILES_PER_MESSAGE } from "@/lib/projects/chat-files";
import { MAX_PHOTOS_PER_MESSAGE } from "@/lib/projects/chat-photos";
import { waitingFrom } from "@/lib/scheduled-tasks/waiting";
import { MAX_PROMPT } from "@/lib/workspace-v2/comentarios-de-lineas";

import { TelegramError, callTelegram, sendTelegramFile } from "./api";
import { telegramEnabled } from "./enabled";
import { bringFile } from "./files";
import { gate } from "./gate";
import { readUpdate, type InboundMessage } from "./inbound";
import { botOfAssistant, countSentPart, leftByRestart, markDone, recordMessage, savePending, saveReply, takeMessages, waitingMessages, type BotRow, type MessageRow } from "./store";
import { plainText, splitMessage } from "./text";
import { botText } from "./texts";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://openlen.com").replace(/\/+$/, "");

/** «typing…» lasts five seconds on the person's phone. */
const TYPING_EVERY_MS = 4_500;
/** Pictures sent together come as one message each, a moment apart. */
const ALBUM_WAIT_MS = 1_500;
/** Never typing for longer than a turn may wait and run. */
const TYPING_MAX_MS = 60 * 60_000;

const typing = new Map<string, () => void>();

/** Shows «typing…» until the assistant answers. */
function showTyping(assistantId: string, token: string, chatId: string): void {
  if (typing.has(assistantId)) return;
  const tell = () => void callTelegram(token, "sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
  tell();
  const timer = setInterval(tell, TYPING_EVERY_MS);
  timer.unref?.();
  const end = setTimeout(() => stopTyping(assistantId), TYPING_MAX_MS);
  end.unref?.();
  typing.set(assistantId, () => (clearInterval(timer), clearTimeout(end)));
}

function stopTyping(assistantId: string): void {
  typing.get(assistantId)?.();
  typing.delete(assistantId);
}

const say = (bot: BotRow, chatId: string, text: string) =>
  callTelegram(decryptToken(bot.token), "sendMessage", { chat_id: chatId, text }).catch((err) => console.warn("[telegram] the bot could not answer", err));

/** Telegram's own commands, as in Claude Code's channel: they never reach the assistant. */
const COMMAND = /^\/(start|help|status)(@\w+)?(\s|$)/i;

/** An update for that bot. Returns once it is safely written down. */
export async function receiveUpdate(bot: BotRow, update: unknown): Promise<void> {
  const msg = readUpdate(update);
  if (!msg) return;
  const verdict = gate(bot, msg.sender, Date.now());
  if (verdict.action === "drop") return;
  if (verdict.action === "pair") {
    await savePending(bot.hookKey, verdict.pending);
    void say(bot, msg.chatId, botText(bot.locale, "code", { code: verdict.code }));
    return;
  }
  const command = COMMAND.exec(msg.text)?.[1]?.toLowerCase();
  if (command) {
    void say(bot, msg.chatId, botText(bot.locale, command === "status" ? "status" : "helloCommand", { person: bot.allowedName ?? "" }));
    return;
  }
  if (!(await recordMessage(bot.assistantId, msg))) return;
  showTyping(bot.assistantId, decryptToken(bot.token), msg.chatId);
  wake(bot.assistantId, msg);
}

function wake(assistantId: string, msg?: Pick<InboundMessage, "album">): void {
  void (async () => {
    if (msg?.album) await new Promise((r) => setTimeout(r, ALBUM_WAIT_MS));
    const assistant = await assistantById(assistantId);
    if (!assistant || !telegramEnabled(assistant.personId)) return stopTyping(assistantId);
    await launchTelegramTurns({
      userId: assistant.personId,
      projectId: assistant.homeProjectId,
      assistantId,
      next: () => nextTurn(assistantId, assistant.homeProjectId),
    });
  })().catch((err) => {
    stopTyping(assistantId);
    console.error("[telegram] the message could not be answered", err);
  });
}

/** The first messages waiting that fit in one: their photos and files have the chat's limits. */
export function thatFit(rows: readonly MessageRow[]): MessageRow[] {
  const out: MessageRow[] = [];
  let [photos, files, length] = [0, 0, 0];
  for (const row of rows) {
    if (row.file?.kind === "photo" || row.file?.mime?.startsWith("image/")) photos++;
    else if (row.file && row.file.kind !== "voice" && row.file.kind !== "sticker") files++;
    length += row.text.length + 200;
    if (out.length > 0 && (photos > MAX_PHOTOS_PER_MESSAGE || files > MAX_FILES_PER_MESSAGE || length > MAX_PROMPT / 2)) break;
    out.push(row);
  }
  return out;
}

/** What the model reads before the message. */
export function contextForModel(missing: readonly string[]): string {
  const lost = missing.length > 0 ? ` They also sent what doesn't reach you: ${missing.join("; ")}.` : "";
  return `[Sent from Telegram. They read your final reply there, not this screen: write plain text, short, with no Markdown. Files you deliver with \`present\` reach them. A card can only be pressed in OpenLen: if one waits for them, say so.${lost}]`;
}

async function nextTurn(assistantId: string, projectId: string): Promise<TelegramTurn | null> {
  const bot = await botOfAssistant(assistantId);
  const rows = bot?.allowedId ? thatFit(await waitingMessages(assistantId)) : [];
  const first = rows[0];
  if (!bot || !first) {
    stopTyping(assistantId);
    return null;
  }
  await takeMessages(rows.map((r) => r.id), first.id);
  const token = decryptToken(bot.token);
  showTyping(assistantId, token, first.chatId);

  const texts: string[] = [];
  const missing: string[] = [];
  const attachedImages: { url: string }[] = [];
  const attachedFiles: { url: string; name: string; size: number }[] = [];
  for (const row of rows) {
    let text = row.text;
    if (row.file) {
      const got = await bringFile(token, projectId, bot.locale, row.file);
      if (got.as === "photo") attachedImages.push({ url: got.url });
      else if (got.as === "file") {
        attachedFiles.push({ url: got.url, name: got.name, size: got.size });
        text ||= `(${got.name})`;
      } else if (got.as === "words") text = [text, got.text].filter(Boolean).join("\n");
      else {
        missing.push(got.note);
        text ||= `(${row.file.name ?? row.file.kind})`;
      }
    }
    if (text) texts.push(text);
  }
  const { chatId } = first;
  return {
    filaId: first.id,
    texto: texts.join("\n\n"),
    context: contextForModel(missing),
    body: { idioma: bot.locale, dispositivo: "mobile", drawsVisuals: false, attachedImages, attachedFiles },
    reply: (text, cards) => answer(bot, chatId, first.id, text, cards),
    fail: (fallo) => send(bot, chatId, first.id, failurePhrase(bot.locale, fallo)),
  };
}

function failurePhrase(locale: string, fallo: FalloDelTurno | null): string {
  if (fallo?.code === "no_credits") return botText(locale, "noCredits");
  return fallo ? botText(locale, "failedWhy", { why: fallo.motivo.slice(0, 300) }) : botText(locale, "failed");
}

/** A card that needs a press: a question doesn't, they answer it by writing. */
function waitsInOpenLen(cards: Tarjetas): boolean {
  return cards.some((c) => c.tool === SUGGEST_CONNECTORS_TOOL || c.tool.endsWith(`__${AUTHENTICATE_TOOL}`)) || waitingFrom(cards.filter((c) => !asksTheOwner(c.tool))).length > 0;
}

async function answer(bot: BotRow, chatId: string, turnId: string, text: string, cards: Tarjetas): Promise<void> {
  const assistant = await assistantById(bot.assistantId);
  const store = deliveryStore();
  const { attachments, links } = assistant
    ? await presentedAttachments(assistant.homeProjectId, cards, async (key) => (await store?.get(key)) ?? null, siteUrl())
    : { attachments: [], links: [] };
  const waiting = assistant && waitsInOpenLen(cards) ? botText(bot.locale, "waiting", { url: `${siteUrl()}/${bot.locale}/assistant/${encodeURIComponent(assistant.slug)}` }) : "";
  const whole = [plainText(text), ...links, waiting].filter(Boolean).join("\n\n");
  await send(bot, chatId, turnId, whole || (attachments.length > 0 ? "" : botText(bot.locale, "failed")), attachments);
}

const RETRY_AFTER_MS = [2_000, 10_000];
const unanswered = (err: unknown) => !(err instanceof TelegramError) || err.code === 0 || err.code === 429 || err.code >= 500;

/** Tries again when Telegram doesn't answer; what it refuses is refused. */
async function insist(send: () => Promise<unknown>): Promise<void> {
  for (const wait of [...RETRY_AFTER_MS, null]) {
    try {
      await send();
      return;
    } catch (err) {
      if (wait === null || !unanswered(err)) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Sends the answer and closes the turn. What Telegram refuses for good (the bot was blocked) is closed too; when it
 *  doesn't answer, the rest goes after the next restart. */
async function send(bot: BotRow, chatId: string, turnId: string, text: string, files: readonly { filename: string; content: Buffer }[] = [], from = 0): Promise<void> {
  stopTyping(bot.assistantId);
  const token = decryptToken(bot.token);
  if (from === 0) await saveReply(turnId, text);
  try {
    for (const part of splitMessage(text).slice(from)) {
      await insist(() => callTelegram(token, "sendMessage", { chat_id: chatId, text: part }));
      await countSentPart(turnId);
    }
    for (const file of files) await insist(() => sendTelegramFile(token, chatId, file));
  } catch (err) {
    console.warn("[telegram] the answer did not go whole", err);
    if (unanswered(err)) return;
  }
  await markDone(turnId);
}

/** When this process began: what was written before, nobody here is answering. */
const STARTED_AT = new Date();
let resuming: Promise<void> | null = null;

/** What a restart left on its way: an answer half sent goes on; a turn that was cut says so (it may have done things, so
 *  it isn't repeated); a message no turn had taken is answered now. Once per process; never throws. */
export function resumeTelegram(): Promise<void> {
  if (process.env.OPENLEN_TELEGRAM?.trim() === "0") return Promise.resolve();
  resuming ??= (async () => {
    const { turns, waiting } = await leftByRestart(STARTED_AT);
    for (const row of turns) {
      const bot = await botOfAssistant(row.assistantId);
      const personId = bot && (await assistantById(row.assistantId))?.personId;
      if (!personId || !telegramEnabled(personId)) continue;
      if (row.reply !== null) await send(bot, row.chatId, row.id, row.reply, [], row.sentParts);
      else await send(bot, row.chatId, row.id, botText(bot.locale, "interrupted"));
    }
    for (const assistantId of waiting) wake(assistantId);
  })().catch((err) => console.error("[telegram] what a restart left could not be resumed", err));
  return resuming;
}
