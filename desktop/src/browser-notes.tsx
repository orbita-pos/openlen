import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Ruler, Trash2 } from "lucide-react";
import { gapOf, sayGap, sizeOf, type At, type Box, type Browsers, type Draft, type Note, type Seen, type Taken } from "./browser";
import type { Kind } from "./family";
import type { DesktopText } from "./text";

/** From one to the other, in the page's points: where each line goes and what it says. */
function linesOf(a: Box, b: Box): readonly { readonly box: Box; readonly n: number }[] {
  const gap = gapOf(a, b);
  if (gap.how === "over") return [];
  /** Where both are, on that side; or in the middle of the first. */
  const mid = (i: 0 | 1) => {
    const [from, to] = [Math.max(a[i], b[i]), Math.min(a[i] + a[i + 2]!, b[i] + b[i + 2]!)];
    return from < to ? (from + to) / 2 : a[i] + a[i + 2]! / 2;
  };
  const [x, y] = [mid(0), mid(1)];
  if (gap.how === "apart") return [
    ...(gap.across ? [{ box: [Math.min(a[0] + a[2], b[0] + b[2]), y, gap.across, 0] as Box, n: gap.across }] : []),
    ...(gap.down ? [{ box: [x, Math.min(a[1] + a[3], b[1] + b[3]), 0, gap.down] as Box, n: gap.down }] : []),
  ];
  const [out, own] = a[2] * a[3] >= b[2] * b[3] ? [a, b] : [b, a];
  return [
    { box: [x, out[1], 0, gap.top] as Box, n: gap.top }, { box: [own[0] + own[2], y, gap.right, 0] as Box, n: gap.right },
    { box: [x, own[1] + own[3], 0, gap.bottom] as Box, n: gap.bottom }, { box: [out[0], y, gap.left, 0] as Box, n: gap.left },
  ].filter((l) => l.n > 0);
}

