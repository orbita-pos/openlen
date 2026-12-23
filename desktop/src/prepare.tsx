import { useEffect, useState } from "react";
import type { Setup, SetupStep } from "./claude";
import type { DesktopText } from "./text";

/** Makes ready the agent that needs nothing of the person: one click, and it says what comes and where what they write goes. */
export function Prepare({ words, setup }: {
  readonly words: DesktopText["own"]["prepare"];
  readonly setup: Setup;
}) {
  const [{ percent, failed: code }, setStep] = useState<SetupStep>({ percent: null, failed: null });
  useEffect(() => setup.onStep(setStep), [setup]);
  const why: Readonly<Record<string, string>> = words.why;
  const failed = code && (why[code] ?? why.unknown!);
  return (
    <section className="nc shrink-0 px-4 py-3" data-prepare="" aria-label={words.title}>
      <div className="mx-auto max-w-[760px] rounded-2xl border bd bg-elev p-5 text-[14px] fg">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{words.title}</h2>
        <p className="mt-1.5">{words.says}</p>
        <p className="mt-1.5 fg-muted">{words.privacy}</p>
        {failed && <p role="alert" className="nc-bad mt-3">{failed}</p>}
        {percent === null ? (
          <button type="button" className="nc-btn mt-4" onClick={() => void setup.start()}>{failed ? words.again : words.start}</button>
        ) : (
          <div className="mt-4 flex items-center gap-3">
            <div role="progressbar" aria-label={words.start} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="usage-bar min-w-0 flex-1"><i style={{ width: `${percent}%` }} data-level="ok" /></div>
            <span className="w-[92px] shrink-0 text-right tabular-nums" role="status">{percent < 100 ? `${percent} %` : words.last}</span>
            {percent < 100 && <button type="button" className="nc-btn nc-btn-sm" onClick={() => void setup.cancel()}>{words.cancel}</button>}
          </div>
        )}
      </div>
    </section>
  );
}
