"use client";

// THE «CHATS» SIDEBAR (spec local 2026-11-28-varios-chats-como-claude-code), like Claude Code's and Gemini's session
// sidebar (Jesús, 29/11: «deben de estar en el sidebar a lado»): a column beside the chat, ✎ a new chat on top, then each
// chat — its short title (or «Chat nuevo»), when it was last active, a dot while it works —, the open one marked. «…» per
// row: rename in place (Enter saves, Esc cancels) and delete (asked first; a chat Len is working in says so). It hides
// with its own button and the chat's header opens it again.
import { Fragment, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, MoreHorizontal, PanelLeftClose, Search, SquarePen, X } from "lucide-react";

import { useMandoDesplegable } from "../use-mando-desplegable";
import { inFamilies, type FamilyRow } from "./chat-family";
import { chatsNamed } from "./find-chats";
import type { ChatSessionView } from "./use-chat-sessions";

/** The column's width, added to the chat panel's own (never taken from it). */
export const CHATS_SIDEBAR_WIDTH = 240;

export interface ChatSessionsListProps {
  readonly sessions: readonly ChatSessionView[] | null;
  readonly current: string | null;
  readonly onOpen: (id: string) => void;
  readonly onCreate: () => void;
  readonly onRename: (id: string, title: string) => Promise<void>;
  readonly onDelete: (id: string) => Promise<"ok" | "busy" | "error">;
  /** Hides the column (the chat's header shows it again). */
  readonly onHide: () => void;
  readonly relativeTime: (ms: number) => string;
}

export function ChatSessionsList({ onCreate, onHide, ...rows }: ChatSessionsListProps) {
  const t = useTranslations("panelsChat");
  // Null: not searching.
  const [search, setSearch] = useState<string | null>(null);
  const found = search?.trim() ? chatsNamed(rows.sessions ?? [], search, t("chats.untitled")) : rows.sessions;
  return (
    <nav className="nc flex h-full min-h-0 flex-col text-[14px]" data-chat-sessions="" aria-label={t("chats.title")}>
      <div className="flex h-12 shrink-0 items-center gap-1 px-2">
        <button
          type="button"
          data-chat-new=""
          onClick={onCreate}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-[11px] px-2.5 py-2 text-left font-medium fg hover:bg-[color:var(--nc-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)]"
        >
          <SquarePen size={16} className="shrink-0" />
          <span className="truncate">{t("chats.new")}</span>
        </button>
        <button
          type="button"
          data-chat-sidebar-hide=""
          onClick={onHide}
          aria-label={t("chats.hide")}
          title={t("chats.hide")}
          className="nc-icon-btn shrink-0 max-md:!h-[34px] max-md:!w-[34px]"
        >
          <PanelLeftClose size={15} />
        </button>
      </div>
      {search === null ? (
        <div className="flex h-[38px] shrink-0 items-center gap-1 pl-[18px] pr-2 pt-1">
          <p className="min-w-0 flex-1 text-[13px] fg-faint">{t("chats.title")}</p>
          {(rows.sessions?.length ?? 0) > 1 && (
            <button type="button" data-chat-search="" onClick={() => setSearch("")} aria-label={t("chats.search")} title={t("chats.search")} className="nc-icon-btn shrink-0 max-md:!h-[34px] max-md:!w-[34px]">
              <Search size={14} />
            </button>
          )}
        </div>
      ) : (
        <div className="mx-2 mb-1 flex h-[34px] shrink-0 items-center gap-2 rounded-[11px] bg-[color:var(--nc-soft)] pl-2.5 pr-1">
          <Search size={14} aria-hidden className="shrink-0 fg-muted" />
          <input
            autoFocus
            type="text"
            value={search}
            placeholder={t("chats.search")}
            aria-label={t("chats.search")}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setSearch(null);
            }}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] fg outline-none placeholder:fg-faint max-md:text-[16px]"
          />
          <button type="button" data-chat-search-close="" onClick={() => setSearch(null)} aria-label={t("chats.searchClose")} title={t("chats.searchClose")} className="nc-icon-btn shrink-0">
            <X size={14} />
          </button>
        </div>
      )}
      {search?.trim() && found?.length === 0 ? <p role="status" className="px-[18px] pt-2 text-[13px] fg-muted">{t("chats.searchNone")}</p> : <ChatRows {...rows} sessions={found ?? null} />}
    </nav>
  );
}

