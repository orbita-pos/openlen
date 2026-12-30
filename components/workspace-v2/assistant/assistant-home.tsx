"use client";

// THE ASSISTANT'S PLACE (spec local 2026-11-06-asistente-propio, §4.6.2): /<locale>/assistant/<name>, a clean page —
// Len's chat panel as the assistant, without the workshop around it. It never writes the project: the canvas update is
// a no-op, and the turn's session is read-only on the server. Phase 2A adds «Conversaciones» (what the page's visitors
// said to her) and «En mi página»; phase 3, «Pedidos» (what visitors asked for and couldn't be done, joined into cards
// only the owner's press turns into Len's work). Each tab after the first mounts the first time it opens. Phase 4: the
// projects she serves, beside her home's «En mi página», where she is taken off one or deleted.
//
// Its frame (11/11, Jesús, on the reference he sent: «la tabla de arriba no me gusta»): no bar across the top. The
// three views are icons in a slim rail at the left, and what is set about her (name, figure, morning summary, her
// pages) waits in a menu behind one button, so her place is her and the conversation.
import { AppWindow, Inbox, MessageCircle, MoreHorizontal, PanelRight, Users, Wand2, type LucideIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties } from "react";

import { useRouter } from "@/i18n/navigation";
import type { AssistantView } from "@/lib/assistants/view";
import { spaceHref } from "@/lib/space/href";
import type { StoredChatTurn } from "@/lib/projects/types";

import { NewChatPanel } from "../chat/new-chat-panel";
import { ToastProvider } from "../toast";
import { ArtifactPane, type LenArtifactListItem } from "../artifacts/artifact-pane";
import { ChangeFigure } from "./change-figure";
import { HerPage } from "./her-page";
import { HerProjects } from "./her-projects";
import { HerTint } from "./her-sheet";
import { HerTelegram } from "./her-telegram";
import { HerWhatsapp } from "./her-whatsapp";
import { MorningSummarySwitch } from "./morning-summary-switch";
import { RenameHer } from "./rename-her";
import { tintStyle } from "@/lib/figure/tint";
import { VisitorConversations } from "./visitor-conversations";
import { VisitorRequests } from "./visitor-requests";

type LatestTurn = NonNullable<Parameters<NonNullable<ComponentProps<typeof NewChatPanel>["onLatestTurnChange"]>>[0]>;

const noCanvas = () => {};
/** What travels with her file's first message: only that it is her opening (claimed once by the server). */
const OPENING = { images: [], opening: true } as const;

type CoreTab = "talk" | "conversations" | "requests";
type ToolTab = `tool:${string}`;
type Tab = CoreTab | ToolTab;

const TAB_LABEL: Record<CoreTab, string> = {
  talk: "ownAssistant.place.talk",
  conversations: "ownAssistant.place.conversations",
  requests: "ownAssistant.requests.tab",
};
const TAB_ICON: Record<CoreTab, LucideIcon> = { talk: MessageCircle, conversations: Users, requests: Inbox };
const PAGE_PANE = "openlen:her-page-pane";

