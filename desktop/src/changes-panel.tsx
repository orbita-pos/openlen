import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { within, type ChangedFile, type Known, type Place, type Scope } from "./changes";
import { keyOf, type Note } from "./notes";
import { ReviewButton } from "./review";
import { PanelBack } from "./side-panel";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["changes"];
const SCOPES: readonly Scope[] = ["chat", "last"];

export interface Noting {
  readonly all: readonly Note[];
  write(note: Note): void;
  /** They go to the box. Nothing is sent. */
  take(): void;
}

function Count({ added, removed }: { readonly added: number; readonly removed: number }) {
  return (
    <span className="diff-count">
      {added > 0 && <span className="diff-plus">+{added}</span>}
      {removed > 0 && <span className="diff-minus">−{removed}</span>}
    </span>
  );
}

/** The files that changed in this conversation, how each one was and is, and what the person says of a line. */
export function ChangesPanel({ files, words, onClose, folder = null, known = "said", scope, notes, foot }: {
  readonly files: readonly ChangedFile[];
  readonly words: Words;
  readonly onClose: () => void;
  readonly folder?: string | null;
  readonly known?: Known;
  readonly scope?: { readonly now: Scope; see(to: Scope): void };
  readonly notes?: Noting;
  /** What is done with all of it. */
  readonly foot?: ReactNode;
}) {
  // With one file there is nothing to choose.
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const total = files.reduce((n, f) => ({ added: n.added + f.added, removed: n.removed + f.removed }), { added: 0, removed: 0 });
  const seen = new Set(files.flatMap((f) => f.places.flatMap((p) => p.parts.flatMap((t) => t.lineas.map((l) => keyOf(spot(f.path, p, l)))))));
  const lost = notes?.all.filter((n) => !seen.has(keyOf(n))) ?? [];
  const count = notes?.all.length ?? 0;
  return (
    <aside className="nc side-panel flex shrink-0 flex-col bd bg-side" aria-label={words.title}>
      <header className="flex shrink-0 items-center gap-2 px-4 py-2.5">
        <PanelBack />
        <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] font-medium fg">{words.title}</h2>
        <button type="button" className="bar-btn" aria-label={words.close} title={words.close} onClick={onClose}><X size={16} /></button>
      </header>
      {scope && known !== "said" && (
        <div className="diff-top">
          <div className="diff-scope" role="group" aria-label={words.which}>
            {SCOPES.map((to) => <button key={to} type="button" aria-pressed={scope.now === to} onClick={() => scope.see(to)}>{words.scopes[to]}</button>)}
          </div>
          {files.length > 0 && <Count {...total} />}
        </div>
      )}
      <ReviewButton />
      <div className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {files.length === 0 && <p className="m-0 px-2 text-[13.5px] fg-muted">{scope?.now === "last" ? words.noneLast : known === "whole" ? words.noneAtAll : words.none}</p>}
        {files.map((file) => {
          const shown = open[file.path] ?? files.length === 1;
          return (
            <section key={file.path} className="mb-1">
              <button type="button" className="diff-file" aria-expanded={shown} title={file.path} onClick={() => setOpen({ ...open, [file.path]: !shown })}>
                {shown ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                <span className="shrink-0 max-w-[60%] truncate font-medium">{file.name}</span>
                {(file.isGone || file.isNew) && <span className="diff-new">{file.isGone ? words.gone : words.fresh}</span>}
                <span className="min-w-0 truncate text-[12.5px] fg-muted">{within(`${file.folder}/`, folder).replace(/\/$/, "")}</span>
                <Count {...file} />
              </button>
              {shown && file.places.map((place, i) => <PlaceView key={i} path={file.path} place={place} words={words} notes={notes} />)}
            </section>
          );
        })}
      </div>
      {count > 0 && (
        <div className="diff-notes">
          {lost.map((note) => (
            <div key={keyOf(note)} className="diff-lost">
              <p className="m-0 truncate fg-muted" title={note.path}>{words.lost.replace("{file}", () => within(note.path, folder))}</p>
              <NoteBox note={note} words={words} write={notes!.write} />
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 fg-muted">{count === 1 ? words.oneNote : words.manyNotes.replace("{n}", String(count))}</span>
            <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={notes!.take}>{words.take}</button>
          </div>
        </div>
      )}
      {foot}
      <p className="m-0 shrink-0 border-t bd px-4 py-2 text-[12.5px] fg-muted">{known === "whole" ? words.whole : known === "partial" ? words.partial : words.only}</p>
    </aside>
  );
}

type Line = Place["parts"][number]["lineas"][number];
const numberOf = (place: Place, l: Line) => (place.line === null || l.despues === null ? null : place.line + l.despues - 1);
const signOf = (l: Line) => (l.tipo === "anadida" ? "+" : l.tipo === "quitada" ? "−" : " ");
const spot = (path: string, place: Place, l: Line) => ({ path, line: numberOf(place, l), sign: signOf(l), code: l.texto }) as const;

function PlaceView({ path, place, words, notes }: { readonly path: string; readonly place: Place; readonly words: Words; readonly notes: Noting | undefined }) {
  const [writing, setWriting] = useState<string | null>(null);
  if (place.long) return <p className="m-0 px-3 py-2 text-[13px] fg-muted">{place.why ? words.why[place.why] : words.long}</p>;
  return (
    <div className="diff-place nice-scroll">
      <div className="min-w-max">
        {place.parts.map((part, i) => (
          <div key={i} className={i > 0 ? "diff-gap" : undefined}>
            {part.lineas.map((l, k) => {
              const at = spot(path, place, l);
              const key = `${i}:${k}`;
              const its = notes?.all.find((n) => keyOf(n) === keyOf(at));
              return (
                <div key={k}>
                  <div className="diff-line" data-line={l.tipo === "anadida" ? "added" : l.tipo === "quitada" ? "removed" : undefined}>
                    <span className="diff-no" aria-hidden>{at.line ?? ""}</span>
                    {notes && <button type="button" className="diff-say" aria-label={words.say.replace("{line}", () => l.texto.trim())} title={words.sayIt} onClick={() => setWriting(key)}><Plus size={13} /></button>}
                    <span className="diff-sign">{at.sign}</span>
                    <span>{l.texto || " "}</span>
                  </div>
                  {notes && (its || writing === key) && <NoteBox note={its ?? { ...at, says: "" }} words={words} write={notes.write} fresh={writing === key} onDone={() => setWriting(null)} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function NoteBox({ note, words, write, fresh = false, onDone }: { readonly note: Note; readonly words: Words; readonly write: (note: Note) => void; readonly fresh?: boolean; readonly onDone?: () => void }) {
  const [says, setSays] = useState(note.says);
  const left = useRef(false);
  const done = (text: string) => {
    // Leaving with the key also takes the focus away.
    if (left.current) return;
    left.current = true;
    if (text.trim() !== note.says) write({ ...note, says: text });
    setSays(text.trim());
    onDone?.();
    setTimeout(() => { left.current = false; });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey))) return;
    e.preventDefault();
    e.stopPropagation();
    done(e.key === "Enter" ? says : note.says);
    e.currentTarget.blur();
  };
  return (
    <div className="diff-note">
      <textarea autoFocus={fresh} rows={1} value={says} placeholder={words.placeholder} aria-label={words.sayIt} onChange={(e) => setSays(e.target.value)} onKeyDown={onKey} onBlur={() => done(says)} />
      {note.says !== "" && <button type="button" aria-label={words.drop} title={words.drop} onMouseDown={(e) => e.preventDefault()} onClick={() => write({ ...note, says: "" })}><X size={14} /></button>}
    </div>
  );
}
