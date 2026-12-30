import { useEffect, useRef, useState } from "react";
import { Check, ChevronUp, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { AssistantFigure } from "@/components/workspace-v2/assistant/figure";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import type { AssistantView } from "@/lib/assistants/view";
import type { DesktopText } from "./text";

/** With more than these, the menu lets look for one. */
const MANY = 8;
const plain = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** The person's own assistants, under the chats: one row however many they have. */
export function AssistantsRow({ hers, her, working, words, onPick }: {
  readonly hers: readonly AssistantView[];
  /** The one on screen. */
  readonly her: string | null;
  /** Those that are answering. */
  readonly working: readonly string[];
  readonly words: Pick<DesktopText["own"]["len"], "assistants" | "findAssistant" | "noAssistant">;
  onPick(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const input = useRef<HTMLInputElement>(null);
  // After the hook's own, which takes the focus to a name.
  useEffect(() => { if (open) input.current?.focus(); else setSearch(""); }, [open]);
  const now = hers.find((a) => a.id === her);
  const only = hers.length === 1 ? hers[0]! : null;
  if (hers.length === 0) return null;
  if (only) {
    return (
      <button type="button" className="side-row" data-to-her={only.id} {...(now ? { "aria-current": true } : {})} title={only.name} onClick={() => onPick(only.id)}>
        <AssistantFigure look={only.look} size={20} /><span>{only.name}</span>
        {working.includes(only.id) && <Working />}
      </button>
    );
  }
  const wanted = plain(search.trim());
  const found = wanted ? hers.filter((a) => plain(a.name).includes(wanted)) : hers;
  const pick = (id: string) => { setOpen(false); refDisparador.current?.focus(); if (id !== her) onPick(id); };
  return (
    <div ref={refContenedor} className="hers-at" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="side-row" data-hers="" aria-haspopup="menu" aria-expanded={open} {...(now ? { "aria-current": true, "aria-label": `${words.assistants}: ${now.name}`, title: now.name } : {})} onClick={() => setOpen((o) => !o)}>
        {now ? <AssistantFigure look={now.look} size={20} /> : <span className="hers-faces">{hers.slice(0, 3).map((a) => <AssistantFigure key={a.id} look={a.look} size={20} />)}</span>}
        <span>{now?.name ?? words.assistants}</span>
        <span className="hers-end">
          {working.length > 0 && <Working />}
          <small>{hers.length}</small>
          <ChevronUp size={15} />
        </span>
      </button>
      {open && (
        <div className="nc-pop hers-pop">
          {hers.length > MANY && (
            <label className="hers-find">
              <Search size={15} />
              <input
                ref={input}
                type="text"
                value={search}
                placeholder={words.findAssistant}
                aria-label={words.findAssistant}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  // In what is written, not in the menu.
                  if (e.key === "Home" || e.key === "End") e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && found[0]) { e.preventDefault(); pick(found[0].id); }
                }}
              />
            </label>
          )}
          <div role="menu" aria-label={words.assistants} className="hers-list nice-scroll">
            {found.map((a) => (
              <button key={a.id} type="button" role="menuitemradio" aria-checked={a.id === her} data-to-her={a.id} className="nc-pop-row" title={a.name} onClick={() => pick(a.id)}>
                <AssistantFigure look={a.look} size={24} />
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                {working.includes(a.id) && <Working />}
                {a.id === her && <Check size={15} className="shrink-0" />}
              </button>
            ))}
          </div>
          {found.length === 0 && <p className="hers-none" role="status">{words.noAssistant}</p>}
        </div>
      )}
    </div>
  );
}

/** The mark a chat has while it is being answered. */
function Working() {
  const t = useTranslations("panelsChat");
  return <i data-her-working="" role="img" aria-label={t("chats.working")} title={t("chats.working")} />;
}