export function AssistantHome({
  assistant,
  projectHtml,
  address = null,
  projectTitle = null,
  initialChat,
  chatId = null,
  onPage,
  needsPublish,
  nothingToKnow,
  startsWith = null,
  inSpace = false,
  agents = false,
  personName = "",
}: {
  assistant: AssistantView;
  projectHtml: string;
  /** Where her home's page is published, or null. */
  address?: string | null;
  projectTitle?: string | null;
  initialChat: StoredChatTurn[];
  /** The chat `initialChat` is of (spec local 2026-11-28-varios-chats-como-claude-code); null = none yet. */
  chatId?: string | null;
  /** Whether her bubble is on the page (`assistantProjects.onPage`). */
  onPage: boolean;
  /** On, but not yet published with her (lib/assistants/visitor/on-page.ts). */
  needsPublish: boolean;
  /** Published with her, and nothing for her to know: no text, no public data. */
  nothingToKnow: boolean;
  /** An agent's first message (spec local 2026-11-19-agentes-para-todos, §6.4): its file's `initialPrompt`, given only
   *  while the conversation is empty (`firstMessageOf`), sent once as the person's first turn. */
  startsWith?: string | null;
  /** She lives in the person's space (spec local 2026-11-19-agentes-para-todos, §6.2): her home is no page — none beside
   *  her chat, no switch for it; her pages are the ones she attends. */
  inSpace?: boolean;
  /** Agents are on (`agentsEnabled()`): the person's space, where an agent is changed, answers. */
  agents?: boolean;
  /** The signed-in person's name: what the agent's tools are told in their context. */
  personName?: string;
}) {
  const tc = useTranslations("common");
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  // Her conversation comes from the server with the page: when her chat says it changed elsewhere (her opening sent
  // from another tab, a turn picked up and finished), the page is read again and the chat merges what it brings.
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("talk");
  const activeTabRef = useRef<Tab>(tab);
  activeTabRef.current = tab;
  // Its first message goes out once: the panel hands it back when it is sent, and it is not given again.
  const [opening, setOpening] = useState<string | null>(startsWith);
  // Text handed by one of the agent's tools (`sendPrompt`): fills the composer and never auto-sends.
  const [toolDraft, setToolDraft] = useState<string | null>(null);
  // The tools this agent published for its person (spec local 2026-11-22-artifacts-de-len, §2).
  const [lenArtifacts, setLenArtifacts] = useState<LenArtifactListItem[]>([]);
  const toolsReqRef = useRef(0);
  const loadLenArtifacts = useCallback(async () => {
    // Only an agent of the person's space has tools: any other assistant never asks.
    if (!inSpace) return;
    const reqId = ++toolsReqRef.current;
    try {
      const res = await fetch(`/api/len-artifacts?assistantId=${encodeURIComponent(assistant.id)}`, { cache: "no-store" });
      if (!res.ok || reqId !== toolsReqRef.current) return;
      const data: unknown = await res.json();
      if (!Array.isArray(data) || reqId !== toolsReqRef.current) return;
      const list = data as LenArtifactListItem[];
      setLenArtifacts(list);
      const validIds = new Set(list.map((item) => `tool:${item.id}`));
      setSeen((prev) => {
        let changed = false;
        const next = new Set<Tab>();
        for (const k of prev) {
          if (k.startsWith("tool:") && !validIds.has(k)) changed = true;
          else next.add(k);
        }
        return changed ? next : prev;
      });
      setTab((cur) => (cur.startsWith("tool:") && !validIds.has(cur) ? "talk" : cur));
    } catch {
      // fail-soft: the chat stays usable without the tabs
    }
  }, [assistant.id, inSpace]);
  useEffect(() => {
    void loadLenArtifacts();
  }, [loadLenArtifacts]);
  const hasBaselineRef = useRef(false);
  const prevTurnRef = useRef<{ id: string; status: string; published: number } | null>(null);
  const handleLatestTurnChange = useCallback(
    (turn: LatestTurn | null) => {
      const published = turn ? turn.actions.filter((a) => a.tool === "publish_artifact" && a.status === "done").length : 0;
      if (!hasBaselineRef.current) {
        hasBaselineRef.current = true;
        prevTurnRef.current = turn ? { id: turn.id, status: turn.status, published } : null;
        return;
      }
      if (!turn) {
        prevTurnRef.current = null;
        return;
      }
      const prev = prevTurnRef.current;
      prevTurnRef.current = { id: turn.id, status: turn.status, published };
      const sameTurn = prev !== null && prev.id === turn.id;
      const justPublished =
        (sameTurn && published > prev.published) || (!sameTurn && turn.status === "streaming" && published > 0);
      const justSettled = sameTurn && prev.status === "streaming" && turn.status !== "streaming";
      if (justPublished || justSettled) void loadLenArtifacts();
    },
    [loadLenArtifacts],
  );
  // Her figure can be changed here (phase 6): her place wears the new one at once.
  const [look, setLook] = useState(assistant.look);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const her = { ...assistant, look, color: look.color };
  // Her color for the whole place, and for what it draws outside its root (its sheets).
  const tint = useMemo(() => tintStyle(look.color) as CSSProperties, [look.color]);
  const [seen, setSeen] = useState<ReadonlySet<Tab>>(new Set(["talk"]));
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get("tab");
      if (q === "requests" || q === "conversations") {
        setTab(q);
        setSeen((s) => (s.has(q) ? s : new Set([...s, q])));
      }
    } catch {
      // ignore
    }
  }, []);
  const tabs: readonly CoreTab[] = ["talk", "conversations", "requests"];
  const handleToolPrompt = useCallback((toolId: string, text: string) => {
    if (activeTabRef.current !== `tool:${toolId}`) return;
    setOpening(null);
    setToolDraft(text);
    setTab("talk");
  }, []);
  const handleToolRemoved = useCallback((toolId: string) => {
    toolsReqRef.current += 1;
    const key: ToolTab = `tool:${toolId}`;
    setLenArtifacts((prev) => prev.filter((item) => item.id !== toolId));
    setSeen((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setTab((cur) => (cur === key ? "talk" : cur));
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  // Her page beside her chat. Put away, it stays away on this device until it is asked for again. Not known until the
  // device's choice is read (`null`): a page put away must not open, load and close again on every visit.
  const [pageOpen, setPageOpen] = useState<boolean | null>(null);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(PAGE_PANE);
    } catch {
      // No storage (a private window): it opens, as it does the first time.
    }
    setPageOpen(stored !== "0");
  }, []);
  // Only on a window wide enough for it: on a narrower one it is not loaded at all, not merely hidden.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof matchMedia !== "function") return setWide(true);
    const query = matchMedia("(min-width: 860px)");
    setWide(query.matches);
    const change = (e: MediaQueryListEvent) => setWide(e.matches);
    query.addEventListener?.("change", change);
    return () => query.removeEventListener?.("change", change);
  }, []);
  const togglePage = () =>
    setPageOpen((open) => {
      try {
        localStorage.setItem(PAGE_PANE, open ? "0" : "1");
      } catch {
        // Same.
      }
      return !open;
    });
  const pageShown = !inSpace && wide && pageOpen === true && tab === "talk";
  const menuButton = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    // A dialog one of its rows opened (the creator, a confirmation) is outside the menu: pressing in it is not leaving.
    const away = (e: PointerEvent) => {
      const at = e.target as Element | null;
      if (menu.current && at && !menu.current.contains(at) && !at.closest('[role="dialog"]')) setMenuOpen(false);
    };
    // A modal one of its rows opened takes Escape first; her projects' panel inside the menu is not one.
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector('[aria-modal="true"]') && setMenuOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", esc));
  }, [menuOpen]);
  return (
    <ToastProvider dismissLabel={tc("close")}>
      <HerTint.Provider value={tint}>
      {/* ONE WINDOW (11/11, Jesús, on the reference he sent: «el mío se ve como si fueran dos apps»): one bar across the
          top, one ground under her rail and her chat and around her page — her color washing down from the top —, and
          her page as a card on that ground. */}
      <div className="workspace-v2 her-shell relative flex h-dvh flex-col" style={tint}>
        {/* The bar holds only her place's two buttons, at its right end: the page's name is in its own address bar. */}
        <div className="h-11 shrink-0" data-her-bar="" />
        <div ref={menu} className="absolute right-3 top-3 z-20 flex flex-col items-end gap-2">
          <div className="flex items-center gap-1">
            {tab === "talk" && wide && !inSpace && (
              <button
                type="button"
                data-her-page-toggle=""
                // One name; whether it is on is aria-pressed. The tooltip says what a press does.
                aria-pressed={pageOpen === true}
                aria-label={t("ownAssistant.page.title")}
                title={t(pageOpen ? "ownAssistant.page.hide" : "ownAssistant.page.show")}
                onClick={togglePage}
                className={`her-ring flex h-8 w-8 items-center justify-center rounded-full transition-colors ${pageOpen ? "fg" : "fg-muted"} hover:bg-hover hover:fg`}
              >
                <PanelRight size={16} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
            <button
              ref={menuButton}
              type="button"
              data-assistant-menu=""
              aria-expanded={menuOpen}
              aria-label={t("ownAssistant.place.settings")}
              title={t("ownAssistant.place.settings")}
              onClick={() => setMenuOpen((o) => !o)}
              className={`her-ring flex h-8 w-8 items-center justify-center rounded-full transition-colors ${menuOpen ? "bg-hover fg" : "fg-muted hover:bg-hover hover:fg"}`}
            >
              <MoreHorizontal size={17} aria-hidden="true" />
            </button>
          </div>
          {/* Closed it is hidden, not unmounted: a rename half written or a switch in flight is not lost. */}
          <div
            className={menuOpen ? "slide-down flex max-h-[calc(100dvh-4.5rem)] w-[min(17.5rem,calc(100vw-5rem))] flex-col overflow-y-auto rounded-[14px] border bd-strong bg-elev p-1.5 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.5)]" : "hidden"}
            data-assistant-controls=""
            // A row that opens its own sheet or dialog is the menu's answer: the menu steps aside, and the focus waits on
            // the settings button, which is where the sheet gives it back when it closes (the row is hidden by then).
            onClick={(e) => {
              if (!(e.target as Element).closest("[data-rename-open], [data-change-figure], [data-telegram-open], [data-whatsapp-open]")) return;
              menuButton.current?.focus();
              setMenuOpen(false);
            }}
          >
            <RenameHer assistantId={assistant.id} name={assistant.name} onPage={onPage} />
            <ChangeFigure assistant={her} onPage={onPage} onChanged={setLook} onOpenChange={setCreatorOpen} />
            {/* An agent with a file is changed by asking Len, in the person's space (spec local
                2026-11-19-agentes-para-todos, §6.3): he rewrites its file; the agent never edits its own. */}
            {assistant.agentType && agents && (
              <a
                href={`/${locale}${spaceHref({ draft: t("ownAssistant.place.changeDraft", { name: assistant.name }) })}`}
                data-change-agent=""
                className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13px] fg transition-colors hover:bg-hover"
              >
                <Wand2 size={15} aria-hidden="true" className="fg-muted" />
                {t("ownAssistant.place.change", { name: assistant.name })}
              </a>
            )}
            <HerTelegram assistantId={assistant.id} name={assistant.name} />
            <HerWhatsapp assistantId={assistant.id} name={assistant.name} />
            <div className="my-1 h-px bg-[var(--border)]" />
            <MorningSummarySwitch assistantId={assistant.id} initial={assistant.morningSummary === true} />
            <HerProjects assistantId={assistant.id} name={assistant.name} homeOnPage={onPage} homeNeedsPublish={needsPublish} homeNothingToKnow={nothingToKnow} inSpace={inSpace} />
          </div>
        </div>
        <div className="flex min-h-0 flex-1">
          <div role="tablist" aria-orientation="vertical" className="flex w-[54px] shrink-0 flex-col items-center gap-1.5 pt-1" data-assistant-rail="">
            {tabs.map((k) => {
              const Icon = TAB_ICON[k];
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={tab === k}
                  title={t(TAB_LABEL[k])}
                  onClick={() => (setTab(k), setMenuOpen(false), setSeen((s) => (s.has(k) ? s : new Set(s).add(k))))}
                  className={`her-ring flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${tab === k ? "her-wash fg" : "fg-faint hover:bg-hover hover:fg"}`}
                >
                  <Icon size={18} strokeWidth={tab === k ? 2 : 1.7} aria-hidden="true" />
                  <span className="sr-only">{t(TAB_LABEL[k])}</span>
                </button>
              );
            })}
            {lenArtifacts.length > 0 && <div className="my-1 h-px w-6 bg-[var(--border)]" />}
            {lenArtifacts.map((tool) => {
              const k: ToolTab = `tool:${tool.id}`;
              return (
                <button
                  key={tool.id}
                  type="button"
                  role="tab"
                  data-agent-tool-tab={tool.id}
                  data-agent-tool-slug={tool.slug}
                  aria-selected={tab === k}
                  title={tool.title}
                  onClick={() => (setTab(k), setMenuOpen(false), setSeen((s) => (s.has(k) ? s : new Set(s).add(k))))}
                  className={`her-ring flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${tab === k ? "her-wash fg" : "fg-faint hover:bg-hover hover:fg"}`}
                >
                  <AppWindow size={18} strokeWidth={tab === k ? 2 : 1.7} aria-hidden="true" />
                  <span className="sr-only">{tool.title}</span>
                </button>
              );
            })}
          </div>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* The conversation stays mounted while she reads the visitors': a turn in flight isn't lost. */}
            <div className={tab === "talk" ? "flex min-h-0 flex-1" : "hidden"}>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <NewChatPanel
                  flatProjectId={assistant.projectId}
                  flatProjectHtml={projectHtml}
                  onFlatHtmlUpdate={noCanvas}
                  flatProjectChat={initialChat}
                  chatId={chatId}
                  onChatChange={() => {
                    router.refresh();
                    void loadLenArtifacts();
                  }}
                  onLatestTurnChange={handleLatestTurnChange}
                  assistant={her}
                  figurePaused={creatorOpen || tab !== "talk"}
                  centered
                  pendingDraft={opening ?? toolDraft}
                  pendingDraftAutoSend={opening !== null}
                  // Marked as her opening: the server lets it go once, if the phone or another tab opened her too.
                  pendingAttachments={opening !== null ? OPENING : null}
                  onPendingDraftConsumed={() => {
                    if (opening !== null) setOpening(null);
                    else setToolDraft(null);
                  }}
                />
              </div>
              {/* Windows of 860 px or more, and only beside her chat: elsewhere it is not loaded. */}
              {pageShown && (
                <div className="flex min-h-0 min-w-0 flex-1 pb-2 pr-2">
                  <HerPage projectId={assistant.projectId} html={projectHtml} address={address} title={projectTitle} />
                </div>
              )}
            </div>
            {seen.has("conversations") && (
              <div className={tab === "conversations" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                <VisitorConversations assistantId={assistant.id} name={assistant.name} />
              </div>
            )}
            {seen.has("requests") && (
              <div className={tab === "requests" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                <VisitorRequests assistantId={assistant.id} name={assistant.name} />
              </div>
            )}
            {lenArtifacts.map((tool) => {
              const k: ToolTab = `tool:${tool.id}`;
              if (!seen.has(k)) return null;
              return (
                <div key={tool.id} className={tab === k ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                  <ArtifactPane
                    artifact={tool}
                    locale={locale}
                    personName={personName}
                    onPrompt={(text) => handleToolPrompt(tool.id, text)}
                    onRemoved={handleToolRemoved}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      </HerTint.Provider>
    </ToastProvider>
  );
}