/** Over the page's picture: the page itself is out of sight, so it can't tell that it is being pointed at, nor feel the click. */
export function Annotator({ browsers, kind, chat, notes, draft, words: { point: words, no }, onScroll, onPass, onWrong }: {
  readonly browsers: Browsers;
  readonly kind: Kind;
  readonly chat: string;
  readonly notes: readonly Note[];
  readonly draft: Draft | null;
  readonly words: DesktopText["own"]["browser"];
  readonly onScroll: () => Promise<void>;
  readonly onPass: () => void;
  readonly onWrong: (code: unknown) => void;
}) {
  const here = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState<Seen | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [first, setFirst] = useState<Taken | null>(null);
  const next = useRef<{ at: At; by: number } | null>(null);
  const [busy, setBusy] = useState<"asking" | "taking" | null>(null);
  const works = useRef(busy);
  const gone = useRef(false);
  const says = useRef(onWrong);
  says.current = onWrong;
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);

  /** Where each one is by now. */
  const [spots, setSpots] = useState<ReadonlyMap<string, Seen>>(new Map());
  const [moved, setMoved] = useState(0);
  const ids = [...new Set([...notes, ...(draft ? [draft] : []), ...(first ? [{ what: first }] : [])].flatMap((n: Pick<Note, "what" | "to">) => [n.what, ...(n.to ? [n.to] : [])]).map((t) => t.seen.id))].join(" ");
  useEffect(() => {
    if (!ids) return;
    let over = false;
    const all = ids.split(" ");
    void browsers.where(kind, chat, all).then((found) => { if (!over) setSpots(new Map(all.flatMap((id, i) => (found[i] ? [[id, found[i]] as const] : [])))); });
    return () => { over = true; };
  }, [browsers, kind, chat, ids, moved]);

  const picture = () => here.current?.parentElement?.querySelector("img");
  /** The picture is as wide as it can be without losing its shape, from the corner. */
  const at = (e: { readonly clientX: number; readonly clientY: number }): At | null => {
    const img = picture()!;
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
      if (gone.current) return;
      setUnder(found);
      if (by) setMoved((n) => n + 1);
    }
  });
  const go = (e: MouseEvent, by = 0) => {
    const to = at(e);
    if (!to) return void (next.current = null, setUnder(null));
    next.current = { at: to, by: (next.current?.by ?? 0) + by };
    ask();
  };
  /** With nothing said, it was only looked at. */
  const settle = () => {
    const was = browsers.of(kind, chat).draft;
    if (was && (was.text.trim() || was.gap || was.at !== undefined)) browsers.keep(kind, chat);
  };
  const take = async (e: MouseEvent) => {
    const to = at(e);
    if (!to) return;
    next.current = null;
    // The one on its way ends first.
    while (works.current === "asking") await new Promise((r) => setTimeout(r, 10));
    void work("taking", async () => {
      const what = await browsers.take(kind, chat, to, words.file);
      if (gone.current) return;
      // What was being written isn't lost for going to another.
      settle();
      const write = (note: Note) => browsers.note(kind, chat, { draft: note });
      if (!measuring) return write({ what, text: "" });
      if (!first) return (browsers.note(kind, chat, { draft: null }), setFirst(what));
      setFirst(null);
      if (first.seen.id === what.seen.id) return write({ what: first, text: "" });
      const [now] = await browsers.where(kind, chat, [first.seen.id]);
      if (!now) throw "nothingThere";
      if (!gone.current) write({ what: first, to: what, gap: gapOf(now.px, what.seen.px), text: "" });
    });
  };

  const img = picture();
  const [w, h] = img ? [img.naturalWidth, img.naturalHeight] : [1, 1];
  const k = img ? Math.min(img.clientWidth / w, img.clientHeight / h) : 0;
  const [wide, high] = [w * k, h * k];
  /** In the picture: what is seen of it. */
  const boxOf = ({ px, view }: Pick<Seen, "px" | "view">) => {
    const side = (i: 0 | 1, long: number) => {
      const on = (n: number) => Math.min(1, Math.max(0, (n - view[i]) / view[i + 2]!)) * long;
      return [on(px[i]), on(px[i] + px[i + 2]!)] as const;
    };
    const [[left, right], [top, bottom]] = [side(0, wide), side(1, high)];
    return { left, top, width: right - left, height: bottom - top };
  };
  const isOut = ({ px, view }: Seen) => px[0] > view[0] + view[2] || px[0] + px[2] < view[0] || px[1] > view[1] + view[3] || px[1] + px[3] < view[1];
  const mark = (seen: Seen | null | undefined, key: string) => seen && !isOut(seen) && <div key={key} className="browser-mark" style={boxOf(seen)} />;
  const ruler = (a: Seen | null | undefined, b: Seen | null | undefined, key: string) => a && b && a.id !== b.id && linesOf(a.px, b.px).map(({ box, n }, i) => (
    <div key={`${key}-${i}`} className="browser-ruler" data-down={box[2] === 0 || undefined} style={boxOf({ px: box, view: a.view })}><span>{n}</span></div>
  ));
  const spotOf = (what: Taken | undefined) => (what ? spots.get(what.seen.id) : undefined);
  const from = spotOf(first ?? undefined);

  /** By what it is about, where it covers the least of it. */
  const place = () => {
    const [room, tall] = [here.current?.clientWidth ?? 0, (here.current?.clientHeight ?? 0) - 42];
    const [own, its] = [Math.min(280, room - 16), 142];
    const all = [spotOf(draft?.to), spotOf(draft?.what)].flatMap((seen) => (seen ? [boxOf(seen)] : []));
    if (all.length === 0) return { left: 8, top: 8 };
    const [left, top] = [Math.min(...all.map((b) => b.left)), Math.min(...all.map((b) => b.top))];
    const [right, bottom] = [Math.max(...all.map((b) => b.left + b.width)), Math.max(...all.map((b) => b.top + b.height))];
    const fit = (x: number, y: number) => ({ left: Math.max(8, Math.min(x, room - own - 8)), top: Math.max(8, Math.min(y, tall - its - 8)) });
    const covers = (at: { left: number; top: number }) => {
      const over = (b: { left: number; top: number; width: number; height: number }) => Math.max(0, Math.min(at.left + own, b.left + b.width) - Math.max(at.left, b.left)) * Math.max(0, Math.min(at.top + its, b.top + b.height) - Math.max(at.top, b.top));
      // What is between them is what was measured.
      return all.reduce((sum, b) => sum + over(b), 0) + (draft?.to ? 2 * over({ left, top, width: Math.min(right - left, 160), height: bottom - top }) : 0);
    };
    const places = [fit(left, bottom + 8), fit(left, top - its - 8), fit(right + 8, top), fit(left - own - 8, top), fit(room, top), fit(room, tall), fit(room, 0), fit(0, tall)];
    return places.reduce((best, one) => (covers(one) < covers(best) ? one : best));
  };
  const field = useRef<HTMLTextAreaElement>(null);
  const about = draft && `${draft.at ?? ""} ${draft.what.seen.id} ${draft.to?.seen.id ?? ""}`;
  useEffect(() => { if (about) field.current?.focus(); }, [about]);
  const waiting = notes.length + (draft && draft.at === undefined ? 1 : 0);
  return (
    <>
      <div ref={here} className="browser-pointer" data-pointer="" aria-busy={busy === "taking"} onMouseMove={(e) => go(e)} onMouseLeave={() => { next.current = null; setUnder(null); }} onClick={(e) => void take(e)} onWheel={(e) => go(e, e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY)}>
        {mark(under, "under")}
        {mark(from, "first")}
        {ruler(from, under, "now")}
        {draft && [mark(spotOf(draft.what), "what"), mark(spotOf(draft.to), "to"), draft.at === undefined && ruler(spotOf(draft.what), spotOf(draft.to), "draft")]}
        {notes.map((n, i) => ruler(spotOf(n.what), spotOf(n.to), String(i)))}
      </div>
      {notes.map((n, i) => {
        const seen = spotOf(n.what);
        if (!seen || isOut(seen)) return null;
        const { left, top } = boxOf(seen);
        return (
          <button key={i} type="button" className="browser-pin" aria-label={words.note.replace("{n}", String(i + 1))} title={n.text || undefined} style={{ left: Math.min(Math.max(2, left - 11), wide - 24), top: Math.min(Math.max(2, top - 11), high - 24) }} onClick={() => { settle(); browsers.note(kind, chat, { draft: { ...n, at: i } }); }}>{i + 1}</button>
        );
      })}
      {draft && (
        <div className="browser-note" role="group" aria-label={words.ask} style={place()}>
          <div className="browser-note-of"><span className="truncate">{draft.gap ? sayGap(draft.gap, words) : draft.what.name || draft.what.kind}</span>{!draft.gap && <span className="shrink-0">{sizeOf(draft.what)}</span>}</div>
          <textarea
            ref={field} rows={2} value={draft.text} placeholder={words.ask} aria-label={words.ask}
            onChange={(e) => browsers.note(kind, chat, { draft: { ...draft, text: e.target.value } })}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              browsers.keep(kind, chat);
            }}
          />
          <div className="flex items-center justify-end gap-1.5">
            <button type="button" className="bar-btn mr-auto" aria-label={words.remove} title={words.remove} onClick={() => browsers.note(kind, chat, { draft: null, notes: notes.filter((_, i) => i !== draft.at) })}><Trash2 size={15} /></button>
            <button type="button" className="nc-btn nc-btn-sm" onClick={() => browsers.keep(kind, chat)}>{words.add}</button>
          </div>
        </div>
      )}
      {/* Over it, so that the page keeps its size. */}
      <div className="browser-line browser-says" role="status">
        <span className="min-w-0 flex-1">{measuring ? (first ? words.to : words.from) : words.says}</span>
        <button type="button" className="nc-btn nc-btn-sm browser-measure" aria-pressed={measuring} onClick={() => { setMeasuring(!measuring); setFirst(null); }}><Ruler size={14} />{words.measure}</button>
        {waiting > 0 && <button type="button" className="nc-btn nc-btn-sm" onClick={onPass}>{words.pass} ({waiting})</button>}
        <button type="button" className="nc-btn nc-btn-sm" onClick={() => browsers.point(kind, chat, false)}>{no}</button>
      </div>
    </>
  );
}
