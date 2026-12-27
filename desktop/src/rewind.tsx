import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { splitCorrections } from "@/components/workspace-v2/chat/chat-turn";
import type { LocalRewindProps } from "@/components/workspace-v2/chat/chat-host";
import { LOCAL_FILE } from "@/lib/projects/chat-files";
import type { LocalEngine } from "./board";
import type { Engines } from "./engine";
import { FACES } from "./engine";
import { Notice } from "./notice";
import type { Plan, Rewinds } from "./rewinds";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["rewind"];
const still = () => () => {};
const why = (words: Words, code: unknown) => (typeof code === "string" && Object.hasOwn(words.cant, code) ? words.cant[code as keyof Words["cant"]] : words.failed);

/** Under a message of the person's: to say it another way, in a chat that goes on from before it. */
export function RewindButton({ chat, turn, rewinds, engines, words }: LocalRewindProps & { readonly rewinds: Rewinds; readonly engines: Engines; readonly words: Words }) {
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  // What other chats said can't be said again.
  if (chat === null || (!turn.userText.trim() && !turn.attachedFiles?.length && !turn.attachedImages?.length && !turn.attachedImage)) return null;
  return (
    <div ref={refContenedor} className="rewind" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="rewind-open" data-rewind={turn.id} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{words.edit}</button>
      {open && <RewindCard chat={chat} turn={turn} rewinds={rewinds} engines={engines} words={words} onClose={() => { setOpen(false); refDisparador.current?.focus(); }} />}
    </div>
  );
}

function RewindCard({ chat, turn, rewinds, engines, words, onClose }: { readonly chat: string; readonly turn: LocalRewindProps["turn"]; readonly rewinds: Rewinds; readonly engines: Engines; readonly words: Words; readonly onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [withFiles, setWithFiles] = useState(false);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  useEffect(() => {
    let here = true;
    void rewinds.plan(chat, turn.id).then((p) => { if (here) setPlan(p); }, () => { if (here) setPlan({ files: [], cant: "unknown" }); });
    return () => { here = false; };
  }, [rewinds, chat, turn.id]);
  // Under the last message there is no room for it.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: "nearest" }); }, [plan, withFiles, failed]);
  const can = (plan?.files ?? []).filter((f) => f.stays === null);
  const chosen = withFiles ? can.map((f) => f.path).filter((p) => !off.has(p)) : [];
  const go = () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const { text, corrections } = splitCorrections(turn.userText);
    const all = turn.attachedFiles ?? [];
    // Of one from before the window was opened only its name is kept.
    const named = (url: string) => url.startsWith(`${LOCAL_FILE}${turn.id}/`);
    const images = turn.attachedImages ?? (turn.attachedImage ? [turn.attachedImage] : []);
    const look = { text: [text, ...corrections].join("\n"), files: all.filter((f) => !named(f.url)), images };
    void engines.rewind(chat, turn.id, look, all.filter((f) => named(f.url)).map((f) => f.name), chosen).then(onClose, (code) => { setFailed(code); setBusy(false); });
  };
  return (
    <div ref={card} role="dialog" aria-label={words.title} className="rewind-card">
      <strong>{words.title}</strong>
      <label><input type="radio" name={`rewind-${turn.id}`} checked={!withFiles} disabled={busy} onChange={() => setWithFiles(false)} /><span>{words.only}</span></label>
      <label><input type="radio" name={`rewind-${turn.id}`} checked={withFiles} disabled={busy || can.length === 0} onChange={() => setWithFiles(true)} /><span>{words.files}</span></label>
      {plan === null
        ? <p role="status">{words.looking}</p>
        : plan.cant !== null
          ? <p>{why(words, plan.cant)}</p>
          : plan.files.length === 0
            ? <p>{words.none}</p>
            : (
              <ul className="rewind-files nice-scroll" data-off={withFiles ? undefined : ""}>
                {plan.files.map((f) => (
                  <li key={f.path}>
                    {f.stays === null
                      ? <label><input type="checkbox" checked={!off.has(f.path)} disabled={!withFiles || busy} onChange={(e) => { const next = new Set(off); if (e.target.checked) next.delete(f.path); else next.add(f.path); setOff(next); }} /><span className="rewind-path">{f.path}</span></label>
                      : <span className="rewind-stays"><span className="rewind-path">{f.path}</span></span>}
                    {(f.stays !== null || f.gone) && <small>{f.stays === null ? words.gone : words.stays[f.stays]}</small>}
                  </li>
                ))}
              </ul>
            )}
      {withFiles && <p>{words.beyond}</p>}
      <p>{words.keeps}</p>
      {failed !== null && <p role="alert">{why(words, failed)}</p>}
      <div className="rewind-do">
        <button type="button" className="nc-btn nc-btn-sm" onClick={onClose}>{words.cancel}</button>
        <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" data-rewind-go="" disabled={busy || (withFiles && chosen.length === 0)} onClick={go}>{words.go}</button>
      </div>
    </div>
  );
}

/** Over a chat that went back, and over the one it left if its files did. */
export function RewindNote({ chat, by, rewinds, words }: { readonly chat: string | null; readonly by: LocalEngine; readonly rewinds: Rewinds | undefined; readonly words: Words }) {
  const its = useSyncExternalStore(rewinds?.listen ?? still, () => rewinds?.of(chat) ?? null);
  const back = useSyncExternalStore(rewinds?.listen ?? still, () => rewinds?.back(chat) ?? null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  if (!rewinds || chat === null || (!its && !back)) return null;
  const names = (all: readonly string[]) => (all.length > 4 ? words.andMore.replace("{n}", String(all.length - 4)).replace("{names}", () => all.slice(0, 4).join(", ")) : all.join(", "));
  const n = back?.files.done.length ?? 0;
  const said = [
    its && words.knows[its.knows],
    back && n > 0 && (n === 1 ? words.oneBack : words.back.replace("{n}", String(n))),
    back && back.files.left.length > 0 && words.left.replace("{names}", () => names(back.files.left)),
    back?.stuck && words.stuck.replace("{names}", () => names(back.stuck!)),
    its && its.lost.length > 0 && words.again.replace("{names}", () => names(its.lost)),
    failed !== null && why(words, failed),
  ].filter(Boolean);
  const undo = () => { setBusy(true); setFailed(null); void rewinds.undo(chat).catch(setFailed).finally(() => setBusy(false)); };
  return (
    <div className="nc shrink-0 px-4 py-2" data-rewind-note="">
      <Notice face={FACES[by]} busy={busy} actions={back && (
        <>
          {!its && <button type="button" className="nc-btn nc-btn-sm notice-quiet" onClick={() => rewinds.close(chat)}>{words.ok}</button>}
          {n > 0 && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" data-rewind-undo="" disabled={busy} onClick={undo}>{words.undo}</button>}
        </>
      )}>{said.join(" ")}</Notice>
    </div>
  );
}
