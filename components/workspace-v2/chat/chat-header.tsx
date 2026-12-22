"use client";

// LA CABECERA DEL CHAT NUEVO (plans/new-chat/): «Chat con Len». Los chats —✎ uno nuevo, volver a otro, renombrar,
// borrar— viven en la lista «Chats» (chat-sessions-list.tsx, spec local 2026-11-28-varios-chats-como-claude-code), como
// las sesiones de Claude Code: cada chat es suyo y nada se archiva.
// ⚰️ El icono de la memoria se fue con su cajón (plans/len-md): la memoria son
// ficheros (~/.len/LEN.md, /LEN.md, /.len/memory) y se abren en la lente Código,
// como el /memory de Claude Code, que sólo abre los ficheros.

import { useTranslations } from "next-intl";
import { Minimize2, PanelLeft, PanelLeftOpen, PictureInPicture2, X } from "lucide-react";

import { ScheduledTasksMenu, type ScheduledTasks } from "./scheduled-tasks-menu";
import type { ChatLayout } from "./use-chat-version";

export function ChatHeader({
  layout,
  onLayout,
  onClose,
  closeLabel,
  noFloat = false,
  scheduled,
  onOpenChat,
  onShowChats,
  showChatsLabel,
  title,
}: {
  /** Who this chat is with, when it isn't Len. */
  title?: string;
  /** Opens a scheduled run's chat from the clock. */
  onOpenChat?: (conversationId: string) => void;
  /** The «Chats» column is hidden: this shows it again (absent while it shows). */
  onShowChats?: () => void;
  showChatsLabel?: string;
  /** The project's scheduled tasks: the clock shows only when there are some. */
  scheduled?: ScheduledTasks;
  /** Anclado, flotante o minimizado (del mock). */
  layout: ChatLayout;
  onLayout: (l: ChatLayout) => void;
  /** The chat is the whole center (nothing to look at yet): floating it would leave an empty screen. */
  noFloat?: boolean;
  /** En el móvil el chat tapa la pantalla: la ✕ es la única salida. */
  onClose?: () => void;
  closeLabel?: string;
}) {
  const t = useTranslations("panelsChat");

  return (
    <div className={`flex h-11 shrink-0 items-center gap-1 ${onShowChats ? "pl-2" : "pl-4"} pr-2.5 text-[14px]`}>
      {onShowChats && (
        <button
          type="button"
          data-chat-sidebar-show=""
          onClick={onShowChats}
          aria-label={showChatsLabel}
          title={showChatsLabel}
          className="nc-icon-btn shrink-0"
        >
          <PanelLeftOpen size={15} />
        </button>
      )}
      {/* Una sola frase con la parte en negrita marcada: el orden lo pone cada
          idioma («Chat con Len», «Len とチャット»). */}
      <span className="fg-muted">
        {title ? <b className="font-semibold fg">{title}</b> : t.rich("newChat.header.line", { b: (chunks) => <b className="font-semibold fg">{chunks}</b> })}
      </span>
      <span className="ml-auto" />
      {scheduled && <ScheduledTasksMenu scheduled={scheduled} {...(onOpenChat ? { onOpenChat } : {})} />}
      {/* Sacar, minimizar y volver a anclar: en el móvil no (el panel ya
          ocupa la pantalla). */}
      {layout === "docked" ? (
        !noFloat && <button
          type="button"
          onClick={() => onLayout("floating")}
          aria-label={t("newChat.layout.float")}
          title={t("newChat.layout.float")}
          className="nc-icon-btn max-md:!hidden"
        >
          <PictureInPicture2 size={15} />
        </button>
      ) : (
        <>
          <button
            type="button"
            onClick={() => onLayout("minimized")}
            aria-label={t("newChat.layout.minimize")}
            title={t("newChat.layout.minimize")}
            className="nc-icon-btn"
          >
            <Minimize2 size={15} />
          </button>
          <button
            type="button"
            onClick={() => onLayout("docked")}
            aria-label={t("newChat.layout.dock")}
            title={t("newChat.layout.dock")}
            className="nc-icon-btn"
          >
            <PanelLeft size={15} />
          </button>
        </>
      )}
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="nc-icon-btn md:!hidden"
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}