/** Whose a chat is, where they aren't all of the same agent. */
export interface RowOwner {
  readonly name: string;
  readonly face: ReactNode;
  /** What is asked before deleting it, and what is said when it is at work: they name that agent. */
  readonly deleteConfirm: string;
  readonly busy: string;
  /** What else is asked before deleting that one. */
  readonly asking?: (id: string) => ReactNode;
}

/** What a chat is listed under. */
export interface RowGroup {
  readonly key: string;
  readonly name: string;
  /** What tells it from another of the same name. */
  readonly title?: string;
}

export interface RowGroups {
  of(session: ChatSessionView): RowGroup;
  isClosed(key: string): boolean;
  toggle(key: string): void;
}

/** Each group where its latest chat was, with its families whole. */
function inGroups(rows: readonly FamilyRow[], groups: RowGroups) {
  const all = new Map<string, { group: RowGroup; rows: FamilyRow[] }>();
  let its: FamilyRow[] = [];
  for (const row of rows) {
    // A child goes with the chat that opened it, wherever it works.
    if (!row.child) {
      const group = groups.of(row.session);
      const known = all.get(group.key) ?? { group, rows: [] };
      all.set(group.key, known);
      its = known.rows;
    }
    its.push(row);
  }
  return [...all.values()];
}

/** The chats alone, for whoever puts its own buttons over them. */
export function ChatRows({ sessions, current, onOpen, onRename, onDelete, relativeTime, byDay = false, groups, ownerOf }: Omit<ChatSessionsListProps, "onCreate" | "onHide"> & {
  /** Under the day each was last active. */
  readonly byDay?: boolean;
  /** Under what the host says of each, which folds. */
  readonly groups?: RowGroups;
  readonly ownerOf?: (session: ChatSessionView) => RowOwner | undefined;
}) {
  const locale = useLocale();
  if (!sessions || sessions.length === 0) return null;
  const rows = inFamilies(sessions);
  const row = ({ session: s, child }: FamilyRow) => (
    <ChatRow
      key={s.id}
      session={s}
      child={child}
      current={s.id === current}
      onOpen={onOpen}
      onRename={onRename}
      onDelete={onDelete}
      relativeTime={relativeTime}
      owner={ownerOf?.(s)}
    />
  );
  if (groups) {
    return (
      <ul className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="list">
        {inGroups(rows, groups).map(({ group, rows: its }) => {
          const closed = groups.isClosed(group.key);
          return (
            <Fragment key={group.key}>
              <GroupRow group={group} closed={closed} working={its.some(({ session: s }) => s.working || s.state === "working")} current={its.some((r) => r.session.id === current)} onToggle={() => groups.toggle(group.key)} />
              {!closed && its.map(row)}
            </Fragment>
          );
        })}
      </ul>
    );
  }
  const days = byDay ? rows.map((r) => dayOf(Date.parse(r.at), Date.now(), locale)) : [];
  return (
        <ul className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2" role="list">
          {rows.map((r, i) => (
            <Fragment key={r.session.id}>
            {byDay && !r.child && days[i] !== days[i - 1] && <li data-chat-day="" className="px-2.5 pb-1 pt-3 text-[13px] fg-faint">{days[i]}</li>}
            {row(r)}
            </Fragment>
          ))}
        </ul>
  );
}

/** The name of a group: pressing it folds its chats. Folded, it still says that something in it works. */
function GroupRow({ group, closed, working, current, onToggle }: { readonly group: RowGroup; readonly closed: boolean; readonly working: boolean; readonly current: boolean; readonly onToggle: () => void }) {
  const t = useTranslations("panelsChat");
  const Arrow = closed ? ChevronRight : ChevronDown;
  return (
    <li data-chat-group={group.key} className="pt-2">
      <button
        type="button"
        aria-expanded={!closed}
        title={group.title}
        onClick={onToggle}
        className={`flex w-full min-w-0 items-center gap-1.5 rounded-[11px] px-2.5 py-1.5 text-left text-[13px] hover:bg-[color:var(--nc-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)] ${closed && current ? "fg" : "fg-muted"}`}
      >
        <span className="min-w-0 truncate">{group.name}</span>
        <Arrow size={13} aria-hidden className="shrink-0" />
        {closed && working && <span data-chat-working="" role="img" aria-label={t("chats.working")} className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--fg)]" />}
      </button>
    </li>
  );
}

