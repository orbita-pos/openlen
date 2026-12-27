import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Closing, Closings, Failure } from "./closings";
import type { Left } from "./copies";
import type { Where } from "./folders";
import type { DesktopText } from "./text";

type Own = DesktopText["own"];
type Step =
  | { readonly is: "bring" }
  | { readonly is: "brought" }
  | { readonly is: "remove"; readonly left: Left }
  | { readonly is: "failed"; readonly why: Failure };

const wordOf = <T extends object>(words: T, code: string) => (Object.hasOwn(words, code) ? (words[code as keyof T] as string) : undefined);

/** Under what a chat changed in its copy: what is done with it. The app writes to the box, and sends nothing. */
export function CopyClose({ chat, closings, folders, own, onBox }: {
  readonly chat: string;
  readonly closings: Closings;
  readonly folders: { listen(l: () => void): () => void; of(chat: string): Where | undefined; look(): void };
  readonly own: Own;
  readonly onBox: (text: string) => void;
}) {
  const words = own.closing;
  // Another one each time a turn ends, or the person comes back to the window.
  const where = useSyncExternalStore(folders.listen, () => folders.of(chat));
  const [now, setNow] = useState<Closing | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [works, setWorks] = useState(false);
  const here = useRef(true);
  /** What is already in the box, until something changes: pressing again doesn't write it twice. */
  const put = useRef<string | null>(null);
  const toBox = (text: string) => {
    if (put.current === text) return;
    put.current = text;
    onBox(text);
  };
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => {
    let last = true;
    put.current = null;
    void closings.read(chat).then((c) => {
      if (!last) return;
      setNow(c);
      // What was being asked was of how it was.
      setStep((s) => (s?.is === "bring" && c?.state !== "ready" ? null : s));
    });
    return () => { last = false; };
  }, [closings, chat, where]);
  if (!now) return null;

  const fill = (text: string, names = "") => text
    .replaceAll("{onto}", () => now.onto ?? "")
    .replaceAll("{branch}", () => now.branch)
    .replaceAll("{on}", () => now.on ?? "")
    .replaceAll("{folder}", () => now.folder)
    .replaceAll("{names}", () => names);
  const list = (some: readonly string[], all: number) => {
    const names = some.join(", ");
    return all > some.length ? own.place.andMore.replace("{n}", String(all - some.length)).replace("{names}", () => names) : names;
  };
  const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("{n}", String(n)));

  const during = async (does: () => Promise<void>) => {
    if (works) return;
    setWorks(true);
    try { await does(); } finally { if (here.current) setWorks(false); }
  };
  const ask = () => during(async () => {
    const c = await closings.read(chat);
    if (!here.current || !c) return;
    setNow(c);
    setStep({ is: "bring" });
    if (c.state === "unsaved") toBox(words.asks.commit);
    if (c.state === "clash") toBox(words.asks.resolve.replace("{onto}", () => c.onto ?? ""));
  });
  const bring = () => during(async () => {
    const why = await closings.bring(chat, now.seen);
    const c = await closings.read(chat);
    if (!here.current) return;
    if (c) setNow(c);
    setStep(why ? { is: "failed", why } : { is: "brought" });
  });
  const askRemove = () => during(async () => {
    const left = await closings.left(chat);
    if (here.current) setStep(left && { is: "remove", left });
  });
  const remove = () => during(async () => {
    const why = await closings.remove(chat);
    if (!here.current) return;
    setStep(why && { is: "failed", why });
    folders.look();
  });

  if (now.state === "gone") return <section className="copy-close"><p>{fill(words.gone)}</p></section>;
  // Not one that another chat opened to work in its copy.
  const mine = !!where?.copy;
  const cancel = <button type="button" className="nc-btn nc-btn-sm" disabled={works} onClick={() => setStep(null)}>{words.cancel}</button>;
  const ready = step?.is === "bring" && now.state === "ready";
  const goes = step?.is === "remove" && step.left.stays === null;
  return (
    <section className="copy-close" aria-label={words.title}>
      <h3>{fill(now.onto ? words.to : words.alone)}</h3>
      <div role="status">
        {step?.is === "brought" && <p>{fill(words.brought)}</p>}
        {step?.is === "failed" && (
          <>
            <p className="nc-bad">{fill(wordOf(words.failed, step.why.code) ?? words.failed.unknown)}</p>
            {step.why.detail && <p className="copy-said">{step.why.detail}</p>}
          </>
        )}
        {step?.is === "bring" && (ready
          ? <p>{fill(words.ready).replace("{commits}", count(now.commits, words.oneCommit, words.commits)).replace("{files}", count(now.files, words.oneFile, words.files))}</p>
          : <p>{fill(wordOf(words.states, now.state) ?? words.states.unknown, list(now.names, now.all))}</p>)}
        {step?.is === "remove" && (step.left.stays === null ? (
          <>
            <p>{words.removes}</p>
            {step.left.all > 0 && <p>{own.place.goesToo.replace("{names}", () => list(step.left.ignored, step.left.all))}</p>}
            <p>{own.place.keeps.replace("{branch}", () => step.left.branch)}</p>
          </>
        ) : <p>{own.place.stays[step.left.stays].replace("{folder}", () => step.left.folder)}</p>)}
      </div>
      <div className="copy-does">
        {ready || goes ? (
          <>
            <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" disabled={works} onClick={() => void (ready ? bring() : remove())}>{ready ? words.go : words.remove}</button>
            {cancel}
          </>
        ) : (
          <>
            <button type="button" className="nc-btn nc-btn-sm" disabled={works} onClick={() => void ask()}>{now.onto ? fill(words.bring) : words.go}</button>
            {now.remote && now.onto && <button type="button" className="nc-btn nc-btn-sm" disabled={works} onClick={() => { setStep(null); toBox(fill(words.asks.propose)); }}>{words.propose}</button>}
            {mine && <button type="button" className="nc-btn nc-btn-sm" disabled={works} onClick={() => void askRemove()}>{words.remove}</button>}
          </>
        )}
      </div>
    </section>
  );
}
