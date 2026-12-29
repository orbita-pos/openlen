import { useEffect, useState, type ComponentType } from "react";
import type { Setup, SetupStep } from "./claude";
import { useOffer, usePick, type Models } from "./models";
import { Notice } from "./notice";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["connect"];
/** Of OpenCode's own site. */
const PRICES = "https://opencode.ai/console/go";
export const SPENDING = "https://opencode.ai/console";

/** Connects the person's account of the agent that this app brings: what it costs first, and then the code to compare. */
export function Connect({ words, setup, comes }: {
  readonly words: Words;
  readonly setup: Setup;
  /** Its program isn't here yet. */
  readonly comes: boolean;
}) {
  const [step, setStep] = useState<SetupStep | null>(null);
  useEffect(() => setup.onStep(setStep), [setup]);
  if (!step) return null;
  const { on, percent, shows, failed: code } = step;
  const why: Readonly<Record<string, string>> = words.why;
  const failed = code && (Object.hasOwn(why, code) ? why[code] : why.unknown);
  const cancel = <button type="button" className="nc-btn nc-btn-sm" onClick={() => void setup.cancel()}>{words.cancel}</button>;
  return (
    <section className="nc shrink-0 px-4 py-2" data-connect="" aria-label={shows ? words.finish : words.title}>
      <div className="mx-auto max-w-[760px] rounded-2xl border bd bg-elev px-5 py-4 text-[14px] fg">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{shows ? words.finish : words.title}</h2>
        {shows ? (
          <>
            <p className="mt-1">{words.compare}</p>
            <p className="connect-code">{shows}</p>
            <div className="mt-3 flex items-center gap-3">
              <span className="nc-spin" aria-hidden />
              <span className="min-w-0 flex-1 fg-muted" role="status">{words.waiting}</span>
              <button type="button" className="nc-btn nc-btn-sm" onClick={() => void setup.reopen().catch(() => {})}>{words.reopen}</button>
              {cancel}
            </div>
          </>
        ) : (
          <>
            <p className="mt-1">{words.says}</p>
            <p className="connect-pays">{words.pays}</p>
            <p className="mt-2 fg-muted">{comes ? `${words.comes} ${words.sees}` : words.sees}</p>
            {failed && <p role="alert" className="nc-bad mt-3">{failed}</p>}
            {!on ? (
              <div className="mt-3 flex items-center gap-4">
                <button type="button" className="nc-btn nc-btn-primary" onClick={() => void setup.start()}>{failed ? words.again : words.start}</button>
                <a href={PRICES} target="_blank" rel="noopener noreferrer" className="nc-link">{words.prices} ↗</a>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-3">
                {percent === null || percent === 100 ? <span className="nc-spin" aria-hidden /> : <div role="progressbar" aria-label={words.start} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="usage-bar min-w-0 flex-1"><i style={{ width: `${percent}%` }} data-level="ok" /></div>}
                <span className={percent === null || percent === 100 ? "min-w-0 flex-1 fg-muted" : "w-[60px] shrink-0 text-right tabular-nums"} role="status">{percent === null || percent === 100 ? words.opening : `${percent} %`}</span>
                {cancel}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** The model chosen spends the person's balance: nothing goes to it until they say so. */
export function UsesBalance({ face, words, models, chat, onYes }: {
  readonly face: ComponentType<{ size: number }>;
  readonly words: Words["balance"];
  readonly models: Models;
  readonly chat: string | null;
  readonly onYes: () => Promise<void>;
}) {
  const offer = useOffer(models);
  const { model: chosen } = usePick(models, chat);
  const name = offer?.models.find((m) => m.id === (chosen ?? offer.model))?.name ?? "";
  return (
    <div className="nc shrink-0 px-4 py-2" data-note="">
      <Notice
        face={face}
        title={words.title}
        actions={(
          <>
            <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={models.show}>{words.other}</button>
            <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => void onYes().catch(() => {})}>{words.yes}</button>
          </>
        )}
      >
        {words.says.replace("{model}", () => name)}
      </Notice>
    </div>
  );
}
