import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Info } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { useOffer, usePick, type Models, type Offer } from "./models";

export interface ModelWords {
  readonly model: string;
  readonly effort: string;
  readonly more: string;
  readonly credits: string;
  /** Said once over the ones kept apart, when they may learn from what is written. */
  readonly mayLearn: string;
  readonly levels: Readonly<Record<string, string>>;
}
type Model = Offer["models"][number];

/** Which model answers in this conversation, and how hard it thinks: the menu of Claude's own app. */
export function ModelMenu({ models, chat, words }: { readonly models: Models; readonly chat: string | null; readonly words: ModelWords }) {
  const offer = useOffer(models);
  const pick = usePick(models, chat);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"effort" | "more" | null>(null);
  const close = () => { setOpen(false); setSide(null); };
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: close });
  if (!offer) return null;
  const id = pick.model ?? offer.model;
  const model = offer.models.find((m) => m.id === id);
  // Not chosen, it is only known for the model Claude Code starts with.
  const effort = pick.effort ?? (id === offer.model ? offer.effort : null);
  const level = (e: string) => (Object.hasOwn(words.levels, e) ? words.levels[e]! : e);
  const name = model?.name ?? id ?? words.model;
  const said = effort && model?.efforts.includes(effort) ? level(effort) : null;
  const now = offer.models.filter((m) => !m.more);
  const more = offer.models.filter((m) => m.more);
  const done = () => { close(); refDisparador.current?.focus(); };
  const choose = (next: Model) => {
    const { effort: chosen } = pick;
    models.pick(chat, { model: next.id, ...(chosen && next.efforts.includes(chosen) ? { effort: chosen } : {}) });
    done();
  };
  const onKeys = (e: KeyboardEvent<HTMLElement>) => {
    const nth = /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey ? now[Number(e.key) - 1] : undefined;
    if (open && nth) {
      e.preventDefault();
      choose(nth);
    } else if (open && side && e.key === "ArrowLeft") {
      e.preventDefault();
      refContenedor.current?.querySelector<HTMLElement>(`[data-side="${side}"]`)?.focus();
      setSide(null);
    } else alPulsarTecla(e);
  };
  const row = (m: Model, key?: number) => (
    <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === id} className="model-row" onPointerEnter={() => key !== undefined && setSide(null)} onClick={() => choose(m)}>
      <span className="truncate">{m.name}</span>
      {m.credits && <span className="model-credits"><Info size={12} />{words.credits}</span>}
      <span className="model-end">{m.id === id ? <Check size={18} className="model-check" /> : key}</span>
    </button>
  );
  const aside = (which: "effort" | "more", label: string, value: string | null, rows: ReactNode) => (
    <div className="model-section">
      <button
        type="button"
        role="menuitem"
        data-side={which}
        aria-haspopup="menu"
        aria-expanded={side === which}
        className="model-row"
        onPointerEnter={(e) => e.pointerType === "mouse" && setSide(which)}
        onClick={() => setSide(which)}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); setSide(which); } }}
      >
        <span className="truncate">{label}</span>
        <span className="model-end">{value}<ChevronRight size={16} /></span>
      </button>
      {side === which && <div role="menu" aria-label={label} className="nc-pop model-pop model-side nice-scroll" ref={focusIn}>{rows}</div>}
    </div>
  );
  return (
    <div ref={refContenedor} className="relative" onKeyDown={onKeys}>
      <button
        ref={refDisparador}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${words.model}: ${said ? `${name}, ${said}` : name}`}
        className="below-btn model-btn"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="truncate">{name}</span>
        {said && <span className="model-effort">{said}</span>}
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {open && (
        <div role="menu" aria-label={words.model} className="nc-pop model-pop">
          {now.map((m, i) => row(m, i + 1))}
          {model && model.efforts.length > 0 && aside("effort", words.effort, said, model.efforts.map((e) => (
            <button key={e} type="button" role="menuitemradio" aria-checked={e === effort} className="model-row" onClick={() => { models.pick(chat, { model: model.id, effort: e }); done(); }}>
              <span>{level(e)}</span>
              <span className="model-end">{e === effort && <Check size={18} className="model-check" />}</span>
            </button>
          )))}
          {more.length > 0 && aside("more", words.more, model?.more ? model.name : null, [words.mayLearn && <p key="learn" className="model-learn">{words.mayLearn}</p>, ...more.map((m) => row(m))])}
        </div>
      )}
    </div>
  );
}

/** Opened from the keyboard, the arrows go on inside. */
export function focusIn(menu: HTMLElement | null) {
  if (!menu || !menu.parentElement?.contains(document.activeElement)) return;
  (menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.querySelector<HTMLElement>("button"))?.focus();
}
