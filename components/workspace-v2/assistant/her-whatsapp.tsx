"use client";

// HER ON THE BUSINESS'S WHATSAPP, from her settings (lib/whatsapp): one button to the page where the person signs in to
// Meta and scans a code with WhatsApp Business. Coming back, the server asks whether it was finished.
import { MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import type { WhatsappView } from "@/lib/whatsapp/connect";

import { HER_PRIMARY, HER_QUIET, HER_ROW, HerSheet } from "./her-sheet";

const ERRORS: readonly string[] = ["plan_required", "not_published", "number_taken", "whatsapp_down"];

export function HerWhatsapp({ assistantId, name, leave = (url) => window.location.assign(url) }: { assistantId: string; name: string; leave?: (url: string) => void }) {
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  /** undefined: not known yet, or not offered here; then there is no row. */
  const [view, setView] = useState<WhatsappView | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const address = `/api/assistants/${encodeURIComponent(assistantId)}/whatsapp`;

  const failed = (code?: string) => setError(code && ERRORS.includes(code) ? code : "failed");

  useEffect(() => {
    let left = false;
    void (async () => {
      const res = await fetch(address, { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const now = ((await res.json()) as { whatsapp: WhatsappView | null }).whatsapp;
      if (left) return;
      setView(now);
      if (!now || now.number) return;
      // They went to connect it: has it been finished?
      const looked = await fetch(address, { method: "PATCH" }).catch(() => null);
      const said = ((await looked?.json().catch(() => null)) ?? {}) as { whatsapp?: WhatsappView | null; error?: string };
      if (left) return;
      if (said.whatsapp?.number) {
        setView(said.whatsapp);
        setOpen(true);
      } else if (said.error === "number_taken") {
        failed(said.error);
        setOpen(true);
      }
    })();
    return () => void (left = true);
  }, [address]);

  const send = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    const res = await fetch(address, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ locale }) }).catch(() => null);
    const said = ((await res?.json().catch(() => null)) ?? {}) as { url?: string; whatsapp?: null; error?: string };
    if (res?.ok && said.url) return leave(said.url);
    setBusy(false);
    if (res?.ok && method === "DELETE") setView(null);
    else failed(said.error);
  };

  if (view === undefined) return null;
  const number = view?.number ?? null;
  const close = () => (setOpen(false), setError(null));

  return (
    <>
      <button type="button" data-whatsapp-open="" onClick={() => setOpen(true)} className={HER_ROW}>
        <MessageCircle size={15} strokeWidth={1.8} className="shrink-0 fg-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1">{t("ownAssistant.whatsapp.row")}</span>
        {number && <span className="truncate text-[11.5px] fg-faint">{number}</span>}
      </button>
      <HerSheet open={open} onClose={close} titleId="her-whatsapp-title" title={t("ownAssistant.whatsapp.title", { name })} dismissable={!busy}>
        <div className="flex flex-col gap-3 text-[13px] leading-relaxed" data-whatsapp={number ? "connected" : "connect"}>
          {number ? (
            <>
              <p className="text-center fg-muted">{t("ownAssistant.whatsapp.connected", { name, number })}</p>
              <p className="text-center fg-muted">{t("ownAssistant.whatsapp.quietNote", { name })}</p>
            </>
          ) : (
            <>
              <p className="text-center fg-muted">{t("ownAssistant.whatsapp.what", { name })}</p>
              <p className="text-center fg-muted">{t("ownAssistant.whatsapp.how")}</p>
              <p className="text-center text-[12px] fg-faint">{t("ownAssistant.whatsapp.partner")}</p>
            </>
          )}
          {error && (
            <p role="alert" className="text-center text-[12px] text-[var(--nc-danger,#d93636)]">
              {t(`ownAssistant.whatsapp.errors.${error}`)}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {number ? (
              <>
                <button type="button" data-whatsapp-disconnect="" disabled={busy} onClick={() => void send("DELETE")} className={HER_QUIET}>
                  {t("ownAssistant.telegram.disconnect")}
                </button>
                <button type="button" onClick={close} className={HER_PRIMARY}>
                  {t("ownAssistant.telegram.close")}
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={busy} onClick={close} className={HER_QUIET}>
                  {t("ownAssistant.telegram.cancel")}
                </button>
                <button type="button" data-whatsapp-connect="" disabled={busy} onClick={() => void send("POST")} className={HER_PRIMARY}>
                  {t("ownAssistant.telegram.connect")}
                </button>
              </>
            )}
          </div>
        </div>
      </HerSheet>
    </>
  );
}
