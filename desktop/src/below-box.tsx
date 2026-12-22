import { Folder, X } from "lucide-react";
import { nameOf, useFolders, type Folders } from "./folders";
import { ModeButton } from "./mode-menu";
import { ModelMenu } from "./model-menu";
import type { Models } from "./models";
import type { DesktopText } from "./text";

/** Under the box: where Claude works, how much it asks when it isn't everything, and which model answers. */
export function BelowBox({ chat, models, folders, own }: { readonly chat: string | null; readonly models: Models; readonly folders: Folders; readonly own: DesktopText["own"] }) {
  const where = useFolders(folders, chat);
  const { choose, leave } = own.plus;
  return (
    <div className="below-box">
      {where && chat !== null && (
        <div className="below-folders">
          {where.own && !where.begun ? (
            <button type="button" className="below-btn" title={`${where.folder}\n${choose}`} aria-label={`${choose} (${nameOf(where.folder)})`} onClick={() => void folders.pick(chat)}>
              <Folder size={14} className="shrink-0" />
              <span className="truncate">{nameOf(where.folder)}</span>
            </button>
          ) : (
            <Chip folder={where.folder} leave={leave} {...(where.begun ? {} : { onLeave: () => void folders.leave(chat, where.folder) })} />
          )}
          {where.more.map((f) => <Chip key={f} folder={f} leave={leave} onLeave={() => void folders.leave(chat, f)} />)}
        </div>
      )}
      <ModeButton models={models} chat={chat} words={own.modes} />
      <div className="ml-auto shrink-0">
        <ModelMenu models={models} chat={chat} words={own.models} />
      </div>
    </div>
  );
}

function Chip({ folder, leave, onLeave }: { readonly folder: string; readonly leave: string; readonly onLeave?: () => void }) {
  return (
    <span className="below-btn" data-still="" title={folder}>
      <Folder size={14} className="shrink-0" />
      <span className="truncate">{nameOf(folder)}</span>
      {onLeave && <button type="button" aria-label={`${leave} ${nameOf(folder)}`} title={leave} onClick={onLeave}><X size={13} /></button>}
    </span>
  );
}
