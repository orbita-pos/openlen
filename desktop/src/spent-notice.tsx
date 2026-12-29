import { useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { useAccounts, type Accounts } from "./accounts";
import { nameOf } from "./accounts-menu";
import type { LocalEngine } from "./board";
import { FACES, NAMES, type Engines } from "./engine";
import { Notice } from "./notice";
import { isSoon } from "./resumes";
import type { Aside } from "./spent";
import type { DesktopText } from "./text";
import { resetOf } from "./usage-menu";

const NOBODY: readonly LocalEngine[] = [];

/** What there is to say of the account of this chat: it is spent, with the other agents that can go on, or it was given to
    it. Another account is never offered: whoever makes these agents doesn't want their limits gone round. */
export function SpentNotice({ by, aside, accounts, own, others = NOBODY, engines = null, onWait }: {
  /** Whose the account is. */
  readonly by: LocalEngine;
  readonly aside: Aside;
  readonly accounts: Accounts;
  readonly own: DesktopText["own"];
  /** The other agents that can go on with it. */
  readonly others?: readonly LocalEngine[];
  readonly engines?: Engines | null;
  /** It goes on by itself when the plan is back. Rejects with a code. Absent, there is no such time for it. */
  readonly onWait?: (() => Promise<void>) | undefined;
}) {
  useAccounts(accounts);
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const [asking, setAsking] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const words = own.accounts.spent;
  const all = accounts.list();
  const its = all.find((a) => a.id === aside.account);
  if (!its) return null;
  const name = nameOf(its, own);
  if (aside.kind === "given")
    return (
      <div className="nc shrink-0 px-4 py-2" data-spent="">
        <Notice face={FACES[by]}>{words.given.replace("{name}", () => name)}</Notice>
      </div>
    );
  const canWait = onWait !== undefined && isSoon(aside.resets);
  // With one account and nothing to do about it, what the agent said is enough.
  if (all.length < 2 && others.length === 0 && !canWait) return null;
  const only = others.length === 1 ? NAMES[others[0]!] : null;
  const other = own.earlier.other;
  const when = resetOf(aside.resets, locale);
  const go = (engine: LocalEngine) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(null);
    engines!.goOn(engine).then(() => setOpen(false), () => setFailed(words.failed)).finally(() => { busy.current = false; });
  };
  const wait = () => {
    setFailed(null);
    setAsking(true);
    onWait!().catch((code) => setFailed(code === "tooFar" ? own.resume.tooFar : own.resume.unknown)).finally(() => setAsking(false));
  };
  const toggle = () => {
    setFailed(null);
    setOpen(!open);
  };
  return (
    <div className="nc shrink-0 px-4 py-2" data-spent="">
      <Notice
        face={FACES[by]}
        inner={refContenedor}
        onKeyDown={alPulsarTecla}
        actions={others.length > 0 && (
          <button ref={refDisparador} type="button" className="nc-btn nc-btn-sm nc-btn-primary max-w-full" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
            <span className="truncate">{only !== null ? words.one.replace("{name}", () => only) : other}</span>
          </button>
        )}
        below={<>
          {canWait && (
            <label className="spent-wait">
              <input type="checkbox" checked={asking} disabled={asking} onChange={wait} />
              {asking ? own.resume.asking : own.resume.tick}
            </label>
          )}
          {failed && !open && <p role="alert" className="nc-bad">{failed}</p>}
          {open && <div className="spent-list">
            <div role="menu" aria-label={other}>
              {others.map((engine) => { const Face = FACES[engine]; return (
                <button key={engine} type="button" role="menuitem" data-go-on={engine} className="nc-pop-row engine-row" onClick={() => go(engine)}>
                  <Face size={22} />
                  <span className="font-medium fg">{NAMES[engine]}</span>
                </button>
              ); })}
            </div>
            <p>{words.says}</p>
            {failed && <p role="alert" className="nc-bad">{failed}</p>}
          </div>}
        </>}
      >
        {(aside.of ? words.reachedOf : words.reached).replace("{name}", () => name).replace("{model}", () => aside.of ?? "")}
        {when && ` ${words.back.replace("{when}", () => when)}`}
      </Notice>
    </div>
  );
}
