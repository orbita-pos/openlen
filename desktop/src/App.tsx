import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { NextIntlClientProvider } from "next-intl";
import { ChatHostProvider, type ChatHost, type LocalBarProps, type LocalPlusProps } from "@/components/workspace-v2/chat/chat-host";
import { ChatPanelView } from "@/components/workspace-v2/chat/chat-panel-view";
import { ToastProvider } from "@/components/workspace-v2/toast";
import type { LocalAgent } from "./claude";
import type { Draft, LinkState } from "./openlen";
import { ConnectOpenLen, ProjectPreview } from "./project-preview";
import { useChanges } from "./changes";
import { ChangesPanel } from "./changes-panel";
import { BelowBox } from "./below-box";
import { PlusMenu } from "./plus-menu";
import { Scene } from "./scene";
import type { ChatSessionsListProps } from "@/components/workspace-v2/chat/chat-sessions-list";
import type { DesktopText } from "./text";
import { Sidebar } from "./sidebar";
import { ChatOnBar, TitleBar, type NativeWindow } from "./title-bar";
import { TerminalPanel } from "./terminal-panel";
import { useTerminals } from "./terminals";
import { useTheme } from "./themes";
import { Trouble } from "./trouble";
import { ClaudeFace } from "./claude-face";
import { EngineContext, type Engine } from "./engine";
import type { LenLink, SignedIn } from "./len";
import { LenView, type PageOnBar } from "./len-view";

const noPage = () => {};
const ENGINE = "len:engine";
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

