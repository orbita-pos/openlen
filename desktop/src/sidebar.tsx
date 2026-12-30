import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CalendarDays, Folder, FolderGit2, Import, Search, SquarePen, X } from "lucide-react";
import { ChatRows, type ChatSessionsListProps, type RowOwner } from "@/components/workspace-v2/chat/chat-sessions-list";
import { chatsNamed } from "@/components/workspace-v2/chat/find-chats";
import type { Board, LocalEngine, Row } from "./board";
import { BackToChats, ToLen } from "./engine";
import { byFolder, useGrouping } from "./grouping";
import { OnTheWeb } from "./her-view";
import { ProjectPicker } from "./len-projects";
import { ThemeMenu, type Words } from "./title-bar";
import { UpdateFoot } from "./update-foot";


/** What can be done with the chats of all of them, from any. */
export interface AllChats {
  readonly board: Board;
  readonly owners: Readonly<Partial<Record<LocalEngine, RowOwner>>>;
  open(row: Row): void;
  /** Shows those that aren't of this app, to bring them. Absent: no agent can. */
  bring?(): void;
  /** Shows the copies of folders that are still there. Absent: there are none. */
  copies?(): void;
  /** A new chat: `here`, or with another where that one can't answer. */
  fresh(here: () => void): void;
  rename(row: Row, title: string): Promise<void>;
  remove(row: Row): Promise<"ok" | "busy" | "error">;
  /** Each chat brings its own side: how far down the list was, and whether the keyboard was in it. */
  readonly place: { top: number; focus: boolean };
}

type Props = ChatSessionsListProps & { readonly words: Words };

/** The window's side: a new chat, looking for one, and those of everybody on this computer. */
export function Sidebar({ all, onOpen, onCreate, onRename: _r, onDelete: _d, sessions: _s, ...rest }: Props & { readonly all: AllChats }) {
  const rows = useSyncExternalStore(all.board.listen, all.board.rows);
  const of = (id: string) => rows.find((r) => r.id === id);
  return (
    <Side
      {...rest}
      sessions={rows}
      place={all.place}
      {...(all.bring ? { onBring: all.bring } : {})}
      {...(all.copies ? { onCopies: all.copies } : {})}
      ownerOf={(s) => all.owners[(s as Row).engine]}
      onOpen={(id) => {
        const row = of(id);
        if (!row) return;
        all.place.focus = true;
        all.open(row);
        // Where the list is a drawer, this is what closes it.
        if (rest.current !== null) onOpen(rest.current);
      }}
      onCreate={() => all.fresh(onCreate)}
      onRename={async (id, title) => { const row = of(id); if (row) await all.rename(row, title); }}
      onDelete={async (id) => { const row = of(id); return row ? all.remove(row) : "error"; }}
    />
  );
}

/** Len's, with the page and the chats of that page, and an assistant's, with hers. */
export const LenSidebar = (props: Props) => <Side {...props} len />;

function Side({ onCreate, onHide: _, sessions, words, len = false, place, ownerOf, onBring, onCopies, ...rows }: Props & {
  readonly onBring?: () => void;
  readonly onCopies?: () => void;
  readonly len?: boolean;
  readonly place?: AllChats["place"];
  readonly ownerOf?: (session: NonNullable<ChatSessionsListProps["sessions"]>[number]) => RowOwner | undefined;
}) {
  // Null: not searching.
  const [search, setSearch] = useState<string | null>(null);
  const found = search?.trim() ? chatsNamed(sessions ?? [], search) : sessions;
  const grouping = useGrouping();
  const folders = !len && grouping.by === "folder";
  // Looking for one, none is folded.
  const groups = folders ? byFolder(sessions ?? [], words.noFolder, search?.trim() ? { isClosed: () => false, toggle() {} } : grouping) : undefined;
  const Other = folders ? CalendarDays : Folder;
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const ul = list.current?.querySelector("ul");
    if (!place || !ul) return;
    ul.scrollTop = place.top;
    const open = ul.querySelector<HTMLElement>("[aria-current]");
    open?.scrollIntoView?.({ block: "nearest" });
    if (place.focus && (document.activeElement === null || document.activeElement === document.body)) open?.focus({ preventScroll: true });
    place.focus = false;
  }, [place]);
  return (
    <nav className="side nc flex h-full min-h-0 flex-col text-[14px]" aria-label={words.chats}>
      <div className="side-top shrink-0" data-tauri-drag-region="" />
      {len && <><div className="shrink-0 px-2 pb-1"><BackToChats /></div><ProjectPicker /><OnTheWeb /></>}
      <div className="flex shrink-0 flex-col gap-0.5 px-2">
        <button type="button" data-chat-new="" className="side-row" onClick={onCreate}>
          <SquarePen size={17} />
          <span>{words.newChat}</span>
        </button>
        {search === null ? (
          <button type="button" className="side-row" onClick={() => setSearch("")}>
            <Search size={17} />
            <span>{words.search}</span>
          </button>
        ) : (
          <div className="side-row" data-searching="">
            <Search size={17} />
            <input
              autoFocus
              type="text"
              value={search}
              placeholder={words.search}
              aria-label={words.search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setSearch(null); }}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:fg-faint"
            />
            <button type="button" aria-label={words.close} onClick={() => setSearch(null)}><X size={15} /></button>
          </div>
        )}
      </div>
      {!len && (sessions?.length ?? 0) > 0 && (
        <div className="side-by">
          <span className="flex-1">{words.chats}</span>
          {onBring && <button type="button" data-chats-bring="" aria-label={words.bring} title={words.bring} onClick={onBring}><Import size={15} /></button>}
          {onCopies && <button type="button" data-copies="" aria-label={words.copies} title={words.copies} onClick={onCopies}><FolderGit2 size={15} /></button>}
          <button type="button" data-chats-by={grouping.by} aria-label={folders ? words.byDay : words.byFolder} title={folders ? words.byDay : words.byFolder} onClick={() => grouping.choose(folders ? "day" : "folder")}><Other size={15} /></button>
        </div>
      )}
      {/* With no chats yet, it is worth its words. */}
      {onBring && sessions?.length === 0 && <div className="mt-2 shrink-0 px-2"><button type="button" className="side-row" data-chats-bring="" onClick={onBring}><Import size={17} /><span>{words.bring}</span></button></div>}
      {onCopies && sessions?.length === 0 && <div className="mt-0.5 shrink-0 px-2"><button type="button" className="side-row" data-copies="" onClick={onCopies}><FolderGit2 size={17} /><span>{words.copies}</span></button></div>}
      <div ref={list} className="mt-2 flex min-h-0 flex-1 flex-col" onScrollCapture={(e) => { if (place && !search) place.top = (e.target as HTMLElement).scrollTop; }}>
        {found?.length === 0 && search?.trim() ? <p className="m-0 px-[18px] pt-3 text-[13px] fg-muted" role="status">{words.nothing}</p> : <ChatRows {...rows} sessions={found} ownerOf={ownerOf} byDay {...(groups ? { groups } : {})} />}
      </div>
      <ToLen />
      <div className="side-foot"><UpdateFoot /><ThemeMenu words={words} /></div>
    </nav>
  );
}
