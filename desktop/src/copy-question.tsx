import { useEffect, useState, useSyncExternalStore } from "react";
import type { Copies, Left } from "./copies";
import type { DesktopText } from "./text";

/** Before deleting a chat that works in a copy: whether the copy goes too, and what would go with it. */
export function CopyQuestion({ chat, copies, words }: { readonly chat: string; readonly copies: Copies; readonly words: DesktopText["own"]["place"] }) {
  const [left, setLeft] = useState<Left | null>(null);
  const goes = useSyncExternalStore(copies.listen, () => copies.goes(chat));
  const why = useSyncExternalStore(copies.listen, () => copies.whyNot(chat));
  useEffect(() => {
    let here = true;
    void copies.read(chat).then((l) => { if (here) setLeft(l ?? null); });
    return () => { here = false; };
  }, [copies, chat, why]);
  // Asked each time: one that was ticked and then cancelled isn't.
  useEffect(() => () => copies.tick(chat, false), [copies, chat]);
  if (!left) return null;
  const failed = why !== undefined && Object.hasOwn(words.failed, why) ? words.failed[why as keyof typeof words.failed] : null;
  const names = left.ignored.join(", ");
  const more = left.all - left.ignored.length;
  const said = more > 0 ? words.andMore.replace("{n}", String(more)).replace("{names}", () => names) : names;
  return (
    <div className="copy-question">
      {left.stays === null ? (
        <>
          <label>
            <input type="checkbox" checked={goes} onChange={(e) => copies.tick(chat, e.target.checked)} />
            <span>{words.remove}</span>
          </label>
          {left.all > 0 && <p>{words.goesToo.replace("{names}", () => said)}</p>}
          <p>{words.keeps.replace("{branch}", () => left.branch)}</p>
        </>
      ) : <p>{words.stays[left.stays].replace("{folder}", () => left.folder)}</p>}
      {failed && <p role="status">{failed}</p>}
    </div>
  );
}
