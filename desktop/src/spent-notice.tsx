import { useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { useAccounts, type Accounts } from "./accounts";
import { AccountLine, nameOf } from "./accounts-menu";
import type { LocalEngine } from "./board";
import { FACES, NAMES, type Engines } from "./engine";
import { Notice } from "./notice";
import { isSoon } from "./resumes";
import type { Aside } from "./spent";
import type { DesktopText } from "./text";
import { resetOf } from "./usage-menu";

const NOBODY: readonly LocalEngine[] = [];

/** What there is to say of the account of this chat: it is spent, with the others to go on with, or it was given to it. */
export function SpentNotice({ by, aside, accounts, own, onGo, onSignIn, others: agents = NOBODY, engines = null, onWait }: {
  /** Whose the account is. */
  readonly by: LocalEngine;
  readonly aside: Aside;
  readonly accounts: Accounts;
  readonly own: DesktopText["own"];
  /** Prepares a chat with that one. Rejects with a code. */
  readonly onGo: (account: string | null) => Promise<void>;
  readonly onSignIn: (account: string | null) => Promise<void>;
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
  const others = all.filter((a) => a.id !== aside.account);
  const canWait = onWait !== undefined && isSoon(aside.resets);
  if (others.length + agents.length === 0 && !canWait) return null;
  const only = others.length + agents.length > 1 ? null : others[0] ? nameOf(others[0], own) : NAMES[agents[0]!];
  const other = agents.length > 0 ? own.earlier.other : words.other;
  const when = resetOf(aside.resets, locale);
  const why = (code: unknown) => (code === "stale" ? own.accounts.why.stale : words.failed);
  const go = (begin: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(null);
    begin().then(() => setOpen(false), (code) => setFailed(why(code))).finally(() => { busy.current = false; });
  };
  const wait = () => {
    setFailed(null);
    setAsking(true);
    onWait!().catch((code) => setFailed(code === "tooFar" ? own.resume.tooFar : own.resume.unknown)).finally(() => setAsking(false));
  };
  const toggle = () => {
    setFailed(null);
    if (!open) accounts.look();
    setOpen(!open);
  };
  return (
    <div className="nc shrink-0 px-4 py-2" data-spent="">
      <Notice
        face={FACES[by]}
        inner={refContenedor}
        onKeyDown={alPulsarTecla}
        actions={others.length + agents.length > 0 && (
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
              {others.map((a) => (
                <div key={a.id} className="flex items-center gap-1" data-account={a.id ?? ""}>
                  <button type="button" role="menuitem" title={nameOf(a, own)} className="nc-pop-row min-w-0 flex-1" onClick={() => go(() => onGo(a.id))}>
                    <AccountLine account={a} accounts={accounts} own={own} />
                  </button>
                  {accounts.limits(a.id) === "out" && (
                    <button type="button" role="menuitem" className="nc-btn nc-btn-sm shrink-0" onClick={() => void onSignIn(a.id).catch((code) => { if (code !== "cancelled") setFailed(own.signIn.failed); })}>{own.accounts.signIn}</button>
                  )}
                </div>
              ))}
              {agents.map((engine) => { const Face = FACES[engine]; return (
                <button key={engine} type="button" role="menuitem" data-go-on={engine} className="nc-pop-row engine-row" onClick={() => go(() => engines!.goOn(engine))}>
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
