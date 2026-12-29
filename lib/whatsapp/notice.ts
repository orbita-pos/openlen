// «A CUSTOMER IS WAITING FOR YOU»: they asked for a person, or the assistant couldn't answer. A push, or an email when no
// push goes, at most once a day for each chat, in the language the number was connected in
// (`ownAssistant.whatsapp.notice` of `messages/<locale>/panelsChat.json`).
import "server-only";

import { createTranslator } from "next-intl";

import type { AssistantRow } from "@/lib/assistants/store";
import { scheduleNotification } from "@/lib/notifications/dispatch";
import { idiomaDelCorreo } from "@/lib/projects/correos-del-proyecto";
import { PANELS_CHAT } from "@/lib/telegram/texts";

import type { ChatRow, NumberRow } from "./store";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://openlen.com").replace(/\/+$/, "");

export async function tellOwner(assistant: AssistantRow, number: NumberRow, chat: ChatRow): Promise<void> {
  try {
    const locale = idiomaDelCorreo(number.locale);
    const t = createTranslator({ locale, messages: PANELS_CHAT[locale], namespace: "ownAssistant.whatsapp.notice" }) as unknown as (k: string, v: Record<string, string>) => string;
    const values = { name: assistant.name, who: chat.name ?? (chat.phone ? `+${chat.phone}` : "WhatsApp"), url: `${siteUrl()}/${locale}/assistant/${encodeURIComponent(assistant.slug)}` };
    await scheduleNotification(
      {
        type: "assistant_summary",
        projectId: assistant.homeProjectId,
        recipientUserId: assistant.personId,
        assistantId: assistant.id,
        assistantName: assistant.name,
        assistantSlug: assistant.slug,
        locale,
        title: assistant.name,
        push: t("push", values),
        emailSubject: t("push", values),
        emailText: t("email", values),
      },
      `assistant-whatsapp:${chat.id}:${new Date().toISOString().slice(0, 10)}`,
    );
  } catch (err) {
    console.warn("[whatsapp] the owner could not be told", err);
  }
}
