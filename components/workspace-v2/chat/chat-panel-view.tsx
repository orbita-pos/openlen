"use client";

// EL CHAT NUEVO (plans/new-chat/). Mismas props y mismo sitio que `ChatPanel`
// (`panels/chat-panel.tsx`), para poder alternar con un interruptor
// (`use-chat-version.ts`); la lógica es la MISMA (`useAgentChat`), sólo cambia
// la piel. El inventario de lo que tiene que hacer —el contrato para cambiar el
// viejo por éste— está en `plans/new-chat/inventory.md`.
//
// THE SAME PANEL ON THE WEB AND IN LEN DESKTOP: what surrounds it comes from
// `chat-host.tsx`. This file and what it imports stay free of Next's router and
// session; the web's own parts are in `new-chat-panel.tsx`.

import "./new-chat.css";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { MenuSkill } from "./skill-menu";
import { useTranslations } from "next-intl";
import { CornerLeftUp, PanelLeftOpen } from "lucide-react";

import { CaraDeLen } from "@/components/llamada/cara-de-len";
import { useToast } from "../toast";
import { ATTACHMENT_ACCEPT } from "@/lib/workspace-v2/upload-attachment";
import { useChatAttachments, type ChatAttachmentMessages } from "./use-chat-attachments";
import { useFileDrop } from "./use-file-drop";
import { useLocalFiles } from "./use-local-files";
import { DropOverlay } from "./drop-overlay";
import { MAX_PHOTOS_PER_MESSAGE } from "@/lib/projects/chat-photos";
import type { EtiquetasDeRespuesta } from "../agent-reply-card";
import type { StoredChatTurn } from "@/lib/projects/types";
import { ChatComposer } from "./chat-composer";
import { SecretDialog } from "./secret-dialog";
import { functionSecretsAvailable } from "@/lib/workspace-v2/function-secrets-request";
import type { FoundSecret } from "@/lib/apps/env/secret-patterns";
import { ChatHeader } from "./chat-header";
import { CHATS_SIDEBAR_WIDTH, ChatSessionsList } from "./chat-sessions-list";
import { useChatSessions, type ChatSessions } from "./use-chat-sessions";
import { useLocalChats } from "./use-local-chats";
import type { LocalBox, LocalHistory } from "./runtime/types";
import { useSubagentWake } from "./use-subagent-wake";
import { ScheduledTasksMenu } from "./scheduled-tasks-menu";
import { inicialDe, LenTurn, UserMessage } from "./chat-turn";
import { EarlierTurns } from "./earlier-turns";
import { LiveBar } from "./live-bar";
import { GoalCardView } from "./goal-card";
import { isRunning, liveStatus } from "./live-status";
import type { AttachedFile } from "@/lib/projects/chat-files";
import { useAgentChat, type AttachedImage, type PendingAttachments } from "./use-agent-chat";
import { useLocalMenus } from "./use-local-menus";
import { useMentionIndex } from "./use-mention-index";
import type { IncomingMention } from "@/lib/mentions/types";
import { useScheduledTasks } from "./use-scheduled-tasks";
import { setChatLayout, setChatsSidebarOpen, useChatLayout, useChatsSidebarOpen, useFloatBox, type FloatBox } from "./use-chat-version";
import type { LiveStatus } from "./live-status";
import { subagentsLive } from "./subagents-live";
import { useIsMobile } from "../use-is-mobile";
import { turnosDelHilo } from "@/lib/workspace-v2/turnos-del-hilo";
import { abrirEnElCodigo } from "@/lib/workspace-v2/abrir-fichero";
import { useTurnFeedback } from "./use-turn-feedback";
import { useGenteDelChat } from "./use-gente-del-chat";
import { useSondeoDelEquipo } from "./use-sondeo-del-equipo";
import { MensajeDelEquipo } from "./mensaje-del-equipo";
import { GenteDelChat } from "./gente-del-chat";
import { LineaDeDestino } from "./linea-de-destino";
import { destinoDe, permitido } from "@/lib/workspace-v2/destino-del-mensaje";
import { colorDePersona } from "@/lib/workspace-v2/menciones";
import type { LatestTurn } from "@/lib/workspace-v2/app-birth";
import { ChatHostProvider, useChatHost, type ChatHost, type EarlierPart, type LocalBelowProps } from "./chat-host";
import type { PideNacer } from "./nace-como";
import { useHostDrops } from "./use-host-drops";
import { useChatProposals } from "./use-chat-proposals";
import { canEdit, EditMessage, WentBackNote } from "./edit-message";
import { useUnsent } from "./unsent";
import { useToolCards } from "../tools/use-tool-cards";
import type { AssistantView } from "@/lib/assistants/view";
import { activityOf } from "../assistant/activity";
import { AssistantFigure } from "../assistant/figure";
import { LiveFigure } from "../assistant/live-figure";
import { tintStyle } from "@/lib/figure/tint";
import {
  MAX_QUOTES,
  formatQuotedText,
  normalizeQuoteSnippet,
  parseBtwCommand,
} from "@/lib/agent/side-question";
import { SelectionToolbar } from "./selection-toolbar";
import { SideQuestionPanel } from "./side-question-panel";
import { useSideQuestion, type SideQuoteItem } from "./use-side-question";

export interface NewChatPanelProps {
  flatProjectId?: string;
  flatProjectHtml?: string;
  flatProjectPage?: string | null;
  onFlatHtmlUpdate?: (newHtml: string, page?: string | null, untrusted?: boolean) => void;
  flatProjectChat?: StoredChatTurn[];
  /** The chat `flatProjectChat` is of (an `agentChats` id; null = none yet, spec local 2026-11-28-varios-chats-como-claude-code). */
  chatId?: string | null;
  onChatChange?: () => void;
  onRedesigningChange?: (active: boolean) => void;
  /** Ver `AgentChatOptions.onLatestTurnChange`. */
  onLatestTurnChange?: (turn: LatestTurn | null) => void;
  /** El turno de un «Aplicar» del modo Diseño acabó (`useAgentChat`). */
  onDesignSettled?: (ok: boolean) => void;
  projectLoading?: boolean;
  sectionSelectMode?: boolean;
  onToggleSectionSelect?: (active: boolean) => void;
  /** A click on the canvas that became a mention (spec local 2026-10-27): the panel puts it in the draft. */
  incomingMention?: IncomingMention | null;
  onIncomingMentionConsumed?: () => void;
  pendingDraft?: string | null;
  pendingDraftAutoSend?: boolean;
  onPendingDraftConsumed?: () => void;
  /** Ver `AgentChatOptions.pendingAttachments`. */
  pendingAttachments?: PendingAttachments | null;
  /** Ver `AgentChatOptions.pendingDraftAdds`. */
  pendingDraftAdds?: boolean | undefined;
  pendingDraftInstead?: string | undefined;
  /** Files a local host puts in the box with `pendingDraft`. */
  pendingFiles?: readonly AttachedFile[] | undefined;
  pendingImages?: readonly AttachedImage[] | undefined;
  /** Ver `AgentChatOptions.delivery`. */
  delivery?: string | undefined;
  /** Hears whether there is something in the box that hasn't been sent. */
  onBox?: ((filled: boolean) => void) | undefined;
  /** The host keeps what isn't sent. Null: the box is empty. */
  onKeep?: ((box: LocalBox | null) => void) | undefined;
  /** El proyecto es una app: la caja vacía habla de la app. */
  esApp?: boolean;
  /** The app is a game (`data.game`, with games on): the empty chat and the composer talk about the game. */
  esJuego?: boolean;
  /** En el móvil el panel tapa la pantalla: la ✕ de la cabecera lo cierra. */
  onClose?: () => void;
  /** Un lector del proyecto compartido: lee la conversación, no escribe. */
  soloLectura?: boolean;
  /** The conversation takes the workspace center: the project has nothing to look at yet (no page, no app, no
   *  deliverable), as Claude keeps the chat in the middle until an artifact exists. Docked, centered at a reading
   *  width, and with no way to float it off an empty screen. */
  centered?: boolean;
  /** When true, the «Chats» sidebar opens as an overlay drawer over the chat rather than taking width from the canvas. */
  chatsOverlay?: boolean;
  /** Opens the Publish modal: Len Watch's Approve sends there when a publish gate needs a review. */
  onOpenPublish?: () => void;
  /** THE PERSON'S OWN ASSISTANT (spec local 2026-11-06-asistente-propio, §4.6): the panel is its place — its name and
   *  figure instead of Len's, its conversation, and none of Len's project chrome (team, Len Watch, event cards). */
  assistant?: AssistantView;
  /** Something else is the screen's one live figure now (the creator, open over her place): hers waits. */
  figurePaused?: boolean;
  /** The line under Len's box, where his own speaks of a page to publish and there is none (the person's space, spec
   *  local 2026-11-19-agentes-para-todos, §6.2). An assistant's place keeps hers. */
  disclaimer?: string;
  /** What the box says before anything is written, and the empty screen, where Len’s speak of a page and there is none
   *  (the person’s space: agents). An assistant’s place keeps hers. */
  placeholder?: string;
  emptyState?: EmptyContent;
  /** Under the box, over its last line. */
  underBox?: ReactNode;
  /** Ver `AgentChatOptions.birth`. */
  birth?: PideNacer | undefined;
  /** No page here (the person's space): an answer that changed nothing doesn't say «the page didn't change». An
   *  assistant's place is the same without it. */
  noPage?: boolean;
}

