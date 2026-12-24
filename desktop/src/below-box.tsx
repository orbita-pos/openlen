import { Folder, GitBranch, X } from "lucide-react";
import type { LocalBelowProps } from "@/components/workspace-v2/chat/chat-host";
import { EnginePicker } from "./engine";
import { FolderMenu } from "./folder-menu";
import { nameOf, useFolders, type Folders } from "./folders";
import { ModeButton } from "./mode-menu";
import { ModelMenu } from "./model-menu";
import type { Models } from "./models";
import { ReadsOnly } from "./review";
import { useReview, type Reviews } from "./reviews";
import type { DesktopText } from "./text";
import type { Usage } from "./usage";
import { UsageMenu } from "./usage-menu";

/** Under the box: where Claude works, how much it asks when it isn't everything, who answers and with which model and how much is used. */
export function BelowBox({ chat, onNewChat, look, models, folders, usage, reviews, own, onShow, onTerminal, onCompact }: LocalBelowProps & {
  readonly models: Models;
  readonly folders: Folders;
  readonly usage?: Usage;
  readonly reviews?: Reviews | undefined;
  readonly own: DesktopText["own"];
  readonly onShow?: (chat: string) => void;
  readonly onTerminal?: () => void;
  readonly onCompact: () => void;
}) {
  const reads = useReview(reviews, chat) !== null;
  const where = useFolders(folders, chat);
  return (
    <div className="below-box">
      {where && chat !== null && (
        <>
          <FolderMenu chat={chat} where={where} folders={folders} words={own.plus} {...(onNewChat ? { onNewChat } : {})} {...(onShow ? { onShow: () => onShow(chat) } : {})} {...(onTerminal ? { onTerminal } : {})} />
          {where.branch && (
            <span className="below-btn" data-still="" data-branch="" title={`${own.plus.branch}: ${where.branch}`}>
              <GitBranch size={14} className="shrink-0" />
              <span className="truncate">{where.branch}</span>
            </span>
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
        <ModelMenu models={models} chat={chat} words={own.models} />
        {usage && <UsageMenu usage={usage} chat={chat} words={own.usage} onCompact={onCompact} />}
      </div>
    </div>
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
