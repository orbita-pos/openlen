import { useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { LocalEngine } from "./board";
import { FACES } from "./engine";
import { Notice } from "./notice";
import type { Resume, ResumeWords } from "./resumes";
import { resetOf } from "./usage-menu";

/** This chat goes on by itself at a time, or couldn't: then the person says. */
export function ResumeNotice({ by, resume: { at, state }, words, onOff, onNow }: {
  readonly by: LocalEngine;
  readonly resume: Resume;
  readonly words: ResumeWords;
  readonly onOff: () => Promise<void>;
  /** Rejects with a code. */
  readonly onNow: () => Promise<void>;
}) {
  const locale = useLocale();
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const press = (what: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    what().catch(() => setFailed(true)).finally(() => { busy.current = false; });
  };
  const waiting = state === "waiting";
  const when = at === null ? null : resetOf(at / 1000, locale);
  return (
    <div className="nc shrink-0 px-4 py-2" data-resume={state}>
      <Notice
        face={FACES[by]}
        actions={
          <>
            <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => press(onOff)}>{waiting ? words.cancel : words.leave}</button>
            {!waiting && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => press(onNow)}>{words.now}</button>}
          </>
        }
        below={failed && <p role="alert" className="nc-bad">{words.wrong}</p>}
      >
        {waiting ? `${when ? words.at.replace("{when}", () => when) : words.soon} ${words.keep}` : words[state]}
      </Notice>
    </div>
  );
}
