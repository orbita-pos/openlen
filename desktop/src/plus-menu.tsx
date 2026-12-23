import { useState } from "react";
import { ChevronRight, FolderPlus, Paperclip, ShieldCheck } from "lucide-react";
import type { LocalPlusProps } from "@/components/workspace-v2/chat/chat-host";
import type { Folders } from "./folders";
import { ModeRows, type ModeWords } from "./mode-menu";
import { focusIn } from "./model-menu";
import { usePick, type Models } from "./models";
import { useReview, type Reviews } from "./reviews";
import type { DesktopText } from "./text";

/** What the box's «+» opens: files, a folder and how much Claude asks. */
export function PlusMenu({ chat, onFiles, onClose, models, folders, words, modes, reviews }: LocalPlusProps & {
  readonly models: Models;
  readonly folders: Folders;
  readonly reviews?: Reviews | undefined;
  readonly words: DesktopText["own"]["plus"];
  readonly modes: ModeWords;
}) {
  const { mode = "default" } = usePick(models, chat);
  const reads = useReview(reviews, chat) !== null;
  const [side, setSide] = useState(false);
  return (
    <>
      <button type="button" role="menuitem" className="model-row" onPointerEnter={() => setSide(false)} onClick={() => { onClose(); onFiles(); }}>
        <Paperclip size={16} className="shrink-0" />
        <span className="truncate">{words.files}</span>
        <span className="model-end">Ctrl+U</span>
      </button>
      {chat !== null && (
        <button type="button" role="menuitem" className="model-row" onPointerEnter={() => setSide(false)} onClick={() => { onClose(); void folders.pick(chat); }}>
          <FolderPlus size={16} className="shrink-0" />
          <span className="truncate">{words.folder}</span>
        </button>
      )}
      {!reads && <div
        className="relative"
        onKeyDown={(e) => {
          if (!side || e.key !== "ArrowLeft") return;
          e.preventDefault();
          e.currentTarget.querySelector("button")?.focus();
          setSide(false);
        }}
      >
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={side}
          className="model-row"
          onPointerEnter={(e) => e.pointerType === "mouse" && setSide(true)}
          onClick={() => setSide(true)}
          onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); setSide(true); } }}
        >
          <ShieldCheck size={16} className="shrink-0" />
          <span className="truncate">{modes.title}</span>
          <span className="model-end">{modes[mode].name}<ChevronRight size={16} /></span>
        </button>
        {side && (
          <div role="menu" aria-label={modes.title} className="nc-pop model-pop plus-side" ref={focusIn}>
            <ModeRows models={models} chat={chat} words={modes} onDone={onClose} />
          </div>
        )}
      </div>}
    </>
  );
}
