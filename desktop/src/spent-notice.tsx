import { useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { useAccounts, type Accounts } from "./accounts";
import { AccountLine, nameOf } from "./accounts-menu";
import type { Aside } from "./spent";
import type { DesktopText } from "./text";
import { resetOf } from "./usage-menu";

/** What there is to say of the account of this chat: it is spent, with the others to go on with, or it was given to it. */
export function SpentNotice({ aside, accounts, own, onGo, onSignIn }: {
  readonly aside: Aside;
  readonly accounts: Accounts;
  readonly own: DesktopText["own"];
  /** Prepares a chat with that one. Rejects with a code. */
  readonly onGo: (account: string | null) => Promise<void>;
  readonly onSignIn: (account: string | null) => Promise<void>;
}) {
  useAccounts(accounts);
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const words = own.accounts.spent;
  const all = accounts.list();
  const its = all.find((a) => a.id === aside.account);
  if (!its) return null;
  const name = nameOf(its, own);
  if (aside.kind === "given")
    return (
      <div className="nc shrink-0 px-4 py-2" data-spent="">
        <p role="status" className="mx-auto max-w-[760px] text-[14px] fg-muted">{words.given.replace("{name}", () => name)}</p>
      </div>
    );
  const others = all.filter((a) => a.id !== aside.account);
  const when = resetOf(aside.resets, locale);
  const why = (code: unknown) => (code === "stale" ? own.accounts.why.stale : words.failed);
  const go = (account: string | null) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(null);
    onGo(account).then(() => setOpen(false), (code) => setFailed(why(code))).finally(() => { busy.current = false; });
  };
  const toggle = () => {
    setFailed(null);
    if (!open) accounts.look();
    setOpen(!open);
  };
  return (
    <div className="nc shrink-0 px-4 py-2" data-spent="">
      <div ref={refContenedor} className="mx-auto max-w-[760px] text-[14px] fg" onKeyDown={alPulsarTecla}>
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="min-w-[180px] flex-1 break-words">
            {(aside.of ? words.reachedOf : words.reached).replace("{name}", () => name).replace("{model}", () => aside.of ?? "")}
            {when && ` ${words.back.replace("{when}", () => when)}`}
          </span>
          <button ref={refDisparador} type="button" className="nc-btn nc-btn-sm max-w-full" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
            <span className="truncate">{others.length === 1 ? words.one.replace("{name}", () => nameOf(others[0]!, own)) : words.other}</span>
          </button>
        </div>
        {open && (
          <div className="spent-list">
            <div role="menu" aria-label={words.other}>
              {others.map((a) => (
                <div key={a.id} className="flex items-center gap-1" data-account={a.id ?? ""}>
                  <button type="button" role="menuitem" title={nameOf(a, own)} className="nc-pop-row min-w-0 flex-1" onClick={() => go(a.id)}>
                    <AccountLine account={a} accounts={accounts} own={own} />
                  </button>
                  {accounts.limits(a.id) === "out" && (
                    <button type="button" role="menuitem" className="nc-btn nc-btn-sm shrink-0" onClick={() => void onSignIn(a.id).catch((code) => { if (code !== "cancelled") setFailed(own.signIn.failed); })}>{own.accounts.signIn}</button>
                  )}
                </div>
              ))}
            </div>
            <p>{words.says}</p>
            {failed && <p role="alert" className="nc-bad">{failed}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
