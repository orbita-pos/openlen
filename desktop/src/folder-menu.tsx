import { useState } from "react";
import { ChevronDown, Copy, Folder, FolderInput, FolderOpen, FolderPlus, SquareTerminal, X, type LucideIcon } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { nameOf, type Folders, type Where } from "./folders";
import type { DesktopText } from "./text";

/** The folder the agent works in, and what can be done with it. */
export function FolderMenu({ chat, where, folders, words, onNewChat, onShow, onTerminal }: {
  readonly chat: string;
  readonly where: Where;
  readonly folders: Folders;
  readonly words: DesktopText["own"]["plus"];
  /** For another folder once this conversation has its own. */
  readonly onNewChat?: () => void;
  readonly onShow?: () => void;
  readonly onTerminal?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const row = (Icon: LucideIcon, label: string, run: () => void, note?: string) => (
    <button type="button" role="menuitem" className="model-row" onClick={() => { setOpen(false); refDisparador.current?.focus(); run(); }}>
      <Icon size={16} className="shrink-0" />
      <span className="truncate">{label}</span>
      {note && <span className="model-end">{note}</span>}
    </button>
  );
  // A copy has a name nobody gave it: it is known by the folder it is of.
  const name = nameOf(where.copy ?? where.folder);
  const change = () => {
    if (!where.begun) return void folders.change(chat);
    folders.pickNext();
    onNewChat?.();
  };
  return (
    <div ref={refContenedor} className="relative min-w-0" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`${words.where}: ${name}`} title={where.folder} className="below-btn" onClick={() => setOpen((o) => !o)}>
        <Folder size={14} className="shrink-0" />
        <span className="truncate">{name}</span>
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {open && (
        <div role="menu" aria-label={words.where} className="nc-pop model-pop below-left">
          {onShow && row(FolderOpen, words.show, onShow)}
          {row(Copy, words.copy, () => void navigator.clipboard.writeText(where.folder).catch(() => {}))}
          <div className="model-section">
            {(!where.begun || onNewChat) && row(FolderInput, words.change, change, where.begun ? words.inNew : undefined)}
            {row(FolderPlus, words.folder, () => void folders.pick(chat))}
            {!where.begun && !where.own && row(X, words.leave, () => void folders.leave(chat, where.folder))}
          </div>
          {onTerminal && <div className="model-section">{row(SquareTerminal, words.terminal, onTerminal)}</div>}
        </div>
      )}
    </div>
  );
}
