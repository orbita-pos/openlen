"use client";

// THE «INSTALAR» CARD (spec local 2026-11-04-herramientas-hechas-por-len, §4.2): what Len's `publish` leaves in a tool
// project, the same mechanism as the publish card. Nothing is installed until the person taps «Instalar»; the route
// runs the same gates as publishing. Findings of the security review are the person's to accept («Instalar
// igual»), as are destructive data changes; Len can accept neither.
import "../chat/new-chat.css";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { postInstallAfterSecurity, type PublishOutcome } from "@/lib/workspace-v2/publish-request";
import type { ToolInstallConfirm } from "@/lib/agent/tool-install";

import { announceToolsChanged } from "./use-installed-tools";

type CardState =
  | { kind: "idle" }
  | { kind: "installing" }
  | { kind: "security_findings"; fingerprint: string; titles: string[] }
  | { kind: "needs_confirmation"; fingerprint: string }
  | { kind: "installed" }
  | { kind: "cancelled" }
  /** `code` is the route's own (or the gate's outcome); `status` its HTTP status, or null for an outcome that has none. */
  | { kind: "error"; code: string; status: number | null };

export function InstallConfirmCard({
  projectId,
  install,
  onInstalled,
  onCancelled,
  endpoint,
  notice,
  labels,
  failure,
  onResult,
}: {
  projectId: string;
  /** What Len's `publish` left (`ToolInstallConfirm`), or the top bar's title alone — it doesn't read the manifest. */
  install: Pick<ToolInstallConfirm, "title"> & Partial<Pick<ToolInstallConfirm, "placement">>;
  onInstalled: (title: string) => void;
  onCancelled?: () => void;
  /** Where it posts. Absent = the tool's own route. An app on the desktop (spec local 2026-11-26-apps-en-el-escritorio,
   *  §4.1) runs the same gates behind its own route and answers the same codes, so the dialogs here serve both. */
  endpoint?: string;
  /** One line above the buttons (the desktop's «the published site uses these same data»). */
  notice?: string;
  /** The texts that are about the tool's install itself, when the card serves another install. */
  labels?: { title?: string; install?: string; installed?: string };
  /** How that other route says no, in the person's terms (a headline and why, as Claude's «Couldn't install {app}.»): the
   *  tool's own line, «It couldn't be installed ({code})», is for its own route. */
  failure?: (f: { code: string; status: number | null }) => ReactNode;
  /** What the route answered when it went through (the desktop opens the window it names). */
  onResult?: (data: Record<string, unknown>) => void;
}) {
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  const [state, setState] = useState<CardState>({ kind: "idle" });
  const accepted = useRef<{ acceptSecurityFingerprint?: string; confirmFingerprint?: string }>({});

  async function run(extra: { acceptSecurityFingerprint?: string; confirmFingerprint?: string } = {}) {
    accepted.current = { ...accepted.current, ...extra };
    setState({ kind: "installing" });
    const outcome: PublishOutcome = await postInstallAfterSecurity(projectId, { locale, ...accepted.current }, () => {}, { endpoint }).catch(
      () => ({ kind: "error", status: 0, error: "network" }) as PublishOutcome,
    );
    if (outcome.kind === "published") {
      setState({ kind: "installed" });
      // The tools list is the rail's; an app put on the desktop changes nothing in it.
      if (!endpoint) announceToolsChanged();
      onInstalled(install.title);
      onResult?.(outcome.data);
    } else if (outcome.kind === "security_findings") {
      setState({ kind: "security_findings", fingerprint: outcome.view.fingerprint, titles: outcome.view.blocking.map((f) => f.description || f.category) });
    } else if (outcome.kind === "needs_confirmation") {
      setState({ kind: "needs_confirmation", fingerprint: outcome.fingerprint });
    } else {
      setState({ kind: "error", code: outcome.kind === "error" ? outcome.error : outcome.kind, status: outcome.kind === "error" ? outcome.status : null });
    }
  }

  const inert = state.kind === "installed" || state.kind === "cancelled";
  const title = labels?.title ?? t("installCard.title", { title: install.title });
  // Decided: one quiet line.
  if (inert) {
    return (
      <div className="nc mt-2 text-[14px] leading-relaxed fg-muted" data-install-card={state.kind}>
        <p className="break-words">
          {title}
          {state.kind === "installed" ? <span className="nc-ok"> · {labels?.installed ?? t("installCard.installed")}</span> : null}
        </p>
      </div>
    );
  }
  return (
    // `nc` of its own: the top bar's menu and the call mount this card outside the chat.
    <div className="nc mt-2">
    <div className="nc-need" data-install-card={state.kind}>
      <p className="nc-need-title">{title}</p>
      {install.placement ? (
        <p className="nc-need-sub">{install.placement === "rail" ? t("installCard.inRail") : t("installCard.inProject")}</p>
      ) : null}
      {state.kind === "security_findings" ? (
        <div className="mt-3 break-words text-[14px] fg">
          <p className="nc-state font-medium">{t("installCard.findings")}</p>
          <ul className="mt-1 list-disc pl-9 text-[13.5px] fg-muted">
            {state.titles.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {state.kind === "needs_confirmation" ? <p className="nc-state mt-3">{t("installCard.destructive")}</p> : null}
      {state.kind === "error" ? (
        failure ? (
          failure({ code: state.code, status: state.status })
        ) : (
          <p className="nc-state mt-3">{t("installCard.failed", { reason: state.code })}</p>
        )
      ) : null}
      {notice ? <p className="mt-2 text-[13.5px] fg-muted">{notice}</p> : null}
        <div className="nc-need-actions">
          {state.kind === "security_findings" ? (
            <button type="button" onClick={() => void run({ acceptSecurityFingerprint: state.fingerprint })} className="nc-btn nc-btn-primary order-last">
              {t("installCard.installAnyway")}
            </button>
          ) : state.kind === "needs_confirmation" ? (
            <button type="button" onClick={() => void run({ confirmFingerprint: state.fingerprint })} className="nc-btn nc-btn-primary order-last">
              {t("installCard.installAnyway")}
            </button>
          ) : (
            <button type="button" disabled={state.kind === "installing"} onClick={() => void run()} className="nc-btn nc-btn-primary order-last">
              {labels?.install ?? t("installCard.install")}
            </button>
          )}
          <button
            type="button"
            disabled={state.kind === "installing"}
            onClick={() => {
              setState({ kind: "cancelled" });
              onCancelled?.();
            }}
            className="nc-btn"
          >
            {t("installCard.cancel")}
          </button>
        </div>
    </div>
    </div>
  );
}
