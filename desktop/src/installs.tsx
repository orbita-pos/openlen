import { useEffect, useState } from "react";
import type { LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { ENGINE_OF, FACES } from "./engine";
import { Notice } from "./notice";
import type { DesktopText } from "./text";

/** Whether its installer is working, and the code of why it couldn't the last time. */
export interface InstallStep { readonly on: boolean; readonly failed: string | null }

/** `install.rs`: with its makers' own installer. It goes on whichever chat is on screen. */
export interface Install {
  start(): Promise<void>;
  cancel(): Promise<void>;
  onStep(listener: (step: InstallStep) => void): () => void;
}

/** What comes and from whose house, as `install.rs` has it, and where they tell how to do it by hand. */
const FROM = {
  claude: { name: "Claude Code", site: "claude.ai", maker: "Anthropic", guide: "https://code.claude.com/docs/en/setup" },
  codex: { name: "Codex", site: "chatgpt.com", maker: "OpenAI", guide: "https://developers.openai.com/codex" },
  gemini: { name: "Antigravity CLI", site: "antigravity.google", maker: "Google", guide: "https://antigravity.google/docs/getting-started?tab=cli" },
} as const;
export type Installed = keyof typeof FROM;
export const canInstall = (kind: LocalRuntime["kind"]): kind is Installed => kind in FROM;

/** That agent isn't on this computer: a click installs it, once it is said from where. */
export function InstallNotice({ whose, install, own, onSolved }: {
  readonly whose: Installed;
  readonly install: Install;
  readonly own: DesktopText["own"];
  readonly onSolved: () => void;
}) {
  const [{ on, failed }, setStep] = useState<InstallStep>({ on: false, failed: null });
  useEffect(() => install.onStep(setStep), [install]);
  const { name, site, maker, guide } = FROM[whose];
  const words = own.install;
  const say = (text: string) => text.replace("{name}", name).replace("{site}", site).replace("{maker}", maker);
  const why = failed && ((words.why as Readonly<Record<string, string>>)[failed] ?? words.why.unknown);
  return (
    <div className="nc shrink-0 px-4 py-2" data-trouble="notInstalled">
      <Notice
        face={FACES[ENGINE_OF[whose]]}
        title={say(on ? words.working : words.title)}
        busy={on}
        actions={on ? (
          <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => void install.cancel()}>{words.cancel}</button>
        ) : (
          <>
            {failed && <a href={guide} target="_blank" rel="noopener noreferrer" className="nc-btn nc-btn-sm notice-quiet">{words.guide}</a>}
            <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={onSolved}>{own.signIn.retry}</button>
            <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" data-install="" onClick={() => void install.start()}>{failed ? words.again : say(words.start)}</button>
          </>
        )}
      >
        {on ? words.wait : why || say(words.says)}
      </Notice>
    </div>
  );
}