/** An empty chat’s title, subtitle and chips, given by the caller: each chip shows its label and fills its text. */
export interface EmptyContent {
  readonly title: string;
  readonly subtitle: string;
  readonly suggestions: readonly { readonly key: string; readonly label: string; readonly text: string }[];
}

const SUGGESTIONS = ["photos", "form", "mobile", "publish"] as const;
/** In the center, the conversation keeps a reading width (760 px) and the rest is margin. */
const CENTERED_PADDING = "px-[max(1rem,calc((100%_-_760px)/2))]";
// En una app no hay portada ni formulario de contacto: sus datos y su login.
const APP_SUGGESTIONS = ["data", "login", "mobile", "publish"] as const;
// A game is born without a backend: its screens, playing it on a phone, a test
// that is playing it (the skill's method), and publishing.
const GAME_SUGGESTIONS = ["screens", "touch", "play", "publish"] as const;

export function ChatPanelView(props: NewChatPanelProps) {
  const { flatProjectId, onFlatHtmlUpdate, projectLoading = false } = props;
  const local = useChatHost()?.kind === "local";
  if (flatProjectId && onFlatHtmlUpdate) {
    // La charla es una para todo el sitio; cambiar de página o de agente remonta el panel
    // (como el de hoy) y la convergencia la vuelve a traer entera.
    const Chats = local ? LocalChat : ChatsAndView;
    return <Chats {...props} projectId={flatProjectId} onLocalUpdate={onFlatHtmlUpdate} />;
  }
  return <NoProject loading={projectLoading} />;
}

/** THE CHATS (spec local 2026-11-28-varios-chats-como-claude-code): which chat the panel shows, and the list to switch.
 *  The parent's history is its first chat's; a chat opened from the list brings its own. Switching remounts the view;
 *  the chat a first turn lands in is adopted without. */
function ChatsAndView(props: NewChatPanelProps & { projectId: string; onLocalUpdate: NonNullable<NewChatPanelProps["onFlatHtmlUpdate"]> }) {
  const chats = useChatSessions(props.assistant ? { assistantId: props.assistant.id } : { projectId: props.projectId }, props.chatId ?? null);
  const { onChatChange } = props;
  const refresh = chats.refresh;
  const whenChanged = useCallback(() => {
    onChatChange?.();
    void refresh();
  }, [onChatChange, refresh]);
  useSubagentWake(props.projectId, whenChanged);
  // The parent's history only until the open chat brought its own (final review I4): once it has, a parent reload of
  // another chat (the fallback moved) never shows here.
  const history = chats.open.history ?? (chats.open.slot > 0 ? [] : props.flatProjectChat);
  // The parent now speaks of another chat than the open one: fetch the open one's.
  const parentChat = props.chatId ?? null;
  useEffect(() => {
    if (chats.open.id && parentChat && parentChat !== chats.open.id) void refresh();
  }, [parentChat, chats.open.id, refresh]);
  return (
    <AgentChatView
      key={`${props.projectId}:${props.flatProjectPage ?? ""}:${props.assistant?.id ?? ""}:${chats.open.slot}`}
      {...props}
      flatProjectChat={history}
      onChatChange={whenChanged}
      chats={chats}
    />
  );
}

/** One conversation, in memory: a local host that keeps no history. */
const LOCAL_CHAT: ChatSessions = {
  sessions: null,
  open: { id: null, history: null, startsWith: null, slot: 0 },
  openChat: async () => {},
  create: async () => null,
  ensurePersisted: async () => null,
  rename: async () => {},
  remove: async () => "error",
  adopt: () => {},
  refresh: async () => {},
  reload: async () => {},
};

function LocalChat(props: NewChatPanelProps & { projectId: string; onLocalUpdate: NonNullable<NewChatPanelProps["onFlatHtmlUpdate"]> }) {
  const host = useChatHost();
  return host?.kind === "local" && host.history ? (
    <LocalChats {...props} host={host} history={host.history} />
  ) : (
    <AgentChatView key={props.projectId} {...props} chats={LOCAL_CHAT} />
  );
}

const NoBar = () => null;

/** The conversations a local host keeps. One that is still working stays mounted, out of sight, when another is opened:
 *  its turn lives in its view, and leaving it would stop it. */
function LocalChats({
  host,
  history,
  ...props
}: NewChatPanelProps & {
  projectId: string;
  onLocalUpdate: NonNullable<NewChatPanelProps["onFlatHtmlUpdate"]>;
  host: Extract<ChatHost, { kind: "local" }>;
  history: LocalHistory;
}) {
  const { runtime, views, chats, started, box } = useLocalChats(history, host.runtime, host);
  const inner = useMemo(() => ({ ...host, runtime }), [host, runtime]);
  // The host's bar and side are one, and so is what is dropped on its window: they speak of the conversation on screen.
  const unseen = useMemo(() => ({ ...inner, ...(host.Bar ? { Bar: NoBar } : {}), ...(host.Sidebar ? { Sidebar: NoBar } : {}), files: undefined, onTurns: undefined }), [host.Bar, host.Sidebar, inner]);
  if (views.length === 0) return <NoProject loading />;
  return (
    <>
      {views.map((v) => (
        <div key={v.slot} hidden={v.id !== chats.open.id} className="h-full">
          <ChatHostProvider value={v.id === chats.open.id ? inner : unseen}>
          <AgentChatView {...props} earlier={v.earlier} delivery={v.delivery} onBox={(filled) => box(v.id, filled)} onKeep={history.keepBox && ((its) => { if (!v.start) history.keepBox!(v.id, its); })} {...(v.id !== chats.open.id ? { pendingDraft: null } : v.start ? { pendingDraft: v.start.draft, pendingFiles: v.start.files, pendingImages: v.start.images, ...(v.start.adds ? { pendingDraftAdds: true, pendingDraftInstead: v.start.instead } : {}), onPendingDraftConsumed: () => started(v.id) } : {})} flatProjectChat={v.turns} chats={v.id === chats.open.id ? chats : { ...chats, open: { ...chats.open, id: v.id } }} />
          </ChatHostProvider>
        </div>
      ))}
    </>
  );
}

function NoProject({ loading }: { loading: boolean }) {
  const t = useTranslations("panelsChat");
  if (loading) {
    return (
      <div className="nc flex h-full flex-col bg-side">
        <div className="h-11 border-b bd" />
        <div className="flex-1 space-y-3 px-4 py-5">
          <div className="ml-auto h-9 w-1/2 animate-pulse rounded-2xl bg-[color:var(--hover)]" />
          <div className="h-3 w-5/6 animate-pulse rounded bg-[color:var(--hover)]" />
          <div className="h-3 w-3/5 animate-pulse rounded bg-[color:var(--hover)]" />
        </div>
        <div className="px-3 pb-3">
          <div className="h-[92px] animate-pulse rounded-[16px] bg-[color:var(--hover)]" />
        </div>
      </div>
    );
  }
  return (
    <div className="nc flex h-full items-center justify-center bg-side px-6 py-8 text-center">
      <div className="max-w-[240px]">
        <CaraDeLen estado="reposo" props="compact" className="mx-auto mb-3 h-12 w-12" />
        <p className="text-[12.5px] leading-relaxed fg-muted">{t("noProject.title")}</p>
        <p className="mt-1.5 text-[11.5px] leading-relaxed fg-faint">{t("noProject.subtitle")}</p>
      </div>
    </div>
  );
}