/** The web's chat panel, in a window of its own, with a local agent behind it. */
export function DesktopApp({ agent, text, native, len }: { agent: LocalAgent; text: DesktopText; native?: NativeWindow; len?: LenLink }) {
  const { own, locale, messages, lenMessages } = text;
  const { runtime } = agent;
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => agent.onTrouble?.(setTrouble), [agent]);
  const [apart, setApart] = useState(false);
  useEffect(() => agent.onApart?.(setApart), [agent]);
  const { openlen } = agent;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [link, setLink] = useState<LinkState>("none");
  const [say, setSay] = useState<string | null>(null);
  useEffect(() => openlen?.onProject(setDraft), [openlen]);
  useEffect(() => openlen?.onLink(setLink), [openlen]);
  const [engine, setEngine] = useState<Engine>(() => (len && localStorage.getItem(ENGINE) === "len" ? "len" : "claude"));
  const withLen = engine === "len";
  const engines = useMemo(
    () => len ? { now: engine, words: own.len, choose: (to: Engine) => { localStorage.setItem(ENGINE, to); setEngine(to); } } : null,
    [len, engine, own],
  );
  // Once visited it stays, out of sight: like Claude's, its turn is followed from the view.
  const [visited, setVisited] = useState(withLen);
  if (withLen && !visited) setVisited(true);
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  useEffect(() => (visited ? len?.onState(setSignedIn) : undefined), [len, visited]);
  const [page, setPage] = useState<PageOnBar>(null);
  const [pageShown, setPageShown] = useState(true);
  const theme = useTheme();
  const files = useChanges(agent.changes);
  const { terminals } = agent;
  const terminal = useTerminals(terminals);
  useEffect(() => {
    if (!terminals || withLen) return;
    // The key under Escape, whatever the keyboard has on it.
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Backquote" || !e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      e.preventDefault();
      terminals.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [terminals, withLen]);
  // One at a time beside the chat.
  const [side, setSide] = useState<"project" | "changes" | null>("project");
  const turn = (to: "project" | "changes") => {
    // The terminal is over whichever it was.
    if (terminal) terminals?.toggle();
    setSide((s) => (s === to && !terminal ? null : to));
  };
  // The chat's part of the title bar is drawn by the open conversation, wherever in the tree it is.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [Bar, LenBar] = useMemo(() => {
    const barIn = (el: HTMLElement | null) =>
      function Bar(chat: LocalBarProps) {
        return el && createPortal(<ChatOnBar {...chat} words={own.window} />, el);
      };
    return withLen ? [barIn(null), barIn(slot)] : [barIn(slot), barIn(null)];
  }, [slot, own, withLen]);
  const Chats = useMemo(() => {
    return function Chats(chats: ChatSessionsListProps) {
      return <Sidebar {...chats} words={own.window} />;
    };
  }, [own]);
  const lenFrame = useMemo(() => ({ Bar: LenBar, Sidebar: Chats }), [LenBar, Chats]);
  const box = useMemo(() => {
    const { models, folders } = agent;
    // What is dropped on the window is for whoever is in it.
    const files = withLen ? undefined : agent.files;
    if (!models || !folders) return {};
    return {
      ...(files ? { files } : {}),
      Plus: (menu: LocalPlusProps) => <PlusMenu {...menu} models={models} folders={folders} words={own.plus} modes={own.modes} />,
      Below: ({ chat }: { readonly chat: string | null }) => <BelowBox chat={chat} models={models} folders={folders} own={own} />,
    };
  }, [agent, own, withLen]);
  const [asked, setAsked] = useState(0);
  // A new object each time: the chats are asked for again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(() => agent.history && { ...agent.history }, [agent, asked]);
  const host = useMemo<ChatHost>(
    () => ({
      kind: "local",
      runtime,
      Bar,
      Sidebar: Chats,
      ...box,
      ...(history ? { history } : {}),
      ...(trouble && agent.signIn && agent.cancelSignIn
        ? { notice: <Trouble key={trouble} code={trouble} own={own} onSignIn={agent.signIn} onCancel={agent.cancelSignIn} onAccept={agent.acceptBilling} onSolved={() => setAsked((n) => n + 1)} /> }
        : openlen && link !== "none"
          ? { notice: <ConnectOpenLen state={link} words={own.openlen} onConnect={openlen.connect} onSkip={openlen.skip} /> }
          : {}),
      agent: {
        name: own.agent,
        asks: own.asks,
        face: <ClaudeFace size={44} />,
      },
    }),
    [runtime, own, agent, history, trouble, openlen, link, Bar, Chats, box],
  );
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      <EngineContext.Provider value={engines}>
      <div className="workspace-v2 flex h-screen flex-col overflow-hidden bg-app fg" {...(theme ? { "data-scene": theme.window, style: theme.style } : {})}>
        <TitleBar
          slot={setSlot}
          words={own.window}
          locale={locale}
          native={native}
          folder={!withLen}
          chat={() => agent.folders?.shown() ?? null}
          project={withLen
            ? page && signedIn === "in" ? { shown: pageShown, onToggle: () => setPageShown((s) => !s) } : null
            : draft ? { shown: !terminal && side === "project", onToggle: () => turn("project") } : null}
          terminal={terminals && !withLen ? { shown: terminal !== null, name: own.terminal.title, onToggle: terminals.toggle } : null}
          changes={agent.changes && !withLen ? { count: files.length, shown: !terminal && side === "changes", onToggle: () => turn("changes") } : null}
        />
        <ToastProvider dismissLabel={(messages.common as { close: string }).close}>
          <ChatHostProvider value={host}>
            <div data-view="" hidden={withLen} className={withLen ? "hidden" : "flex min-h-0 flex-1 flex-col min-[900px]:flex-row"}>
              {!terminal && draft && side === "project" && <ProjectPreview draft={draft} words={own.openlen} onLook={setSay} />}
              {!terminal && side === "changes" && <ChangesPanel files={files} words={own.changes} onClose={() => setSide(null)} />}
              <div className="relative isolate min-h-0 min-w-0 flex-1" data-stage="claude">
                {theme && <Scene key={theme.id} theme={theme} />}
                <ChatPanelView
                  flatProjectId="local"
                  onFlatHtmlUpdate={noPage}
                  centered
                  noPage
                  pendingDraft={say}
                  onPendingDraftConsumed={() => setSay(null)}
                  placeholder={own.placeholder}
                  disclaimer={apart ? own.disclaimerApart : own.disclaimer}
                  emptyState={{
                    title: own.title,
                    subtitle: own.subtitle,
                    suggestions: openlen ? [{ key: "projects", label: own.openlen.suggestion, text: own.openlen.suggestionText }] : [],
                  }}
                />
              </div>
              {terminals && terminal && <TerminalPanel terminals={terminals} view={terminal} look={theme?.id} words={own.terminal} />}
            </div>
          </ChatHostProvider>
          {len && visited && signedIn && (
            <NextIntlClientProvider locale={locale} messages={lenMessages} timeZone={timeZone}>
              <div data-view="" hidden={!withLen} className={withLen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                <LenView len={len} state={signedIn} words={own.len} locale={locale} theme={theme} frame={lenFrame} pageShown={pageShown} onPage={setPage} />
              </div>
            </NextIntlClientProvider>
          )}
        </ToastProvider>
      </div>
      </EngineContext.Provider>
    </NextIntlClientProvider>
  );
}
