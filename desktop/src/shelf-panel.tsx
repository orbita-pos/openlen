import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "./card";
import { nameOf } from "./folders";
import type { Old, Shelf } from "./shelf";
import type { DesktopText } from "./text";

const DAY = 86_400_000;
const free = (o: Old) => o.stays === null && !o.unsaved;

/** The copies of folders that are still there, to delete those that no longer serve. None is chosen for the person, and
 *  one with something uncommitted goes only by itself, and asked twice. */
export function ShelfPanel({ shelf, words, more, locale, titleOf, onCleared, onClose }: {
  readonly shelf: Shelf;
  readonly words: DesktopText["own"]["shelf"];
  /** «{names} and {n} more». */
  readonly more: string;
  readonly locale: string;
  /** Undefined: it isn't in the list of chats. */
  titleOf(chat: Old["chats"][number]): string | undefined;
  /** Some went: who shows a chat of theirs looks again. */
  onCleared(): void;
  onClose(): void;
}) {
  const [all, setAll] = useState<readonly Old[] | "failed" | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  /** The one that is being asked about for the second time. */
  const [asking, setAsking] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  const [said, setSaid] = useState<{ readonly done: number; readonly failed: readonly { readonly name: string; readonly code: string }[] } | null>(null);
  const here = useRef(true);
  const look = useCallback(async () => {
    const list = await shelf.list().catch(() => "failed" as const);
    if (here.current) setAll(list);
  }, [shelf]);
  useEffect(() => {
    here.current = true;
    void look();
    return () => { here.current = false; };
  }, [look]);

  const ago = useMemo(() => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }), [locale]);
  const rows = Array.isArray(all) ? (all as readonly Old[]) : [];
  const ticked = rows.filter((o) => free(o) && chosen.has(o.id));
  const flip = (id: string) => setChosen((c) => { const next = new Set(c); if (!next.delete(id)) next.add(id); return next; });
  const names = (some: readonly string[], n: number) => (n > some.length ? more.replace("{n}", String(n - some.length)).replace("{names}", () => some.join(", ")) : some.join(", "));
  const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("{n}", String(n)));
  const size = (o: Old) => {
    if (o.size === 0) return null;
    const [n, unit] = o.size >= 1e9 ? [o.size / 1e9, "gigabyte"] : [o.size / 1e6, "megabyte"];
    const is = new Intl.NumberFormat(locale, { style: "unit", unit, maximumFractionDigits: n < 10 ? 1 : 0 }).format(Math.max(n, 0.1));
    return o.whole ? is : words.atLeast.replace("{size}", () => is);
  };
  const who = (o: Old) => {
    if (o.chats.length === 0) return words.noChat;
    const title = o.chats.map(titleOf).find((t) => t !== undefined);
    const first = title === undefined ? words.otherChat : `«${title || words.untitled}»`;
    return o.chats.length === 1 ? first : more.replace("{n}", String(o.chats.length - 1)).replace("{names}", () => first);
  };

  const clear = async (which: readonly Old[], lose: boolean) => {
    if (going || which.length === 0) return;
    setGoing(true);
    setSaid(null);
    const failed: { name: string; code: string }[] = [];
    // One at a time: each one's folder is a lot for the disk.
    for (const old of which) await shelf.clear(old, lose).catch((code: unknown) => failed.push({ name: old.name, code: String(code) }));
    await look();
    const done = which.length - failed.length;
    if (done > 0) onCleared();
    if (!here.current) return;
    setChosen(new Set());
    setAsking(null);
    setSaid({ done, failed });
    setGoing(false);
  };

  return (
    <Card title={words.title} close={words.close} busy={going} onClose={onClose}>
      <p className="fg-muted">{words.says}</p>
      <ul className="nice-scroll" aria-busy={all === null}>
        {rows.map((o) => {
          const about = [nameOf(o.of), who(o), ...(o.active > 0 ? [ago.format(-Math.max(0, Math.floor((Date.now() - o.active) / DAY)), "day")] : []), size(o)].filter(Boolean).join(" · ");
          return (
            <li key={o.id} data-copy={o.name}>
              <label className="bring-row shelf-row" data-off={free(o) ? undefined : ""}>
                <input type="checkbox" checked={free(o) && chosen.has(o.id)} disabled={!free(o) || going} onChange={() => flip(o.id)} />
                <span className="bring-what">
                  <span className="bring-title" title={o.folder}>{o.name}</span>
                  <span className="shelf-says">{about}</span>
                  {o.stays !== null && <span className="shelf-says">{words.stays[o.stays]}</span>}
                  {o.stays === null && o.all > 0 && <span className="shelf-says">{words.goesToo.replace("{names}", () => names(o.ignored, o.all))}</span>}
                  {o.stays === null && o.commits > 0 && <span className="shelf-says">{count(o.commits, words.oneCommit, words.commits).replace("{branch}", () => o.branch)}</span>}
                  {o.stays === null && o.unsaved && <span className="shelf-says shelf-loses">{o.changed > 0 ? words.loses.replace("{names}", () => names(o.changes, o.changed)) : words.losesMid}</span>}
                </span>
              </label>
              {o.stays === null && o.unsaved && (
                <div className="shelf-does">
                  {asking === o.id ? (
                    <>
                      <span role="status">{words.sure}</span>
                      <button type="button" className="nc-btn nc-btn-sm" disabled={going} onClick={() => setAsking(null)}>{words.keep}</button>
                      <button type="button" className="nc-btn nc-btn-sm shelf-lose" data-lose="" disabled={going} onClick={() => void clear([o], true)}>{words.lose}</button>
                    </>
                  ) : <button type="button" className="nc-btn nc-btn-sm" data-ask="" disabled={going} onClick={() => setAsking(o.id)}>{words.ask}</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {all === null ? <p role="status" className="bring-wait fg-muted"><span className="nc-spin" aria-hidden />{words.looking}</p>
        : all === "failed" ? <p role="alert" className="bring-bad">{words.unread}</p>
        : rows.length === 0 && <p role="status" className="fg-muted">{words.none}</p>}
      {said && said.done > 0 && <p role="status">{count(said.done, words.oneDone, words.done)}</p>}
      {said?.failed.map((f) => <p key={f.name} role="alert" className="bring-bad">{((words.failed as Readonly<Record<string, string>>)[f.code] ?? words.failed.unknown).replace("{name}", () => f.name)}</p>)}
      <footer>
        {going && <span role="status" className="bring-wait fg-muted"><span className="nc-spin" aria-hidden />{words.going}</span>}
        <button type="button" className="nc-btn" disabled={going} onClick={onClose}>{words.close}</button>
        <button type="button" className="nc-btn nc-btn-primary" data-clear="" disabled={going || ticked.length === 0} onClick={() => void clear(ticked, false)}>{ticked.length > 1 ? words.some.replace("{n}", String(ticked.length)) : words.one}</button>
      </footer>
    </Card>
  );
}
