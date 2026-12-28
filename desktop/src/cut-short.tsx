import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { LocalCutProps } from "@/components/workspace-v2/chat/chat-host";
import type { LocalAgent } from "./claude";
import type { DesktopText } from "./text";

/** Under an answer that didn't get to its end: its agent goes on from there. Whether it can is Rust's to say. */
export function CutShort({ chat, turn, cuts, words }: LocalCutProps & { readonly cuts: NonNullable<LocalAgent["cuts"]>; readonly words: DesktopText["own"]["cut"] }) {
  const [can, setCan] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    let here = true;
    setCan(false);
    setFailed(false);
    if (chat !== null) void cuts.is(chat).then((is) => { if (here) setCan(is === true); }, () => {});
    return () => { here = false; };
  }, [cuts, chat, turn]);
  if (chat === null || !can) return null;
  const go = () => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    cuts.goOn(chat).catch(() => setFailed(true)).finally(() => { busy.current = false; });
  };
  return (
    <div className="review-back" data-cut="">
      <button type="button" className="nc-btn nc-btn-sm nc-btn-primary review-btn" onClick={go}><Play size={14} className="shrink-0" aria-hidden />{words.go}</button>
      {failed && <span role="alert" className="nc-bad">{words.wrong}</span>}
    </div>
  );
}
