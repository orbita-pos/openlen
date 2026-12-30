"use client";

// HER ON TELEGRAM, from her settings (lib/telegram), in Claude Code's steps: the person makes a bot with @BotFather and
// pastes its key; writes to it and types here the code it sends; from then on it answers only them. The key is sent once
// and never comes back to the page.
import { ExternalLink, Send } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import type { TelegramView } from "@/lib/telegram/connect";

import { HER_PRIMARY, HER_QUIET, HER_ROW, HerSheet } from "./her-sheet";

const ERRORS: readonly string[] = ["bad_token", "bot_taken", "bot_in_use", "telegram_down", "bad_code"];
const FIELD = "her-ring h-10 w-full rounded-[10px] border bd bg-side px-3 text-center text-[14px] fg";

export function HerTelegram({ assistantId, name }: { assistantId: string; name: string }) {
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  /** undefined: not known yet, or not offered here; then there is no row. */
  const [bot, setBot] = useState<TelegramView | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const address = `/api/assistants/${encodeURIComponent(assistantId)}/telegram`;

  useEffect(() => {
    let left = false;
    void fetch(address, { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as { telegram: TelegramView | null }).telegram : undefined))
      .catch(() => undefined)
      .then((view) => !left && setBot(view));
    return () => void (left = true);
  }, [address]);

  const send = async (method: "POST" | "PATCH" | "DELETE", body?: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const res = await fetch(address, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
    const said = ((await res?.json().catch(() => null)) ?? {}) as { telegram?: TelegramView | null; error?: string };
    setBusy(false);
    if (res?.ok && said.telegram !== undefined) {
      setBot(said.telegram);
      setTyped("");
    } else setError(said.error && ERRORS.includes(said.error) ? said.error : "failed");
  };

  if (bot === undefined) return null;
  const close = () => (setOpen(false), setTyped(""), setError(null));
  const next = bot === null ? () => send("POST", { token: typed, locale }) : () => send("PATCH", { code: typed });
  const paired = bot !== null && bot.person !== null;
  const link = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 self-center text-[13px] font-medium fg underline underline-offset-2">
      {label}
      <ExternalLink size={13} aria-hidden="true" />
    </a>
  );

  return (
    <>
      <button type="button" data-telegram-open="" onClick={() => setOpen(true)} className={HER_ROW}>
        <Send size={15} strokeWidth={1.8} className="shrink-0 fg-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1">{t("ownAssistant.telegram.row")}</span>
        {paired && <span className="truncate text-[11.5px] fg-faint">@{bot.username}</span>}
      </button>
      <HerSheet open={open} onClose={close} titleId="her-telegram-title" title={t("ownAssistant.telegram.title", { name })} dismissable={!busy}>
        <div className="flex flex-col gap-3 text-[13px] leading-relaxed" data-telegram={paired ? "paired" : bot ? "code" : "key"}>
          {paired ? (
            <p className="text-center fg-muted">{t("ownAssistant.telegram.paired", { name, bot: bot.username, person: bot.person ?? "" })}</p>
          ) : (
            <>
              {bot ? (
                <>
                  <p className="text-center fg-muted">{t("ownAssistant.telegram.pairNote", { bot: bot.username })}</p>
                  {link(`https://t.me/${encodeURIComponent(bot.username)}`, t("ownAssistant.telegram.openBot", { bot: bot.username }))}
                </>
              ) : (
                <>
                  <p className="text-center fg-muted">{t("ownAssistant.telegram.step1")}</p>
                  {link("https://t.me/BotFather", t("ownAssistant.telegram.openBotFather"))}
                  <p className="text-center fg-muted">{t("ownAssistant.telegram.step2")}</p>
                </>
              )}
              <input
                key={bot ? "code" : "key"}
                data-telegram-input=""
                aria-label={t(bot ? "ownAssistant.telegram.code" : "ownAssistant.telegram.token")}
                placeholder={t(bot ? "ownAssistant.telegram.code" : "ownAssistant.telegram.token")}
                type={bot ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                maxLength={bot ? 12 : 120}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => (e.key === "Enter" && typed.trim() && !busy ? void next() : undefined)}
                className={FIELD}
              />
            </>
          )}
          {error && (
            <p role="alert" className="text-center text-[12px] text-[var(--nc-danger,#d93636)]">
              {t(`ownAssistant.telegram.errors.${error}`)}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {bot ? (
              <button type="button" data-telegram-disconnect="" disabled={busy} onClick={() => void send("DELETE")} className={HER_QUIET}>
                {t("ownAssistant.telegram.disconnect")}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={close} className={HER_QUIET}>
                {t("ownAssistant.telegram.cancel")}
              </button>
            )}
            {paired ? (
              <button type="button" onClick={close} className={HER_PRIMARY}>
                {t("ownAssistant.telegram.close")}
              </button>
            ) : (
              <button type="button" data-telegram-next="" disabled={busy || !typed.trim()} onClick={() => void next()} className={HER_PRIMARY}>
                {t(bot ? "ownAssistant.telegram.pair" : "ownAssistant.telegram.connect")}
              </button>
            )}
          </div>
        </div>
      </HerSheet>
    </>
  );
}
