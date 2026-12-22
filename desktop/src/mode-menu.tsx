import { useState } from "react";
import { Check, ChevronDown, FilePen, Hand, ListChecks, Zap } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { useOffer, usePick, type Models, type Mode } from "./models";
import type { DesktopText } from "./text";

const MODES: readonly { readonly id: Mode; readonly Icon: typeof Hand }[] = [
  { id: "auto", Icon: Zap },
  { id: "default", Icon: Hand },
  { id: "acceptEdits", Icon: FilePen },
  { id: "plan", Icon: ListChecks },
];
export type ModeWords = DesktopText["own"]["modes"];
interface Props { readonly models: Models; readonly chat: string | null; readonly words: ModeWords }

/** The ways of asking the model of this conversation has. */
export function ModeRows({ models, chat, words, onDone }: Props & { readonly onDone: () => void }) {
  const offer = useOffer(models);
  const { model = offer?.model, mode = "default" } = usePick(models, chat);
  const auto = offer?.models.find((m) => m.id === model)?.auto === true;
  return MODES.filter(({ id }) => id !== "auto" || auto).map(({ id, Icon }) => (
    <button key={id} type="button" role="menuitemradio" aria-checked={id === mode} className="mode-row" onClick={() => { models.setMode(chat, id); onDone(); }}>
      <Icon size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block">{words[id].name}</span>
        <span className="block text-[12.5px] fg-muted">{words[id].says}</span>
      </span>
      {id === mode && <Check size={18} className="model-check shrink-0" />}
    </button>
  ));
}

/** In sight only while Claude doesn't ask for everything. */
export function ModeButton({ models, chat, words }: Props) {
  const { mode = "default" } = usePick(models, chat);
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  if (mode === "default") return null;
  const { Icon } = MODES.find((m) => m.id === mode)!;
  return (
    <div ref={refContenedor} className="relative" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`${words.title}: ${words[mode].name}`} className="below-btn" data-mode={mode} onClick={() => setOpen((o) => !o)}>
        <Icon size={14} className="shrink-0" />
        <span className="truncate">{words[mode].name}</span>
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {open && (
        <div role="menu" aria-label={words.title} className="nc-pop model-pop below-left">
          <ModeRows models={models} chat={chat} words={words} onDone={() => { setOpen(false); refDisparador.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}
