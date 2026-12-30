import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Browsers, Sites } from "./browser";
import type { DesktopText } from "./text";

/** Where the agents may be without asking, and whether the person's sessions are kept. */
export function AllowedSites({ browsers, words, onClose }: { readonly browsers: Browsers; readonly words: DesktopText["own"]["browser"]; readonly onClose: () => void }) {
  const its = words.sites;
  const [all, setAll] = useState<Sites | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const look = useCallback(() => browsers.sites().then(setAll, () => setWrong(true)), [browsers]);
  useEffect(() => {
    box.current?.focus();
    void look();
    // A question can be answered meanwhile.
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [look]);
  useEffect(() => {
    // Before the chat, where it would stop the turn.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const change = async (what: Promise<void>) => {
    setBusy(true);
    setWrong(false);
    await what.catch(() => setWrong(true));
    await look();
    setBusy(false);
    // The one pressed may be gone.
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
  };
  return (
    <div ref={box} role="dialog" aria-label={its.title} tabIndex={-1} className="nc-pop browser-allowed" data-allowed-sites="">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-[14px] font-medium">{its.title}</h3>
        <button type="button" className="bar-btn" aria-label={its.close} title={its.close} onClick={onClose}><X size={15} /></button>
      </div>
      <p className="m-0 fg-muted">{all?.all.length === 0 ? its.none : its.says}</p>
      {all && all.all.length > 0 && (
        <ul className="nice-scroll">
          {all.all.map(({ host, until }) => (
            <li key={host}>
              <span className="min-w-0 flex-1"><span className="block [overflow-wrap:anywhere]">{host}</span><small className="fg-muted">{its[until]}</small></span>
              <button type="button" className="bar-btn" aria-label={its.drop.replace("{host}", () => host)} title={its.drop.replace("{host}", () => host)} disabled={busy} onClick={() => void change(browsers.forbid(host))}><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {all && (
        <label className="browser-fresh">
          <input type="checkbox" checked={all.fresh} disabled={busy} onChange={(e) => void change(browsers.startFresh(e.target.checked))} />
          <span><span className="block">{its.fresh}</span><small className="fg-muted">{its.freshWhy}</small></span>
        </label>
      )}
      {wrong && <p className="m-0" role="alert">{its.failed}</p>}
    </div>
  );
}
