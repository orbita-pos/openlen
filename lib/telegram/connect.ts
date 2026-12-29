// CONNECTING AN ASSISTANT TO A TELEGRAM BOT OF THE PERSON'S, as Claude Code does it: they make the bot with @BotFather and
// paste its token; they write to it and it answers with a code; the code typed in OpenLen pairs them. Claude Code asks
// Telegram for messages from the person's computer; OpenLen is a server, so Telegram calls it (a webhook with a secret).
import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { decryptToken, encryptToken } from "@/lib/integrations/crypto";

import { BOT_TOKEN, TelegramError, callTelegram, type BotUser } from "./api";
import { pairedBy } from "./gate";
import { allowPerson, botOfAssistant, botServesAnother, deleteBot, saveBot, type BotRow } from "./store";
import { botText } from "./texts";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://openlen.com").replace(/\/+$/, "");
const hookBase = () => `${siteUrl()}/api/telegram/`;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Whether the call carries the secret given to Telegram for that bot. */
export function hookSecretMatches(bot: Pick<BotRow, "hookSecretHash">, given: string | null): boolean {
  return given !== null && timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(bot.hookSecretHash));
}

/** What the page may know: never the token. */
export interface TelegramView {
  readonly username: string;
  /** Who it answers; null while no code was typed. */
  readonly person: string | null;
}

export async function telegramView(assistantId: string): Promise<TelegramView | null> {
  const bot = await botOfAssistant(assistantId);
  return bot ? { username: bot.botUsername, person: bot.allowedId === null ? null : (bot.allowedName ?? bot.allowedId) } : null;
}

export type ConnectError = "bad_token" | "bot_taken" | "bot_in_use" | "telegram_down";
export type ConnectResult = { readonly ok: true; readonly view: TelegramView } | { readonly ok: false; readonly error: ConnectError };

const refused = (err: unknown): ConnectResult => {
  // 401 and 404 are Telegram's «no such bot»: a mistyped or revoked token.
  if (err instanceof TelegramError) return { ok: false, error: err.code === 401 || err.code === 404 ? "bad_token" : "telegram_down" };
  throw err;
};

export async function connectBot(assistantId: string, typed: string, locale: string): Promise<ConnectResult> {
  const token = typed.trim();
  if (!BOT_TOKEN.test(token)) return { ok: false, error: "bad_token" };
  let me: BotUser;
  try {
    me = await callTelegram<BotUser>(token, "getMe");
    // A bot that already works for another service would stop doing it.
    const hook = await callTelegram<{ url?: string }>(token, "getWebhookInfo");
    if (hook.url && !hook.url.startsWith(hookBase())) return { ok: false, error: "bot_in_use" };
  } catch (err) {
    return refused(err);
  }
  if (await botServesAnother(String(me.id), assistantId)) return { ok: false, error: "bot_taken" };
  const before = await botOfAssistant(assistantId);
  const hookKey = randomBytes(24).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const username = me.username ?? String(me.id);
  await saveBot({ assistantId, botId: String(me.id), botUsername: username, token: encryptToken(token), hookKey, hookSecretHash: sha256(secret), locale });
  if (before && before.botId !== String(me.id)) await silence(before);
  try {
    await callTelegram(token, "setWebhook", {
      url: `${hookBase()}${hookKey}`,
      secret_token: secret,
      allowed_updates: ["message"],
      // One at a time and in order; what was written to it before is not for this assistant.
      max_connections: 1,
      drop_pending_updates: true,
    });
  } catch (err) {
    await deleteBot(assistantId, hookKey);
    return refused(err);
  }
  return { ok: true, view: { username, person: null } };
}

/** The code the bot sent, typed in OpenLen by the assistant's owner. */
export async function pairPerson(assistantId: string, code: string): Promise<TelegramView | null> {
  const bot = await botOfAssistant(assistantId);
  const person = bot && bot.allowedId === null ? pairedBy(bot.pending, code, Date.now()) : null;
  if (!bot || !person || !(await allowPerson(bot.hookKey, { id: person.senderId, name: person.senderName }))) return null;
  // In a private chat the chat's id is the person's.
  await callTelegram(decryptToken(bot.token), "sendMessage", { chat_id: person.senderId, text: botText(bot.locale, "paired") }).catch((err) =>
    console.warn("[telegram] the bot could not say it is paired", err),
  );
  return { username: bot.botUsername, person: person.senderName };
}

/** Telegram stops calling us for that bot. Best effort: with its row gone, what still arrives is ignored. */
async function silence(bot: BotRow): Promise<void> {
  try {
    await callTelegram(decryptToken(bot.token), "deleteWebhook", { drop_pending_updates: true });
  } catch (err) {
    console.warn("[telegram] the webhook could not be removed", err);
  }
}

export async function disconnectBot(assistantId: string): Promise<void> {
  const bot = await botOfAssistant(assistantId);
  if (!bot) return;
  await deleteBot(assistantId, bot.hookKey);
  await silence(bot);
}
