import { assistantsEnabled } from "@/lib/assistants/enabled";

/** Telegram for the person's own assistants: on unless OPENLEN_TELEGRAM is exactly "0". */
export function telegramEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return assistantsEnabled(env) && env.OPENLEN_TELEGRAM !== "0";
}
