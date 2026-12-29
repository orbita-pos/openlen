import { createContext, useContext } from "react";
import { LenFace } from "@/components/workspace-v2/chat/len-face";
import type { LenWords } from "./len-projects";
import { Notice } from "./notice";
import { Losses, useRestart } from "./update-foot";
import { UpdatesContext, useUpdate, type Update, type Updates } from "./updates";

const RELEASES = "https://github.com/orbita-pos/openlen/releases";

/** Where Len's chat puts what is over it, when this app is too old. */
export const OldContext = createContext<Parameters<typeof OldVersion>[0] | null>(null);
export function OldOverChat() {
  const old = useContext(OldContext);
  return old && <OldVersion {...old} />;
}

/** OpenLen has gone on without this version. What can be done about it goes in the same place. */
export function OldVersion({ words, onOutside }: { readonly words: LenWords; readonly onOutside: (url: string) => void }) {
  const updates = useContext(UpdatesContext);
  const now = useUpdate(updates);
  return (
    <div className="nc shrink-0 px-4 pb-1 pt-3" data-old-version="">
      {updates && now?.able && !(now.state === "still" && now.looked && !now.trouble)
        ? <Updatable updates={updates} now={now} words={words} />
        // It can't update itself, or it has looked and found nothing.
        : <Notice face={LenFace} actions={<button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => onOutside(RELEASES)}>{words.getNew}</button>}>{words.old}</Notice>}
    </div>
  );
}

function Updatable({ updates, now, words }: { readonly updates: Updates; readonly now: Update; readonly words: LenWords }) {
  const own = updates.words;
  const { losses, trouble, busy, restart, tried } = useRestart(updates, now);
  const say = (text: string) => text.replace("{version}", now.next ?? "");
  const status = now.state === "looking" ? own.looking : now.state === "bringing" ? own.bringing : now.state === "ready" ? own.ready : now.state === "putting" ? own.putting : null;
  const action = now.state === "ready"
    ? <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" disabled={busy} onClick={() => restart(losses !== null)}>{losses ? own.anyway : own.restart}</button>
    : now.state === "still" && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => void tried(updates.look())}>{own.look}</button>;
  return (
    <Notice face={LenFace} busy={now.state !== "ready" && now.state !== "still"} actions={action} below={now.state === "ready" && losses && <Losses losses={losses} words={own} />}>
      {words.old} {status && say(status)} {trouble}
    </Notice>
  );
}
