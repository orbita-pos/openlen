import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, MousePointerClick, RotateCw, X } from "lucide-react";
import { isBlank, type Browsers, type Drive, type Note, type Tab } from "./browser";
import { AddressBar, PageMenu, StartHere } from "./browser-bar";
import { Annotator } from "./browser-notes";
import { AllowedSites } from "./browser-sites";
import { TabStrip } from "./browser-tabs";
import type { Kind } from "./family";
import { PanelBack } from "./side-panel";
import type { DesktopText } from "./text";

/** What the window may open over the page, which is painted over all of it. */
const OVER = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], .nc-pop, [class~="z-[200]"]';

function isCovered(place: DOMRect) {
  return [...document.querySelectorAll(OVER)].some((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left < place.right && r.right > place.left && r.top < place.bottom && r.bottom > place.top;
  });
}

interface Of { readonly browsers: Browsers; readonly kind: Kind; readonly chat: string }

/** Keeps the page where this is, and leaves a picture of it instead while something of the window's is over it, or it is pointed at. */
function Place({ browsers, kind, chat, front, pointing, notes, draft, words, onPass, onWrong }: Of & Pick<Tab, "front" | "pointing" | "notes" | "draft"> & { readonly words: DesktopText["own"]["browser"]; readonly onPass: () => void; readonly onWrong: (code: unknown) => void }) {
  const here = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<string | null>(null);
  /** Until then its size isn't known. */
  const [, setLoaded] = useState(0);
  const points = useRef(pointing);
  const again = useRef(() => {});
  points.current = pointing;
  useEffect(() => again.current(), [pointing]);
  /** The picture is of the tab that was there before. */
  const stale = useRef(false);
  useEffect(() => { stale.current = true; again.current(); }, [front]);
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
      const now = points.current || isCovered(el.getBoundingClientRect());
      if (now === covered && !(now && stale.current)) return void (!now && put());
      stale.current = false;
      covered = now;
      if (!now) {
        put();
        return setPicture(null);
      }
      void browsers.picture(kind, chat).then((shot) => {
        if (over || !covered) return;
        if (!shot && points.current) return browsers.point(kind, chat, false);
        setPicture(shot);
        browsers.place(kind, chat, null);
      });
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    look();
    again.current = soon;
    // The picture would be of another size.
    const end = () => browsers.point(kind, chat, false);
    window.addEventListener("resize", end);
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
      window.removeEventListener("resize", end);
      browsers.place(kind, chat, null);
    };
  }, [browsers, kind, chat]);
  return (
    <div ref={here} className="browser-place" data-browser-place="">
      {picture && <img src={picture} alt="" onLoad={() => setLoaded((n) => n + 1)} />}
      {picture && pointing && (
        <Annotator
          browsers={browsers} kind={kind} chat={chat} notes={notes} draft={draft} words={words} onPass={onPass} onWrong={onWrong}
          onScroll={async () => { const shot = await browsers.picture(kind, chat); if (shot && points.current) setPicture(shot); }}
        />
      )}
    </div>
  );
}

