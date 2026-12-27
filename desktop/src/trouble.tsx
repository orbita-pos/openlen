import { useState } from "react";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { ENGINE_OF, FACES } from "./engine";
import { Notice } from "./notice";
import type { DesktopText } from "./text";

/** Where each agent tells how to install it. */
const INSTALL: Partial<Record<LocalRuntime["kind"], string>> = { claude: "https://code.claude.com/docs/en/setup", codex: "https://developers.openai.com/codex", gemini: "https://antigravity.google/docs/getting-started?tab=cli" };

/** Why the agent can't work yet, and what to do about it without leaving the window. */
export function Trouble({
  whose = "claude",
  code,
  own,
  onSignIn,
  onCancel,
  onAccept,
  api = whose === "claude",
  onSolved,
}: {
  readonly whose?: LocalRuntime["kind"];
  readonly code: string;
  readonly own: DesktopText["own"];
  readonly onSignIn: (api: boolean) => Promise<void>;
  readonly onCancel: () => Promise<void>;
  readonly onAccept?: () => Promise<void>;
  /** Whether that account can go with an API key instead. */
  readonly api?: boolean;
  /** The account may be another now: ask for everything again. */
  readonly onSolved: () => void;
}) {
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const words: Readonly<Record<string, string>> = { ...own.accounts.why, ...own.ends };
  const signIn = async (api: boolean) => {
    setFailed(null);
    setWaiting(true);
    try {
      await onSignIn(api);
      onSolved();
    } catch (why) {
      // Signed in, with something to say yes to.
      if (why === "paidApart") return onSolved();
      setFailed(why === "cancelled" ? null : why === "signInFailed" || typeof why !== "string" ? own.signIn.failed : words[why] ?? own.signIn.failed);
    } finally {
      setWaiting(false);
    }
  };
  const out = code === "signedOut";
  return (
    <div className="nc shrink-0 px-4 py-2" data-trouble={code}>
      <Notice
        face={FACES[ENGINE_OF[whose]]}
        busy={waiting}
        actions={waiting ? (
          <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => void onCancel()}>{own.signIn.cancel}</button>
        ) : out ? (
          <>
            {api && <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => void signIn(true)}>{own.signIn.api}</button>}
            <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => void signIn(false)}>{own.signIn.start}</button>
          </>
        ) : (
          <>
            <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={onSolved}>{own.signIn.retry}</button>
            {code === "notInstalled" && INSTALL[whose] && <a href={INSTALL[whose]} target="_blank" rel="noopener noreferrer" className="nc-btn nc-btn-sm nc-btn-primary">{own.signIn.install}</a>}
            {code === "paidApart" && onAccept && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => void onAccept().then(onSolved, onSolved)}>{own.signIn.accept}</button>}
          </>
        )}
      >
        {waiting ? own.signIn.waiting : failed ?? (out ? own.signIn.title : words[code] ?? own.ends.unknown)}
      </Notice>
    </div>
  );
}
