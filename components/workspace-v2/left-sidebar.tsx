// Unified left sidebar — 6 modes (chat, content, templates, pages, versions,
// brief). Collapsible to a 48px icon-rail. The artifact replaced separate
// left+right sidebars with this single panel; we keep that decision.
//
// "Design" used to be a tab with palette/typography/layout swatches; it was
// removed once Chat became the sole design surface for flat projects and the
// slot-based design controls for rich projects never made it into V2 in
// practice. If/when rich-project design controls land here, fold them into
// Chat as quick-prompts rather than re-adding a separate tab.
//
// "Brief" used to be a multi-user Comments mock; pivoted to a per-project
// AI-injected context field (Claude.ai "Project instructions" equivalent).

"use client";

import { useTranslations } from "next-intl";
import { AccountMenu } from "./account-menu";
import { ICONO_BARRA, ICONO_RAIL, Layers, ToolsIcon, X } from "./icons";
import type { Section } from "./mock-data";
import type { StoredChatTurn } from "@/lib/projects/types";
import {
  ChatPanel,
  type ScopedSelection,
} from "./panels/chat-panel";
import { useIsMobile } from "./use-is-mobile";
import { NewChatPanel } from "./chat/new-chat-panel";
import type { IncomingMention } from "@/lib/mentions/types";
import type { PendingAttachments } from "./chat/use-agent-chat";
import { CHAT_WIDTH_DEFAULT, computeWorkspaceChatLayout, setChatLayout, useChatLayout, useChatsSidebarOpen, useChatVersion, useChatWidth, useViewportWidth } from "./chat/use-chat-version";
import { CHATS_SIDEBAR_WIDTH } from "./chat/chat-sessions-list";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { PastePanel } from "./panels/paste-panel";
import { ImportPanel } from "./panels/import-panel";
import type { SitePageSummary } from "@/lib/projects/site-pages";
import { TemplatesPanel } from "./panels/templates-panel";
import { VersionsPanel } from "./panels/versions-panel";
import { Tooltip } from "./ui";
import { useInboxBadge } from "@/components/inbox/use-inbox-badge";
import { formatBadge } from "@/components/inbox/badge-format";
import type { LatestTurn } from "@/lib/workspace-v2/app-birth";
// SectionView/SidebarMode are declared once in rail-model.ts (avoids a
// circular import between the rail and this sidebar). `export type {...}`
// only re-exports for other modules — it doesn't bind a local name — so we
// also import them as values-of-types below for use inside this file.
// rail-model's SectionView adds "explore" on top of what used to be declared
// locally here; SidebarMode is otherwise identical member-for-member to what
// this file declared before.
export type { SectionView, SidebarMode } from "./rail-model";
import { ToolIcon } from "./tools/tool-icon";
import {
  RAIL_CREAR,
  railActiveKey,
  railItemKey,
  visibleOperar,
  type RailItemDef,
  type RailToolItem,
  type SectionView,
  type SidebarMode,
} from "./rail-model";

