"use client";

/**
 * FLOATING SELECTION TOOLBAR OVER CHAT MESSAGES («Citar» + «Pregunta aparte»).
 *
 * Appears when the user selects non-empty text inside the chat scroll container
 * (`scrollRef`), ignoring selections inside inputs, textareas, buttons, or embedded
 * visual iframes. Uses `onMouseDown={e => e.preventDefault()}` so clicking an action
 * preserves focus/selection long enough to capture the snippet cleanly.
 */
import { useCallback, useEffect, useState, type RefObject } from "react";
import { MessageCircleQuestion, Quote } from "lucide-react";

import { normalizeQuoteSnippet } from "@/lib/agent/side-question";

interface ToolbarPosition {
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly placeBelow: boolean;
}

const IGNORED_SELECTOR =
  'textarea, input, button, select, option, iframe, [contenteditable="true"], [data-no-quote], [data-selection-toolbar], [data-side-question-panel]';

function elementOf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
}

export function SelectionToolbar({
  panelRef,
  scrollRef,
  quoteLabel,
  sideQuestionLabel,
  allowSideQuestion = true,
  onQuote,
  onSideQuestion,
}: {
  panelRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
  quoteLabel: string;
  sideQuestionLabel: string;
  allowSideQuestion?: boolean;
  onQuote: (snippet: string) => void;
  onSideQuestion: (snippet: string) => void;
}) {
  const [pos, setPos] = useState<ToolbarPosition | null>(null);

  const clearBrowserSelection = useCallback(() => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
    setPos(null);
  }, []);

  const recompute = useCallback(() => {
    const panel = panelRef.current;
    const scroll = scrollRef.current;
    if (!panel || !scroll || typeof window === "undefined") {
      setPos(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPos(null);
      return;
    }
    const anchorEl = elementOf(sel.anchorNode);
    const focusEl = elementOf(sel.focusNode);
    if (!anchorEl || !focusEl) {
      setPos(null);
      return;
    }
    if (!scroll.contains(anchorEl) || !scroll.contains(focusEl)) {
      setPos(null);
      return;
    }
    if (anchorEl.closest(IGNORED_SELECTOR) || focusEl.closest(IGNORED_SELECTOR)) {
      setPos(null);
      return;
    }
    const snippet = normalizeQuoteSnippet(sel.toString());
    if (!snippet) {
      setPos(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setPos(null);
      return;
    }
    const panelRect = panel.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    // Hide if scrolled out of the visible transcript viewport.
    if (rect.bottom < scrollRect.top + 4 || rect.top > scrollRect.bottom - 4) {
      setPos(null);
      return;
    }
    const centerX = rect.left + rect.width / 2 - panelRect.left;
    const halfGuard = allowSideQuestion ? 116 : 64;
    const clampedLeft = Math.min(
      Math.max(centerX, halfGuard),
      Math.max(halfGuard, panelRect.width - halfGuard),
    );
    const rawTopAbove = rect.top - panelRect.top - 8;
    const placeBelow = rawTopAbove < 44;
    const top = placeBelow ? rect.bottom - panelRect.top + 8 : rawTopAbove;
    setPos({ text: snippet, left: clampedLeft, top, placeBelow });
  }, [allowSideQuestion, panelRef, scrollRef]);

  useEffect(() => {
    let raf = 0;
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(recompute);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pos) {
        clearBrowserSelection();
      }
    };
    document.addEventListener("selectionchange", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("keydown", onKeyDown);
    const scrollEl = scrollRef.current;
    scrollEl?.addEventListener("scroll", schedule, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("keydown", onKeyDown);
      scrollEl?.removeEventListener("scroll", schedule);
    };
  }, [clearBrowserSelection, pos, recompute, scrollRef]);

  if (!pos) return null;

  return (
    <div
      role="toolbar"
      data-selection-toolbar=""
      style={{
        left: pos.left,
        top: pos.top,
        transform: pos.placeBelow ? "translate(-50%, 0)" : "translate(-50%, -100%)",
      }}
      className="nc-pop pointer-events-auto absolute z-30 flex items-center gap-0.5 rounded-[11px] border bd-strong bg-elev p-1 shadow-[0_10px_28px_-8px_rgb(0_0_0/0.36)]"
    >
      <button
        type="button"
        data-selection-quote=""
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const text = pos.text;
          clearBrowserSelection();
          onQuote(text);
        }}
        className="inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium fg transition hover:bg-side"
      >
        <Quote size={13} className="shrink-0 text-[var(--nc-accent-text)]" />
        <span>{quoteLabel}</span>
      </button>
      {allowSideQuestion && (
        <>
          <span aria-hidden className="h-3.5 w-px bg-[var(--border)]" />
          <button
            type="button"
            data-selection-side-question=""
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const text = pos.text;
              clearBrowserSelection();
              onSideQuestion(text);
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium fg transition hover:bg-side"
          >
            <MessageCircleQuestion size={13} className="shrink-0 text-[var(--nc-accent-text)]" />
            <span>{sideQuestionLabel}</span>
          </button>
        </>
      )}
    </div>
  );
}
