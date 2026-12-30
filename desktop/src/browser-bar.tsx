import { useEffect, useState, type RefObject } from "react";
import { Camera, Check, ExternalLink, Globe, Link, Monitor, MoreHorizontal, RefreshCw, RotateCw, ShieldCheck, Search, Smartphone, Tablet, Trash2, type LucideIcon } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { plainly, wentLike, type Here } from "./browser";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["browser"];

/** Where to go: an address, or something to look for. */
export function AddressBar({ field, front, url, title, words, onGo, onForget }: {
  readonly field: RefObject<HTMLInputElement | null>;
  /** Whose it is. */
  readonly front: number;
  /** Where the page is; "" when it is nowhere. */
  readonly url: string;
  readonly title: string | undefined;
  readonly words: Words;
  /** Whether it went. */
  readonly onGo: (where: string) => Promise<boolean>;
  readonly onForget: () => void;
}) {
  /** What is being written; null: where the page is. */
  const [to, setTo] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(-1);
  // What was being written was for the other tab.
  useEffect(() => { setTo(null); setOpen(false); setOn(-1); }, [front]);
  const found = open && to !== null ? wentLike(to) : [];
  const shut = () => { setOpen(false); setOn(-1); };
  const go = (where: string) => {
    shut();
    if (where) void onGo(where).then((went) => { if (went) { setTo(null); field.current?.blur(); } });
  };
  return (
    <form className="relative min-w-0 flex-1 px-1" onSubmit={(e) => { e.preventDefault(); go(found[on] ?? (to ?? url).trim()); }}>
      <input
        ref={field}
        className="browser-address"
        role="combobox"
        aria-label={words.address}
        aria-expanded={found.length > 0}
        aria-controls="browser-went"
        aria-autocomplete="list"
        {...(found[on] ? { "aria-activedescendant": `browser-went-${on}` } : {})}
        placeholder={words.address}
        value={to ?? url}
        title={title}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => { setTo(e.target.value); setOpen(e.target.value.trim() !== ""); setOn(-1); }}
        onFocus={(e) => e.target.select()}
        onBlur={() => { shut(); if (to === url || to === "") setTo(null); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (found.length > 0) return shut();
            setTo(null);
            onForget();
          }
          if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || found.length === 0) return;
          e.preventDefault();
          const way = e.key === "ArrowDown" ? 1 : -1;
          // Between the last and the first is what was written.
          setOn((now) => ((now + 1 + way + found.length + 1) % (found.length + 1)) - 1);
        }}
      />
      {found.length > 0 && (
        <div id="browser-went" role="listbox" aria-label={words.went} className="nc-pop browser-went">
          {found.map((one, i) => (
            // Before the field loses the keyboard, which would close this.
            <div key={one} id={`browser-went-${i}`} role="option" aria-selected={i === on} className="nc-pop-row" onMouseDown={(e) => { e.preventDefault(); go(one); }}>
              <Globe size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{plainly(one)}</span>
            </div>
          ))}
          <div role="option" aria-selected={false} className="nc-pop-row" onMouseDown={(e) => { e.preventDefault(); go(to!.trim()); }}>
            <Search size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{to}</span>
          </div>
        </div>
      )}
    </form>
  );
}

const SIZES = [["computer", Monitor, null], ["tablet", Tablet, [768, 1024]], ["phone", Smartphone, [375, 812]]] as const;
export type Size = readonly [number, number] | null;

/** The rest of what can be done with the page. */
export function PageMenu({ url, size, clearing, words, onReload, onCopy, onSave, onSize, onOutside, onSites, onClear }: {
  readonly url: string;
  readonly size: Size;
  readonly clearing: boolean;
  readonly words: Words;
  readonly onReload: () => void;
  readonly onCopy: () => void;
  readonly onSave: () => void;
  readonly onSize: (size: Size) => void;
  readonly onOutside: () => void;
  readonly onSites: () => void;
  readonly onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const blank = url === "";
  const row = (Icon: LucideIcon, name: string, does: () => void, off = blank) => (
    <button type="button" role="menuitem" className="nc-pop-row" disabled={off} onClick={() => { setOpen(false); refDisparador.current?.focus(); does(); }}>
      <Icon size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{name}</span>
    </button>
  );
  return (
    <div ref={refContenedor} className="relative" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="bar-btn" aria-label={words.more} title={words.more} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><MoreHorizontal size={16} /></button>
      {open && (
        <div role="menu" aria-label={words.more} className="nc-pop browser-more">
          {row(Link, words.copy, onCopy)}
          {row(Camera, words.save, onSave)}
          {row(ExternalLink, words.outside, onOutside, !/^https?:/.test(url))}
          {row(RefreshCw, words.reloadAll, onReload)}
          <div role="group" aria-label={words.size} className="browser-sizes">
            {SIZES.map(([name, Icon, its]) => {
              const now = String(size) === String(its);
              return (
                <button key={name} type="button" role="menuitemradio" aria-checked={now} className="nc-pop-row" disabled={blank} onClick={() => { setOpen(false); refDisparador.current?.focus(); if (!now) onSize(its); }}>
                  <Icon size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{words.sizes[name]}</span>
                  {now && <Check size={15} className="shrink-0" />}
                </button>
              );
            })}
          </div>
          {row(ShieldCheck, words.sites.title, onSites, false)}
          {row(Trash2, words.clear, onClear, clearing)}
        </div>
      )}
    </div>
  );
}

/** Before there is a page: what is running on this computer. */
export function StartHere({ here, words, onGo }: { readonly here: () => Promise<readonly Here[]>; readonly words: Words; readonly onGo: (where: string) => void }) {
  const [all, setAll] = useState<readonly Here[] | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let on = true;
    setAll(null);
    void here().then((found) => { if (on) setAll(found); });
    return () => { on = false; };
  }, [here, round]);
  return (
    <div className="browser-start nice-scroll">
      <p className="browser-empty">{words.empty}</p>
      <section aria-label={words.here}>
        <div className="flex items-center justify-between px-2.5">
          <h3 className="m-0 text-[13px] font-normal fg-muted">{words.here}</h3>
          <button type="button" className="bar-btn" aria-label={words.lookAgain} title={words.lookAgain} disabled={all === null} onClick={() => setRound((n) => n + 1)}><RotateCw size={14} className={all === null ? "animate-spin" : undefined} /></button>
        </div>
        {all?.map(({ port, title }) => (
          <button key={port} type="button" className="side-row" data-here={port} title={title || undefined} onClick={() => onGo(`localhost:${port}`)}>
            <Globe size={16} /><span>{title || `localhost:${port}`}</span>{title && <small>localhost:{port}</small>}
          </button>
        ))}
        {all?.length === 0 && <p className="m-0 px-2.5 py-1 text-[13.5px] fg-muted">{words.nobodyHere}</p>}
      </section>
    </div>
  );
}
