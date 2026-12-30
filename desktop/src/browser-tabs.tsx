import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Globe, LoaderCircle, Plus, RotateCcw, Volume2, VolumeX, X, type LucideIcon } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { isBlank, plainly, type Drive, type Leaf } from "./browser";
import type { DesktopText } from "./text";

/** The tabs of a chat's browser: the person's and its agent's. */
export function TabStrip({ tabs, front, closed, words, onNew, onShut, onDrive }: {
  readonly tabs: readonly Leaf[];
  readonly front: number;
  /** There is one to open again. */
  readonly closed: boolean;
  readonly words: DesktopText["own"]["browser"]["tabs"];
  onNew(): void;
  onShut(tab: number): void;
  onDrive(what: Drive): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const nameOf = (tab: Leaf) => tab.title || (isBlank(tab) ? words.fresh : plainly(tab.url));
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [front, tabs.length]);

  /** Being dragged: how they would be left. */
  const [order, setOrder] = useState<readonly number[] | null>(null);
  const held = useRef<{ readonly id: number; readonly x: number } | null>(null);
  /** The click that ends a drag chooses nothing. */
  const dragged = useRef(false);
  // They come ordered from there on.
  useEffect(() => setOrder(null), [tabs]);
  const onMove = (e: PointerEvent) => {
    const at = held.current;
    if (!at || (!dragged.current && Math.abs(e.clientX - at.x) < 6)) return;
    if (!dragged.current) {
      dragged.current = true;
      list.current!.setPointerCapture?.(e.pointerId);
    }
    const rest = [...list.current!.querySelectorAll<HTMLElement>("[data-tab]")].filter((el) => Number(el.dataset.tab) !== at.id);
    const to = rest.filter((el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 < e.clientX; }).length;
    const ids = rest.map((el) => Number(el.dataset.tab));
    setOrder([...ids.slice(0, to), at.id, ...ids.slice(to)]);
  };
  const onUp = () => {
    const at = held.current;
    held.current = null;
    const to = at && order ? order.indexOf(at.id) : -1;
    if (to < 0 || tabs[to]?.id === at!.id) return setOrder(null);
    onDrive({ do: "move", tab: at!.id, to });
  };
  const shown = order ? order.flatMap((id) => tabs.find((t) => t.id === id) ?? []) : tabs;

  const [menu, setMenu] = useState<{ readonly id: number; readonly left: number } | null>(null);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: menu !== null, cerrar: () => setMenu(null) });
  const its = menu && tabs.find((t) => t.id === menu.id);
  const row = (Icon: LucideIcon, name: string, does: () => void, off = false) => (
    <button type="button" role="menuitem" className="nc-pop-row" disabled={off} onClick={() => { setMenu(null); refDisparador.current?.focus(); does(); }}>
      <Icon size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{name}</span>
    </button>
  );
  return (
    <div ref={refContenedor} className="browser-tabs" onKeyDown={alPulsarTecla}>
      <div ref={list} role="tablist" aria-label={words.title} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { held.current = null; setOrder(null); }}>
        {shown.map((tab, i) => {
          const name = nameOf(tab);
          const now = tab.id === front;
          return (
            <div
              key={tab.id}
              data-tab={tab.id}
              className="browser-tab"
              onContextMenu={(e) => {
                e.preventDefault();
                const from = refContenedor.current!.getBoundingClientRect();
                refDisparador.current = e.currentTarget.querySelector("button");
                setMenu({ id: tab.id, left: Math.max(0, Math.min(e.currentTarget.getBoundingClientRect().left - from.left, from.width - 230)) });
              }}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onShut(tab.id); } }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={now}
                tabIndex={now ? 0 : -1}
                title={name}
                onPointerDown={(e) => { dragged.current = false; if (e.button === 0) held.current = { id: tab.id, x: e.clientX }; }}
                onClick={() => { if (!dragged.current && !now) onDrive({ do: "select", tab: tab.id }); }}
                onKeyDown={(e) => {
                  if (e.key === "Delete") return onShut(tab.id);
                  const by = e.key === "ArrowRight" || e.key === "PageDown" ? 1 : e.key === "ArrowLeft" || e.key === "PageUp" ? -1 : 0;
                  if (!by) return;
                  e.preventDefault();
                  // As in a browser: Ctrl+Shift moves it.
                  if (e.key.startsWith("Page")) {
                    const to = i + by;
                    if (e.ctrlKey && e.shiftKey && to >= 0 && to < tabs.length) onDrive({ do: "move", tab: tab.id, to });
                    return;
                  }
                  const next = shown[(i + by + shown.length) % shown.length]!;
                  list.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"] [role="tab"]`)?.focus();
                  onDrive({ do: "select", tab: next.id });
                }}
              >
                {tab.acting ? <span className="browser-dot" role="img" aria-label={words.acting} /> : tab.loading ? <LoaderCircle size={13} className="shrink-0 animate-spin" /> : <Globe size={13} className="shrink-0" />}
                <span className="truncate">{name}</span>
              </button>
              {(tab.sound || tab.muted) && (
                <button type="button" tabIndex={-1} aria-label={`${tab.muted ? words.unmute : words.mute}: ${name}`} title={tab.muted ? words.unmute : words.mute} onClick={() => onDrive({ do: "mute", tab: tab.id, on: !tab.muted })}>
                  {tab.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
              )}
              <button type="button" tabIndex={-1} aria-label={`${words.shut}: ${name}`} title={words.shut} onClick={() => onShut(tab.id)}><X size={13} /></button>
            </div>
          );
        })}
      </div>
      <button type="button" className="bar-btn" aria-label={words.add} title={`${words.add} (Ctrl+T)`} onClick={onNew}><Plus size={16} /></button>
      {menu && its && (
        <div role="menu" aria-label={nameOf(its)} className="nc-pop browser-tab-menu" style={{ left: menu.left }}>
          {row(Plus, words.add, onNew)}
          {row(RotateCcw, words.reopen, () => onDrive({ do: "reopen" }), !closed)}
          {row(its.muted ? Volume2 : VolumeX, its.muted ? words.unmute : words.mute, () => onDrive({ do: "mute", tab: its.id, on: !its.muted }))}
          {row(X, words.shut, () => onShut(its.id))}
          {row(X, words.others, () => onDrive({ do: "others", tab: its.id }), tabs.length < 2)}
        </div>
      )}
    </div>
  );
}
