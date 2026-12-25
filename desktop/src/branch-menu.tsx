import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, GitBranch } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import type { Folders } from "./folders";
import type { Branch, Place } from "./places";
import type { DesktopText } from "./text";

/** With more than these, one is looked for by its name. */
const MANY = 8;

/** The branch a new chat begins on. Nothing changes until its first message is sent. */
export function BranchMenu({ chat, branch, place, folders, words, title }: {
  readonly chat: string;
  readonly branch: string;
  readonly place: Place;
  readonly folders: Folders;
  readonly words: DesktopText["own"]["place"];
  readonly title: string;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<readonly Branch[] | null>(null);
  const [search, setSearch] = useState("");
  const close = () => { setOpen(false); setSearch(""); };
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: close });
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    let here = true;
    setAll(null);
    void folders.branches(chat).then((b) => { if (here) setAll(b); });
    return () => { here = false; };
  }, [open, chat, folders]);
  // They come after it opens: from the keyboard, it goes on inside.
  useEffect(() => {
    if (!all || !list.current) return;
    const now = list.current.querySelector<HTMLElement>('[aria-checked="true"]');
    now?.scrollIntoView?.({ block: "nearest" });
    (list.current.querySelector("input") ?? now ?? list.current.querySelector("button"))?.focus();
  }, [all]);
  const wanted = search.trim().toLowerCase();
  const found = (all ?? []).filter((b) => b.name.toLowerCase().includes(wanted));
  const choose = ({ name }: Branch) => {
    folders.choose(chat, { ...place, branch: name });
    close();
    refDisparador.current?.focus();
  };
  // A copy is on a branch of its own: one that is open elsewhere can be where it starts.
  const taken = (b: Branch) => b.elsewhere && !place.copy;
  const onKeys = (e: KeyboardEvent<HTMLElement>) => {
    const typing = e.target instanceof HTMLInputElement;
    if (typing && (e.key === "Home" || e.key === "End")) return;
    if (typing && e.key === "Enter") {
      e.preventDefault();
      const first = found.find((b) => !taken(b));
      if (first && wanted) choose(first);
      return;
    }
    alPulsarTecla(e);
  };
  return (
    <div ref={refContenedor} className="min-w-0" onKeyDown={onKeys}>
      <button ref={refDisparador} type="button" data-branch="" aria-haspopup="menu" aria-expanded={open} aria-label={`${title}: ${branch}`} title={`${title}: ${branch}`} className="below-btn" onClick={() => (open ? close() : setOpen(true))}>
        <GitBranch size={14} className="shrink-0" />
        <span className="truncate">{branch}</span>
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {open && all && (
        <div ref={list} role="menu" aria-label={title} className="nc-pop model-pop below-left">
          {all.length > MANY && <input type="text" className="branch-search" value={search} placeholder={words.search} aria-label={words.search} onChange={(e) => setSearch(e.target.value)} />}
          <div className="branch-rows nice-scroll">
            {found.map((b) => (
              <button key={b.name} type="button" role="menuitemradio" aria-checked={b.name === branch} disabled={taken(b)} title={b.name} className="model-row" onClick={() => choose(b)}>
                <span className="truncate">{b.name}</span>
                <span className="model-end shrink-0">{taken(b) ? words.elsewhere : b.name === branch && <Check size={18} className="model-check" />}</span>
              </button>
            ))}
            {found.length === 0 && <p className="branch-none">{words.none}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
