import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, MousePointerClick, RotateCw, X } from "lucide-react";
import { isBlank, type At, type Box, type Browsers, type Drive, type Tab, type Taken } from "./browser";
import { AddressBar, PageMenu, StartHere } from "./browser-bar";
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

/** Over the page's picture: the page itself is out of sight, so it can't tell that it is being pointed at, nor feel the click. */
function Pointer({ browsers, kind, chat, name, onScroll, onTaken, onWrong }: Of & {
  readonly name: string;
  readonly onScroll: () => Promise<void>;
  readonly onTaken: (what: Taken) => void;
  readonly onWrong: (code: unknown) => void;
}) {
  const here = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const next = useRef<{ at: At; by: number } | null>(null);
  const [busy, setBusy] = useState<"asking" | "taking" | null>(null);
  const works = useRef(busy);
  const gone = useRef(false);
  const says = useRef(onWrong);
  says.current = onWrong;
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  /** The picture is as wide as it can be without losing its shape, from the corner. */
  const at = (e: { readonly clientX: number; readonly clientY: number }): At | null => {
    const img = here.current!.parentElement!.querySelector("img")!;
    const r = img.getBoundingClientRect();
    const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    const [x, y] = [(e.clientX - r.left) / (img.naturalWidth * k), (e.clientY - r.top) / (img.naturalHeight * k)];
    return x >= 0 && x < 1 && y >= 0 && y < 1 ? { x, y } : null;
  };
  const work = async (what: "asking" | "taking", does: () => Promise<void>) => {
    if (works.current) return;
    setBusy(works.current = what);
    try { await does(); } catch (code) { if (!gone.current) says.current(code); }
    works.current = null;
    if (!gone.current) setBusy(null);
  };
  // One at a time: of the places it went through meanwhile, only the last.
  const ask = () => void work("asking", async () => {
    while (next.current && !gone.current) {
      const { at, by } = next.current;
      next.current = null;
      const found = await browsers.under(kind, chat, at, by || undefined);
      if (by) await onScroll();
      if (!gone.current) setBox(found);
    }
  });
  const go = (e: React.MouseEvent, by = 0) => {
    const to = at(e);
    if (!to) return void (next.current = null, setBox(null));
    next.current = { at: to, by: (next.current?.by ?? 0) + by };
    ask();
  };
  const take = async (e: React.MouseEvent) => {
    const to = at(e);
    if (!to) return;
    next.current = null;
    // The one on its way ends first.
    while (works.current === "asking") await new Promise((r) => setTimeout(r, 10));
    void work("taking", async () => {
      const what = await browsers.take(kind, chat, to, name);
      if (!gone.current) onTaken(what);
    });
  };
  const img = here.current?.parentElement?.querySelector("img");
  const [w, h] = img ? [img.naturalWidth, img.naturalHeight] : [1, 1];
  const k = img ? Math.min(img.clientWidth / w, img.clientHeight / h) : 0;
  return (
    <div ref={here} className="browser-pointer" data-pointer="" aria-busy={busy === "taking"} onMouseMove={(e) => go(e)} onMouseLeave={() => { next.current = null; setBox(null); }} onClick={(e) => void take(e)} onWheel={(e) => go(e, e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY)}>
      {box && <div className="browser-mark" style={{ left: box[0] * w * k, top: box[1] * h * k, width: box[2] * w * k, height: box[3] * h * k }} />}
    </div>
  );
}

/** Keeps the page where this is, and leaves a picture of it instead while something of the window's is over it, or it is pointed at. */
function Place({ browsers, kind, chat, front, pointing, words, onTaken, onWrong }: Of & { readonly front: number; readonly pointing: boolean; readonly words: DesktopText["own"]["browser"]; readonly onTaken: (what: Taken) => void; readonly onWrong: (code: unknown) => void }) {
  const here = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<string | null>(null);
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
      {picture && <img src={picture} alt="" />}
      {picture && pointing && (
        <>
          <Pointer browsers={browsers} kind={kind} chat={chat} name={words.point.file} onTaken={onTaken} onWrong={onWrong} onScroll={async () => { const shot = await browsers.picture(kind, chat); if (shot && points.current) setPicture(shot); }} />
          {/* Over it, so that the page keeps its size. */}
          <div className="browser-line browser-says" role="status">
            <span className="min-w-0 flex-1">{words.point.says}</span>
            <button type="button" className="nc-btn nc-btn-sm" onClick={() => browsers.point(kind, chat, false)}>{words.no}</button>
          </div>
        </>
      )}
    </div>
  );
}

/** The chat's browser: its agent's and the person's. */
export function BrowserPanel({ browsers, kind, chat, tab: { tabs, front, page, closed, acting, pointing, writes }, words, onStop, onTake, onClose }: {
  readonly browsers: Browsers;
  readonly kind: Kind;
  readonly chat: string;
  readonly tab: Tab;
  readonly words: DesktopText["own"]["browser"];
  /** Ends its agent's turn. */
  readonly onStop?: (() => void) | undefined;
  /** What the person pointed at. */
  readonly onTake?: ((what: Taken) => void) | undefined;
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
      browsers.point(kind, chat, false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pointing, browsers, kind, chat]);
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
      <header className="flex shrink-0 items-center gap-0.5 p-1.5">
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
          onClear={() => setClearing("ask")}
        />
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
      {blank ? <StartHere here={browsers.here} words={words} onGo={(to) => void drive({ do: "go", to })} /> : <Place
        key={chat} browsers={browsers} kind={kind} chat={chat} front={front} pointing={pointing} words={words}
        onTaken={(what) => { point(false); onTake?.(what); }}
        onWrong={(code) => { point(false); setWrong(code === "agentActs" ? words.acting : code === "nothingThere" ? words.point.nothing : words.failed); }}
      />}
    </aside>
  );
}
