import { useContext, useEffect } from "react";
import { Check, Folder, GitBranch, X } from "lucide-react";
import type { LocalBelowProps } from "@/components/workspace-v2/chat/chat-host";
import { BranchMenu } from "./branch-menu";
import type { LocalEngine } from "./board";
import { EngineContext, EnginePicker } from "./engine";
import { FolderMenu } from "./folder-menu";
import { nameOf, useFolders, type Folders } from "./folders";
import { ModeButton } from "./mode-menu";
import { ModelMenu, type ModelAccount } from "./model-menu";
import type { Models } from "./models";
import { ReadsOnly } from "./review";
import { useReview, type Reviews } from "./reviews";
import type { DesktopText } from "./text";
import type { Usage } from "./usage";
import { UsageMenu } from "./usage-menu";

/** Under the box: where Claude works, how much it asks when it isn't everything, who answers and with which model and how much is used. */
export function BelowBox({ chat, onNewChat, look, models, folders, usage, reviews, own, onShow, onTerminal, onCompact, engine, account }: LocalBelowProps & {
  readonly engine: LocalEngine;
  readonly models: Models;
  readonly folders: Folders;
  readonly usage?: Usage;
  readonly reviews?: Reviews | undefined;
  readonly own: DesktopText["own"];
  readonly onShow?: (chat: string) => void;
  readonly onTerminal?: () => void;
  readonly onCompact: () => void;
  readonly account?: ModelAccount | undefined;
}) {
  const reads = useReview(reviews, chat) !== null;
  const where = useFolders(folders, chat);
  const engines = useContext(EngineContext);
  // Nothing was sent: what was going to be goes back to the box, unless they are writing something else.
  useEffect(() => {
    // Out of sight it waits: it would bring them here from the chat they are in.
    if (chat === null || engines?.now !== engine || folders.shown() !== chat) return;
    const { failed, text, files, images } = look();
    if (failed && folders.takeRefused(chat) && !text.trim() && files.length + images.length === 0) engines?.toBox(chat, failed);
  });
  const place = chat === null ? null : folders.placeOf(chat);
  const going = chat !== null && folders.isGoing(chat);
  const copy = where?.copy != null || (going && place?.copy === true);
  const free = place !== null && !going;
  const branch = place?.branch ?? where?.branch;
  const setCopy = (on: boolean) => { if (chat !== null && place) folders.choose(chat, { ...place, copy: on }); };
  const under = !free ? null : place.copy ? <p className="below-note">{own.place.copySays}</p> : where?.shared ? (
    <p className="below-note" role="status">{own.place.shared} <button type="button" onClick={() => setCopy(true)}>{own.place.useCopy}</button></p>
  ) : null;
  return (
    <>
    <div className="below-box">
      {where && chat !== null && (
        <>
          <FolderMenu chat={chat} where={where} folders={folders} words={own.plus} {...(onNewChat ? { onNewChat } : {})} {...(onShow ? { onShow: () => onShow(chat) } : {})} {...(onTerminal ? { onTerminal } : {})} />
          {branch && free && <BranchMenu chat={chat} branch={branch} place={place} folders={folders} words={own.place} title={own.plus.branch} />}
          {branch && !free && (
            <span className="below-btn" data-still="" data-branch="" title={`${own.plus.branch}: ${branch}${copy ? ` · ${own.place.isCopy}` : ""}`}>
              <GitBranch size={14} className="shrink-0" />
              <span className="truncate">{branch}</span>
              {copy && <span className="below-tag">{own.place.tag}</span>}
            </span>
          )}
          {free && (
            <button type="button" role="checkbox" aria-checked={place.copy} className="below-btn below-check" title={own.place.copySays} onClick={() => setCopy(!place.copy)}>
              <span aria-hidden="true">{place.copy && <Check size={11} strokeWidth={3} />}</span>
              {own.place.copy}
            </button>
          )}
          {where.more.length > 0 && (
            <div className="below-folders">
              {where.more.map((f) => <Chip key={f} folder={f} leave={own.plus.leave} onLeave={() => void folders.leave(chat, f)} />)}
            </div>
          )}
        </>
      )}
      {reads ? <ReadsOnly words={own.review} /> : <ModeButton models={models} chat={chat} words={own.modes} />}
      <div className="ml-auto flex shrink-0 items-center">
        <EnginePicker chat={chat} look={look} />
        <ModelMenu models={models} chat={chat} words={own.models} account={account} />
        {usage && <UsageMenu usage={usage} chat={chat} words={own.usage} onCompact={onCompact} />}
      </div>
    </div>
    {under}
    </>
  );
}

function Chip({ folder, leave, onLeave }: { readonly folder: string; readonly leave: string; readonly onLeave: () => void }) {
  return (
    <span className="below-btn" data-still="" title={folder}>
      <Folder size={14} className="shrink-0" />
      <span className="truncate">{nameOf(folder)}</span>
      <button type="button" aria-label={`${leave} ${nameOf(folder)}`} title={leave} onClick={onLeave}><X size={13} /></button>
    </span>
  );
}
