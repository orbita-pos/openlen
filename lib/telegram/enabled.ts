import { assistantsEnabled } from "@/lib/assistants/enabled";

type Env = Readonly<Record<string, string | undefined>>;

/** Telegram for a person's own assistants: on for everybody with OPENLEN_TELEGRAM=1, or for the people in
 *  OPENLEN_TELEGRAM_ONLY_USERS. OPENLEN_TELEGRAM=0 turns it off for all. */
export function telegramEnabled(personId: string, env: Env = process.env): boolean {
  const on = env.OPENLEN_TELEGRAM?.trim();
  if (on === "0" || !assistantsEnabled(env)) return false;
  return on === "1" || (env.OPENLEN_TELEGRAM_ONLY_USERS ?? "").split(",").some((id) => id.trim() !== "" && id.trim() === personId);
}
