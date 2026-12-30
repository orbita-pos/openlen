import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { ChatHostProvider, type ChatHost, type HostFrame } from "@/components/workspace-v2/chat/chat-host";
import { ChatPanelView } from "@/components/workspace-v2/chat/chat-panel-view";
import type { AssistantView } from "@/lib/assistants/view";
import type { StoredChatTurn } from "@/lib/projects/types";
import type { LatestTurn } from "@/lib/workspace-v2/app-birth";
import { BackToChats, EngineContext } from "./engine";
import { logoOf, type LenLink } from "./len";
import type { LenWords } from "./len-projects";
import { UnderLen, useLenAccount } from "./len-start";
import { PARTS } from "./len-view";
import { Scene } from "./scene";
import type { useTheme } from "./themes";
import { useTurnNews, type TurnNews } from "./turn-news";

/** `GET /api/assistants/[id]/chat`. Without `chatId` that server answers in the last one by itself. */
interface HerChat { readonly chatHistory: StoredChatTurn[]; readonly chatId?: string | null; readonly startsWith?: string }

const nothing = () => {};

/** For her side, which the chat panel draws: her own place on the web, where the rest of what is hers is. */
const HerWeb = createContext<{ readonly says: string; open(): void } | null>(null);
export function OnTheWeb() {
  const web = useContext(HerWeb);
  return web && <div className="shrink-0 px-2 pb-1"><button type="button" className="side-row" data-her-web="" onClick={web.open}><ExternalLink size={17} /><span>{web.says}</span></button></div>;
}

/** The chat with an assistant of the person's: the web's panel, as in her place there. */
export function HerView({ her, len, shown, words, locale, theme, frame, onTurn, onWorking }: {
  readonly her: AssistantView;
  readonly len: LenLink;
  readonly shown: boolean;
  readonly words: LenWords;
  readonly locale: string;
  readonly theme: ReturnType<typeof useTheme>;
  readonly frame: HostFrame;
  readonly onTurn: (how: TurnNews) => void;
  /** Whether she is answering in the chat that is open. */
  readonly onWorking: (id: string, on: boolean) => void;
}) {
  const engines = useContext(EngineContext);
  const toHer = engines?.toHer;
  const [chat, setChat] = useState<HerChat | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const load = useCallback(async (still: () => boolean) => {
    setFailed(false);
    try {
      const answer = await fetch(`/api/assistants/${encodeURIComponent(her.id)}/chat`, { cache: "no-store" });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const its = (await answer.json()) as HerChat;
      if (!still()) return;
      // The first message her file brings waits in the box: here nothing is sent without the person's press.
      setDraft(its.startsWith ?? null);
      setChat(its);
    } catch {
      if (still()) setFailed(true);
    }
  }, [her.id]);
  const here = useRef(true);
  useEffect(() => {
    let mine = true;
    here.current = true;
    void load(() => mine);
    return () => { mine = false; here.current = false; };
  }, [load]);
  const { account, look } = useLenAccount();
  const follow = useTurnNews(useCallback((how: TurnNews) => { if (how !== "began") look(); onTurn(how); }, [look, onTurn]));
  const latest = useCallback((turn: LatestTurn | null) => { follow(turn); onWorking(her.id, turn?.status === "streaming"); }, [follow, onWorking, her.id]);
  useEffect(() => () => onWorking(her.id, false), [onWorking, her.id]);
  const host = useMemo<ChatHost>(() => ({ kind: "web", person: null, parts: PARTS, sideQuestions: false, logoOf, openOutside: (url) => void len.outside(url).catch(() => {}), ...(toHer ? { openAssistant: toHer } : {}), ...(shown && len.onDrops ? { onDrops: len.onDrops } : {}), ...frame }), [frame, len, shown, toHer]);
  const web = useMemo(() => ({ says: words.browser, open: () => void len.open(`/${locale}/assistant/${encodeURIComponent(her.slug)}`).catch(() => {}) }), [words, len, locale, her.slug]);
  if (!chat) return <HerWait failed={failed} words={words} onRetry={() => void load(() => here.current)} />;
  return (
    <HerWeb.Provider value={web}>
      <ChatHostProvider value={host}>
        <div className="relative isolate min-h-0 min-w-0 flex-1" data-stage="her" data-her={her.id}>
          {theme && <Scene key={theme.id} theme={theme} />}
          <ChatPanelView
            flatProjectId={her.projectId}
            flatProjectHtml=""
            flatProjectChat={chat.chatHistory}
            chatId={chat.chatId ?? null}
            onFlatHtmlUpdate={nothing}
            onLatestTurnChange={latest}
            assistant={her}
            figurePaused={!shown}
            centered
            pendingDraft={draft}
            onPendingDraftConsumed={() => setDraft(null)}
            {...(account ? { underBox: <UnderLen account={account} kind={null} onKind={nothing} busy={false} credits words={words} onPlans={() => void len.open(`/${locale}/pricing`).catch(() => {})} /> } : {})}
          />
        </div>
      </ChatHostProvider>
    </HerWeb.Provider>
  );
}

/** Before her chat is here there is no side to go back from. */
export function HerWait({ failed, words, onRetry }: { readonly failed: boolean; readonly words: LenWords; readonly onRetry: () => void }) {
  return (
    <div className="nc m-auto flex flex-col items-center gap-3 px-6 text-center text-[14px] fg-muted" data-her-wait="">
      <p className="m-0" role={failed ? "alert" : "status"}>{failed ? words.unreachable : words.loading}</p>
      {failed && <button type="button" className="nc-btn nc-btn-sm" onClick={onRetry}>{words.retry}</button>}
      <BackToChats className="back-to-chats" />
    </div>
  );
}
