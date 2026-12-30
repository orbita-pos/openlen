import { ExternalLink } from "lucide-react";
import type { Draft, LinkState, OpenLenWords } from "./openlen";
import { useState } from "react";
import { LenFace } from "@/components/workspace-v2/chat/len-face";
import { Notice } from "./notice";
import { PanelBack } from "./side-panel";

function Out({ href, children }: { readonly href: string; readonly children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="nc-btn nc-btn-sm inline-flex items-center gap-1.5">
      {children}
      <ExternalLink size={13} aria-hidden />
    </a>
  );
}

/** The OpenLen project of the conversation: how its draft is and how it looks. */
export function ProjectPreview({ draft, words, onLook }: { readonly draft: Draft; readonly words: OpenLenWords; readonly onLook: (ask: string) => void }) {
  const { state, capture, note, link, editor } = draft;
  const title = draft.title ?? words.untitled;
  const busy = state === "saving" || state === "looking";
  const says = state === "seen" && !capture ? words.states.unseen : words.states[state];
  return (
    <aside
      className="nc flex max-h-[40%] shrink-0 flex-col border-b bd bg-side min-[900px]:order-last min-[900px]:max-h-none min-[900px]:w-[46%] min-[900px]:border-b-0 min-[900px]:border-l"
      aria-label={title}
      data-project={state}
    >
      <header className="flex flex-wrap items-center gap-2 px-4 py-3">
        <PanelBack />
        <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] font-medium fg">{title}</h2>
        {!busy && state !== "seen" && state !== "approval" && (
          <button type="button" className="nc-btn nc-btn-sm" onClick={() => onLook(words.lookText.replace("{title}", () => title))}>{words.look}</button>
        )}
        {link && <Out href={link}>{state === "approval" ? words.approve : words.visit}</Out>}
        {editor && <Out href={editor}>{words.open}</Out>}
      </header>
      <p className="m-0 px-4 pb-3 text-[13.5px] fg-muted" role="status">{says}</p>
      {(capture || note) && (
        <div className="nc-scroll min-h-0 flex-1 overflow-auto px-4 pb-4">
          {capture && <img src={capture} alt={words.capture.replace("{title}", () => title)} className="block w-full rounded-[10px] border bd" />}
          {note && (
            <details className="mt-3 text-[12.5px] fg-muted">
              <summary className="cursor-pointer">{words.measured}</summary>
              <pre className="m-0 mt-2 whitespace-pre-wrap break-words font-mono text-[12px]">{note}</pre>
            </details>
          )}
        </div>
      )}
    </aside>
  );
}

/** OpenLen waits for the person to sign in: said once, and nothing opens without a click. */
export function ConnectOpenLen({ state, words, onConnect, onSkip }: {
  readonly state: Exclude<LinkState, "none">;
  readonly words: OpenLenWords;
  readonly onConnect: () => Promise<void>;
  readonly onSkip: () => Promise<void>;
}) {
  const [failed, setFailed] = useState(false);
  const waiting = state === "waiting";
  return (
    <div className="nc shrink-0 px-4 py-2" data-openlen={state}>
      <Notice
        face={LenFace}
        {...(waiting || failed ? {} : { title: words.title })}
        busy={waiting && !failed}
        actions={<>
          <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => void onSkip()}>{words.skip}</button>
          {!waiting && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => onConnect().catch(() => setFailed(true))}>{words.connect}</button>}
        </>}
      >
        {failed ? words.failed : waiting ? words.waiting : words.signIn}
      </Notice>
    </div>
  );
}
