"use client";

/**
 * SIDE QUESTION PANEL (`/btw` and selection «Pregunta aparte»).
 *
 * - Anchored above the main composer without interrupting a running turn.
 * - Supports follow-up side questions (`exchanges`), copying the answer, clearing history,
 *   and branching into a full chat session (`btw: <question>`).
 * - Pressing `Escape` inside this panel closes the panel and stops propagation so it
 *   never cancels Len's running turn.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowUp, Check, Copy, GitBranch, Quote, Square, Trash2, X } from "lucide-react";

import { splitLeadingQuotes } from "@/lib/agent/side-question";
import { TextoDeLen } from "../texto-de-len";
import type { SideQuestionSlotState } from "./use-side-question";

export function SideQuestionPanel({
  state,
  mainBusy,
  speakerName,
  onChangeDraft,
  onRemoveQuote,
  onAsk,
  onStop,
  onClearHistory,
  onFork,
  onClose,
}: {
  state: SideQuestionSlotState;
  mainBusy: boolean;
  speakerName: string;
  onChangeDraft: (v: string) => void;
  onRemoveQuote: (id: number) => void;
  onAsk: () => void;
  onStop: () => void;
  onClearHistory: () => void;
  onFork: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("panelsChat");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!state.open) return;
    const handle = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(handle);
  }, [state.open, state.quotes.length]);

  useEffect(() => {
    if (!state.open) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.open, state.exchanges.length, state.inFlight?.streamingText]);

  useEffect(() => {
    if (copiedIdx === null) return;
    const timer = setTimeout(() => setCopiedIdx(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedIdx]);

  if (!state.open) return null;

  const busy = state.inFlight !== null;
  const canSend = !busy && !state.forking && (state.draft.trim().length > 0 || state.quotes.length > 0);
  const hasHistory = state.exchanges.length > 0 || busy || state.error !== null;

  return (
    <div
      role="region"
      aria-label={t("sideQuestion.title")}
      data-side-question-panel=""
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="nc-card-in mb-2 flex flex-col overflow-hidden rounded-[15px] border bd-strong bg-elev shadow-[0_14px_34px_-12px_rgb(0_0_0/0.3)]"
    >
      <div className="flex items-center gap-2 border-b bd px-3 py-2">
        <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--nc-accent-text)]">
          /btw
        </span>
        <span className="text-[12.5px] font-semibold fg">{t("sideQuestion.title")}</span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] fg-faint">
          {mainBusy
            ? t("sideQuestion.doesNotInterrupt", { name: speakerName })
            : t("sideQuestion.noToolsHint")}
        </span>
        {state.exchanges.length > 0 && !busy && !state.forking && (
          <button
            type="button"
            onClick={onClearHistory}
            title={t("sideQuestion.clear")}
            aria-label={t("sideQuestion.clear")}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md fg-faint transition hover:bg-side hover:fg"
          >
            <Trash2 size={13} />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          title={t("sideQuestion.close")}
          aria-label={t("sideQuestion.close")}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md fg-faint transition hover:bg-side hover:fg"
        >
          <X size={14} />
        </button>
      </div>

      {hasHistory && (
        <div ref={bodyRef} className="nice-scroll max-h-[250px] space-y-3 overflow-y-auto px-3 py-2.5">
          {state.exchanges.map((ex, idx) => {
            const isLatest = idx === state.exchanges.length - 1 && !busy;
            return (
              <div key={idx} className="space-y-1.5">
                <QuestionBubble text={ex.question} />
                <div className="pl-1 text-[13.5px] leading-[1.58] fg">
                  <TextoDeLen texto={ex.response} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pl-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(ex.response).catch(() => {});
                      setCopiedIdx(idx);
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] fg-muted transition hover:bg-side hover:fg"
                  >
                    {copiedIdx === idx ? (
                      <>
                        <Check size={12} className="nc-ok" />
                        <span>{t("sideQuestion.copied")}</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} />
                        <span>{t("sideQuestion.copy")}</span>
                      </>
                    )}
                  </button>
                  {isLatest && (
                    <button
                      type="button"
                      data-side-question-fork=""
                      disabled={state.forking}
                      onClick={onFork}
                      className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--nc-accent-text)] transition hover:bg-accent-soft disabled:opacity-50"
                    >
                      <GitBranch size={12} />
                      <span>{state.forking ? t("sideQuestion.forking") : t("sideQuestion.fork")}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {state.inFlight && (
            <div className="space-y-1.5">
              <QuestionBubble text={state.inFlight.question} />
              <div className="pl-1 text-[13.5px] leading-[1.58] fg">
                {state.inFlight.streamingText ? (
                  <TextoDeLen texto={state.inFlight.streamingText} cola={<span className="nc-caret" />} />
                ) : (
                  <span className="inline-flex items-center gap-2 text-[12.5px] fg-muted">
                    <span className="nc-spin" />
                    <span className="nc-shimmer">{t("sideQuestion.answering")}</span>
                  </span>
                )}
              </div>
            </div>
          )}

          {state.error && (
            <div role="alert" className="nc-notice-bad rounded-[10px] px-2.5 py-1.5 text-[12px]">
              {state.error}
            </div>
          )}
        </div>
      )}

      <div className={`${hasHistory ? "border-t bd" : ""} px-2.5 py-2`}>
        {state.quotes.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {state.quotes.map((q) => (
              <span
                key={q.id}
                title={q.text}
                className="nc-pop inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[color:color-mix(in_oklab,var(--accent)_30%,transparent)] bg-accent-soft py-[2px] pl-[7px] pr-1 text-[11.5px] fg"
              >
                <Quote size={11} className="shrink-0 text-[var(--nc-accent-text)]" />
                <span className="min-w-0 max-w-[240px] truncate fg-muted">{q.text.replace(/\s+/g, " ")}</span>
                <button
                  type="button"
                  onClick={() => onRemoveQuote(q.id)}
                  aria-label={t("composer.removeQuote")}
                  className="grid h-4 w-4 shrink-0 place-items-center rounded fg-muted hover:fg"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-1.5">
          <textarea
            ref={inputRef}
            rows={1}
            value={state.draft}
            disabled={busy || state.forking}
            onChange={(e) => onChangeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (canSend) onAsk();
              }
            }}
            placeholder={
              state.exchanges.length > 0
                ? t("sideQuestion.followUpPlaceholder")
                : t("sideQuestion.placeholder")
            }
            className="nice-scroll max-h-[96px] min-h-[32px] min-w-0 flex-1 resize-none rounded-[9px] bg-side px-2.5 py-1.5 text-[13px] leading-snug fg outline-none placeholder:fg-faint focus:ring-1 focus:ring-[var(--accent-ring)] disabled:opacity-60"
          />
          <button
            type="button"
            onClick={busy ? onStop : onAsk}
            disabled={!busy && !canSend}
            aria-label={busy ? t("composer.stop") : t("sideQuestion.ask")}
            title={busy ? t("composer.stop") : t("sideQuestion.ask")}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-white transition disabled:opacity-40 ${
              busy ? "bg-[var(--fg)] !text-[var(--bg)]" : canSend ? "bg-[var(--accent-strong)]" : "bg-[var(--border-strong)]"
            }`}
          >
            {busy ? <Square size={11} className="fill-current" /> : <ArrowUp size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}

function QuestionBubble({ text }: { text: string }) {
  const { quotes, rest } = splitLeadingQuotes(text);
  return (
    <div className="ml-auto max-w-[90%] rounded-[12px_12px_3px_12px] border bd bg-side px-2.5 py-1.5 text-[12.5px] leading-snug fg">
      {quotes.map((q, i) => (
        <blockquote
          key={i}
          className="mb-1 border-l-2 border-[var(--accent)] pl-2 text-[11.5px] leading-snug fg-muted whitespace-pre-wrap break-words"
        >
          {q}
        </blockquote>
      ))}
      {rest && <div className="whitespace-pre-wrap break-words">{rest}</div>}
    </div>
  );
}
