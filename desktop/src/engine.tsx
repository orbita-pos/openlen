import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ScanSearch } from "lucide-react";
import type { LocalBelowProps } from "@/components/workspace-v2/chat/chat-host";
import { LenFace } from "@/components/workspace-v2/chat/len-face";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { AccountNow, AccountsContext, AccountsPanel, AccountsRow, type View } from "./accounts-menu";
import type { Board, LocalEngine } from "./board";
import type { Changes } from "./changes";
import { ClaudeFace } from "./claude-face";
import { ChatGPTFace, GeminiFace, OpenCodeFace } from "./other-faces";
import { ReviewerRows, useReviewers } from "./review";
import type { Review } from "./reviews";
import type { DesktopText } from "./text";

/** Who answers in this window: Claude, ChatGPT, Gemini or OpenCode, on this computer, or Len, on OpenLen. */
export type Engine = LocalEngine | "len";

export interface Engines {
  readonly now: Engine;
  /** Those of this computer. */
  readonly all: readonly LocalEngine[];
  /** Absent where there is no Len. */
  readonly toLen?: () => void;
  /** From Len to the chat there was. */
  toChats(): void;
  /** That one answers instead: this chat if it hasn't begun, with what its box holds, or a new one. */
  give(to: LocalEngine, chat: string | null, look: LocalBelowProps["look"]): void;
  readonly board: Board;
  /** What the chats of who answers have changed. */
  readonly changes: Changes | undefined;
  /** The chat on screen. */
  open(): string | undefined;
  /** Prepares a review of what the chat on screen changed, by that other one. Rejects with a code. */
  review(by: LocalEngine): Promise<void>;
  engineOf(kind: Review["of"]): LocalEngine | undefined;
  /** Opens that chat with this after what its box holds. */
  giveBack(to: LocalEngine, chat: string, says: string): void;
  readonly reviewWords: DesktopText["own"]["review"];
  readonly words: { readonly choose: string; readonly begun: string; readonly another: string; readonly all: string; readonly pages: string; readonly about: Readonly<Record<LocalEngine, string>> };
}
export const EngineContext = createContext<Engines | null>(null);

export const NAMES: Readonly<Record<LocalEngine, string>> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", opencode: "OpenCode" };
export const FACES = { claude: ClaudeFace, chatgpt: ChatGPTFace, gemini: GeminiFace, opencode: OpenCodeFace };

/** Under the box: who answers this chat, the others, and the accounts of who answers. */
export function EnginePicker({ chat, look }: Pick<LocalBelowProps, "chat" | "look">) {
  const engines = useContext(EngineContext);
  const side = useContext(AccountsContext);
  const reviewers = useReviewers();
  const [view, setView] = useState<View | "who" | "review" | null>(null);
  // A stray click doesn't undo a sign-in that is under way in the browser.
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: view !== null, cerrar: () => { if (!side?.accounts.adding()) setView(null); } });
  const menu = useRef<HTMLDivElement>(null);
  // Back from the accounts, what had the focus is gone.
  useEffect(() => {
    if (view === "who" && menu.current && !menu.current.contains(document.activeElement)) menu.current.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }, [view]);
  if (!engines || engines.now === "len") return null;
  const { now, all, words } = engines;
  // Nobody else, and no accounts: nothing to choose.
  if (all.length < 2 && !side) return null;
  const Now = FACES[now];
  const { begun } = look();
  const say = (words: string, engine: LocalEngine) => words.replace("{name}", NAMES[engine]);
  return (
    <div ref={refContenedor} className="who-at min-w-0" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="below-btn engine-now" aria-haspopup="menu" aria-expanded={view !== null} aria-label={`${words.choose}: ${NAMES[now]}`} title={NAMES[now]} onClick={() => setView((v) => (v !== null ? null : side?.accounts.adding() ? "add" : "who"))}>
        <Now size={16} />
        <span className="who-name">{NAMES[now]}</span>
        <AccountNow chat={chat} />
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {view !== null && (
        <div className="nc-pop who-pop">
          {view === "who" ? (
            <div ref={menu} role="menu" aria-label={words.choose}>
              {begun && <h3>{say(words.begun, now)}</h3>}
              {all.map((engine) => { const Face = FACES[engine]; return (
                <button key={engine} type="button" role="menuitemradio" aria-checked={now === engine} data-engine={engine} className="nc-pop-row engine-row" onClick={() => { setView(null); refDisparador.current?.focus(); if (engine !== now) engines.give(engine, chat, look); }}>
                  <Face size={26} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium fg">{begun && engine !== now ? say(words.another, engine) : NAMES[engine]}</span>
                    <span className="block text-[12.5px] fg-muted">{words.about[engine]}</span>
                  </span>
                  {now === engine && <Check size={15} className="shrink-0" />}
                </button>
              ); })}
              {reviewers && (
                <button type="button" role="menuitem" data-to-review="" className="nc-pop-row engine-row" disabled={reviewers.busy} title={reviewers.busy ? reviewers.words.working.replace("{name}", reviewers.name) : undefined} onClick={() => setView("review")}>
                  <ScanSearch size={18} className="mx-1 shrink-0" />
                  <span className="min-w-0 flex-1 font-medium fg">{reviewers.words.ask}</span>
                  <ChevronRight size={15} className="shrink-0" />
                </button>
              )}
              <AccountsRow onGo={setView} />
            </div>
          ) : view === "review" ? (
            <div role="menu" aria-label={engines.reviewWords.ask}>
              <button type="button" role="menuitem" autoFocus className="accounts-back" onClick={() => setView("who")}><ChevronLeft size={16} />{engines.reviewWords.ask}</button>
              {reviewers && !reviewers.busy && <ReviewerRows reviewers={reviewers} onDone={() => { setView(null); refDisparador.current?.focus(); }} />}
            </div>
          ) : <AccountsPanel view={view} onView={setView} onClose={() => setView(null)} />}
        </div>
      )}
    </div>
  );
}

/** From Len's place to the chats of this computer. */
export function BackToChats({ className = "side-row" }: { readonly className?: string }) {
  const engines = useContext(EngineContext);
  return engines && <button type="button" className={className} data-to-chats="" onClick={engines.toChats}><ChevronLeft size={17} /><span>{engines.words.all}</span></button>;
}

/** Under the list, however long it is. */
export function ToLen() {
  const engines = useContext(EngineContext);
  return engines?.toLen && engines.now !== "len" ? <div className="side-len"><button type="button" className="side-row" data-to-len="" onClick={engines.toLen}><LenFace size={20} /><span>{engines.words.pages}</span></button></div> : null;
}