// Rail único: one permanent, site-scoped icon rail — CREAR (page-editing
// tools) then a divider then OPERAR (site-level sections). Replaces the old
// NavegarGroup/EditarGroup swap + the "App" button (spec
// un-rail-navegacion-unificada, 2026-07-22).
function UnifiedRail({
  activeKey,
  onPanel,
  onView,
  lockedTabs,
  lockReason,
  badges,
  chatSinVer = 0,
  hasDatabase,
  centerView,
  tools,
  onTool,
}: {
  activeKey: string;
  onPanel: (id: SidebarMode) => void;
  onView: (v: SectionView) => void;
  lockedTabs?: SidebarMode[];
  lockReason?: string;
  badges: { leads: number; chat: number };
  /** El chat del equipo: menciones del chat sin ver (un punto en su icono). */
  chatSinVer?: number;
  hasDatabase: boolean;
  centerView: SectionView;
  /** The person's installed `rail` tools (spec local 2026-11-04-herramientas-hechas-por-len, §4.3). */
  tools?: readonly RailToolItem[];
  onTool?: (id: string) => void;
}) {
  const t = useTranslations("wsChrome");
  const tInbox = useTranslations("inbox");
  const lockedSet = new Set(lockedTabs ?? []);
  const render = (item: RailItemDef) => {
    const key = railItemKey(item);
    const active = key === activeKey;
    const locked = item.kind === "panel" && lockedSet.has(item.id);
    // Se SUMAN: la bandeja avisa de sus dos pestañas con un solo globo.
    const badgeCount =
      item.kind === "view" && item.badge
        ? item.badge.reduce((n, k) => n + badges[k], 0)
        : 0;
    const sinVer = item.kind === "panel" && item.id === "chat" ? chatSinVer : 0;
    const plainLabel = t(`rail.${key}`);
    const label = locked
      ? (lockReason ?? t("sidebar.tabLocked", { label: plainLabel }))
      : badgeCount + sinVer > 0
        ? `${plainLabel} — ${tInbox("badge.count", { count: badgeCount + sinVer })}`
        : plainLabel;
    const I = item.icon;
    return (
      <Tooltip key={key} label={label} side="right">
        <button
          type="button"
          disabled={locked}
          aria-label={label}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            if (locked) return;
            if (item.kind === "panel") onPanel(item.id);
            else onView(item.view);
          }}
          className={`h-8 w-8 relative inline-flex items-center justify-center rounded-md transition ${
            locked
              ? "fg-faint opacity-50 cursor-not-allowed"
              : active
                ? "bg-elev fg shadow-card border bd"
                : "fg-muted hover:fg hover:bg-hover"
          }`}
        >
          <I size={ICONO_RAIL} />
          {badgeCount > 0 && (
            <span
              aria-hidden
              data-testid={`rail-badge-${key}`}
              className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-coral-500 text-white text-[10px] font-semibold leading-4 text-center"
            >
              {formatBadge(badgeCount)}
            </span>
          )}
          {sinVer > 0 && (
            <span aria-hidden className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--accent)]" data-testid="rail-dot-chat" />
          )}
        </button>
      </Tooltip>
    );
  };
  return (
    <>
      {RAIL_CREAR.map(render)}
      <div className="my-1 h-px w-6 bg-black/10 dark:bg-white/10" />
      {visibleOperar({ hasDatabase, centerView }).map(render)}
      {tools && onTool ? <RailTools tools={tools} activeKey={activeKey} onTool={onTool} onPage={() => onView("tools")} /> : null}
    </>
  );
}

/** The rail's own group of tools (spec local 2026-11-04-herramientas-hechas-por-len, §4.3): each installed `rail` tool
 *  with its own icon and name, and the Herramientas page at its head. */
function RailTools({
  tools,
  activeKey,
  onTool,
  onPage,
}: {
  tools: readonly RailToolItem[];
  activeKey: string;
  onTool: (id: string) => void;
  onPage: () => void;
}) {
  const t = useTranslations("wsChrome");
  const button = (key: string, label: string, onClick: () => void, icon: React.ReactNode) => {
    const active = key === activeKey;
    return (
      <Tooltip key={key} label={label} side="right">
        <button
          type="button"
          aria-label={label}
          aria-current={active ? "page" : undefined}
          data-rail-tool={key}
          onClick={onClick}
          className={`h-8 w-8 relative inline-flex items-center justify-center rounded-md transition ${active ? "bg-elev fg shadow-card border bd" : "fg-muted hover:fg hover:bg-hover"}`}
        >
          {icon}
        </button>
      </Tooltip>
    );
  };
  return (
    <>
      <div className="my-1 h-px w-6 bg-black/10 dark:bg-white/10" />
      {button("tools", t("rail.tools"), onPage, <ToolsIcon size={ICONO_RAIL} />)}
      {tools.map((tool) =>
        button(`tool:${tool.id}`, tool.name, () => onTool(tool.id), <ToolIcon url={tool.iconUrl} tinted={tool.iconTinted} size={ICONO_RAIL + 2} className="rounded-[3px]" />),
      )}
    </>
  );
}

