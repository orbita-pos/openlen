import { useEffect, useMemo, useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import { Bot } from "lucide-react";
import { ChatHostProvider, type ChatHost } from "@/components/workspace-v2/chat/chat-host";
import { ChatPanelView } from "@/components/workspace-v2/chat/chat-panel-view";
import { ToastProvider } from "@/components/workspace-v2/toast";
import type { LocalAgent } from "./claude";
import type { Draft, LinkState } from "./openlen";
import { ConnectOpenLen, ProjectPreview } from "./project-preview";
import type { DesktopText } from "./text";
import { Trouble } from "./trouble";

const noPage = () => {};

/** The web's chat panel, in a window of its own, with a local agent behind it. */
export function DesktopApp({ agent, text }: { agent: LocalAgent; text: DesktopText }) {
  const { own, locale, messages } = text;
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
  const [asked, setAsked] = useState(0);
  // A new object each time: the chats are asked for again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(() => agent.history && { ...agent.history }, [agent, asked]);
  const host = useMemo<ChatHost>(
    () => ({
      kind: "local",
      runtime,
      ...(history ? { history } : {}),
      ...(trouble && agent.signIn && agent.cancelSignIn
        ? { notice: <Trouble key={trouble} code={trouble} own={own} onSignIn={agent.signIn} onCancel={agent.cancelSignIn} onAccept={agent.acceptBilling} onSolved={() => setAsked((n) => n + 1)} /> }
        : openlen && link !== "none"
          ? { notice: <ConnectOpenLen state={link} words={own.openlen} onConnect={openlen.connect} onSkip={openlen.skip} /> }
          : {}),
      agent: {
        name: own.agent,
        asks: own.asks,
        face: (
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-hover fg-muted">
            <Bot size={18} />
          </span>
        ),
      },
    }),
    [runtime, own, agent, history, trouble, openlen, link],
  );
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      <div className="workspace-v2 h-screen overflow-hidden bg-app fg">
        <ToastProvider dismissLabel={(messages.common as { close: string }).close}>
          <ChatHostProvider value={host}>
            <div className="flex h-screen flex-col min-[900px]:flex-row">
              {draft && <ProjectPreview draft={draft} words={own.openlen} onLook={setSay} />}
              <div className="min-h-0 min-w-0 flex-1">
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
            </div>
          </ChatHostProvider>
        </ToastProvider>
      </div>
    </NextIntlClientProvider>
  );
}
