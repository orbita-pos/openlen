import { useState } from "react";
import { Search, SquarePen, X } from "lucide-react";
import { ChatRows, type ChatSessionsListProps } from "@/components/workspace-v2/chat/chat-sessions-list";
import { AccountsMenu } from "./accounts-menu";
import { EnginePicker } from "./engine";
import { ProjectPicker } from "./len-projects";
import type { Words } from "./title-bar";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The window's side, from top to bottom: who answers, what it does, and the chats. */
export function Sidebar({ onCreate, onHide: _, sessions, words, ...rows }: ChatSessionsListProps & {
  readonly words: Words;
}) {
  const [adding, setAdding] = useState(false);
  // Null: not searching.
  const [search, setSearch] = useState<string | null>(null);
  const found = search?.trim() ? (sessions ?? []).filter((s) => plain(s.title).includes(plain(search.trim()))) : sessions;
  return (
    <nav className="side nc flex h-full min-h-0 flex-col text-[14px]" aria-label={words.chats}>
      <div className="side-brand flex shrink-0 items-center px-2" data-tauri-drag-region="">
        <EnginePicker onAddAccount={() => setAdding(true)} />
      </div>
      <AccountsMenu adding={adding} onAdding={setAdding} />
      <ProjectPicker />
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
      <div className="mt-2 flex min-h-0 flex-1 flex-col">
        {found?.length === 0 && search?.trim() ? <p className="m-0 px-[18px] pt-3 text-[13px] fg-muted" role="status">{words.nothing}</p> : <ChatRows {...rows} sessions={found} byDay />}
      </div>
    </nav>
  );
}
