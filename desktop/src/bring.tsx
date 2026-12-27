import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Agents, LocalEngine } from "./board";
import { FACES, NAMES } from "./engine";
import { nameOf } from "./folders";
import type { OutsideChat } from "./outside";
import type { DesktopText } from "./text";

type Row = OutsideChat & { readonly engine: LocalEngine };
const keyOf = (r: Row) => `${r.engine} ${r.session}`;
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** With fewer there is nothing to look for. */
const MANY = 8;

/** The chats that the person has out of this app, to bring a copy of those they choose. None is chosen for them. */
export function BringPanel({ agents, words, locale, onBrought, onClose }: {
  readonly agents: Agents;
  readonly words: DesktopText["own"]["bring"];
  readonly locale: string;
  /** Those that came, in order. */
  onBrought(chats: readonly { engine: LocalEngine; id: string }[]): void;
  onClose(): void;
}) {
  const from = useMemo(() => (Object.keys(agents) as LocalEngine[]).filter((e) => agents[e]?.outside), [agents]);
  const [lists, setLists] = useState<Partial<Record<LocalEngine, readonly Row[] | string>>>({});
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState("");
  /** How many have come, of those that were chosen. */
  const [going, setGoing] = useState<{ readonly n: number; readonly of: number } | null>(null);
  const [failed, setFailed] = useState<{ readonly title: string; readonly code: string } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let here = true;
    for (const engine of from) {
      const tell = (list: readonly Row[] | string) => { if (here) setLists((l) => ({ ...l, [engine]: list })); };
      agents[engine]!.outside!.list().then((all) => tell(all.map((o) => ({ ...o, engine }))), (code: unknown) => tell(String(code)));
    }
    return () => { here = false; };
  }, [agents, from]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    card.current?.focus();
    return () => before?.focus?.();
  }, []);

  const rows = from.flatMap((e) => (Array.isArray(lists[e]) ? (lists[e] as readonly Row[]) : [])).sort((a, b) => b.updated - a.updated);
  const found = search.trim() ? rows.filter((r) => plain(`${r.title} ${nameOf(r.folder)}`).includes(plain(search.trim()))) : rows;
  const waiting = from.some((e) => lists[e] === undefined);
  // One that isn't on this computer has nothing to tell.
  const mute = from.flatMap((e) => { const code = lists[e]; return typeof code === "string" && code !== "notInstalled" ? [{ engine: e, code }] : []; });
  const why = (code: string, name: string) => ((words.why as Readonly<Record<string, string>>)[code] ?? words.why.unknown).replace("{name}", () => name);
  const day = useMemo(() => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }), [locale]);
  const flip = (key: string) => setChosen((c) => { const next = new Set(c); if (!next.delete(key)) next.add(key); return next; });

  const bring = async () => {
    const all = rows.filter((r) => chosen.has(keyOf(r)));
    const came: { engine: LocalEngine; id: string }[] = [];
    const left = new Set(chosen);
    let bad: { title: string; code: string } | null = null;
    setFailed(null);
    // One at a time: each opens its agent.
    for (const [n, r] of all.entries()) {
      setGoing({ n, of: all.length });
      try {
        came.push({ engine: r.engine, id: await agents[r.engine]!.outside!.bring(r.session) });
        left.delete(keyOf(r));
      } catch (code) {
        bad ??= { title: r.title || words.untitled, code: String(code) };
      }
    }
    setGoing(null);
    setChosen(left);
    setFailed(bad);
    if (came.length > 0) onBrought(came);
    if (!bad) onClose();
  };
  const close = () => { if (!going) onClose(); };

  return (
    <div className="bring nc" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div
        ref={card} role="dialog" aria-modal="true" aria-label={words.title} tabIndex={-1} className="bring-card"
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); close(); }
          if (e.key !== "Tab") return;
          const all = [...card.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
          const [first, last] = [all[0], all.at(-1)];
          const at = document.activeElement;
          if (e.shiftKey ? at === first || at === card.current : at === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
        }}
      >
        <header>
          <h2>{words.title}</h2>
          <button type="button" className="bring-x" aria-label={words.close} disabled={going !== null} onClick={close}><X size={16} /></button>
        </header>
        <p className="fg-muted">{words.says}</p>
        {rows.length > MANY && <input type="text" className="bring-search" value={search} placeholder={words.search} aria-label={words.search} onChange={(e) => setSearch(e.target.value)} />}
        <ul className="nice-scroll" aria-busy={waiting}>
          {found.map((r) => {
            const Face = FACES[r.engine];
            const key = keyOf(r);
            const title = r.title || words.untitled;
            return (
              <li key={key}>
                <label className="bring-row" data-outside={r.session} data-off={r.gone || undefined}>
                  <input type="checkbox" checked={chosen.has(key)} disabled={r.gone || going !== null} onChange={() => flip(key)} />
                  <span className="bring-what">
                    <span className="bring-title" title={title}>{title}</span>
                    <span className="bring-where" title={r.folder}>{nameOf(r.folder)}{r.gone ? ` · ${words.gone}` : r.brought ? ` · ${words.brought}` : ""}</span>
                  </span>
                  <span className="bring-when">{day.format(r.updated)}</span>
                  <span role="img" aria-label={NAMES[r.engine]} title={NAMES[r.engine]}><Face size={18} /></span>
                </label>
              </li>
            );
          })}
        </ul>
        {waiting ? <p role="status" className="bring-wait fg-muted"><span className="nc-spin" aria-hidden />{words.looking}</p>
          : found.length === 0 && <p role="status" className="fg-muted">{rows.length > 0 ? words.nothing : words.none}</p>}
        {mute.map(({ engine, code }) => <p key={engine} className="fg-muted">{why(code, NAMES[engine])}</p>)}
        {failed && <p role="alert" className="bring-bad">{words.failed.replace("{title}", () => failed.title)} {why(failed.code, failed.title)}</p>}
        <footer>
          {going && <span role="status" className="bring-wait fg-muted"><span className="nc-spin" aria-hidden />{going.of > 1 ? words.goingOf.replace("{n}", String(going.n + 1)).replace("{of}", String(going.of)) : words.going}</span>}
          <button type="button" className="nc-btn" disabled={going !== null} onClick={close}>{words.cancel}</button>
          <button type="button" className="nc-btn nc-btn-primary" data-bring="" disabled={going !== null || chosen.size === 0} onClick={() => void bring()}>{chosen.size > 1 ? words.some.replace("{n}", String(chosen.size)) : words.one}</button>
        </footer>
      </div>
    </div>
  );
}