interface LeftSidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  dark: boolean;
  onToggleDark: () => void;
  /** Editor sound (workspace click sound + publish reward chime) — rendered
   *  as a mute + volume row inside the account menu at the FOOT OF THE RAIL. This is app-level UI
   *  sound (useEditorSound, localStorage `openlen:sound`), NOT page music —
   *  it must stay reachable regardless of whether a project or its music is
   *  loaded, so it lives in the always-present avatar menu rather than the
   *  preview toolbar. Optional: omitted hides the row. */
  soundVolume?: number;
  onSoundVolume?: (v: number) => void;
  onToggleSoundMute?: () => void;

  mode: SidebarMode;
  setMode: (m: SidebarMode) => void;
  sections: Section[];
  expanded: string | null;
  setExpanded: (id: string | null) => void;
  onUpdateSection: (id: string, fields: Section["fields"]) => void;
  /** Called when the user clicks a template card — sets the previewed
   *  template in the parent so PreviewArea loads its URL. */
  onPreviewTemplate?: (t: {
    id: string;
    name: string;
    previewUrl: string;
  }) => void;
  /** ID of the currently previewed template (highlights the matching card). */
  previewingTemplateId?: string | null;
  /** Readable name of the destination page ("inicio" or "/<slug>"). */
  activePageLabel?: string;
  /** Home label for the Módulos destination selector ("inicio"). */
  homePageLabel?: string;
  siteName?: string | null;
  /** Tabs that are visually locked + non-interactive. Used when the
   *  workspace is in a guided entry flow (e.g. user picked "AI" — only
   *  the chat tab is active until the page has been generated). */
  lockedTabs?: SidebarMode[];
  /** Shown as a tooltip on locked tabs. */
  lockReason?: string;
  /** When set, the panel rendered in the active slot is overridden by the
   *  matching entry-mode component (PastePanel for `paste`, etc). The
   *  default mode-based panel rendering only applies in `editing` mode. */
  entryMode?: "ai" | "template" | "paste" | "import" | "editing";
  /** Raw HTML of the currently loaded flat project (template-clone or paste).
   *  When present, ChatPanel switches from the mock Orchestra round-trip to
   *  the real Gemini design surface, and ContentPanel renders a hint card
   *  pointing the user at the iframe (instead of the slot form). */
  flatProjectHtml?: string;
  flatProjectId?: string;
  /** Un lector del proyecto compartido: el chat se lee, no se escribe. */
  soloLectura?: boolean;
  /** El chat del equipo: menciones del chat sin ver (`useChatSinVer`). */
  chatSinVer?: number;
  /** The project has nothing to look at yet (no page, no app, no deliverable): the chat takes the whole center,
   *  as Claude keeps the conversation in the middle until an artifact exists. */
  fillWidth?: boolean;
  /** Multi-page: slug of the site page the canvas is editing (null = home).
   *  Forwarded to ChatPanel so chat edits land in the right document. */
  flatProjectPage?: string | null;
  /** Write a document's html into the parent's project state. `page` pins
   *  the slot (null = home); undefined = whatever page is active (legacy
   *  single-arg callers). */
  onFlatHtmlUpdate?: (
    html: string,
    page?: string | null,
    untrusted?: boolean,
  ) => void;
  /** Persisted Chat-tab transcript — seeds the chat so a reload / tab
   *  switch restores the conversation instead of an empty composer. */
  flatProjectChat?: StoredChatTurn[];
  /** The chat `flatProjectChat` is of (spec local 2026-11-28-varios-chats-como-claude-code). */
  flatProjectChatId?: string | null;
  /** Fired after the chat panel persists a turn — the parent refetches so
   *  its mirror, and other tabs (via BroadcastChannel), converge. */
  onChatChange?: () => void;
  /** Forwarded to ChatPanel — fires with the chat's streaming state so the
   *  parent can overlay the page-building loader on the preview. */
  onRedesigningChange?: (active: boolean) => void;
  /** Forwarded to the chat: how Len's latest turn is going (the app-birth workshop). */
  onLatestTurnChange?: (turn: LatestTurn | null) => void;
  /** El turno de un «Aplicar» del modo Diseño acabó (`NewChatPanel` → `useAgentChat`). */
  onDesignSettled?: (ok: boolean) => void;
  /** True while the parent is mid-fetch on /api/projects/<id>. Forwarded
   *  to ChatPanel so reloads show a skeleton instead of the empty state. */
  projectLoading?: boolean;
  /** Save indicator mirrored from the parent — surfaced inside the
   *  flat-project ContentPanel hint card so the user knows their iframe
   *  edits are persisting. */
  savingStatus?: "idle" | "saving" | "saved" | null;
  /** ID of the currently loaded project (any kind) — used by PagesPanel
   *  to highlight the active card and no-op its click, and by VersionsPanel
   *  to fetch the project's snapshot timeline. */
  currentProjectId?: string | null;
  /** Called after a version restore succeeds, with the restored HTML, the
   *  page scope it landed on (null = home) and the server's new updatedAt
   *  (ms) so the parent can refresh the right document + the preview iframe. */
  onRestoreApplied?: (
    html: string,
    page: string | null,
    updatedAtMs?: number,
  ) => void;
  /** Flush any pending canvas autosave (resolving once it settled) before
   *  VersionsPanel asks the server to snapshot the current document. */
  onPrepareSnapshot?: () => Promise<void>;
  /** Section-select state owned by the parent and threaded into ChatPanel
   *  so the iframe (in PreviewArea) and the chat composer stay in sync. */
  sectionSelectMode?: boolean;
  onToggleSectionSelect?: (active: boolean) => void;
  /** A click on the canvas that became a mention (spec local 2026-10-27): the chat puts it in its draft. */
  incomingMention?: IncomingMention | null;
  onIncomingMentionConsumed?: () => void;
  /** When set, ChatPanel applies this string to its draft on the next
   *  effect run. Used by the post-swap "Update copy?" chip to push a
   *  context-aware prompt into the composer. The parent must clear via
   *  `onPendingDraftConsumed` so the same draft isn't reapplied. */
  pendingDraft?: string | null;
  /** Ver `ChatPanelProps.pendingDraftAutoSend`. */
  pendingDraftAutoSend?: boolean;
  onPendingDraftConsumed?: () => void;
  /** Las fotos y la referencia del primer mensaje (plans/crear-es-len). */
  pendingAttachments?: PendingAttachments | null;
  /** El proyecto es una app: el chat habla de la app, no de «tu página». */
  esApp?: boolean;
  /** The app is a game: the empty chat and the composer talk about the game. */
  esJuego?: boolean;
  /** Opens the Publish modal (Len Watch's Approve, when a publish gate needs a review). */
  onOpenPublish?: () => void;
  /** The account section shown in the workspace CENTER ("page" = the canvas).
   *  The global-section rail icons set this; the parent renders the section. */
  activeSection?: SectionView;
  onSelectSection?: (v: SectionView) => void;
  /** La página tiene base de datos: el rail enseña su icono (`visibleOperar`). */
  hasDatabase?: boolean;
  /** TOOLS MADE BY LEN (spec local 2026-11-04-herramientas-hechas-por-len, §4.3): the person's `rail` tools, the one
   *  open in the center, and how to open one. Absent = tools off: the group isn't drawn. */
  railTools?: readonly RailToolItem[];
  activeToolId?: string | null;
  onOpenTool?: (id: string) => void;
  /** Multi-page site tree (Site tab) — owned by the parent. */
  sitePages?: SitePageSummary[];
  activeSitePage?: string | null;
  /** Members-only page toggle, used by the Site (page tree) panel. The module
   *  settings/handlers themselves now live in ModulesView (the center view). */
  /** Members door on → the page tree shows the auto /cuenta access page. */
}

