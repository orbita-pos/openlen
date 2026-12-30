import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Plus, SquareTerminal, X } from "lucide-react";
import { PanelBack } from "./side-panel";
import type { Terminals, TerminalView } from "./terminals";
import type { DesktopText } from "./text";

const KEY = "len:terminal-width";
const LEAST = 300;

function keptWidth(): number | null {
  try {
    return Number(localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
}

/** The person's terminals, beside the chat. */
export function TerminalPanel({ terminals, view: { tabs, on }, look, words }: {
  readonly terminals: Terminals;
  readonly view: TerminalView;
  /** The theme: its colours are the terminal's too. */
  readonly look: string | undefined;
  readonly words: DesktopText["own"]["terminal"];
}) {
  const place = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(keptWidth);
  const size = (to: number) => {
    const next = Math.round(Math.max(LEAST, Math.min(to, window.innerWidth * 0.7)));
    setWidth(next);
    try { localStorage.setItem(KEY, String(next)); } catch { /* Only for now. */ }
  };
  const widthOf = (edge: HTMLElement) => edge.parentElement!.getBoundingClientRect();
  useEffect(() => {
    const at = place.current!;
    const shell = terminals.shell(on);
    if (!shell) return;
    at.replaceChildren(shell.el);
    shell.fit();
    shell.term.focus();
    const watch = new ResizeObserver(() => shell.fit());
    watch.observe(at);
    return () => {
      watch.disconnect();
      shell.el.remove();
    };
  }, [terminals, on, look]);
  return (
    <aside className="side-panel terminal-panel relative flex shrink-0 flex-col bd bg-side fg" style={width ? ({ "--w": `${width}px` } as CSSProperties) : undefined} aria-label={words.title}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={words.size}
        tabIndex={0}
        className="terminal-edge"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) size(widthOf(e.currentTarget).right - e.clientX);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") size(widthOf(e.currentTarget).width + 24);
          if (e.key === "ArrowRight") size(widthOf(e.currentTarget).width - 24);
        }}
      />
      <header className="flex shrink-0 items-center gap-1 p-2">
        <PanelBack />
        <div className="nice-scroll flex min-w-0 items-center gap-1 overflow-x-auto">
          {tabs.map(({ id, n }) => {
            const name = `${words.title} ${n}`;
            return (
              <div key={id} className="terminal-tab" data-on={id === on ? "" : undefined}>
                <button type="button" aria-pressed={id === on} onClick={() => terminals.front(id)}><SquareTerminal size={14} className="shrink-0" />{name}</button>
                <button type="button" className="terminal-end" aria-label={`${words.end} ${name}`} title={words.end} onClick={() => terminals.close(id)}><X size={13} /></button>
              </div>
            );
          })}
        </div>
        <button type="button" className="bar-btn" aria-label={words.add} title={words.add} onClick={terminals.add}><Plus size={16} /></button>
        <button type="button" className="bar-btn ml-auto" aria-label={words.hide} title={words.hide} onClick={terminals.toggle}><X size={16} /></button>
      </header>
      <div className="min-h-0 flex-1 pb-2 pl-4 pr-1"><div ref={place} className="h-full bg-side fg" /></div>
    </aside>
  );
}
