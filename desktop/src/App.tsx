import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { NextIntlClientProvider } from "next-intl";
import type { LocalBarProps } from "@/components/workspace-v2/chat/chat-host";
import type { ChatSessionsListProps } from "@/components/workspace-v2/chat/chat-sessions-list";
import { ToastProvider } from "@/components/workspace-v2/toast";
import type { LocalAgent } from "./claude";
import { EngineContext, type Engine } from "./engine";
import type { LenLink, SignedIn } from "./len";
import { LenView, type PageOnBar } from "./len-view";
import { LocalView } from "./local-view";
import { Sidebar } from "./sidebar";
import type { TeamLink } from "./team";
import { TeamButton, type TeamProject } from "./team-panel";
import { aboutChatGPT, aboutGemini, aboutOpenCode, type DesktopText } from "./text";
import { BarTools, ChatOnBar, TitleBar, type NativeWindow } from "./title-bar";
import { useTheme } from "./themes";

const ENGINE = "len:engine";
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

/** One window and everybody the person can talk to in it. */
export function DesktopApp({ agent, chatgpt, gemini, opencode, text, native, len, team }: { agent: LocalAgent; chatgpt?: LocalAgent; gemini?: LocalAgent; opencode?: LocalAgent; text: DesktopText; native?: NativeWindow; len?: LenLink; team?: TeamLink }) {
  const { own, locale, messages, lenMessages } = text;
  const all = useMemo<readonly Engine[]>(() => ["claude", ...(chatgpt ? ["chatgpt" as const] : []), ...(gemini ? ["gemini" as const] : []), ...(opencode ? ["opencode" as const] : []), ...(len ? ["len" as const] : [])], [chatgpt, gemini, opencode, len]);
  const [engine, setEngine] = useState<Engine>(() => all.find((e) => e === localStorage.getItem(ENGINE)) ?? "claude");
  const engines = useMemo(
    () => all.length > 1 ? { now: engine, all, words: own.len, choose: (to: Engine) => { localStorage.setItem(ENGINE, to); setEngine(to); } } : null,
    [all, engine, own],
  );
  // Once visited each stays, out of sight: its turn is followed from its view.
  const [visited, setVisited] = useState<readonly Engine[]>(["claude", engine]);
  if (!visited.includes(engine)) setVisited([...visited, engine]);
  const withLen = engine === "len";
  const lenVisited = visited.includes("len");
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  useEffect(() => (lenVisited ? len?.onState(setSignedIn) : undefined), [len, lenVisited]);
  const [page, setPage] = useState<PageOnBar>(null);
  const [teamOf, setTeamOf] = useState<TeamProject | null>(null);
  const [pageShown, setPageShown] = useState(true);
  const theme = useTheme();
  // The chat's part of the title bar is drawn by the open conversation, wherever in the tree it is.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [frame, hidden] = useMemo(() => {
    const barIn = (el: HTMLElement | null) =>
      function Bar(chat: LocalBarProps) {
        return el && createPortal(<ChatOnBar {...chat} words={own.window} />, el);
      };
    const Chats = (chats: ChatSessionsListProps) => <Sidebar {...chats} words={own.window} />;
    return [{ Bar: barIn(slot), Sidebar: Chats }, { Bar: barIn(null), Sidebar: Chats }];
  }, [slot, own]);
  const frameOf = (of: Engine) => (engine === of ? frame : hidden);
  const others = useMemo(() => [
    { engine: "chatgpt" as const, agent: chatgpt, text: aboutChatGPT(text) },
    { engine: "gemini" as const, agent: gemini, text: aboutGemini(text) },
    { engine: "opencode" as const, agent: opencode, text: aboutOpenCode(text) },
  ], [chatgpt, gemini, opencode, text]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      <EngineContext.Provider value={engines}>
        <div className="workspace-v2 flex h-screen flex-col overflow-hidden bg-app fg" {...(theme ? { "data-scene": theme.window, style: theme.style } : {})}>
          <TitleBar slot={setSlot} tools={setTools} words={own.window} locale={locale} native={native} />
          {withLen && tools && createPortal(<BarTools words={own.window} team={team && teamOf && gemini?.usage && <TeamButton key={teamOf.id} team={team} project={teamOf} usage={gemini.usualUsage ?? gemini.usage} words={own.team} />} project={page && signedIn === "in" ? { shown: pageShown, onToggle: () => setPageShown((s) => !s) } : null} />, tools)}
          <ToastProvider dismissLabel={(messages.common as { close: string }).close}>
            <LocalView agent={agent} text={text} shown={engine === "claude"} theme={theme} frame={frameOf("claude")} tools={tools} />
            {others.map((o) => o.agent && visited.includes(o.engine) && <LocalView key={o.engine} agent={o.agent} text={o.text} shown={engine === o.engine} theme={theme} frame={frameOf(o.engine)} tools={tools} />)}
            {len && lenVisited && signedIn && (
              <NextIntlClientProvider locale={locale} messages={lenMessages} timeZone={timeZone}>
                <div data-view="" hidden={!withLen} className={withLen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                  <LenView len={len} state={signedIn} words={own.len} locale={locale} theme={theme} frame={frameOf("len")} pageShown={pageShown} onPage={setPage} team={team} teamWords={own.team} onTeam={setTeamOf} />
                </div>
              </NextIntlClientProvider>
            )}
          </ToastProvider>
        </div>
      </EngineContext.Provider>
    </NextIntlClientProvider>
  );
}
