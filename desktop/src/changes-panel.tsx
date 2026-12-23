import { useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import type { ChangedFile, Place } from "./changes";
import { ReviewButton } from "./review";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["changes"];

function Count({ added, removed }: { readonly added: number; readonly removed: number }) {
  return (
    <span className="diff-count">
      {added > 0 && <span className="diff-plus">+{added}</span>}
      {removed > 0 && <span className="diff-minus">−{removed}</span>}
    </span>
  );
}

/** The files Claude has changed in this conversation, and how each one was and is. */
export function ChangesPanel({ files, words, onClose }: { readonly files: readonly ChangedFile[]; readonly words: Words; readonly onClose: () => void }) {
  // With one file there is nothing to choose.
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  return (
    <aside className="nc side-panel flex shrink-0 flex-col bd bg-side" aria-label={words.title}>
      <header className="flex shrink-0 items-center gap-2 px-4 py-2.5">
        <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] font-medium fg">{words.title}</h2>
        <button type="button" className="bar-btn" aria-label={words.close} title={words.close} onClick={onClose}><X size={16} /></button>
      </header>
      <ReviewButton />
      <div className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {files.length === 0 && <p className="m-0 px-2 text-[13.5px] fg-muted">{words.none}</p>}
        {files.map((file) => {
          const shown = open[file.path] ?? files.length === 1;
          return (
            <section key={file.path} className="mb-1">
              <button type="button" className="diff-file" aria-expanded={shown} title={file.path} onClick={() => setOpen({ ...open, [file.path]: !shown })}>
                {shown ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                <span className="shrink-0 max-w-[60%] truncate font-medium">{file.name}</span>
                {file.isNew && <span className="diff-new">{words.fresh}</span>}
                <span className="min-w-0 truncate text-[12.5px] fg-muted">{file.folder}</span>
                <Count {...file} />
              </button>
              {shown && file.places.map((place, i) => <PlaceView key={i} place={place} words={words} />)}
            </section>
          );
        })}
      </div>
      <p className="m-0 shrink-0 border-t bd px-4 py-2 text-[12.5px] fg-muted">{words.only}</p>
    </aside>
  );
}

function PlaceView({ place, words }: { readonly place: Place; readonly words: Words }) {
  if (place.long) return <p className="m-0 px-3 py-2 text-[13px] fg-muted">{words.long}</p>;
  return (
    <div className="diff-place nice-scroll">
      <div className="min-w-max">
        {place.parts.map((part, i) => (
          <div key={i} className={i > 0 ? "diff-gap" : undefined}>
            {part.lineas.map((l, k) => (
              <div key={k} className="diff-line" data-line={l.tipo === "anadida" ? "added" : l.tipo === "quitada" ? "removed" : undefined}>
                <span className="diff-no" aria-hidden>{place.line === null || l.despues === null ? "" : place.line + l.despues - 1}</span>
                <span className="diff-sign">{l.tipo === "anadida" ? "+" : l.tipo === "quitada" ? "−" : " "}</span>
                <span>{l.texto || " "}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
