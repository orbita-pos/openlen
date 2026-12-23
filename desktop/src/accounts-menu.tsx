import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ContextType, type KeyboardEvent } from "react";
import { Check, ChevronLeft, ChevronsUpDown, CircleUserRound, Ellipsis, Plus } from "lucide-react";
import { useLocale } from "next-intl";
import { useToast } from "@/components/workspace-v2/toast";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { MOST, useAccounts, type Account, type Accounts } from "./accounts";
import type { DesktopText } from "./text";
import { LimitRows, resetOf } from "./usage-menu";

/** Null where there is only ever one account. */
export const AccountsContext = createContext<{ readonly accounts: Accounts; readonly own: DesktopText["own"]; signIn(id: string | null): Promise<void> } | null>(null);

type Own = DesktopText["own"];
type View = "list" | "add" | { readonly of: string | null };

export const nameOf = (account: Account, own: Own) => account.name ?? own.accounts.usual;
const reasonOf = (code: unknown, own: Own) => {
  const words: Readonly<Record<string, string>> = { ...own.ends, ...own.accounts.why };
  return typeof code === "string" && Object.hasOwn(words, code) ? words[code]! : own.accounts.failed;
};
/** What is written stays in the field: the arrows and Home go along the text, not along the menu. */
const typing = (e: KeyboardEvent) => { if (e.key !== "Escape") e.stopPropagation(); };

/** Which account new chats begin with, under who answers. With one there is nothing to see until `adding`. */
export function AccountsMenu({ adding, onAdding }: { readonly adding: boolean; readonly onAdding: (on: boolean) => void }) {
  const side = useContext(AccountsContext);
  return side && <Menu {...side} adding={adding} onAdding={onAdding} />;
}

/** «Add account», for the menu of who answers, while there is only one and so no menu of its own. */
export function AddFirst({ onAdd }: { readonly onAdd: () => void }) {
  const side = useContext(AccountsContext);
  return side && <First {...side} onAdd={onAdd} />;
}
function First({ accounts, own, onAdd }: { readonly accounts: Accounts; readonly own: Own; readonly onAdd: () => void }) {
  useAccounts(accounts);
  if (accounts.list().length > 1) return null;
  return <button type="button" role="menuitem" className="nc-pop-row accounts-first" onClick={onAdd}><Plus size={15} className="shrink-0" />{own.accounts.add}</button>;
}

