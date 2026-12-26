"use client";
// A CHAT LEN PROPOSES, UNDER HIS ANSWER (spec local 2026-12-24-chats-hijos, §5.1): its name, what it will do, whether it
// runs in Len Spark, «Abrir chat» and «Ahora no». Nothing is opened nor spent until it is pressed. Once open, the way to
// it — the same line a chat Len opened at once leaves —, without leaving this chat by itself.
import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight, MessageSquareText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { ChatProposalVerb, ChatProposalView } from "@/lib/agent-chats/children/types";

import { chatProposalsLive, pressChatProposal } from "./use-chat-proposals";

export function ChatProposalCards({ rowId, onOpenChat }: { readonly rowId: string; readonly onOpenChat?: (chatId: string) => void }) {
  const all = useSyncExternalStore(chatProposalsLive.subscribe, chatProposalsLive.snapshot, chatProposalsLive.snapshot);
  const mine = [...all.values()].filter((c) => c.chatRowId === rowId);
  return mine.map((card) => <ChatProposalCard key={card.id} card={card} onOpenChat={onOpenChat} />);
}

function ChatProposalCard({ card, onOpenChat }: { readonly card: ChatProposalView; readonly onOpenChat?: (chatId: string) => void }) {
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  const [pressing, setPressing] = useState(false);
  const [whole, setWhole] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = async (verb: ChatProposalVerb) => {
    setPressing(true);
    setError(null);
    const r = await pressChatProposal(card.id, verb, locale);
    setPressing(false);
    if (!r.ok) setError(r.error);
  };

  if (card.state === "opened") {
    const line = (
      <>
        <MessageSquareText size={14} className="shrink-0" />
        <span className="min-w-0 truncate">{t("chatProposal.opened", { title: card.title })}</span>
      </>
    );
    const look = "mt-2 flex min-w-0 max-w-full items-center gap-2 text-left text-[13.5px] fg-muted";
    return card.openedChatId && onOpenChat ? (
      <button type="button" data-chat-proposal="opened" className={`${look} nc-link hover:fg`} onClick={() => onOpenChat(card.openedChatId!)}>
        {line}
        <ArrowUpRight size={12} className="shrink-0 opacity-70" />
      </button>
    ) : (
      <p data-chat-proposal="opened" className={look}>{line}</p>
    );
  }
  if (card.state !== "proposed") {
    return <p data-chat-proposal={card.state} className="mt-2 text-[13.5px] fg-muted">{t(`chatProposal.${card.state}`, { title: card.title })}</p>;
  }
  return (
    <div className="nc-need mt-2" data-chat-proposal="proposed">
      <p className="nc-need-title">{card.title}</p>
      <p className={`nc-need-sub whitespace-pre-wrap ${whole ? "" : "line-clamp-3"}`}>{card.message}</p>
      {card.message.length > 110 && (
        <button type="button" onClick={() => setWhole((w) => !w)} className="nc-link mt-0.5 text-[13px] fg-muted">
          {whole ? t("chatProposal.less") : t("chatProposal.more")}
        </button>
      )}
      {card.model === "len-spark" && <p className="nc-need-sub" data-chat-proposal-spark="">{t("chatProposal.inSpark")}</p>}
      {error && (
        <p className="nc-state mt-2" role="status">
          {t(error === "too_many_working" ? "chatProposal.tooManyWorking" : error === "too_many_started" ? "chatProposal.tooManyStarted" : "chatProposal.failed")}
        </p>
      )}
      <div className="nc-need-actions">
        <button type="button" disabled={pressing} onClick={() => void press("dismiss")} className="nc-btn">
          {t("chatProposal.notNow")}
        </button>
        <button type="button" disabled={pressing} onClick={() => void press("open")} className="nc-btn nc-btn-primary">
          {t("chatProposal.open")}
        </button>
      </div>
    </div>
  );
}