/** «Today», «Yesterday» or the date, in the reader's words. */
export function dayOf(ms: number, now: number, locale: string): string {
  if (!Number.isFinite(ms)) return "";
  const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const ago = Math.max(0, Math.round((midnight(now) - midnight(ms)) / 86_400_000));
  const words =
    ago < 2
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-ago, "day")
      : new Date(ms).toLocaleDateString(locale, { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
  return words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);
}

function ChatRow({
  session,
  child,
  current,
  onOpen,
  onRename,
  onDelete,
  relativeTime,
  owner,
}: {
  readonly session: ChatSessionView;
  /** Under the chat that opened it (spec local 2026-12-24-chats-hijos). */
  readonly child: boolean;
  readonly current: boolean;
  readonly onOpen: (id: string) => void;
  readonly onRename: (id: string, title: string) => Promise<void>;
  readonly onDelete: (id: string) => Promise<"ok" | "busy" | "error">;
  readonly relativeTime: (ms: number) => string;
  readonly owner?: RowOwner | undefined;
}) {
  const t = useTranslations("panelsChat");
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<"busy" | "error" | null>(null);
  const menu = useMandoDesplegable({ abierto: menuOpen, cerrar: () => setMenuOpen(false) });
  const title = session.title || t("chats.untitled");
  const state = session.state ?? null;
  const working = session.working || state === "working";
  /** What a child has to say, until it is opened. */
  const says = session.working || state === "working" ? null : state;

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
          className="nc-input !px-2.5 !py-1.5"
        />
      </li>
    );
  }

  return (
    <li data-chat-session-row={session.id} data-chat-child={child ? "" : undefined} className={`group relative ${child ? "pl-4" : ""}`}>
      <div className={`flex items-center gap-1 rounded-[11px] ${current ? "bg-[color:var(--nc-soft)]" : "hover:bg-[color:var(--nc-soft)]"}`}>
        <button
          type="button"
          data-chat-open=""
          aria-current={current ? "true" : undefined}
          onClick={() => onOpen(session.id)}
          // Like Claude Code's and Gemini's sidebars, the row is the title; when it was last active shows on hover.
          title={`${title}${owner ? ` · ${owner.name}${session.note ? ` · ${session.note}` : ""}` : ""} · ${relativeTime(Date.parse(session.lastActiveAt))}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-[11px] px-2.5 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)]"
        >
          {owner && <span role="img" aria-label={owner.name} className="grid shrink-0">{owner.face}</span>}
          {working && <span data-chat-working="" role="img" aria-label={t("chats.working")} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--fg)]" />}
          <span className="min-w-0 truncate fg">{title}</span>
          {says && <span data-chat-state={says} className="ml-auto shrink-0 text-[12.5px] fg-muted">{t(`chats.${says}`)}</span>}
          {session.note && !says && <span data-chat-note="" className="ml-auto max-w-[45%] shrink-0 truncate text-[12px] fg-faint">{session.note}</span>}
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
            className={`nc-icon-btn max-md:!h-[34px] max-md:!w-[34px] focus-visible:opacity-100 group-hover:opacity-100 ${menuOpen || current ? "opacity-100" : "opacity-0 max-md:opacity-100"}`}
          >
            <MoreHorizontal size={14} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-8 z-20 nc-pop w-44">
              <button
                type="button"
                role="menuitem"
                data-chat-rename=""
                onClick={() => {
                  setMenuOpen(false);
                  setDraft(session.title);
                  setEditing(true);
                }}
                className="nc-pop-row"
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
                className="nc-pop-row"
              >
                <span className="nc-bad">{t("chats.delete")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
      {confirming && (
        <div className="mb-2 px-2.5 py-1.5 text-[13.5px] fg" role="alertdialog">
          <p>{owner?.deleteConfirm ?? t("chats.deleteConfirm")}</p>
          {owner?.asking?.(session.id)}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="nc-btn nc-btn-sm max-md:!min-h-[34px]">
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
              className="nc-btn nc-btn-sm !text-[color:var(--nc-bad)] max-md:!min-h-[34px]"
            >
              {t("chats.delete")}
            </button>
          </div>
          {notice && <p className="nc-state mt-2">{notice === "busy" ? (owner?.busy ?? t("chats.busy")) : t("chats.failed")}</p>}
        </div>
      )}
    </li>
  );
}
