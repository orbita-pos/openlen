import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, Smartphone, Trash2, X } from "lucide-react";
import { isBlank, type Browsers, type Drive, type Tab } from "./browser";
import type { Kind } from "./family";
import type { DesktopText } from "./text";

const PHONE = [375, 812] as const;
/** What the window may open over the page, which is painted over all of it. */
const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], .nc-pop, [class~="z-[200]"]';

function isCovered(place: DOMRect) {
  return [...document.querySelectorAll(OVER)].some((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left < place.right && r.right > place.left && r.top < place.bottom && r.bottom > place.top;
  });
}

/** Keeps the page where this is, and leaves a picture of it instead while something of the window's is over it. */
function Place({ browsers, kind, chat }: { readonly browsers: Browsers; readonly kind: Kind; readonly chat: string }) {
  const here = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    const el = here.current!;
    let covered = false;
    let over = false;
    let frame = 0;
    const put = () => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const ratio = window.devicePixelRatio;
      browsers.place(kind, chat, width < 1 || height < 1 ? null : { x: Math.round(x * ratio), y: Math.round(y * ratio), width: Math.round(width * ratio), height: Math.round(height * ratio), ratio });
    };
    const look = () => {
      frame = 0;
      const now = isCovered(el.getBoundingClientRect());
      if (now === covered) return void (!now && put());
      covered = now;
      if (!now) {
        put();
        return setPicture(null);
      }
      void browsers.picture(kind, chat).then((shot) => {
        if (over || !covered) return;
        setPicture(shot);
        browsers.place(kind, chat, null);
      });
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    look();
    const size = new ResizeObserver(soon);
    size.observe(el);
    const tree = new MutationObserver(soon);
    tree.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", soon);
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      tree.disconnect();
      window.removeEventListener("resize", soon);
      browsers.place(kind, chat, null);
    };
  }, [browsers, kind, chat]);
  return <div ref={here} className="browser-place" data-browser-place="">{picture && <img src={picture} alt="" />}</div>;
}

/** The chat's browser: its agent's and the person's. */
export function BrowserPanel({ browsers, kind, chat, tab: { page, acting }, words, onStop, onClose }: {
  readonly browsers: Browsers;
  readonly kind: Kind;
  readonly chat: string;
  readonly tab: Tab;
  readonly words: DesktopText["own"]["browser"];
  /** Ends its agent's turn. */
  readonly onStop?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const blank = isBlank(page);
  const url = blank ? "" : page!.url;
  /** What is being written; null: where the page is. */
  const [to, setTo] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [clearing, setClearing] = useState<"ask" | "doing" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (blank) field.current?.focus(); }, [blank]);
  const drive = (what: Drive) => {
    setWrong(null);
    return browsers.drive(kind, chat, what).then(() => true, (code: unknown) => { setWrong(code === "noAddress" ? words.noAddress : words.failed); return false; });
  };
  const button = (name: string, icon: ReactNode, onClick: () => void, more: { readonly disabled?: boolean; readonly "aria-pressed"?: boolean } = {}) => (
    <button type="button" className="bar-btn" aria-label={name} title={name} onClick={onClick} {...more}>{icon}</button>
  );
  const clear = async () => {
    setClearing("doing");
    setWrong(null);
    await browsers.clear().catch(() => setWrong(words.failed));
    setClearing(null);
  };
  const small = Boolean(page?.size);
  return (
    <aside className="nc side-panel browser-panel flex shrink-0 flex-col bd bg-side fg" aria-label={words.title}>
      <header className="flex shrink-0 items-center gap-0.5 p-1.5">
        {button(words.back, <ArrowLeft size={16} />, () => void drive({ do: "back" }), { disabled: !page?.back })}
        {button(words.forward, <ArrowRight size={16} />, () => void drive({ do: "forward" }), { disabled: !page?.forward })}
        {button(words.reload, <RotateCw size={15} className={page?.loading ? "animate-spin" : undefined} />, () => void drive({ do: "reload" }), { disabled: blank })}
        <form
          className="min-w-0 flex-1 px-1"
          onSubmit={(e) => {
            e.preventDefault();
            const where = (to ?? url).trim();
            if (where) void drive({ do: "go", to: where }).then((went) => { if (went) { setTo(null); field.current?.blur(); } });
          }}
        >
          <input
            ref={field}
            className="browser-address"
            aria-label={words.address}
            placeholder={words.address}
            value={to ?? url}
            title={page?.title || undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setTo(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => { if (to === url || to === "") setTo(null); }}
            onKeyDown={(e) => { if (e.key === "Escape") { setTo(null); setWrong(null); } }}
          />
        </form>
        {button(words.phone, <Smartphone size={16} />, () => void drive({ do: "size", size: small ? null : PHONE }), { "aria-pressed": small, disabled: blank })}
        {button(words.outside, <ExternalLink size={16} />, () => void browsers.outside(url), { disabled: !/^https?:/.test(url) })}
        {button(words.clear, <Trash2 size={16} />, () => setClearing((now) => (now ? null : "ask")), { disabled: clearing === "doing" })}
        {button(words.close, <X size={16} />, onClose)}
      </header>
      {clearing && (
        <div className="browser-line" role="group" aria-label={words.clear}>
          <span className="min-w-0 flex-1">{words.clearAsk}</span>
          <button type="button" className="nc-btn nc-btn-sm" disabled={clearing === "doing"} onClick={() => void clear()}>{words.clearYes}</button>
          <button type="button" className="nc-btn nc-btn-sm" disabled={clearing === "doing"} onClick={() => setClearing(null)}>{words.no}</button>
        </div>
      )}
      {wrong && <div className="browser-line" role="alert">{wrong}</div>}
      {acting && (
        <div className="browser-line" role="status">
          <span className="browser-dot" aria-hidden />
          <span className="min-w-0 flex-1">{words.acting}</span>
          {onStop && <button type="button" className="nc-btn nc-btn-sm" onClick={onStop}>{words.stop}</button>}
        </div>
      )}
      {blank ? <p className="browser-empty">{words.empty}</p> : <Place key={chat} browsers={browsers} kind={kind} chat={chat} />}
    </aside>
  );
}
