import { assistantsEnabled } from "@/lib/assistants/enabled";

type Env = Readonly<Record<string, string | undefined>>;

/** WhatsApp for the customers of a person's assistant. Off without the intermediary's key; then on for everybody with
 *  OPENLEN_WHATSAPP=1 or for the people in OPENLEN_WHATSAPP_ONLY_USERS. OPENLEN_WHATSAPP=0 turns it off for all: every
 *  connected number costs OpenLen each month. */
export function whatsappEnabled(personId: string, env: Env = process.env): boolean {
  const on = env.OPENLEN_WHATSAPP?.trim();
  if (on === "0" || !env.KAPSO_API_KEY?.trim() || !assistantsEnabled(env)) return false;
  return on === "1" || (env.OPENLEN_WHATSAPP_ONLY_USERS ?? "").split(",").some((id) => id.trim() !== "" && id.trim() === personId);
}
