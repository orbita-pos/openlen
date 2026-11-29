"use client";

// THE «CHATS» SIDEBAR (spec local 2026-11-28-varios-chats-como-claude-code), like Claude Code's and Gemini's session
// sidebar (Jesús, 29/11: «deben de estar en el sidebar a lado»): a column beside the chat, ✎ a new chat on top, then each
// chat — its short title (or «Chat nuevo»), when it was last active, a dot while it works —, the open one marked. «…» per
// row: rename in place (Enter saves, Esc cancels) and delete (asked first; a chat Len is working in says so). It hides
// with its own button and the chat's header opens it again.
import { useState } from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal, PanelLeftClose, SquarePen } from "lucide-react";

import { useMandoDesplegable } from "../use-mando-desplegable";
import type { ChatSessionView } from "./use-chat-sessions";

/** The column's width, added to the chat panel's own (never taken from it). */
export const CHATS_SIDEBAR_WIDTH = 240;

export function ChatSessionsList({
  sessions,
  current,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onHide,
  relativeTime,
}: {
  readonly sessions: readonly ChatSessionView[] | null;
  readonly current: string | null;
  readonly onOpen: (id: string) => void;
  readonly onCreate: () => void;
  readonly onRename: (id: string, title: string) => Promise<void>;
  readonly onDelete: (id: string) => Promise<"ok" | "busy" | "error">;
  /** Hides the column (the chat's header shows it again). */
  readonly onHide: () => void;
  readonly relativeTime: (ms: number) => string;
}) {
  const t = useTranslations("panelsChat");
  return (
    <nav className="flex h-full min-h-0 flex-col text-[13px]" data-chat-sessions="" aria-label={t("chats.title")}>
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <button
          type="button"
          data-chat-new=""
          onClick={onCreate}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left fg hover:bg-elev"
        >
          <SquarePen size={14} className="shrink-0" />
          <span className="truncate">{t("chats.new")}</span>
        </button>
        <button
          type="button"
          data-chat-sidebar-hide=""
          onClick={onHide}
          aria-label={t("chats.hide")}
          title={t("chats.hide")}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg fg-muted hover:bg-elev hover:fg"
        >
          <PanelLeftClose size={15} />
        </button>
      </div>
      <p className="px-4 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide fg-faint">{t("chats.title")}</p>
      {sessions && sessions.length > 0 && (
        <ul className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="list">
          {sessions.map((s) => (
            <ChatRow
              key={s.id}
              session={s}
              current={s.id === current}
              onOpen={onOpen}
              onRename={onRename}
              onDelete={onDelete}
              relativeTime={relativeTime}
            />
          ))}
        </ul>
      )}
    </nav>
  );
}

function ChatRow({
  session,
  current,
  onOpen,
  onRename,
  onDelete,
  relativeTime,
}: {
  readonly session: ChatSessionView;
  readonly current: boolean;
  readonly onOpen: (id: string) => void;
  readonly onRename: (id: string, title: string) => Promise<void>;
  readonly onDelete: (id: string) => Promise<"ok" | "busy" | "error">;
  readonly relativeTime: (ms: number) => string;
}) {
  const t = useTranslations("panelsChat");
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<"busy" | "error" | null>(null);
  const menu = useMandoDesplegable({ abierto: menuOpen, cerrar: () => setMenuOpen(false) });
  const title = session.title || t("chats.untitled");

  if (editing) {
    return (
      <li data-chat-session-row={session.id} className="px-1 py-0.5">
        <input
          autoFocus
          value={draft}
          maxLength={80}
          aria-label={t("chats.rename")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEditing(false);
              setDraft(session.title);
            } else if (e.key === "Enter") {
              setEditing(false);
              void onRename(session.id, draft);
            }
          }}
          onBlur={() => setEditing(false)}
          className="w-full rounded-md border bd bg-elev px-2 py-1 text-[13px] fg outline-none"
        />
      </li>
    );
  }

  return (
    <li data-chat-session-row={session.id} className="group relative">
      <div className={`flex items-center gap-1 rounded-lg ${current ? "bg-elev" : "hover:bg-elev"}`}>
        <button
          type="button"
          data-chat-open=""
          aria-current={current ? "true" : undefined}
          onClick={() => onOpen(session.id)}
          // Like Claude Code's and Gemini's sidebars, the row is the title; when it was last active shows on hover.
          title={`${title} · ${relativeTime(Date.parse(session.lastActiveAt))}`}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
        >
          {session.working && <span data-chat-working="" aria-label={t("chats.working")} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--accent)]" />}
          <span className={`truncate ${current ? "fg font-medium" : "fg"}`}>{title}</span>
        </button>
        <div ref={menu.refContenedor} onKeyDown={menu.alPulsarTecla} className="relative">
          <button
            type="button"
            data-chat-more=""
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t("chats.more")}
            title={t("chats.more")}
            onClick={() => setMenuOpen((o) => !o)}
            className={`grid h-7 w-7 place-items-center rounded-md fg-muted hover:fg focus-visible:opacity-100 group-hover:opacity-100 ${menuOpen || current ? "opacity-100" : "opacity-0 max-md:opacity-100"}`}
          >
            <MoreHorizontal size={14} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-8 z-20 w-40 rounded-lg border bd bg-side p-1 shadow-lg">
              <button
                type="button"
                role="menuitem"
                data-chat-rename=""
                onClick={() => {
                  setMenuOpen(false);
                  setDraft(session.title);
                  setEditing(true);
                }}
                className="w-full rounded-md px-2 py-1.5 text-left fg hover:bg-elev"
              >
                {t("chats.rename")}
              </button>
              <button
                type="button"
                role="menuitem"
                data-chat-delete=""
                onClick={() => {
                  setMenuOpen(false);
                  setNotice(null);
                  setConfirming(true);
                }}
                className="w-full rounded-md px-2 py-1.5 text-left text-[color:var(--danger,#d33)] hover:bg-elev"
              >
                {t("chats.delete")}
              </button>
            </div>
          )}
        </div>
      </div>
      {confirming && (
        <div className="mx-2 mb-1 rounded-md border bd bg-elev px-2 py-1.5 text-[12px] fg" role="alertdialog">
          <p>{t("chats.deleteConfirm")}</p>
          <div className="mt-1 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="rounded px-2 py-0.5 fg-muted hover:fg">
              {t("chats.cancel")}
            </button>
            <button
              type="button"
              data-chat-delete-confirm=""
              onClick={async () => {
                const r = await onDelete(session.id);
                if (r === "ok") setConfirming(false);
                else setNotice(r);
              }}
              className="rounded px-2 py-0.5 font-medium text-[color:var(--danger,#d33)]"
            >
              {t("chats.delete")}
            </button>
          </div>
          {notice && <p className="mt-1 fg-muted">{notice === "busy" ? t("chats.busy") : t("chats.failed")}</p>}
        </div>
      )}
    </li>
  );
}
