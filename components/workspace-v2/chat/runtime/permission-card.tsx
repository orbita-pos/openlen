"use client";

// A LOCAL AGENT ASKS BEFORE ACTING: what it would do, as it said it, and its own options in its own order. The card goes
// when the runtime says the request is settled, so a click that arrived too late leaves it as it was.
import "../new-chat.css";
import { useTranslations } from "next-intl";
import { useState } from "react";

import type { PermissionAsked } from "./types";

export function PermissionCard({
  asked,
  heading,
  onDecide,
}: {
  asked: PermissionAsked;
  heading: string;
  onDecide: (id: string, optionId: string) => Promise<void>;
}) {
  const t = useTranslations("panelsChat");
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const decide = (option: string) => {
    setState("sending");
    onDecide(asked.id, option).catch(() => setState("failed"));
  };
  return (
    <div className="nc-need" role="group" aria-label={heading} data-permission={asked.id}>
      <p className="nc-need-title">{heading}</p>
      {asked.title && <p className="nc-need-sub whitespace-pre-wrap break-words font-mono text-[12.5px]">{asked.title}</p>}
      {asked.detail && (
        <pre tabIndex={0} className="nc-scroll mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-[10px] bg-app p-3 font-mono text-[12px] fg-muted">
          {asked.detail}
        </pre>
      )}
      <div className="nc-need-actions flex-wrap">
        {asked.options.map((o) => (
          <button key={o.id} type="button" disabled={state === "sending"} onClick={() => decide(o.id)} className="nc-btn">
            {o.label}
          </button>
        ))}
      </div>
      {state === "failed" && <p className="nc-state mt-3" data-tone="bad" role="alert">{t("errors.generic")}</p>}
    </div>
  );
}
