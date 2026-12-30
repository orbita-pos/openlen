"use client";

// ANSWERING A CUSTOMER'S WHATSAPP from Conversaciones. Writing there makes the assistant step aside; a button lets her
// answer again.
import { useTranslations } from "next-intl";
import { useState } from "react";

import type { WhatsappChatView } from "@/lib/whatsapp/owner";

import { HER_PRIMARY } from "./her-sheet";

export function WhatsappReply({ assistantId, visitId, name, chat, onChanged }: { assistantId: string; visitId: string; name: string; chat: WhatsappChatView; onChanged: () => Promise<void> }) {
  const t = useTranslations("panelsChat");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/assistants/${encodeURIComponent(assistantId)}/visits/${encodeURIComponent(visitId)}/whatsapp`, {
      method,
      ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) } : {}),
    }).catch(() => null);
    if (res?.ok) {
      if (method === "POST") setText("");
      await onChanged();
    } else setError(res?.status === 409 ? "closed" : "notSent");
    setBusy(false);
  };

  return (
    <div className="mt-3 flex flex-col gap-2 border-t bd pt-3" data-whatsapp-reply="">
      {chat.quiet && (
        <p className="flex flex-wrap items-center gap-x-2 text-[12px] fg-muted">
          {t("ownAssistant.whatsapp.quiet", { name })}
          <button type="button" data-whatsapp-give-back="" disabled={busy} onClick={() => void ask("DELETE")} className="her-ring rounded font-medium fg underline underline-offset-2">
            {t("ownAssistant.whatsapp.giveBack", { name })}
          </button>
        </p>
      )}
      {chat.open ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && !busy) void ask("POST");
          }}
        >
          <textarea
            rows={1}
            maxLength={4096}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            aria-label={t("ownAssistant.whatsapp.reply")}
            placeholder={t("ownAssistant.whatsapp.reply")}
            className="her-ring max-h-40 min-h-9 min-w-0 flex-1 resize-none rounded-[10px] border bd bg-side px-3 py-[7px] text-[13px] leading-5 fg [field-sizing:content]"
          />
          <button type="submit" disabled={busy || !text.trim()} className={HER_PRIMARY}>
            {t("ownAssistant.whatsapp.send")}
          </button>
        </form>
      ) : (
        <p className="text-[12px] fg-muted">{t("ownAssistant.whatsapp.errors.closed")}</p>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--nc-danger,#d93636)]">
          {t(`ownAssistant.whatsapp.errors.${error}`)}
        </p>
      )}
    </div>
  );
}