function Menu({ accounts, own, signIn, adding, onAdding }: NonNullable<ContextType<typeof AccountsContext>> & { readonly adding: boolean; readonly onAdding: (on: boolean) => void }) {
  useAccounts(accounts);
  const toast = useToast();
  const [view, setView] = useState<View | null>(null);
  const words = own.accounts;
  const list = accounts.list();
  const waiting = accounts.adding();
  const shown: View | null = adding ? "add" : view;
  const go = (to: View | null) => { onAdding(false); setView(to); };
  // A stray click doesn't undo a sign-in that is under way in the browser.
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: shown !== null, cerrar: () => { if (!accounts.adding()) go(null); } });
  // Back from one of them, what had the focus is gone.
  useEffect(() => {
    const menu = refContenedor.current;
    if (shown === "list" && menu && !menu.contains(document.activeElement)) menu.querySelector<HTMLElement>("[role=menuitemradio]")?.focus();
  }, [shown, refContenedor]);
  const now = list.find((a) => a.chosen) ?? list[0]!;
  const told = () => toast.success(words.willUse.replace("{name}", () => nameOf(accounts.list().find((a) => a.chosen) ?? now, own)));
  const failed = (code: unknown) => toast.error(reasonOf(code, own));
  if (list.length === 1 && shown === null && !waiting) return null;
  const toggle = () => {
    if (shown !== null) return go(null);
    accounts.look();
    go(waiting ? "add" : "list");
  };
  const of = typeof shown === "object" && shown !== null ? list.find((a) => a.id === shown.of) : undefined;
  return (
    <div ref={refContenedor} className="relative px-2 pb-1" onKeyDown={alPulsarTecla} data-accounts="">
      {(list.length > 1 || (waiting && shown === null)) && (
        <button ref={refDisparador} type="button" className="side-row" aria-haspopup="menu" aria-expanded={shown !== null} aria-label={`${words.title}: ${nameOf(now, own)}`} title={nameOf(now, own)} onClick={toggle}>
          <CircleUserRound size={17} />
          <span className="min-w-0 flex-1 truncate">{nameOf(now, own)}</span>
          <ChevronsUpDown size={14} className="shrink-0" />
        </button>
      )}
      {shown !== null && (
        <div className="nc-pop accounts-pop">
          {shown === "add" ? (
            <Add accounts={accounts} own={own} onDone={() => { go(null); told(); }} onBack={() => go(list.length > 1 ? "list" : null)} onFailed={failed} />
          ) : of ? (
            <One key={of.id} account={of} accounts={accounts} own={own} onBack={() => setView((v) => (typeof v === "object" && v?.of === of.id ? "list" : v))} onFailed={failed} />
          ) : (
            <div role="menu" aria-label={words.title}>
              <h3>{words.title}</h3>
              {list.map((a) => (
                <Row
                  key={a.id}
                  account={a}
                  accounts={accounts}
                  own={own}
                  onChoose={() => { go(null); if (!a.chosen) accounts.choose(a.id).then(told, failed); }}
                  onSignIn={() => void signIn(a.id).catch((code) => { if (code !== "cancelled") failed(code); })}
                  onMore={() => go({ of: a.id })}
                />
              ))}
              {list.length < MOST ? (
                <button type="button" role="menuitem" className="nc-pop-row" onClick={() => go("add")}><Plus size={15} className="shrink-0" />{words.add}</button>
              ) : <p className="px-2.5 pb-1 pt-2">{words.why.tooMany}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Its name, its plan and how much of it is used. */
export function AccountLine({ account, accounts, own }: { readonly account: Account; readonly accounts: Accounts; readonly own: Own }) {
  const locale = useLocale();
  const left = accounts.limits(account.id);
  const known = left !== null && typeof left === "object" ? left : null;
  // The one that stops them first, of those for every model.
  const most = known?.limits.filter((l) => l.of === null).reduce<(typeof known.limits)[number] | null>((a, l) => (a && a.used >= l.used ? a : l), null);
  const when = most && most.used >= 100 ? resetOf(most.resets, locale) : null;
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{nameOf(account, own)}</span>
        {when && <span className="block text-[12px] fg-muted">{own.accounts.back.replace("{when}", () => when)}</span>}
      </span>
      {left === "asking" ? <span className="shrink-0 fg-muted" aria-label={own.usage.looking}>…</span> : known && (
        <span className="shrink-0 fg-muted">{known.plan && `${planOf(known.plan)} `}{most && `${Math.min(100, Math.round(most.used))} %`}</span>
      )}
    </>
  );
}

function Row({ account, accounts, own, onChoose, onSignIn, onMore }: { readonly account: Account; readonly accounts: Accounts; readonly own: Own; readonly onChoose: () => void; readonly onSignIn: () => void; readonly onMore: () => void }) {
  const name = nameOf(account, own);
  const left = accounts.limits(account.id);
  return (
    <div className="flex items-center" data-account={account.id ?? ""}>
      <button type="button" role="menuitemradio" aria-checked={account.chosen} title={name} className="nc-pop-row min-w-0 flex-1" onClick={onChoose}>
        <Check size={14} className={`shrink-0 ${account.chosen ? "" : "invisible"}`} />
        <AccountLine account={account} accounts={accounts} own={own} />
      </button>
      {left === "out" && <button type="button" role="menuitem" className="nc-btn nc-btn-sm shrink-0" onClick={onSignIn}>{own.accounts.signIn}</button>}
      <button type="button" role="menuitem" className="nc-icon-btn shrink-0" aria-label={own.accounts.more.replace("{name}", () => name)} title={own.accounts.more.replace("{name}", () => name)} onClick={onMore}><Ellipsis size={14} /></button>
    </div>
  );
}

const planOf = (plan: string) => `${plan.charAt(0).toUpperCase()}${plan.slice(1)}`;

/** One of them: all its limits, its name, and out. */
function One({ account, accounts, own, onBack, onFailed }: { readonly account: Account; readonly accounts: Accounts; readonly own: Own; readonly onBack: () => void; readonly onFailed: (code: unknown) => void }) {
  const words = own.accounts;
  const [name, setName] = useState(nameOf(account, own));
  /** How many chats would go; null, nobody has asked to remove it. */
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const left = accounts.limits(account.id);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    accounts.rename(account.id, name).then(onBack, onFailed);
  };
  const remove = () => {
    if (account.id === null) return;
    setBusy(true);
    accounts.remove(account.id).then(onBack, (code) => { setBusy(false); setAsking(null); onFailed(code); });
  };
  const ask = () => { if (account.id !== null) accounts.count(account.id).then(setAsking, onFailed); };
  return (
    <div role="dialog" aria-label={nameOf(account, own)} className="accounts-one">
      <button type="button" autoFocus className="accounts-back" onClick={onBack}><ChevronLeft size={15} className="shrink-0" /><span className="truncate">{nameOf(account, own)}</span></button>
      {left !== null && typeof left === "object" && left.limits.length > 0 && <div className="usage-pop mb-3"><LimitRows limits={left} words={own.usage} /></div>}
      <form onSubmit={rename} className="flex items-center gap-2">
        <input className="nc-input !px-2.5 !py-1.5" value={name} maxLength={40} aria-label={words.name} onChange={(e) => setName(e.target.value)} onKeyDown={typing} />
        <button type="submit" className="nc-btn nc-btn-sm shrink-0" disabled={!name.trim() || name.trim() === nameOf(account, own)}>{words.save}</button>
      </form>
      {account.id === null ? <p>{words.usualStays}</p> : asking !== null ? (
        <div role="alertdialog" aria-label={words.remove}>
          <p>{(asking === 0 ? words.removeNone : asking === 1 ? words.removeOne : words.removeAsk).replace("{n}", String(asking))}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="nc-btn nc-btn-sm" disabled={busy} onClick={() => setAsking(null)}>{own.signIn.cancel}</button>
            <button type="button" className="nc-btn nc-btn-sm" disabled={busy} onClick={remove}><span className="nc-bad">{words.remove}</span></button>
          </div>
        </div>
      ) : <button type="button" className="nc-btn nc-btn-sm mt-3" onClick={ask}><span className="nc-bad">{words.remove}</span></button>}
    </div>
  );
}

/** What it is to be called and what to know before; then the person signs in in their browser. */
function Add({ accounts, own, onDone, onBack, onFailed }: { readonly accounts: Accounts; readonly own: Own; readonly onDone: () => void; readonly onBack: () => void; readonly onFailed: (code: unknown) => void }) {
  const words = own.accounts;
  const [name, setName] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const add = (e: FormEvent) => {
    e.preventDefault();
    setFailed(null);
    accounts.add(name).then(onDone, (code) => {
      if (code === "cancelled") return;
      // The person may have closed this while the browser was open.
      if (here.current) setFailed(reasonOf(code, own));
      else onFailed(code);
    });
  };
  if (accounts.adding())
    return (
      <div role="dialog" aria-label={words.add} className="accounts-one">
        <p role="status" className="!mt-0">{own.signIn.waiting}</p>
        <div className="mt-2 flex justify-end"><button type="button" autoFocus className="nc-btn nc-btn-sm" onClick={() => void accounts.cancel()}>{own.signIn.cancel}</button></div>
      </div>
    );
  return (
    <form role="dialog" aria-label={words.add} className="accounts-one" onSubmit={add}>
      <h3 className="!p-0">{words.add}</h3>
      <input autoFocus className="nc-input mt-2 !px-2.5 !py-1.5" value={name} maxLength={40} placeholder={words.name} aria-label={words.name} onChange={(e) => setName(e.target.value)} onKeyDown={typing} />
      {failed && <p role="alert" className="nc-bad">{failed}</p>}
      <p>{words.browser}</p>
      <p>{words.clean}</p>
      <p>{words.yours}</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className="nc-btn nc-btn-sm" onClick={onBack}>{own.signIn.cancel}</button>
        <button type="submit" className="nc-btn nc-btn-sm nc-btn-primary" disabled={!name.trim()}>{words.go}</button>
      </div>
    </form>
  );
}
