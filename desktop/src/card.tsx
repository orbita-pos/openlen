import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** A card over the whole window. The keyboard stays in it, and goes back to where it was. */
export function Card({ title, close, busy, onClose, children }: {
  readonly title: string;
  readonly close: string;
  /** Something is being done: it doesn't close meanwhile. */
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    card.current?.focus();
    return () => before?.focus?.();
  }, []);
  const leave = () => { if (!busy) onClose(); };
  return (
    <div className="bring nc" onMouseDown={(e) => { if (e.target === e.currentTarget) leave(); }}>
      <div
        ref={card} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="bring-card"
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); leave(); }
          if (e.key !== "Tab") return;
          const all = [...card.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
          const [first, last] = [all[0], all.at(-1)];
          const at = document.activeElement;
          if (e.shiftKey ? at === first || at === card.current : at === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
        }}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" className="bring-x" aria-label={close} disabled={busy} onClick={leave}><X size={16} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}
