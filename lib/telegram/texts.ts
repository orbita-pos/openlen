// WHAT THE BOT ITSELF SAYS (not the assistant), in the language it was connected in: `ownAssistant.telegram.bot` of
// `messages/<locale>/panelsChat.json`.
import { createTranslator } from "next-intl";

import de from "@/messages/de/panelsChat.json";
import en from "@/messages/en/panelsChat.json";
import es from "@/messages/es/panelsChat.json";
import fr from "@/messages/fr/panelsChat.json";
import it from "@/messages/it/panelsChat.json";
import ja from "@/messages/ja/panelsChat.json";
import ko from "@/messages/ko/panelsChat.json";
import nl from "@/messages/nl/panelsChat.json";
import pt from "@/messages/pt/panelsChat.json";
import zh from "@/messages/zh/panelsChat.json";
import { idiomaDelCorreo } from "@/lib/projects/correos-del-proyecto";

export const PANELS_CHAT = { de, en, es, fr, it, ja, ko, nl, pt, zh } as const;

export type BotText = "code" | "paired" | "status" | "helloCommand" | "waiting" | "failed" | "failedWhy" | "noCredits" | "interrupted";

export function botText(locale: string, key: BotText, values: Record<string, string> = {}): string {
  const l = idiomaDelCorreo(locale);
  const t = createTranslator({ locale: l, messages: PANELS_CHAT[l], namespace: "ownAssistant.telegram.bot" }) as unknown as (k: string, v: Record<string, string>) => string;
  return t(key, values);
}