function AgentChatView({
  projectId,
  centered = false,
  chatsOverlay = false,
  flatProjectHtml = "",
  flatProjectPage = null,
  onLocalUpdate,
  flatProjectChat,
  onChatChange,
  onRedesigningChange,
  onLatestTurnChange,
  onDesignSettled,
  sectionSelectMode = false,
  onToggleSectionSelect,
  incomingMention = null,
  onIncomingMentionConsumed,
  pendingDraft = null,
  pendingDraftAutoSend = false,
  pendingDraftAdds,
    pendingDraftInstead,
  onPendingDraftConsumed,
  pendingAttachments = null,
  pendingFiles,
  pendingImages,
  delivery,
  onBox,
  onKeep,
  esApp = false,
  esJuego = false,
  onClose,
  soloLectura = false,
  onOpenPublish,
  assistant,
  figurePaused,
  disclaimer,
  placeholder,
  emptyState,
  underBox,
  birth,
  noPage = false,
  chats,
  earlier = [],
}: NewChatPanelProps & {
  projectId: string;
  onLocalUpdate: NonNullable<NewChatPanelProps["onFlatHtmlUpdate"]>;
  chats: ChatSessions;
  earlier?: readonly EarlierPart[] | undefined;
}) {
  const t = useTranslations("panelsChat");
  const tAgent = useTranslations("wsPage.agent");
  const toast = useToast();
  const host = useChatHost();
  const local = host?.kind === "local" ? host : null;
  const web = host?.kind === "web" ? host : null;
  const Bar = host?.Bar;
  const asides = !local && web?.sideQuestions !== false;
  // What the hooks below read from the server: nothing, in a local host.
  const serverProjectId = local ? null : projectId;
  // Who answers, when it isn't Len.
  const speaker = assistant
    ? { name: assistant.name, face: <AssistantFigure look={assistant.look} size={18} /> }
    : local
      ? { ...local.agent, plain: true }
      : null;
  // UN PDF EN EL CHAT (26/10): se elige, se sube y queda como ficha; Len lo lee con Read.
  const pdfInput = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // SKILLS (spec local 2026-10-26-len-skills): what the `/` menu offers, asked once per project.
  const [skills, setSkills] = useState<readonly MenuSkill[]>([]);
  useEffect(() => {
    if (!serverProjectId) return;
    let vivo = true;
    fetch(`/api/projects/${encodeURIComponent(serverProjectId)}/skills`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { skills?: unknown } | null) => {
        if (vivo && Array.isArray(j?.skills)) setSkills(j.skills as MenuSkill[]);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [serverProjectId]);
  const skillsWithCommands = useMemo<readonly MenuSkill[]>(() => {
    if (soloLectura || !asides) return skills;
    if (skills.some((s) => s.name === "btw")) return skills;
    return [
      ...skills,
      { name: "btw", description: t("composer.skillDescriptions.btw"), scope: "bundled" },
    ];
  }, [skills, soloLectura, asides, t]);
  // `@Len` DESDE UN HILO DEL CÓDIGO: el servidor ya empezó el turno; aquí se
  // pinta en marcha y se sigue (lib/workspace-v2/turnos-del-hilo.ts).
  const turnoDelHilo = useSyncExternalStore(
    turnosDelHilo.subscribe,
    () => turnosDelHilo.primero(projectId),
    () => null,
  );
  const tSidebar = useTranslations("wsChrome");
  // An app is born in the PROJECT's first turn, not in each chat's: a new chat (✎) of a project that already has
  // another chat continues the app that is there, and the canvas keeps showing it instead of the birth workshop.
  const otherChats = chats.open.slot > 0 || (chats.sessions?.some((s) => s.id !== chats.open.id) ?? false);
  const otherChatsRef = useRef(otherChats);
  otherChatsRef.current = otherChats;
  const latestTurnOfProject = useMemo(
    () =>
      onLatestTurnChange
        ? (turn: LatestTurn | null) =>
            onLatestTurnChange(turn && turn.isFirst && otherChatsRef.current ? { ...turn, isFirst: false } : turn)
        : undefined,
    [onLatestTurnChange],
  );
  // A chat another one opened (spec local 2026-12-24-chats-hijos): the mode it runs in, and the way back.
  const thisChat = chats.sessions?.find((s) => s.id === chats.open.id);
  const parent = thisChat?.parentId ? chats.sessions?.find((s) => s.id === thisChat.parentId) : undefined;
  const openedFrom = local ? local.openedFrom : parent && { title: parent.title, open: () => void chats.openChat(parent.id) };
  // A chat whose last message went to the free Len opens on it again: on Len, the next one would spend credits unseen.
  const childMode = thisChat?.mode === "free" ? "free" : thisChat?.parentId && (thisChat.mode === "mini" || thisChat.mode === "dynamis") ? thisChat.mode : null;
  const chat = useAgentChat({
    runtime: local?.runtime,
    teamBody: web?.localTeam?.body,
    birth,
    page: flatProjectPage,
    projectId,
    projectHtml: flatProjectHtml,
    onLocalUpdate,
    initialChat: flatProjectChat,
    onChatChange,
    onRedesigningChange,
    onLatestTurnChange: latestTurnOfProject,
    onDesignSettled,
    pendingDraft,
    pendingDraftAutoSend,
    pendingDraftAdds,
    pendingDraftInstead,
    onPendingDraftConsumed,
    pendingAttachments,
    pendingFiles,
    pendingImages,
    delivery,
    ...(assistant ? { assistantId: assistant.id } : {}),
    conversationId: chats.open.id,
    newChatDraft: chats.open.draft === true && chats.open.id === null,
    onConversation: chats.adopt,
    chatMode: childMode,
  });
  const quoteSeq = useRef(0);
  const [quotes, setQuotes] = useState<readonly SideQuoteItem[]>([]);
  const addQuote = useCallback(
    (rawSnippet: string) => {
      const snippet = normalizeQuoteSnippet(rawSnippet);
      if (!snippet) return;
      setQuotes((prev) => [...prev, { id: ++quoteSeq.current, text: snippet }].slice(-MAX_QUOTES));
      queueMicrotask(() => chat.taRef.current?.focus());
    },
    [chat.taRef],
  );
  const removeQuote = useCallback((id: number) => {
    setQuotes((prev) => prev.filter((q) => q.id !== id));
  }, []);
  const sideQuestion = useSideQuestion({
    projectId,
    conversationId: chats.open.id,
    ...(assistant ? { assistantId: assistant.id } : {}),
    page: flatProjectPage,
    effort: chat.esfuerzo,
    mode: chat.mode,
    onAdoptConversation: chats.adopt,
    onOpenForkedChat: chats.openChat,
  });
  const openPeerChat = useCallback(
    (targetChatId: string, fromProjectId?: string) => {
      if (!targetChatId) return;
      if (local) return local.onOpenChat?.(targetChatId);
      if (!fromProjectId || fromProjectId === projectId) {
        void chats.openChat(targetChatId);
        return;
      }
      window.location.assign(`/new?project=${encodeURIComponent(fromProjectId)}&chatId=${encodeURIComponent(targetChatId)}`);
    },
    [chats, projectId, local],
  );
  // Paso 2b: when arriving via a cross-project peer link (`/new?project=<id>&chatId=<chat>`), open that exact chat
  // and clear `chatId` from the address bar so a later reload stays on whichever chat the user switched to.
  useEffect(() => {
    if (local || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const requested = url.searchParams.get("chatId");
    if (!requested) return;
    if (requested !== chats.open.id) {
      void chats.openChat(requested);
    }
    url.searchParams.delete("chatId");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    // Only on initial project load; subsequent chat switches are user-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  const { seguirTurnoDelHilo } = chat;
  // DROP, PASTE OR PICK (spec local 2026-10-27-chat-drop-and-images): every way in uploads the same way.
  const attachMessages = useMemo<ChatAttachmentMessages>(
    () => ({
      notSupported: (names) => t("composer.dropNotSupported", { names }),
      tooBig: (names) => t("composer.dropTooBig", { names }),
      limit: (count) => t("composer.dropLimit", { count }),
      failed: (name) => t("composer.fileFailedNamed", { name }),
    }),
    [t],
  );
  const attach = useChatAttachments({
    projectId,
    images: chat.attachedImages,
    setImages: chat.setAttachedImages,
    files: chat.attachedFiles,
    setFiles: chat.setAttachedFiles,
    notify: toast.error,
    messages: attachMessages,
  });
  const drop = useFileDrop({ enabled: !soloLectura && !local, onFiles: attach.addFiles });
  const dragged = useHostDrops({ onDrops: soloLectura ? undefined : web?.onDrops, onFiles: attach.addFiles, notify: toast.error, messages: attachMessages });
  const Plus = local?.Plus;
  const localFiles = useLocalFiles({
    host: local?.files,
    chat: chats.open.id,
    images: chat.attachedImages,
    files: chat.attachedFiles,
    setImages: chat.setAttachedImages,
    setFiles: chat.setAttachedFiles,
    onLeftOut: (count) => toast.error(attachMessages.limit(count)),
    onFailed: (name) => toast.error(attachMessages.failed(name)),
  });
  // THE CHAT'S «@» (spec local 2026-10-27): the index of what can be pointed at,
  // revalidated when a turn ends (Len may have changed the files) and when the
  // box gets focus; and the clicks on the canvas that become mentions.
  const mentionIdx = useMentionIndex(soloLectura ? null : serverProjectId);
  const localMenus = useLocalMenus(local?.menus, chats.open.id, chat.draft);
  const mentionIndex = localMenus ? localMenus.index : mentionIdx.ready ? { entries: mentionIdx.entries, files: mentionIdx.files } : null;
  const refreshMentions = mentionIdx.refresh;
  const wasBusy = useRef(chat.busy);
  useEffect(() => {
    if (wasBusy.current && !chat.busy) refreshMentions();
    wasBusy.current = chat.busy;
  }, [chat.busy, refreshMentions]);
  // «CREAR» (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): the cards under Len's answers stay current
  // while the chat is open — the creation runs in the background.
  useToolCards(serverProjectId, chat.busy);
  useChatProposals(assistant || local ? null : chats.open.id, chat.busy, () => void chats.reload());
  useEffect(() => {
    const box = chat.taRef.current;
    if (!box) return;
    box.addEventListener("focus", refreshMentions);
    return () => box.removeEventListener("focus", refreshMentions);
  }, [chat.taRef, refreshMentions]);
  const { addMention, setMentions } = chat;
  useEffect(() => {
    if (!incomingMention) return;
    if (incomingMention.labelInDraft) setMentions((m) => [...m, incomingMention.ref]);
    else addMention(incomingMention.ref);
    chat.taRef.current?.focus();
    onIncomingMentionConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingMention?.id]);
  // EDGE FUNCTIONS (spec local 2026-10-11, Parte 4): una clave en el mensaje se
  // guarda como secreto en vez de mandársela a Len. Se pregunta UNA vez si el
  // servidor guarda secretos (sin funciones, el compositor manda como siempre).
  const [secretoAGuardar, setSecretoAGuardar] = useState<FoundSecret | null>(null);
  const secretosDisponibles = useRef<Promise<boolean> | null>(null);
  const secretGuard = useMemo(
    () =>
      soloLectura || local
        ? undefined
        : {
            available: () => (secretosDisponibles.current ??= functionSecretsAvailable(projectId)),
            onSaveAsSecret: (f: FoundSecret) => setSecretoAGuardar(f),
          },
    [projectId, soloLectura, local],
  );
  useEffect(() => {
    if (!turnoDelHilo) return;
    turnosDelHilo.recogido(projectId, turnoDelHilo);
    seguirTurnoDelHilo(turnoDelHilo);
  }, [turnoDelHilo, projectId, seguirTurnoDelHilo]);
  const feedback = useTurnFeedback(serverProjectId);
  // The clock of the project's scheduled tasks (spec local 2026-10-29-tareas-programadas, §7.8).
  // An agent's place lists only its own tasks; Len's chat, Len's (spec local 2026-11-19-agentes-para-todos, §6.4).
  const scheduled = useScheduledTasks(serverProjectId, chat.busy, assistant?.id);
  const [settledConfirms, setSettledConfirms] = useState<ReadonlySet<string>>(() => new Set());
  const initial = inicialDe(web?.person);

  const relativeTime = useCallback(
    (ms: number) => {
      const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (s < 5) return t("relativeTime.justNow");
      if (s < 60) return t("relativeTime.seconds", { count: s });
      const m = Math.floor(s / 60);
      if (m < 60) return t("relativeTime.minutes", { count: m });
      const h = Math.floor(m / 60);
      if (h < 24) return t("relativeTime.hours", { count: h });
      return t("relativeTime.days", { count: Math.floor(h / 24) });
    },
    [t],
  );

  const replyLabels = useMemo<EtiquetasDeRespuesta>(
    () => ({
      titulo: (con) => tAgent("respuesta.titulo", { con }),
      tituloSinNombre: tAgent("respuesta.tituloSinNombre"),
      nota: tAgent("respuesta.nota"),
      enviar: tAgent("respuesta.enviar"),
      enviando: tAgent("respuesta.enviando"),
      enviado: tAgent("respuesta.enviado"),
      correo: tAgent("respuesta.correo"),
      whatsapp: tAgent("respuesta.whatsapp"),
      copiar: tAgent("respuesta.copiar"),
      copiado: tAgent("respuesta.copiado"),
      asunto: tAgent("respuesta.asunto"),
      error: tAgent("respuesta.error"),
    }),
    [tAgent],
  );

  const status = liveStatus(chat.latest, {
    busy: chat.busy,
    settledConfirms,
    cancelledText: t("errors.cancelled"),
  });
  // LEN'S SUBAGENTS still working in this project: the bar says so, also after his turn ended.
  const subagentsRunning = useSyncExternalStore(subagentsLive.subscribe, () => subagentsLive.runningCount(projectId), () => 0);
  // ANCLADO, FLOTANTE O MINIMIZADO. En el móvil, siempre anclado: el panel ya
  // ocupa la pantalla entera.
  const isMobile = useIsMobile();
  const storedLayout = useChatLayout();
  const layout = isMobile || centered ? "docked" : storedLayout;
  // EL FLOTANTE SE PLIEGA AL INPUT (2026-10-20, Jesús): una barra fina con el
  // compositor; el historial sale al enfocar la caja y se vuelve a plegar al
  // hacer clic en la página (`ChatFrame`). Mientras está plegado, lo que dice
  // la barra viva al terminar un turno se queda hasta que lo ves: al abrir el
  // historial ese turno cuenta como visto y la barra vuelve a ser sólo el input.
  const flotante = layout === "floating";
  const [historiaAbierta, setHistoriaAbierta] = useState(false);
  const plegado = flotante && !historiaAbierta;
  // The «Chats» column: docked beside the chat on wide screens; overlay drawer over the chat when space is tight
  // (phones, laptops, split windows) so opening Chats never squeezes the canvas.
  const chatsSidebarStored = useChatsSidebarOpen();
  const overlayChats = isMobile || chatsOverlay || flotante;
  const [chatsOverlayOpen, setChatsOverlayOpen] = useState(false);
  const ChatsList = host?.Sidebar ?? ChatSessionsList;
  const boxNow = useRef<ReturnType<LocalBelowProps["look"]>>({ text: "", files: chat.attachedFiles, images: chat.attachedImages, begun: false });
  const lost = local && chat.latest?.status === "error" ? chat.latest : null;
  boxNow.current = { text: chat.draft, files: chat.attachedFiles, images: chat.attachedImages, begun: chat.latest != null, ...(lost ? { failed: { text: lost.userText, files: lost.attachedFiles ?? [], images: lost.attachedImages ?? (lost.attachedImage ? [lost.attachedImage] : []) } } : {}) };
  const boxFilled = chat.waiting !== null || chat.draft.trim() !== "" || chat.attachedFiles.length > 0 || chat.attachedImages.length > 0;
  const tellBox = useRef(onBox);
  tellBox.current = onBox;
  useEffect(() => tellBox.current?.(boxFilled), [boxFilled]);
  const tellKeep = useRef(onKeep);
  tellKeep.current = onKeep;
  const { draft: written, attachedFiles: withFiles, attachedImages: withImages, waiting: waits } = chat;
  // What waits for the turn goes first, as it does when it comes back.
  useEffect(() => tellKeep.current?.(boxFilled ? {
    draft: [waits?.text, written].filter((t) => t?.trim()).join("\n\n"),
    files: [...(waits?.files ?? []), ...withFiles],
    images: [...(waits?.images ?? []), ...withImages],
  } : null), [boxFilled, waits, written, withFiles, withImages]);
  useUnsent(
    local || soloLectura ? null : (assistant?.id ?? projectId),
    chats.open.id,
    useMemo(() => ({
      draft: [waits?.text, written].filter((s) => s?.trim()).join("\n\n"),
      files: [...(waits?.files ?? []), ...withFiles],
      images: [...(waits?.images ?? []), ...withImages],
      mentions: [...(waits?.mentions ?? []), ...chat.mentions],
    }), [waits, written, withFiles, withImages, chat.mentions]),
    (its) => {
      // What came with the opening of the chat is what the person asked for last.
      if (pendingDraft || chat.draft.trim()) return;
      chat.setDraft(its.draft);
      chat.setAttachedFiles([...its.files]);
      chat.setAttachedImages([...its.images]);
      chat.setMentions([...its.mentions]);
    },
  );
  const listed = !local || local.history !== undefined;
  const sidebarShown = !plegado && listed && (overlayChats ? chatsOverlayOpen : chatsSidebarStored);
  const showChats = () => (overlayChats ? setChatsOverlayOpen(true) : setChatsSidebarOpen(true));
  const hideChats = () => (overlayChats ? setChatsOverlayOpen(false) : setChatsSidebarOpen(false));
  // Sólo avisa de un turno que se vio correr en esta pestaña: el último de una
  // charla vieja, al recargar, no es noticia.
  const [vistoHasta, setVistoHasta] = useState<string | null>(null);
  const [corrioAqui, setCorrioAqui] = useState<string | null>(null);
  const ultimoId = chat.latest?.id ?? null;
  const corriendo = isRunning(status);
  useEffect(() => {
    if (corriendo) setCorrioAqui(ultimoId);
  }, [corriendo, ultimoId]);
  useEffect(() => {
    if (historiaAbierta) setVistoHasta(ultimoId);
  }, [historiaAbierta, ultimoId]);
  const avisoPendiente = corriendo || status.kind === "waiting" || (corrioAqui === ultimoId && ultimoId !== vistoHasta);
  const settle = useCallback((turnId: string) => {
    setSettledConfirms((s) => new Set(s).add(turnId));
  }, []);

  // EL CHAT DEL EQUIPO (docs/superpowers/specs/2026-10-07-chat-del-equipo-design.md):
  // en un proyecto con miembros, `@persona` sin `@Len` es un mensaje para ella
  // (Len no responde); con `@Len`, un turno como siempre. Sin miembros, nada cambia.
  // The person's own assistant's place has no team: all of it goes to the assistant (spec local 2026-11-06-asistente-propio).
  const equipo = useGenteDelChat(projectId, { off: assistant !== undefined || local !== null });
  const idsDelEquipo = useMemo(() => equipo.gente.map((p) => p.userId), [equipo.gente]);
  const colorDe = useCallback((id: string) => colorDePersona(id, idsDelEquipo), [idsDelEquipo]);
  const destino = destinoDe(chat.draft, equipo.gente, equipo.yo);
  // A quién sugiere el «@» de la caja: la gente menos uno mismo, y Len si puede.
  const mencionables = useMemo(
    () => ({ gente: equipo.gente.filter((p) => p.userId !== equipo.yo), colorDe, conLen: equipo.puedeLen }),
    [equipo.gente, equipo.yo, equipo.puedeLen, colorDe],
  );
  const [errorEquipo, setErrorEquipo] = useState(false);
  // Un mensaje al equipo en vuelo: ni un segundo Enter ni el botón lo repiten.
  const [enviandoEquipo, setEnviandoEquipo] = useState(false);
  const enviandoEquipoRef = useRef(false);
  // La firma que este panel ya conoce: tras enviar se fija aquí, y el sondeo no
  // vuelve a releer por un cambio que acabamos de hacer nosotros.
  const firmaRef = useRef<string | null>(null);
  // Minimizado, el chat sigue montado pero nadie lo ve: no marca nada visto.
  const aLaVista = layout !== "minimized";
  const aLaVistaRef = useRef(aLaVista);
  aLaVistaRef.current = aLaVista;
  const chatAbierto = chats.open.id;
  const leerFirma = useCallback(async (): Promise<string | null> => {
    // The signature of the OPEN chat (spec local 2026-11-28-varios-chats-como-claude-code).
    const enEse = chatAbierto ? `&chat=${encodeURIComponent(chatAbierto)}` : "";
    const r = await fetch(`/api/projects/${encodeURIComponent(projectId)}/chat/mensajes?solo=firma${enEse}`, { cache: "no-store" }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as { firma?: unknown } | null) : null;
    return typeof j?.firma === "string" ? j.firma : null;
  }, [projectId, chatAbierto]);
  const marcarVisto = useCallback(() => {
    void fetch(`/api/projects/${encodeURIComponent(projectId)}/chat/mensajes/vistas`, { method: "POST" }).catch(() => {});
  }, [projectId]);
  // Con el proyecto compartido y el chat abierto, se relee sólo si la firma de
  // la conversación cambió (use-sondeo-del-equipo).
  useSondeoDelEquipo({
    compartido: equipo.compartido,
    soloConfirmado: equipo.yo !== null && !equipo.compartido,
    leerFirma,
    alCambiar: () => {
      onChatChange?.();
      // Lo que llega con el chat a la vista, visto queda (el punto del carril).
      if (aLaVistaRef.current) marcarVisto();
    },
    ocupado: () => chat.busy,
    firmaRef,
  });
  // Ver el chat ve las menciones (el punto del carril se apaga): al abrirlo, y
  // al volver de minimizado.
  useEffect(() => {
    if (equipo.compartido && aLaVista) marcarVisto();
  }, [equipo.compartido, aLaVista, marcarVisto]);
  const enviarAlEquipo = async (textoAEnviar: string, onEnviado?: () => void): Promise<boolean> => {
    if (destino.tipo !== "personas") return false;
    if (enviandoEquipoRef.current) return true;
    enviandoEquipoRef.current = true;
    setEnviandoEquipo(true);
    setErrorEquipo(false);
    try {
      const targetChatId = chats.open.id ?? (chats.open.draft ? await chats.ensurePersisted() : null);
      const r = await fetch(`/api/projects/${encodeURIComponent(projectId)}/chat/mensajes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          // The team's message goes in the OPEN chat (spec local 2026-11-28-varios-chats-como-claude-code).
          ...(targetChatId ? { conversationId: targetChatId } : {}),
          texto: textoAEnviar,
          menciones: destino.personas.map((p) => p.userId),
          idioma: document.documentElement.lang || undefined,
          // La foto adjunta viaja con el mensaje, como un adjunto en Slack.
          ...(chat.attachedImages.length > 0 ? { fotos: chat.attachedImages } : {}),
        }),
      }).catch(() => null);
      if (!r?.ok) {
        setErrorEquipo(true);
        return true;
      }
      onEnviado?.();
      chat.setDraft("");
      // A message to people carries its mentions as their labels, nothing more (spec §6.1).
      chat.setMentions([]);
      chat.setAttachedImage(null);
      // La firma nueva es nuestra: el sondeo no tiene que releer por ella.
      firmaRef.current = await leerFirma();
      onChatChange?.();
      return true;
    } finally {
      enviandoEquipoRef.current = false;
      setEnviandoEquipo(false);
    }
  };
  const enviar = async () => {
    const btw = !soloLectura && asides ? parseBtwCommand(chat.draft) : null;
    if (btw !== null) {
      const quoteTexts = quotes.map((q) => q.text);
      chat.setDraft("");
      if (quoteTexts.length > 0) setQuotes([]);
      if (btw.question) {
        void sideQuestion.ask(btw.question, quoteTexts);
      } else {
        sideQuestion.openPanel(quoteTexts);
      }
      return;
    }
    const hasQuotes = quotes.length > 0;
    const textoConCitas = hasQuotes ? formatQuotedText(quotes.map((q) => q.text), chat.draft) : chat.draft;
    const clearQuotes = hasQuotes ? () => setQuotes([]) : undefined;
    if (equipo.compartido) {
      if (!permitido(destino, equipo.puedeLen)) return;
      if (await enviarAlEquipo(textoConCitas, clearQuotes)) return;
    }
    // What the visuals shared goes with it, from the chat itself (spec local 2026-11-22-visuales-de-verdad).
    chat.submit(hasQuotes ? textoConCitas : undefined, clearQuotes);
  };
  const onTurns = host?.onTurns;
  useEffect(() => onTurns?.(chat.turns), [onTurns, chat.turns]);
  // Los mensajes entre personas no son turnos: la pregunta de Len la contesta
  // su turno siguiente, no lo que se digan dos personas en medio.
  const siguienteDeLen = (i: number) => chat.turns.slice(i + 1).find((x) => x.tipo !== "persona");

  // Her figure does what her turn is doing (spec local 2026-11-10-figuras-del-asistente, §5.4), and there is one
  // alive per screen: the one that heads her place.
  const lastTurn = chat.turns[chat.turns.length - 1];
  const herActivity = activityOf({
    failed: lastTurn?.status === "error",
    toolRunning: lastTurn?.status === "streaming" && (lastTurn.actions ?? []).some((a) => a.status === "running"),
    streaming: lastTurn?.status === "streaming" && lastTurn.assistantReasoning.length > 0,
    waiting: chat.busy,
    typing: chat.draft.trim() !== "",
  });
  const herFigureOn = !figurePaused && !plegado;

  const chatColumn = (
    <div
      ref={panelRef}
      className={`nc relative flex h-full min-h-0 flex-col bg-side ${flotante && !sidebarShown ? "rounded-[22px]" : ""} ${assistant ? "assistant-tint" : ""}`}
      {...((local || Bar) && chat.turns.length === 0 && earlier.length === 0 ? { "data-chat-empty": "" } : {})}
      // Her color tints her chat (§2.4): her owner's bubbles, the send button and this header (tokens.css).
      {...(assistant ? { style: tintStyle(assistant.color) as React.CSSProperties } : {})}
      {...drop.handlers}
    >
      {(drop.dragging || localFiles.dragging || dragged) && <DropOverlay label={t("composer.dropHere")} />}
      {Bar && (
        <Bar
          title={chats.sessions?.find((s) => s.id === chats.open.id)?.title ?? ""}
          chatsShown={sidebarShown}
          {...(listed ? { onToggleChats: sidebarShown ? hideChats : showChats, onNewChat: () => void chats.create() } : {})}
          {...(chats.sessions?.some((s) => s.id === chats.open.id)
            ? { onRename: (title: string) => chats.rename(chats.open.id!, title), onDelete: () => chats.remove(chats.open.id!) }
            : {})}
          {...(local ? {} : { extra: <ScheduledTasksMenu scheduled={scheduled} {...(assistant ? { agentName: assistant.name } : {})} onOpenChat={(id) => void chats.openChat(id)} /> })}
        />
      )}
      {assistant ? (
        // Its place: its figure and its name; no conversations and no floating (they are Len's). Her clock is hers: it lists
        // only what she scheduled (spec local 2026-11-19-agentes-para-todos, §6.4), and shows only when there is something.
        // Her figure heads the chat, alive, the only live one of the screen; under it her name and what she is doing.
        <div className="relative flex shrink-0 flex-col items-center px-4 pb-3 pt-4 text-center" data-assistant-header="">
          {!sidebarShown && !Bar && (
            <button
              type="button"
              data-chat-sidebar-show=""
              onClick={showChats}
              aria-label={t("chats.show")}
              title={t("chats.show")}
              className="absolute left-3 top-3 grid h-7 w-7 place-items-center rounded-lg fg-muted hover:bg-elev hover:fg"
            >
              <PanelLeftOpen size={15} />
            </button>
          )}
          {!Bar && (
            <div className="absolute right-3 top-3">
              <ScheduledTasksMenu scheduled={scheduled} agentName={assistant.name} onOpenChat={(id) => void chats.openChat(id)} />
            </div>
          )}
          <LiveFigure look={assistant.look} size={76} activity={herActivity} active={herFigureOn} />
          <p className="mt-1 max-w-full truncate text-[14px] font-semibold fg">{assistant.name}</p>
          <p className="max-w-full truncate text-[11.5px] fg-muted" data-her-status="">
            {herActivity === "thinking" || herActivity === "working" || herActivity === "talking" ? t(`ownAssistant.place.status.${herActivity}`) : t("ownAssistant.place.yours")}
          </p>
        </div>
      ) : Bar ? null : (
        <ChatHeader
          layout={layout}
          onLayout={setChatLayout}
          onClose={onClose}
          closeLabel={tSidebar("sidebar.collapsePanel")}
          noFloat={centered}
          {...(local ? { title: local.agent.name } : {})}
          scheduled={scheduled}
          onOpenChat={(id) => void chats.openChat(id)}
          onShowChats={sidebarShown || !listed ? undefined : showChats}
          showChatsLabel={t("chats.show")}
        />
      )}
      {openedFrom && !plegado && (
        <button
          type="button"
          data-chat-opened-from=""
          onClick={openedFrom.open}
          className="nc-link flex min-w-0 shrink-0 items-center gap-1.5 px-4 py-1.5 text-left text-[12.5px] fg-muted hover:fg"
        >
          <CornerLeftUp size={12} className="shrink-0" />
          <span className="min-w-0 truncate">{t("chats.openedFrom", { chat: openedFrom.title || t("chats.untitled") })}</span>
        </button>
      )}
      {equipo.compartido && !plegado && !assistant && (
        <div className="flex shrink-0 justify-end px-4 py-1">
          <GenteDelChat
            gente={equipo.gente}
            yo={equipo.yo}
            colorDe={colorDe}
            onMencionar={(n) => {
              const d = chat.draft;
              chat.setDraft(`${d}${d && !d.endsWith(" ") ? " " : ""}@${n} `);
              queueMicrotask(() => chat.taRef.current?.focus());
            }}
          />
        </div>
      )}
      {!plegado && !local && <WentBackNote chat={chats.open.id} projectId={projectId} paint={onLocalUpdate} onChanged={() => onChatChange?.()} />}
      {/* The notices scroll on their own: several at once must never push the composer off the screen. */}
      <div data-chat-notices="" className="nice-scroll min-h-0 max-h-[40vh] overflow-y-auto bd [&:not(:empty)]:border-b [&:not(:empty)]:pb-3">
      {!plegado && !assistant && web && (
        <web.parts.Notices projectId={projectId} soloLectura={soloLectura} busy={chat.busy} onOpenPublish={onOpenPublish} onFollowTurn={seguirTurnoDelHilo} />
      )}
      {local?.notice}
      </div>
      {/* Plegado se oculta, no se desmonta: así conserva el scroll y sus
          tarjetas (el Deshacer y el «comparar» viven en memoria). */}
      <div
        ref={chat.scrollRef}
        // A11: la conversación entera; lo de antes llega al acercarse arriba.
        onScroll={(e) => {
          if (e.currentTarget.scrollTop < 200) void chat.loadOlder();
        }}
        className={`nice-scroll min-h-0 flex-1 flex-col gap-7 overflow-y-auto pb-6 pt-5 ${centered ? CENTERED_PADDING : "px-4"} ${plegado ? "hidden" : "flex"}`}>
        {earlier.length > 0 && <EarlierTurns parts={earlier} projectId={projectId} initial={initial} labels={replyLabels} relativeTime={relativeTime} />}
        {chat.turns.length === 0 && assistant ? (
          // Len's suggestions are about building; her place starts empty: her figure heads it and the box below
          // already says «write to her».
          <div className="m-auto" data-assistant-empty="" />
        ) : chat.turns.length === 0 ? earlier.length > 0 ? null : (
          <EmptyState
            disabled={chat.busy}
            sinSugerencias={soloLectura}
            esApp={esApp}
            esJuego={esJuego}
            {...(local ? { face: local.agent.face } : {})}
            {...(emptyState ? { content: emptyState } : {})}
            onPick={(text) => {
              chat.setDraft(text);
              queueMicrotask(() => chat.taRef.current?.focus());
            }}
          />
        ) : (
          chat.turns.map((turn, i) =>
            turn.tipo === "persona" ? (
              <MensajeDelEquipo key={turn.id} turn={turn} gente={equipo.gente} yo={equipo.yo} colorDe={colorDe} projectId={projectId} />
            ) : (
            <div key={turn.id} className="flex flex-col gap-5">
              <UserMessage
                turn={turn}
                initial={initial}
                onAbrirOrigen={(ruta) => abrirEnElCodigo.abrir(projectId, ruta)}
                onAbrirChat={openPeerChat}
                gente={equipo.gente}
                colorDe={colorDe}
                yo={equipo.yo}
                projectId={projectId}
                below={
                  local
                    ? local.Rewind && !chat.busy && <local.Rewind chat={chats.open.id} turn={turn} />
                    : chats.open.id && !soloLectura && !chat.busy && canEdit(turn) && (
                        <EditMessage
                          chat={chats.open.id}
                          owner={assistant?.id ?? projectId}
                          projectId={projectId}
                          turn={turn}
                          onlyChat={Boolean(assistant)}
                          paint={onLocalUpdate}
                          onWent={(id) => void chats.openChat(id).then(() => {
                            void chats.reload();
                            onChatChange?.();
                          })}
                        />
                      )
                }
              />
              <LenTurn
                onOpenChat={openPeerChat}
                turn={turn}
                next={siguienteDeLen(i)}
                isLast={siguienteDeLen(i) === undefined}
                currentPage={flatProjectPage}
                projectId={projectId}
                // Un turno con error no tiene `appliedAt`: su hora es la de cuando
                // empezó (si no, decía «justo ahora» para siempre).
                when={
                  turn.status === "streaming"
                    ? t("relativeTime.justNow")
                    : relativeTime(turn.appliedAt ?? turn.startedAt ?? Date.now())
                }
                vote={feedback.votes[turn.id]}
                labels={replyLabels}
                {...(soloLectura || assistant || local ? {} : { onUndo: chat.handleUndo })}
                // What other chats said isn't sent again: a new message goes on from it.
                {...(local && !turn.userText && turn.peerMessages ? {} : { onRetry: chat.handleRetry })}
                onPublished={chat.handlePublished}
                onInstalled={chat.handleInstalled}
                onConfirmSettled={settle}
                onAnswerQuestion={chat.answerQuestion}
                onDismissQuestion={(id) => void chat.dismissQuestion(id)}
                {...(local
                  ? { onDecide: chat.decidePermission }
                  : {
                      onRate: (rating, reasons, note) => feedback.rate(turn.id, rating, reasons ?? [], note ?? null),
                      onClearRate: () => feedback.clear(turn.id),
                    })}
                goalRunsOn={chat.goal?.activation === "armed" && chat.goal.phase === "active"}
                {...(soloLectura ? {} : { onContinue: chat.continueWith, onVisualState: chat.reportVisualState })}
                esApp={esApp}
                noPage={noPage || Boolean(assistant)}
                {...(speaker ? { speaker } : {})}
              />
              {local?.After && i === chat.turns.length - 1 && turn.status === "applied" && !chat.busy && turn.assistantReasoning.trim() && <local.After chat={chats.open.id} answer={turn.assistantReasoning} />}
              {local?.Cut && i === chat.turns.length - 1 && turn.status === "error" && !chat.busy && <local.Cut chat={chats.open.id} turn={turn.id} />}
            </div>
            ),
          )
        )}
      </div>
      {!plegado && (!soloLectura || equipo.compartido) && (
        <SelectionToolbar
          panelRef={panelRef}
          scrollRef={chat.scrollRef}
          quoteLabel={t("selection.quote")}
          sideQuestionLabel={t("selection.sideQuestion")}
          allowSideQuestion={!soloLectura && asides}
          onQuote={addQuote}
          onSideQuestion={(snippet) => sideQuestion.openPanel([snippet])}
        />
      )}
      <div className={`nc-dock relative z-[2] shrink-0 ${flotante ? "px-2 pb-1 pt-0.5" : centered ? `${CENTERED_PADDING} pb-4 pt-1` : "px-3 pb-3 pt-1"}`}>
        {(!plegado || avisoPendiente) && (
          <LiveBar
            status={status}
            onStop={chat.handleCancel}
            esApp={esApp}
            subagentsRunning={subagentsRunning}
            {...(assistant ? { speaker: { name: assistant.name, face: <AssistantFigure look={assistant.look} size={34} /> } } : local ? { speaker: local.agent } : {})}
          />
        )}
        {/* Pieza 8: el encargo, si hay uno vivo (en marcha, en pausa o atascado). */}
        {chat.goalOffered && !local && (
          <GoalCardView
            goal={chat.goal}
            busy={chat.busy}
            stoppedFor={chat.goalStoppedFor}
            onResume={chat.resumeGoal}
            onClear={() => void chat.clearGoal()}
          />
        )}
        {!soloLectura && asides && (
          <SideQuestionPanel
            state={sideQuestion.state}
            mainBusy={chat.busy}
            speakerName={assistant ? assistant.name : "Len"}
            onChangeDraft={sideQuestion.setDraft}
            onRemoveQuote={sideQuestion.removeQuote}
            onAsk={() => void sideQuestion.ask()}
            onStop={sideQuestion.stop}
            onClearHistory={sideQuestion.clearHistory}
            onFork={() => void sideQuestion.forkToChat()}
            onClose={sideQuestion.closePanel}
          />
        )}
        {/* For the host: closing its window would lose it. */}
        {host && boxFilled && !onKeep && <span hidden data-box-filled="" />}
        {(!local || local.later) && chat.waiting && (
          <div role="status" data-waiting="" className="nc-soft mb-2 flex items-center gap-2 px-3.5 py-2 text-[13.5px]">
            <span className="min-w-0 flex-1">
              <span className="block fg-muted">{local?.later?.waits ?? t("composer.waits", { name: assistant?.name ?? "Len" })}</span>
              <span className="line-clamp-2 fg" title={chat.waiting.text}>{chat.waiting.text}</span>
            </span>
            <button type="button" className="nc-btn nc-btn-sm shrink-0" onClick={chat.takeBack}>{local?.later?.take ?? t("composer.takeBack")}</button>
          </div>
        )}
        {soloLectura && !equipo.compartido ? (
          <p className="nc-soft m-3 px-4 py-3 text-[13.5px] fg-muted" data-solo-lectura="">
            {t("composer.soloLectura")}
          </p>
        ) : (
          <ChatComposer
            skills={localMenus?.commands ?? skillsWithCommands}
            agentCommands={localMenus?.agent}
            quotes={quotes}
            onRemoveQuote={removeQuote}
            value={chat.draft}
            onChange={chat.setDraft}
            onSubmit={() => void enviar()}
            onStop={chat.handleCancel}
            busy={chat.busy}
            textareaRef={chat.taRef}
            comments={chat.comentarios}
            onRemoveComment={chat.removeComentario}
            scopedSelection={null}
            mentionIndex={mentionIndex}
            mentions={chat.mentions}
            onMentionsChange={chat.setMentions}
            sectionSelectMode={sectionSelectMode}
            onToggleSectionSelect={onToggleSectionSelect}
            attachedImage={chat.attachedImage}
            {...(Plus ? { plus: (close: () => void) => <Plus chat={chats.open.id} onFiles={localFiles.pick} onClose={close} /> } : {})}
            {...(local?.Below ? { debajo: <local.Below chat={chats.open.id} look={() => boxNow.current} {...(listed ? { onNewChat: () => void chats.create() } : {})} /> } : {})}
            {...(underBox ? { debajo: underBox } : {})}
            sideQuestions={asides}
            {...(local ? { canSteer: local.later !== undefined, later: local.later?.box } : { onAttachImage: () => chat.setImageModalOpen(true), ...(chat.effortOffered ? { onEffortChange: chat.changeEsfuerzo } : {}) })}
            onClearAttachedImage={() => chat.setAttachedImage(null)}
            attachedImages={chat.attachedImages}
            onRemoveImage={(url) => chat.setAttachedImages((prev) => prev.filter((i) => i.url !== url))}
            projectId={projectId}
            attachedFiles={chat.attachedFiles}
            {...(soloLectura || local ? {} : { onAttachPdf: () => pdfInput.current?.click() })}
            onRemoveFile={(url) => chat.setAttachedFiles(chat.attachedFiles.filter((f) => f.url !== url))}
            pendingUploads={attach.pending}
            onCancelUpload={attach.cancel}
            {...(local ? (local.files ? { onPasteFiles: (pasted: File[]) => void localFiles.paste(pasted) } : {}) : soloLectura ? {} : { onPasteFiles: attach.addFiles })}
            effort={chat.esfuerzo}
            effortLevels={chat.esfuerzoNiveles}
            effortResolvesTo={chat.esfuerzoResuelveA}
            mode={chat.mode}
            {...(chat.modeOffered && !local ? { onModeChange: chat.setMode, modes: chat.modesOffered, freeLeft: chat.freeLeft, onOpenModes: chat.refreshFree } : {})}
            {...(chat.modeOffered && chat.dynamisUpgradeHref ? { dynamisUpgradeHref: chat.dynamisUpgradeHref } : {})}
            planMode={chat.planMode}
            {...(chat.planOffered && !local ? { onTogglePlan: chat.togglePlan } : {})}
            goalChip={chat.goalChip}
            goalAvailable={chat.goalAvailable}
            esApp={esApp}
            esJuego={esJuego}
            {...(chat.goalOffered && !local ? { onToggleGoal: chat.toggleGoalChip } : {})}
            {...(secretGuard ? { secretGuard } : {})}
            compacta={flotante}
            {...(assistant
              ? {
                  placeholder: t("ownAssistant.place.placeholder", { name: assistant.name }),
                  disclaimer: t("ownAssistant.speaker.disclaimer", { name: assistant.name }),
                  effortLabel: t("ownAssistant.composer.effort", { name: assistant.name }),
                }
              : { ...(disclaimer ? { disclaimer } : {}), ...(placeholder ? { placeholder } : {}) })}
            {...(equipo.compartido
              ? {
                  placeholder: t("equipo.placeholder"),
                  mencionables,
                  // Lo que no se va a enviar no se ofrece: un mensaje al equipo
                  // en vuelo, o un lector que le pide algo a Len.
                  bloqueado: enviandoEquipo || !permitido(destino, equipo.puedeLen),
                  debajo: (
                    <>
                      {underBox}
                      <LineaDeDestino destino={destino} puedeLen={equipo.puedeLen} colorDe={colorDe} />
                      {errorEquipo && <p className="px-3 pb-1 text-[11.5px] text-accent">{t("equipo.error")}</p>}
                    </>
                  ),
                  ...(destino.tipo === "personas"
                    ? { etiquetaEnviar: t("equipo.enviarA", { nombre: destino.personas.map((p) => p.nombre).join(", ") }) }
                    : {}),
                }
              : {})}
          />
        )}
      </div>
      {secretoAGuardar && (
        <SecretDialog
          projectId={projectId}
          found={secretoAGuardar}
          onSaved={(name) => {
            chat.setDraft(chat.draft.split(secretoAGuardar.value).join(name));
            setSecretoAGuardar(null);
          }}
          onClose={() => setSecretoAGuardar(null)}
        />
      )}
      {!local && <input
        ref={pdfInput}
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          attach.addFiles(picked);
        }}
      />}
      {web && <web.parts.AssetPicker
        open={chat.imageModalOpen}
        kind={chat.imageModalOpen ? "image" : null}
        projectId={projectId}
        onClose={() => chat.setImageModalOpen(false)}
        onPick={(payload) => {
          // One more photo for the message, up to the limit.
          if (payload.url) {
            const img = { url: payload.url, ...(payload.alt ? { alt: payload.alt } : {}) };
            chat.setAttachedImages((prev) => [...prev.filter((i) => i.url !== img.url), img].slice(0, MAX_PHOTOS_PER_MESSAGE));
          }
          chat.setImageModalOpen(false);
        }}
      />}
    </div>
  );

  // THE «CHATS» COLUMN beside the chat: docked when the viewport has room for Rail + Chats + Chat + Canvas;
  // otherwise an overlay drawer over the chat so the canvas stays wide and responsive.
  const body = (
    <div className={`relative flex h-full min-h-0 bg-side ${flotante ? "overflow-hidden rounded-[22px]" : ""}`}>
      {sidebarShown && (
        <>
          {overlayChats && <button type="button" aria-label={t("chats.hide")} className="absolute inset-0 z-20 bg-black/25" onClick={hideChats} />}
          <aside
            data-chats-sidebar=""
            data-chats-overlay={overlayChats ? "true" : "false"}
            style={{
              ...(isMobile ? {} : { width: CHATS_SIDEBAR_WIDTH, ...(overlayChats ? { maxWidth: "85%" } : {}) }),
              // In overlay mode under glass themes (`--bg-sidebar: transparent` inside `[data-glass-surface]`),
              // use the theme's own opaque tint/fallback so it matches the active theme without bleeding text through.
              ...(overlayChats && !flotante ? { backgroundColor: "var(--glass-tint, var(--glass-fallback, var(--bg-sidebar)))" } : {}),
            }}
            className={
              overlayChats
                ? `absolute inset-y-0 left-0 z-30 border-r bd bg-side shadow-xl ${isMobile ? "w-[82%] max-w-[300px]" : ""}`
                : "shrink-0 border-r bd"
            }
          >
            <ChatsList
              sessions={chats.sessions}
              current={chats.open.id}
              onOpen={(id) => {
                void chats.openChat(id);
                if (overlayChats) hideChats();
              }}
              onCreate={() => {
                void chats.create();
                if (overlayChats) hideChats();
              }}
              onRename={chats.rename}
              onDelete={chats.remove}
              onHide={hideChats}
              relativeTime={relativeTime}
            />
          </aside>
        </>
      )}
      <div className="h-full min-w-0 flex-1">{chatColumn}</div>
    </div>
  );

  return (
    <ChatFrame layout={layout} status={status} expanded={historiaAbierta} onExpandedChange={setHistoriaAbierta}>
      {body}
    </ChatFrame>
  );
}

/** Estirar la caja flotante con las flechas: [ancho, alto] por pulsación. */
const RESIZE_KEYS: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-24, 0],
  ArrowRight: [24, 0],
  ArrowUp: [0, -24],
  ArrowDown: [0, 24],
};

/**
 * EL CHAT ANCLADO, FLOTANTE O MINIMIZADO (plans/new-chat/, del mock). La caja
 * es el MISMO chat en los tres: el árbol tiene siempre la misma forma (el asa y
 * la esquina son huecos `false` cuando está anclado) y sólo cambia la caja con
 * `position: fixed`. Así ni el panel ni sus tarjetas se desmontan al cambiar —se
 * perderían el Deshacer y el «comparar» de los turnos de esta pestaña, y lo que
 * una tarjeta de publicar tuviera a medias—. Se arrastra por la cabecera y se
 * estira por la esquina; minimizado queda la cara de Len en una esquina, con su
 * estado (pensando, te toca…).
 */
function ChatFrame({
  layout,
  status,
  expanded,
  onExpandedChange,
  children,
}: {
  layout: "docked" | "floating" | "minimized";
  status: LiveStatus;
  /** Flotando: con el historial a la vista (si no, sólo la barra del input). */
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslations("panelsChat");
  const [box, setBox] = useFloatBox();
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: FloatBox; kind: "move" | "resize" } | null>(null);
  const start = (kind: "move" | "resize") => (e: ReactPointerEvent<HTMLElement>) => {
    if (!box) return;
    drag.current = { x: e.clientX, y: e.clientY, from: box, kind };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    setBox(
      d.kind === "move"
        ? { ...d.from, x: d.from.x + dx, y: d.from.y + dy }
        : { ...d.from, w: d.from.w + dx, h: d.from.h + dy },
    );
  };
  const end = () => {
    drag.current = null;
  };

  const docked = layout === "docked";
  // Flotando sin caja todavía (la primera pintura, antes de leer la ventana):
  // oculto un instante, pero montado.
  const floating = layout === "floating" && box !== null;
  const waiting = status.kind === "waiting";

  // SE PLIEGA AL HACER CLIC EN LA PÁGINA. Un clic dentro del lienzo no llega a
  // este documento (es otro, en su iframe): lo delata que la ventana pierde el
  // foco y el foco queda en un IFRAME. Lo que se abre encima en un diálogo
  // (la imagen, el secreto) no cuenta como «fuera».
  const onExpandedChangeRef = useRef(onExpandedChange);
  onExpandedChangeRef.current = onExpandedChange;
  useEffect(() => {
    if (!floating) return;
    const fuera = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node) || frameRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[role="dialog"]')) return;
      onExpandedChangeRef.current(false);
    };
    const alLienzo = () => {
      window.setTimeout(() => {
        if (document.activeElement?.tagName === "IFRAME") onExpandedChangeRef.current(false);
      }, 0);
    };
    document.addEventListener("pointerdown", fuera, true);
    window.addEventListener("blur", alLienzo);
    return () => {
      document.removeEventListener("pointerdown", fuera, true);
      window.removeEventListener("blur", alLienzo);
    };
  }, [floating]);
  // La barra se ancla por ABAJO: plegada mide lo que su contenido y, al
  // abrirse, crece hacia arriba hasta el alto de la caja.
  const floatStyle =
    floating && box
      ? {
          left: box.x,
          bottom: Math.max(8, window.innerHeight - (box.y + box.h)),
          width: box.w,
          ...(expanded ? { height: box.h } : {}),
        }
      : undefined;
  return (
    <>
      <div
        ref={frameRef}
        className={
          docked
            ? "h-full"
            : floating
              ? "nc nc-float-dark nc-card-in fixed z-[45] flex flex-col rounded-[22px] border bd-strong shadow-[0_24px_64px_-16px_rgba(0,0,0,0.55)]"
              : "hidden"
        }
        style={floatStyle}
        // Enfocar la caja de escribir abre el historial.
        onFocusCapture={
          floating
            ? (e) => {
                if (e.target instanceof HTMLTextAreaElement) onExpandedChange(true);
              }
            : undefined
        }
        onPointerMove={docked ? undefined : move}
        onPointerUp={docked ? undefined : end}
        onPointerCancel={docked ? undefined : end}
      >
        {/* La franja de arriba (la cabecera del chat) es el asa para moverlo;
            deja libres los botones de la derecha. */}
        {!docked && (
          <div
            className="absolute inset-x-0 top-0 z-10 h-11 cursor-grab touch-none active:cursor-grabbing"
            onPointerDown={start("move")}
            style={{ right: 140 }}
            aria-hidden
          />
        )}
        <div className="h-full min-h-0 flex-1">{children}</div>
        {!docked && expanded && (
          <div
            role="separator"
            aria-label={t("newChat.layout.resize")}
            title={t("newChat.layout.resize")}
            // Con el teclado también, como el borde del chat anclado
            // (`left-sidebar.tsx`): flechas, de 24 en 24; `fitFloatBox` lo
            // mantiene dentro de la ventana.
            tabIndex={0}
            onKeyDown={(e) => {
              if (!box) return;
              const step = RESIZE_KEYS[e.key];
              if (!step) return;
              e.preventDefault();
              setBox({ ...box, w: box.w + step[0], h: box.h + step[1] });
            }}
            onPointerDown={start("resize")}
            className="absolute bottom-0 right-0 z-10 h-4 w-4 cursor-nwse-resize touch-none bg-[linear-gradient(135deg,transparent_50%,var(--border-strong)_50%)] opacity-70"
          />
        )}
      </div>
      {layout === "minimized" && (
        <button
          type="button"
          onClick={() => setChatLayout("floating")}
          aria-label={t("newChat.layout.open")}
          title={t("newChat.layout.open")}
          className="nc fixed bottom-5 right-5 z-[45] grid h-[60px] w-[60px] place-items-center rounded-full border bd-strong bg-elev shadow-[0_18px_40px_-12px_rgb(20_10_5/0.45)] transition hover:-translate-y-0.5"
        >
          <span className="nc-card-in grid place-items-center">
            <CaraDeLen estado={status.face} props="compact" className="h-11 w-11" />
          </span>
          {waiting && (
            <span className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full border-2 border-[color:var(--bg-elev)] bg-[var(--accent)]" />
          )}
        </button>
      )}
    </>
  );
}

export function EmptyState({
  onPick,
  disabled,
  sinSugerencias = false,
  esApp = false,
  esJuego = false,
  content,
  face,
}: {
  onPick: (text: string) => void;
  disabled: boolean;
  /** Un lector no escribe: proponerle qué pedir sería un botón que no lleva a nada. */
  sinSugerencias?: boolean;
  /** El proyecto es una app: su título y sus sugerencias (el subtítulo es el mismo). */
  esApp?: boolean;
  /** The app is a game: its own title and suggestions (same subtitle). */
  esJuego?: boolean;
  /** What the caller says instead (the person’s space). */
  content?: EmptyContent;
  /** Whose face it is, when it isn't Len's. */
  face?: ReactNode;
}) {
  const t = useTranslations("panelsChat");
  const title = content ? content.title : esJuego ? t("newChat.emptyGame.title") : esApp ? t("newChat.emptyApp.title") : t("newChat.empty.title");
  // Len's own chips send what they say; the caller's show a label and fill a sentence.
  const own = (key: string, text: string) => ({ key, label: text, text });
  const suggestions = content
    ? content.suggestions
    : esJuego
      ? GAME_SUGGESTIONS.map((key) => own(key, t(`newChat.emptyGame.suggestions.${key}`)))
      : esApp
        ? APP_SUGGESTIONS.map((key) => own(key, t(`newChat.emptyApp.suggestions.${key}`)))
        : SUGGESTIONS.map((key) => own(key, t(`newChat.empty.suggestions.${key}`)));
  return (
    <div className="nc-up my-auto grid justify-items-center gap-2 px-1 py-3 text-center">
      {face ?? <CaraDeLen estado="reposo" props="compact" className="mb-2.5 h-[84px] w-[84px]" />}
      <h2 className="m-0 font-[family-name:var(--font-instrument)] text-[33px] font-normal leading-[1.08] tracking-[-0.01em] [text-wrap:balance]">
        {title}
      </h2>
      <p className="m-0 text-[14px] fg-muted">{content ? content.subtitle : t("newChat.empty.subtitle")}</p>
      <div className="mt-4 flex flex-col items-center" hidden={sinSugerencias}>
        {suggestions.map(({ key, label, text }) => (
          <button
            key={key}
            type="button"
            disabled={disabled}
            onClick={() => onPick(text)}
            className="rounded-full px-4 py-2 text-[14px] fg-muted transition hover:bg-[var(--nc-soft)] hover:fg disabled:opacity-50"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