/** The chat's browser: its agent's and the person's. */
export function BrowserPanel({ browsers, kind, chat, tab: { tabs, front, page, closed, acting, pointing, notes, draft, writes }, words, onStop, onTake, onClose }: {
  readonly browsers: Browsers;
  readonly kind: Kind;
  readonly chat: string;
  readonly tab: Tab;
  readonly words: DesktopText["own"]["browser"];
  /** Ends its agent's turn. */
  readonly onStop?: (() => void) | undefined;
  /** What the person says of the page. */
  readonly onTake?: ((notes: readonly Note[]) => void) | undefined;
  readonly onClose: () => void;
}) {
  const blank = isBlank(page);
  const url = blank ? "" : page!.url;
  const [wrong, setWrong] = useState<string | null>(null);
  const [clearing, setClearing] = useState<"ask" | "doing" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // Only as it opens: later it would take the keyboard from what the person is writing.
  useEffect(() => {
    if (blank) field.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Over all that is there, also when it was being written. */
  const write = () => { field.current?.focus(); field.current?.select(); };
  const wrote = useRef(writes);
  useEffect(() => {
    if (wrote.current === writes) return;
    wrote.current = writes;
    write();
  }, [writes]);
  const canPoint = Boolean(onTake) && !blank && !acting;
  const point = (on: boolean) => { setWrong(null); browsers.point(kind, chat, on); };
  const toPoint = useRef(() => {});
  toPoint.current = () => { if (canPoint) point(!pointing); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.code === "KeyL" && !e.shiftKey) {
        e.preventDefault();
        return write();
      }
      if (e.code !== "KeyS" || !e.shiftKey) return;
      e.preventDefault();
      if (!e.repeat) toPoint.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!pointing) return;
    // Before the chat, where it would stop the turn.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (browsers.of(kind, chat).draft) return browsers.note(kind, chat, { draft: null });
      browsers.point(kind, chat, false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pointing, browsers, kind, chat]);
  /** To the box, never sent. */
  const pass = () => {
    const all = browsers.keep(kind, chat);
    point(false);
    browsers.note(kind, chat, { notes: [] });
    onTake?.(all);
  };
  const waiting = notes.length + (draft && draft.at === undefined ? 1 : 0);
  const drive = (what: Drive) => {
    setWrong(null);
    browsers.point(kind, chat, false);
    return browsers.drive(kind, chat, what).then(() => true, (code: unknown) => { setWrong(code === "noAddress" ? words.noAddress : code === "manyTabs" ? words.tabs.many : words.failed); return false; });
  };
  const button = (name: string, icon: ReactNode, onClick: () => void, more: { readonly disabled?: boolean; readonly "aria-pressed"?: boolean } = {}) => (
    <button type="button" className="bar-btn" aria-label={name} title={name} onClick={onClick} {...more}>{icon}</button>
  );
  const add = () => void drive({ do: "new" }).then((did) => { if (did) write(); });
  /** The last one closes the panel too. */
  const shut = (tab: number) => {
    if (tabs.length > 1) return void drive({ do: "shut", tab });
    if (!blank) void drive({ do: "shut", tab });
    onClose();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    const does = e.code === "Tab" ? () => void drive({ do: "turn", back: e.shiftKey })
      : e.code === "KeyT" ? () => (e.shiftKey ? void drive({ do: "reopen" }) : add())
      : e.code === "KeyW" && !e.shiftKey ? () => shut(front) : null;
    if (!does) return;
    e.preventDefault();
    does();
  };
  const clear = async () => {
    setClearing("doing");
    setWrong(null);
    await browsers.clear().catch(() => setWrong(words.failed));
    setClearing(null);
  };
  const [listing, setListing] = useState(false);
  const unlist = useCallback(() => setListing(false), []);
  /** Said for a moment: that it was done. */
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 2500);
    return () => clearTimeout(timer);
  }, [done]);
  const says = (what: Promise<boolean | void>, how: string) => {
    setWrong(null);
    void what.then((yes) => { if (yes !== false) setDone(how); }, () => setWrong(words.failed));
  };
  return (
    <aside className="nc side-panel browser-panel flex shrink-0 flex-col bd bg-side fg" aria-label={words.title} onKeyDown={onKey}>
      <div className="browser-top">
        <PanelBack />
        <TabStrip tabs={tabs} front={front} closed={closed} words={words.tabs} onNew={add} onShut={shut} onDrive={(what) => void drive(what)} />
        {button(words.close, <X size={16} />, onClose)}
      </div>
      <header className="relative flex shrink-0 items-center gap-0.5 p-1.5">
        {button(words.back, <ArrowLeft size={16} />, () => void drive({ do: "back" }), { disabled: !page?.back })}
        {button(words.forward, <ArrowRight size={16} />, () => void drive({ do: "forward" }), { disabled: !page?.forward })}
        {button(words.reload, <RotateCw size={15} className={page?.loading ? "animate-spin" : undefined} />, () => void drive({ do: "reload" }), { disabled: blank })}
        <AddressBar field={field} front={front} url={url} title={page?.title || undefined} words={words} onGo={(to) => drive({ do: "go", to })} onForget={() => setWrong(null)} />
        {onTake && button(words.point.title, <MousePointerClick size={16} />, () => point(!pointing), { "aria-pressed": pointing, disabled: !canPoint })}
        <PageMenu
          url={url} size={page?.size ?? null} clearing={clearing === "doing"} words={words}
          onReload={() => void drive({ do: "reload", all: true })}
          onCopy={() => says(navigator.clipboard.writeText(url), words.copied)}
          onSave={() => says(browsers.save(kind, chat, words.shot), words.saved)}
          onSize={(size) => void drive({ do: "size", size })}
          onOutside={() => void browsers.outside(url)}
          onSites={() => { browsers.point(kind, chat, false); setListing(true); }}
          onClear={() => setClearing("ask")}
        />
        {listing && <AllowedSites browsers={browsers} words={words} onClose={unlist} />}
      </header>
      {clearing && (
        <div className="browser-line" role="group" aria-label={words.clear}>
          <span className="min-w-0 flex-1">{words.clearAsk}</span>
          <button type="button" className="nc-btn nc-btn-sm" disabled={clearing === "doing"} onClick={() => void clear()}>{words.clearYes}</button>
          <button type="button" className="nc-btn nc-btn-sm" disabled={clearing === "doing"} onClick={() => setClearing(null)}>{words.no}</button>
        </div>
      )}
      {wrong && <div className="browser-line" role="alert">{wrong}</div>}
      {done && !wrong && <div className="browser-line" role="status">{done}</div>}
      {acting && (
        <div className="browser-line" role="status">
          <span className="browser-dot" aria-hidden />
          <span className="min-w-0 flex-1">{words.acting}</span>
          {onStop && <button type="button" className="nc-btn nc-btn-sm" onClick={onStop}>{words.stop}</button>}
        </div>
      )}
      {onTake && !pointing && waiting > 0 && (
        <div className="browser-line" role="group" aria-label={words.point.title}>
          <span className="min-w-0 flex-1">{words.point.waiting.replace("{n}", String(waiting))}</span>
          <button type="button" className="nc-btn nc-btn-sm" onClick={pass}>{words.point.pass}</button>
          <button type="button" className="nc-btn nc-btn-sm" onClick={() => browsers.note(kind, chat, { notes: [], draft: null })}>{words.point.drop}</button>
        </div>
      )}
      {blank ? <StartHere here={browsers.here} words={words} onGo={(to) => void drive({ do: "go", to })} /> : <Place
        key={chat} browsers={browsers} kind={kind} chat={chat} front={front} pointing={pointing} notes={notes} draft={draft} words={words} onPass={pass}
        onWrong={(code) => { point(false); setWrong(code === "agentActs" ? words.acting : code === "nothingThere" ? words.point.nothing : words.failed); }}
      />}
    </aside>
  );
}
