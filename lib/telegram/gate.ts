// WHO THE BOT LISTENS TO, as Claude Code's Telegram channel (`gate` in its server.ts): a stranger gets a pairing code and
// their message is dropped; the code only counts typed in OpenLen, by the assistant's owner. Once somebody is paired the
// bot is theirs alone, and it doesn't answer anybody else.
import { randomBytes } from "node:crypto";

/** A code not yet typed in OpenLen. */
export interface PendingPair {
  readonly code: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly expiresAt: number;
  /** How many times the bot told them: twice at most. */
  readonly replies: number;
}

const CODE_MS = 60 * 60_000;
const MAX_PENDING = 3;
const MAX_REPLIES = 2;

export type Gate = { readonly action: "deliver" } | { readonly action: "drop" } | { readonly action: "pair"; readonly code: string; readonly pending: PendingPair[] };

export function gate(
  bot: { readonly allowedId: string | null; readonly pending: readonly PendingPair[] },
  sender: { readonly id: string; readonly name: string },
  now: number,
  newCode: () => string = () => randomBytes(3).toString("hex"),
): Gate {
  if (bot.allowedId !== null) return { action: bot.allowedId === sender.id ? "deliver" : "drop" };
  const pending = bot.pending.filter((p) => p.expiresAt > now);
  const known = pending.find((p) => p.senderId === sender.id);
  if (known) {
    if (known.replies >= MAX_REPLIES) return { action: "drop" };
    return { action: "pair", code: known.code, pending: pending.map((p) => (p === known ? { ...p, replies: p.replies + 1 } : p)) };
  }
  if (pending.length >= MAX_PENDING) return { action: "drop" };
  const code = newCode();
  return { action: "pair", code, pending: [...pending, { code, senderId: sender.id, senderName: sender.name, expiresAt: now + CODE_MS, replies: 1 }] };
}

/** Whose code it is, or null: wrong or expired. */
export function pairedBy(pending: readonly PendingPair[], typed: string, now: number): PendingPair | null {
  const code = typed.trim().toLowerCase();
  return pending.find((p) => p.code === code && p.expiresAt > now) ?? null;
}