export function LeftSidebar({
  collapsed,
  onToggleCollapse,
  dark,
  onToggleDark,
  soundVolume = 0,
  onSoundVolume,
  onToggleSoundMute,
  mode,
  setMode,
  sections,
  expanded,
  setExpanded,
  onUpdateSection,
  onPreviewTemplate,
  previewingTemplateId,
  activePageLabel,
  homePageLabel,
  siteName,
  lockedTabs,
  lockReason,
  entryMode = "editing",
  activeSection = "page",
  onSelectSection,
  hasDatabase = false,
  railTools,
  activeToolId = null,
  onOpenTool,
  flatProjectHtml,
  flatProjectId,
  soloLectura = false,
  chatSinVer = 0,
  flatProjectPage = null,
  onFlatHtmlUpdate,
  flatProjectChat,
  flatProjectChatId = null,
  onChatChange,
  onRedesigningChange,
  onLatestTurnChange,
  onDesignSettled,
  projectLoading = false,
  savingStatus = null,
  currentProjectId = null,
  onRestoreApplied,
  onPrepareSnapshot,
  sectionSelectMode = false,
  onToggleSectionSelect,
  incomingMention = null,
  onIncomingMentionConsumed,
  pendingDraft = null,
  pendingDraftAutoSend = false,
  onPendingDraftConsumed,
  pendingAttachments = null,
  esApp = false,
  esJuego = false,
  onOpenPublish,
  sitePages = [],
  activeSitePage = null,
  fillWidth = false,
}: LeftSidebarProps) {
  const t = useTranslations("wsChrome");
  const { counts: inboxCounts } = useInboxBadge();
  const isFlatProject = flatProjectId !== undefined;
  const tabTitle = (id: SidebarMode) => t(`sidebar.tabs.${id}.title`);
  // After a click-to-place pick on mobile the panel overlays the canvas —
  // collapse it so the user can aim the placement click.
  const isMobileLayout = useIsMobile();
  // EL CHAT NUEVO (plans/new-chat/), el de por defecto desde el 03/10; el de
  // antes, con `?chat=old`. Mismo sitio y mismas props. Lleva su propia
  // cabecera y un panel más ancho que se estira desde su borde, como en el mock.
  const chatVersion = useChatVersion();
  const newChat =
    chatVersion === "new" &&
    mode === "chat" &&
    entryMode !== "paste" &&
    entryMode !== "import" &&
    entryMode !== "ai";
  // The old chat (`?chat=old`) knows one scope: a page mention becomes it.
  const legacyScope: ScopedSelection | null =
    incomingMention?.ref.type === "element" && incomingMention.ref.target.type === "page"
      ? { hint: incomingMention.ref.label, path: incomingMention.ref.target.path }
      : null;
  // EL CHAT FLOTANDO O MINIMIZADO: sigue montado aquí (no se mueve en el árbol,
  // ver use-chat-version.ts) pero el panel no ocupa sitio, y el lienzo se queda
  // con él. Por eso, mientras flota, la barra se pinta abierta aunque esté
  // plegada: plegarla desmontaría el chat.
  const chatLayout = useChatLayout();
  // The chat is the whole center while the project has nothing to look at (`fillWidth`): docked, never out.
  const chatOut = newChat && chatLayout !== "docked" && !isMobileLayout && !fillWidth;
  const filling = Boolean(fillWidth) && newChat && !isMobileLayout;
  const [chatWidth, setChatWidth] = useChatWidth();
  const viewportWidth = useViewportWidth();
  // Responsive budget: keeps the canvas comfortable on laptops & split windows.
  // When Rail + Chats + Chat would squeeze the canvas, «Chats» overlays the chat instead of pushing the canvas.
  const chatsSidebarOpen = useChatsSidebarOpen();
  const chatMetrics = computeWorkspaceChatLayout({
    viewportWidth,
    preferredChatWidth: chatWidth,
    chatsOpen: chatsSidebarOpen,
    chatsSidebarWidth: CHATS_SIDEBAR_WIDTH,
    fillWidth: filling,
    isMobile: isMobileLayout,
  });
  const panelWidth = chatMetrics.panelWidth;
  const [dragging, setDragging] = useState(false);
  const dragFrom = useRef<{ x: number; w: number } | null>(null);
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragFrom.current = { x: e.clientX, w: chatMetrics.chatWidth };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragFrom.current) return;
    const raw = dragFrom.current.w + (e.clientX - dragFrom.current.x);
    setChatWidth(Math.min(chatMetrics.maxChatWidth, raw));
  };
  const endDrag = () => {
    dragFrom.current = null;
    setDragging(false);
  };

  /**
   * UN SOLO GESTO PARA ABRIR Y PARA CERRAR (2026-08-31).
   *
   * Antes hacían falta dos sitios: el icono para abrir y un botón de plegar al
   * fondo del rail para cerrar. Dos controles para una cosa, y el de plegar
   * cobraba un hueco permanente por un gesto que el propio icono podía hacer.
   *
   * Ahora: el panel que YA está abierto se cierra al pulsarlo otra vez;
   * cualquier otro se abre (desplegando el rail si hacía falta).
   *
   * Y trae la PÁGINA consigo, que es lo que hacía la casita antes de irse: Chat
   * y Versiones actúan sobre el documento, así que abrir uno mirando Resultados
   * y quedarse en Resultados dejaba la herramienta apuntando a algo que no
   * está delante.
   */
  const abrirOPlegar = (id: SidebarMode) => {
    // Con el chat flotando, su icono lo vuelve a anclar en vez de plegar.
    if (id === "chat" && chatOut) {
      setChatLayout("docked");
      if (collapsed) onToggleCollapse();
      return;
    }
    if (id === mode && !collapsed && activeSection === "page") {
      onToggleCollapse();
      return;
    }
    setMode(id);
    onSelectSection?.("page");
    if (collapsed) onToggleCollapse();
  };

  if (collapsed && !chatOut) {
    return (
      <aside data-glass-surface="" className="relative h-full w-12 shrink-0 bg-side border-r bd flex flex-col items-center pt-2 gap-1">
        <UnifiedRail
          activeKey={railActiveKey(activeSection, mode, collapsed, activeToolId)}
          onPanel={abrirOPlegar}
          onView={(v) => onSelectSection?.(v)}
          lockedTabs={lockedTabs}
          lockReason={lockReason}
          badges={{
            leads: inboxCounts?.leads ?? 0,
            chat: inboxCounts?.chat ?? 0,
          }}
          chatSinVer={chatSinVer}
          hasDatabase={hasDatabase}
          centerView={activeSection}
          tools={railTools}
          onTool={onOpenTool}
        />
        {/* ⚰️ Aquí vivía el botón de desplegar. Lo hace ahora el propio icono
            del panel — ver `abrirOPlegar`.
            EL HUECO LO OCUPA LA CUENTA (2026-08-31): el avatar y sus ajustes
            —idioma, claro/oscuro, sonido— bajaron de la barra superior. Su
            `mt-auto` lo pega al fondo del rail. */}
        <AccountMenu
          dark={dark}
          onToggleDark={onToggleDark}
          soundVolume={soundVolume}
          onSoundVolume={onSoundVolume}
          onToggleSoundMute={onToggleSoundMute}
        />
      </aside>
    );
  }

  return (
    // On mobile (< md) the expanded panel can't share the row with the canvas
    // (272px of a 390px screen leaves nothing) — it overlays the whole row
    // instead, rail included, and the header grows a close button.
    // `data-glass-surface` + `relative`: with a theme, the rail and Len's docked panel are glass (theme-backdrop.tsx;
    // its blur sits on a ::before, never on this aside, so the floating chat's `position: fixed` is not trapped).
    <aside data-glass-surface="" className={`relative h-full ${filling ? "min-w-0 flex-1" : "shrink-0"} flex bg-side border-r bd max-md:absolute max-md:inset-0 max-md:z-40 max-md:border-r-0`}>
      {/* The icon rail stays vertical + fixed — identical to collapsed; the
          panel just opens to its right (it never reflows into a top row). */}
      <div className="h-full w-12 shrink-0 flex flex-col items-center pt-2 gap-1 border-r bd">
        <UnifiedRail
          activeKey={railActiveKey(activeSection, mode, collapsed, activeToolId)}
          onPanel={abrirOPlegar}
          onView={(v) => onSelectSection?.(v)}
          lockedTabs={lockedTabs}
          lockReason={lockReason}
          badges={{
            leads: inboxCounts?.leads ?? 0,
            chat: inboxCounts?.chat ?? 0,
          }}
          chatSinVer={chatSinVer}
          hasDatabase={hasDatabase}
          centerView={activeSection}
          tools={railTools}
          onTool={onOpenTool}
        />
        {/* ⚰️ Y aquí el de plegar. Mismo motivo: un segundo clic en el icono
            del panel abierto lo cierra. La «✕» de la cabecera SÍ se queda — en
            móvil el panel tapa la pantalla entera y el rail queda debajo, así
            que sin ella no habría con qué cerrarlo. */}
        <AccountMenu
          dark={dark}
          onToggleDark={onToggleDark}
          soundVolume={soundVolume}
          onSoundVolume={onSoundVolume}
          onToggleSoundMute={onToggleSoundMute}
        />
      </div>
      <div
        className={`${newChat ? "relative" : "w-[272px]"} max-md:w-auto max-md:flex-1 ${filling ? "flex-1" : "shrink-0"} flex flex-col min-w-0`}
        style={chatOut ? { width: 0 } : newChat && !isMobileLayout && !filling ? { width: panelWidth } : undefined}
      >
      {newChat && !isMobileLayout && !chatOut && !filling && (
        // El borde del chat se estira: invisible hasta que pasas por encima.
        // Doble clic, al ancho de siempre.
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("sidebar.resizeChat")}
          title={t("sidebar.resizeChat")}
          tabIndex={0}
          data-dragging={dragging}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => setChatWidth(CHAT_WIDTH_DEFAULT)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setChatWidth(Math.min(chatMetrics.maxChatWidth, chatMetrics.chatWidth + (e.key === "ArrowRight" ? 24 : -24)));
            }
          }}
          className="nc-split absolute -right-[5px] top-0 bottom-0 z-30 w-[10px] cursor-col-resize touch-none outline-none"
        />
      )}
      {!newChat && (
      <div className="flex items-center justify-between px-3 py-1.5 border-b bd shrink-0">
        <span className="text-[10px] uppercase tracking-[0.16em] fg-faint font-semibold ui-small">
          {tabTitle(mode)}
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={t("sidebar.collapsePanel")}
          className="md:hidden -mr-1 inline-flex h-6 w-6 items-center justify-center rounded-md fg-muted hover:fg hover:bg-hover transition"
        >
          <X size={ICONO_BARRA} />
        </button>
      </div>
      )}
      {/* Sin `fade-slide` mientras el chat flota: su animación deja un
          `transform` (la matriz identidad, no `none`) y un `transform` en un
          antepasado atrapa al `position: fixed` del chat flotante dentro de
          este div de ancho 0, debajo del lienzo. Cambiar la clase no remonta. */}
      <div key={`${entryMode}:${mode}:${newChat ? "new" : "old"}`} className={`flex-1 min-h-0 ${chatOut ? "" : "fade-slide"}`}>
        {entryMode === "paste" ? (
          <PastePanel />
        ) : entryMode === "import" ? (
          <ImportPanel />
        ) : entryMode === "ai" ? (
          // /new without a page: the only box is the home's (06/11), so the sidebar
          // shows the gallery here — never a composer of its own.
          // The sidebar AI/chat is reserved for editing an existing page.
          <TemplatesPanel
            onPreview={(t) =>
              onPreviewTemplate?.({
                id: t.id,
                name: t.name,
                previewUrl: t.previewUrl,
              })
            }
            previewingId={previewingTemplateId ?? null}
          />
        ) : (
          <>
            {/* El panel de páginas ya NO vive aquí: se monta dentro del
                desplegable de la barra de dirección, arriba del lienzo
                (2026-08-27). El rail perdió su icono y este modo se quedó sin
                nadie que lo encendiera — una rama que no se puede alcanzar es
                una invitación a que alguien la vuelva a cablear por error. */}
            {mode === "chat" && newChat && (
              <NewChatPanel
                flatProjectId={flatProjectId}
                soloLectura={soloLectura}
                flatProjectHtml={flatProjectHtml}
                flatProjectPage={flatProjectPage}
                onFlatHtmlUpdate={onFlatHtmlUpdate}
                flatProjectChat={flatProjectChat}
                chatId={flatProjectChatId}
                onChatChange={onChatChange}
                onRedesigningChange={onRedesigningChange}
                onLatestTurnChange={onLatestTurnChange}
                onDesignSettled={onDesignSettled}
                projectLoading={projectLoading}
                sectionSelectMode={sectionSelectMode}
                onToggleSectionSelect={onToggleSectionSelect}
                incomingMention={incomingMention}
                {...(onIncomingMentionConsumed ? { onIncomingMentionConsumed } : {})}
                pendingDraft={pendingDraft}
                pendingDraftAutoSend={pendingDraftAutoSend}
                onPendingDraftConsumed={onPendingDraftConsumed}
                pendingAttachments={pendingAttachments}
                esApp={esApp}
                esJuego={esJuego}
                onClose={onToggleCollapse}
                centered={filling}
                chatsOverlay={chatMetrics.chatsOverlay}
                onOpenPublish={onOpenPublish}
              />
            )}
            {mode === "chat" && !newChat && (
              <ChatPanel
                flatProjectId={flatProjectId}
                flatProjectHtml={flatProjectHtml}
                flatProjectPage={flatProjectPage}
                onFlatHtmlUpdate={onFlatHtmlUpdate}
                flatProjectChat={flatProjectChat}
                onChatChange={onChatChange}
                onRedesigningChange={onRedesigningChange}
                onLatestTurnChange={onLatestTurnChange}
                projectLoading={projectLoading}
                sectionSelectMode={sectionSelectMode}
                onToggleSectionSelect={onToggleSectionSelect}
                scopedSelection={legacyScope}
                onClearScope={onIncomingMentionConsumed}
                pendingDraft={pendingDraft}
                pendingDraftAutoSend={pendingDraftAutoSend}
                onPendingDraftConsumed={onPendingDraftConsumed}
                pendingAttachments={pendingAttachments}
                sitePages={sitePages}
              />
            )}
            {mode === "templates" && (
              <TemplatesPanel
                onPreview={(t) =>
                  onPreviewTemplate?.({
                    id: t.id,
                    name: t.name,
                    previewUrl: t.previewUrl,
                  })
                }
                previewingId={previewingTemplateId ?? null}
              />
            )}
            {/* EL PANEL DE IMÁGENES SALIÓ DEL RAIL el 2026-08-29. Era la
                tercera copia de las mismas bibliotecas —OpenLen, Unsplash, las
                fotos del negocio— que ya vivían en el diálogo de sustituir, y
                un icono permanente para eso cobra sitio a algo que sí lo
                necesita. Lo suyo se fue al diálogo: «Tus subidas» (que allí no
                existía) y Motion.

                Lo que se perdió, y se perdió a sabiendas: arrastrar una foto
                DE NUESTRAS BIBLIOTECAS al lienzo, que era la única forma de
                llegar a `section-bg`, `media-split` y `new-section` sin pasar
                por el Agente. Arrastrar un fichero DESDE EL ESCRITORIO sigue
                dando las cinco intenciones — el motor de soltado no se tocó. */}
            {mode === "versions" && (
              <VersionsPanel
                currentProjectId={currentProjectId}
                activeSitePage={activeSitePage}
                sitePages={sitePages}
                onRestoreApplied={onRestoreApplied}
                onPrepareSnapshot={onPrepareSnapshot}
              />
            )}
          </>
        )}
      </div>
      </div>
    </aside>
  );
}

// ⚰️ AQUÍ VIVÍA `BusinessRailEntry`, el conmutador de negocio activo que
// coronaba el rail: un avatar con desplegable para cambiar de negocio, añadir
// uno o saltar a «Todos». Con él se va su esqueleto de carga.
//
// Se retiró el 2026-08-31 con el perfil entero. El comentario que vivía aquí
// defendía con detalle por qué este avatar y el icono `business` del rail eran
// DOS cosas distintas y tenían que convivir. Tenía razón mientras hubo perfil;
// hoy no hay ninguno de los dos, y el rail arranca directamente en el contenido.

// re-export the Layers icon so callers that want a fallback section icon
// don't have to dig into ./icons just for this.
export { Layers };
