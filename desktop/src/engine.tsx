import { createContext, useContext, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { LenFace } from "@/components/workspace-v2/chat/len-face";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { AddFirst } from "./accounts-menu";
import { ClaudeFace } from "./claude-face";
import { ChatGPTFace, GeminiFace, OpenCodeFace } from "./other-faces";

/** Who answers in this window: Claude, ChatGPT, Gemini or OpenCode, on this computer, or Len, on OpenLen. */
export type Engine = "claude" | "chatgpt" | "gemini" | "opencode" | "len";

export interface Engines {
  readonly now: Engine;
  readonly all: readonly Engine[];
  choose(engine: Engine): void;
  readonly words: { readonly choose: string; readonly back: string; readonly about: Readonly<Record<Engine, string>> };
}

/** Null where there is only one. */
export const EngineContext = createContext<Engines | null>(null);

const NAMES: Readonly<Record<Engine, string>> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", opencode: "OpenCode", len: "Len" };

const FACES = { claude: ClaudeFace, chatgpt: ChatGPTFace, gemini: GeminiFace, opencode: OpenCodeFace, len: LenFace };

/** At the top of the side: who the person is talking to, and the others. */
export function EnginePicker({ onAddAccount }: { readonly onAddAccount?: () => void }) {
  const engines = useContext(EngineContext);
  const [shown, setShown] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: shown, cerrar: () => setShown(false) });
  if (!engines) return <span className="flex items-center gap-2.5 px-2 text-[16px] font-semibold tracking-[-0.01em] fg"><LenFace size={24} />Len</span>;
  const { now, all, words } = engines;
  const Now = FACES[now];
  return (
    <div ref={refContenedor} className="relative min-w-0 flex-1" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="engine-now" aria-haspopup="menu" aria-expanded={shown} aria-label={`${words.choose}: ${NAMES[now]}`} onClick={() => setShown((s) => !s)}>
        <Now size={24} />
        <span className="min-w-0 flex-1 truncate">{NAMES[now]}</span>
        <ChevronsUpDown size={15} className="shrink-0 fg-muted" />
      </button>
      {shown && (
        <div role="menu" aria-label={words.choose} className="nc-pop absolute inset-x-0 top-[calc(100%+4px)] z-50">
          {all.map((engine) => { const Face = FACES[engine]; return (
            <button key={engine} type="button" role="menuitemradio" aria-checked={now === engine} data-engine={engine} className="nc-pop-row engine-row" onClick={() => { setShown(false); engines.choose(engine); }}>
              <Face size={30} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium fg">{NAMES[engine]}</span>
                <span className="block text-[12.5px] fg-muted">{words.about[engine]}</span>
              </span>
              {now === engine && <Check size={15} className="shrink-0" />}
            </button>
          ); })}
          {onAddAccount && <AddFirst onAdd={() => { setShown(false); onAddAccount(); }} />}
        </div>
      )}
    </div>
  );
}

/** Where there is no side to choose from. */
export function BackToClaude() {
  const engines = useContext(EngineContext);
  return engines && <button type="button" className="text-[13.5px] fg-muted underline-offset-4 hover:underline" onClick={() => engines.choose("claude")}>{engines.words.back}</button>;
}
