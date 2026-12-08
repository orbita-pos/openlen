"use client";

// COMPARAR ANTES Y DESPUÉS (plans/new-chat/, del mock): la página de antes del
// turno y la de después, una encima de otra, y una barra que se arrastra.
//
// Sólo existe mientras la pestaña tiene las dos —el antes se guarda al mandar y
// el después llega por el stream—, la misma condición que Deshacer: un turno
// recargado no trae el antes, y para eso está Versiones.
//
// Both run in an opaque origin (`sandbox="allow-scripts"`, like Versions): the
// page needs its scripts to look like itself (Tailwind), never our origin.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslations } from "next-intl";

import { ModalShell } from "../modal-shell";
import { firstChange, reportFrom, scrollMessage, withCompareScroll, type CompareReport } from "./compare-scroll";

export function CompareDialog({
  open,
  onClose,
  before,
  after,
}: {
  open: boolean;
  onClose: () => void;
  before: string;
  after: string;
}) {
  const t = useTranslations("panelsChat");
  const titleId = useId();

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      titleId={titleId}
      title={t("newChat.compare.title")}
      subtitle={t("newChat.compare.subtitle")}
      size="page"
      closeLabel={t("newChat.compare.close")}
    >
      <CompareView before={before} after={after} />
    </ModalShell>
  );
}

function CompareView({ before, after }: { before: string; after: string }) {
  const t = useTranslations("panelsChat");
  const [split, setSplit] = useState(50);
  const beforeDoc = useMemo(() => withCompareScroll(before), [before]);
  const afterDoc = useMemo(() => withCompareScroll(after), [after]);
  const boxRef = useRef<HTMLDivElement>(null);
  const beforeRef = useRef<HTMLIFrameElement>(null);
  const afterRef = useRef<HTMLIFrameElement>(null);
  const reports = useRef<{ before?: CompareReport; after?: CompareReport }>({});
  const top = useRef(0);
  /** The reader moved it: it no longer goes to the change by itself. */
  const moved = useRef(false);

  const scrollTo = (y: number) => {
    const max = Math.max(reports.current.before?.max ?? 0, reports.current.after?.max ?? 0);
    top.current = Math.min(max, Math.max(0, y));
    // "*": the pages have an opaque origin, and it only says how far down.
    for (const f of [beforeRef, afterRef]) f.current?.contentWindow?.postMessage(scrollMessage(top.current), "*");
  };
  const scrollBy = (dy: number) => {
    moved.current = true;
    scrollTo(top.current + dy);
  };
  const live = useRef({ scrollTo, scrollBy });
  live.current = { scrollTo, scrollBy };

  useEffect(() => {
    reports.current = {};
    moved.current = false;
    top.current = 0;
    const onMessage = (e: MessageEvent) => {
      const which = e.source && e.source === beforeRef.current?.contentWindow ? "before" : e.source && e.source === afterRef.current?.contentWindow ? "after" : null;
      const report = which ? reportFrom(e.data) : null;
      if (!which || !report) return;
      reports.current[which] = report;
      const { before: b, after: a } = reports.current;
      if (b && a) live.current.scrollTo(moved.current ? top.current : firstChange(b, a));
    };
    window.addEventListener("message", onMessage);
    const box = boxRef.current;
    // Not React's: that one can't keep the workspace behind from scrolling.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      live.current.scrollBy(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (reports.current.after?.height ?? 400) : 1));
    };
    box?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("message", onMessage);
      box?.removeEventListener("wheel", onWheel);
    };
  }, [beforeDoc, afterDoc]);

  // Left and right move the bar (the `range` does it); up and down, the pages.
  const onKeyDown = (e: KeyboardEvent) => {
    panned.current = false;
    const page = (reports.current.after?.height ?? 400) * 0.9;
    const dy = { ArrowDown: 60, ArrowUp: -60, PageDown: page, PageUp: -page }[e.key];
    if (dy === undefined) return;
    e.preventDefault();
    scrollBy(dy);
  };
  // A finger: sideways moves the bar, up and down the pages — whichever it starts as.
  const finger = useRef<{ x: number; y: number; split: number; axis: "x" | "y" | null } | null>(null);
  const panned = useRef(false);
  const onPointerDown = (e: PointerEvent) => {
    panned.current = false;
    if (e.pointerType === "touch") finger.current = { x: e.clientX, y: e.clientY, split, axis: null };
  };
  const onPointerMove = (e: PointerEvent) => {
    const f = finger.current;
    if (!f || e.pointerType !== "touch") return;
    const dx = Math.abs(e.clientX - f.x);
    const dy = Math.abs(e.clientY - f.y);
    if (!f.axis && Math.max(dx, dy) > 6) {
      f.axis = dy > dx ? "y" : "x";
      if (f.axis === "y") {
        panned.current = true;
        // The touch already moved the bar there: back to where it was.
        setSplit(f.split);
      }
    }
    if (f.axis !== "y") return;
    scrollBy(f.y - e.clientY);
    f.y = e.clientY;
  };
  const onPointerEnd = () => {
    finger.current = null;
  };

  return (
    <div ref={boxRef} className="nc relative h-[70vh] min-h-[320px] select-none overflow-hidden bg-app">
      <iframe
        ref={beforeRef}
        title={t("newChat.compare.before")}
        srcDoc={beforeDoc}
        sandbox="allow-scripts"
        className="pointer-events-none absolute inset-0 h-full w-full border-0 bg-white"
      />
      <iframe
        ref={afterRef}
        title={t("newChat.compare.after")}
        srcDoc={afterDoc}
        sandbox="allow-scripts"
        className="pointer-events-none absolute inset-0 h-full w-full border-0 bg-white"
        style={{ clipPath: `inset(0 0 0 ${split}%)` }}
      />
      <span className="absolute left-3 top-3 rounded-full bg-[#1E1612]/80 px-2.5 py-1 text-[11px] font-semibold text-white">
        {t("newChat.compare.before")}
      </span>
      <span className="absolute right-3 top-3 rounded-full bg-[var(--accent-strong)] px-2.5 py-1 text-[11px] font-semibold text-white">
        {t("newChat.compare.after")}
      </span>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--accent)] shadow-[0_0_0_1px_rgba(255,255,255,0.6)]"
        style={{ left: `${split}%` }}
      >
        <span className="absolute left-1/2 top-1/2 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bd-strong bg-elev text-[12px] fg shadow-elev">
          ⇆
        </span>
      </div>
      {/* La barra es un `range` de verdad encima de todo: se arrastra con el
          ratón o el dedo y se mueve con las flechas del teclado. */}
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(e) => {
          if (!panned.current) setSplit(Number(e.target.value));
        }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        aria-label={t("newChat.compare.drag")}
        title={t("newChat.compare.drag")}
        className="absolute inset-0 h-full w-full cursor-ew-resize touch-none opacity-0"
      />
    </div>
  );
}
