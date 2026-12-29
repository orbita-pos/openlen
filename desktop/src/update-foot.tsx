import { useContext, useState } from "react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { UpdatesContext, useUpdate, type Loss, type Update, type UpdateWords, type Updates } from "./updates";

const RELEASES = "https://github.com/orbita-pos/openlen/releases/tag/len-desktop-v";

/** At the foot of the window's side: which version this is and, once a newer one is here, a click to go on with it. */
export function UpdateFoot() {
  const updates = useContext(UpdatesContext);
  const now = useUpdate(updates);
  return updates && now && <Foot updates={updates} now={now} />;
}

/** Going on with the version that is ready, once they know what would be lost. `onTold`: there is something to read. */
export function useRestart(updates: Updates, now: Update, onTold?: () => void) {
  const { words } = updates;
  // Null: not asked to restart, or nothing would be lost.
  const [losses, setLosses] = useState<readonly Loss[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const why = (code: unknown) => (words.why as Readonly<Record<string, string>>)[String(code)] ?? words.why.unknown;
  const busy = asking || now.state === "putting";
  const tried = (doing: Promise<unknown>) => {
    setFailed(null);
    return doing.catch((code: unknown) => { setFailed(why(code)); onTold?.(); });
  };
  /** `sure`: they were told what would be lost. */
  const restart = (sure: boolean) => {
    if (busy) return;
    setAsking(true);
    void tried((async () => {
      const lost = sure ? [] : await updates.losses();
      if (lost.length === 0) return updates.put();
      setLosses(lost);
      onTold?.();
    })()).finally(() => setAsking(false));
  };
  const forget = () => { setLosses(null); setFailed(null); };
  return { losses, trouble: failed ?? (now.trouble && why(now.trouble)), busy, tried, restart, forget };
}

export function Losses({ losses, words }: { readonly losses: readonly Loss[]; readonly words: UpdateWords }) {
  return (
    <div data-losses="">
      <p>{words.loses}</p>
      <ul>{losses.map((l) => <li key={l}>{words.losses[l]}</li>)}</ul>
    </div>
  );
}

function Foot({ updates, now }: { readonly updates: Updates; readonly now: Update }) {
  const { words } = updates;
  const [open, setOpen] = useState(false);
  const { losses, trouble, busy, tried, restart, forget } = useRestart(updates, now, () => setOpen(true));
  const close = () => { setOpen(false); forget(); };
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: close });
  const ready = now.state === "ready";
  const say = (text: string) => text.replace("{version}", now.next ?? "");
  const status = now.state === "looking" ? words.looking
    : now.state === "bringing" ? say(words.bringing)
    : now.state === "putting" ? words.putting
    : ready ? say(words.ready)
    : !now.able ? words.unable
    : now.looked && !now.trouble ? words.latest
    : null;
  return (
    <div ref={refContenedor} className="nc side-version" data-ready={ready || undefined} onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="version-now" aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        {ready ? words.there : `Len Desktop ${now.version}`}
      </button>
      {ready && !open && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary shrink-0" data-restart="" disabled={busy} onClick={() => restart(false)}>{words.restart}</button>}
      {open && (
        <div role="dialog" aria-label={words.title} className="nc-pop version-pop">
          <strong>Len Desktop {now.version}</strong>
          {status && <p role="status">{status} {ready && <a className="nc-link" href={RELEASES + now.next} target="_blank" rel="noopener noreferrer">{words.changes}</a>}</p>}
          {trouble && <p role="alert">{trouble}</p>}
          {ready && losses && <Losses losses={losses} words={words} />}
          {ready ? (
            <div className="version-do">
              <button type="button" className="nc-btn nc-btn-sm" onClick={close}>{words.later}</button>
              <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" disabled={busy} onClick={() => restart(losses !== null)}>{losses ? words.anyway : words.restart}</button>
            </div>
          ) : now.able && (
            <div className="version-do"><button type="button" className="nc-btn nc-btn-sm" disabled={now.state !== "still"} onClick={() => void tried(updates.look())}>{words.look}</button></div>
          )}
          {now.able && (
            <div className="version-auto">
              <span id="version-auto">{words.auto}<small>{words.autoSays}</small></span>
              <button type="button" role="switch" aria-checked={now.on} aria-labelledby="version-auto" className="team-switch" onClick={() => void tried(updates.turn(!now.on))}><i /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
