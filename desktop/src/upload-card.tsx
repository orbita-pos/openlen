import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { AgentConfirmCard } from "@/components/workspace-v2/agent-confirm-card";
import { PUBLISHED_BASE_HOST } from "@/lib/publish/base-host";
import type { Kind } from "./family";
import type { DesktopText } from "./text";
import { useUploads, type Act, type Upload, type Uploads } from "./uploads";

type Words = DesktopText["own"]["upload"];
const NAMES = 4;

const fill = (text: string, values: Readonly<Record<string, string | number>>) => text.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));
const bare = (path: string) => path.replace(/^\//, "");
const some = (all: readonly string[], more: string) => all.slice(0, NAMES).map(bare).join(", ") + (all.length > NAMES ? ` ${fill(more, { n: all.length - NAMES })}` : "");

function sizeOf(bytes: number, locale: string): string {
  const [n, unit] = bytes < 1024 * 1024 ? [Math.max(1, Math.round(bytes / 1024)), "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n)} ${unit}`;
}

/** Under an answer: the folder its agent asked to upload in it. */
export function UploadCards({ rowId, kind, uploads, words }: { readonly rowId: string; readonly kind: Kind; readonly uploads: Uploads; readonly words: Words }) {
  const cards = [...useUploads(uploads).values()].filter((c) => c.run === rowId && c.from.of === kind).sort((a, b) => a.made - b.made);
  // Asked again in the same answer, the last one is the one there is.
  const shown = cards.filter((c, i) => i === cards.length - 1 || c.state === "up" || c.state === "published");
  return shown.map((card) => <One key={card.id} card={card} uploads={uploads} words={words} />);
}

function One({ card, uploads, words }: { readonly card: Upload; readonly uploads: Uploads; readonly words: Words }) {
  const locale = useLocale();
  const busy = useRef(false);
  const [pressing, setPressing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [name, setName] = useState(card.title);
  const box = useRef<HTMLDivElement>(null);
  const waits = useRef(false);
  const press = async (act: Act, said?: string) => {
    if (busy.current) return;
    busy.current = true;
    waits.current = true;
    setPressing(true);
    setFailed(null);
    try {
      await uploads.press(card.id, act, said);
    } catch (code) {
      setFailed(String(code));
    }
    busy.current = false;
    setPressing(false);
  };
  // What Rust says now is newer than what a press said.
  useEffect(() => setFailed(null), [card]);
  // The button that was pressed may be gone: whoever uses the keyboard stays in the card.
  useEffect(() => {
    if (pressing || !waits.current) return;
    waits.current = false;
    if (document.activeElement === document.body) box.current?.focus();
  }, [pressing]);

  const { state, project } = card;
  const sending = pressing || state === "sending";
  const code = failed ?? card.trouble;
  const why = code && ((words.why as Readonly<Record<string, string>>)[code] ?? words.why.unknown);
  const title = project?.title ?? card.title;
  if (state === "dismissed" || state === "expired") {
    return <p ref={box} tabIndex={-1} data-upload={state} className="mt-2 text-[13.5px] fg-muted outline-none">{fill(card.passed ? words.passed : words[state], { title })}</p>;
  }
  if (state === "published") {
    return (
      <p ref={box} tabIndex={-1} data-upload="published" className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[13.5px] fg-muted outline-none">
        {fill(words.published, { title })}
        <a href={card.address ?? undefined} target="_blank" rel="noreferrer" className="nc-link break-all fg">{card.address?.replace(/^https:\/\/|\/$/g, "")}</a>
      </p>
    );
  }
  if (state === "up") {
    return (
      <div ref={box} tabIndex={-1} data-upload="up" className="outline-none">
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[13.5px] fg-muted">
          <span>{fill(words.up, { title })}</span>
          <button type="button" className="nc-link fg" onClick={() => void uploads.see(project!.id, locale)}>{words.see}</button>
        </p>
        {card.errors.length > 0
          ? <Errors errors={card.errors} says={words.notYet} words={words} busy={sending} onFix={() => void press("fix")} />
          : <Publish card={card} words={words} onPublished={(url) => void press("published", url)} />}
        {failed && <p className="nc-state mt-2" role="status">{why}</p>}
      </div>
    );
  }
  const { added, changed, gone, kept } = card.change;
  const clash = Object.keys(card.clash);
  const counts = [[words.changed, changed.length], [words.added, added.length], [words.gone, gone.length]].filter(([, n]) => n) as [string, number][];
  // What it holds or may be private is said; what its repository ignores is only in the list.
  const stays = card.left.filter((l) => l.why !== "ignored").map((l) => l.path);
  const isNew = project === null;
  const same = counts.length === 0 && clash.length === 0 && !code;
  return (
    <div ref={box} tabIndex={-1} className="nc-need mt-2 outline-none" data-upload={state} aria-busy={sending}>
      <p className="nc-need-title">{isNew ? words.title : fill(words.update, { title })}</p>
      {isNew && (
        <label className="mt-2 block text-[13.5px] fg-muted">
          {words.name}
          <input className="nc-input mt-1" value={name} maxLength={80} disabled={sending} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <p className="nc-need-sub">{fill(words.what, { n: card.count, size: sizeOf(card.bytes, locale), folder: card.folder })}</p>
      {(counts.length > 0 || (!isNew && same)) && <p className="nc-need-sub" data-upload-change="">{counts.length > 0 ? counts.map(([text, n]) => fill(text, { n })).join(" · ") : words.same}</p>}
      {stays.length > 0 && <p className="nc-need-sub" data-upload-stays="">{words.stays} <span className="fg">{some(stays, words.more)}</span></p>}
      {card.open.length > 0 && <p className="nc-need-sub" data-upload-open="">{words.open} <span className="fg">{some(card.open, words.more)}</span></p>}
      {kept.length > 0 && <p className="nc-need-sub">{words.kept} <span className="fg">{some(kept, words.more)}</span></p>}
      {clash.length > 0 && <p className={state === "clash" ? "nc-state mt-2" : "nc-need-sub"} data-upload-clash="">{card.joined ? words.joined : words.clash} {some(clash, words.more)}</p>}
      <Whole card={card} words={words} />
      <p className="nc-need-sub">{isNew ? words.draft : words.draftToo}</p>
      {why && state !== "sending" && <p className="nc-state mt-2" role="status">{why}</p>}
      {code === "secrets" && <List of={card.errors} />}
      <div className="nc-need-actions">
        <button type="button" disabled={sending} className="nc-btn" onClick={() => void press("dismiss")}>{words.notNow}</button>
        {state === "clash" ? (
          <>
            <button type="button" disabled={sending} className="nc-btn" onClick={() => void press("replace")}>{words.replace}</button>
            <button type="button" disabled={sending} className="nc-btn nc-btn-primary" onClick={() => void press("join")}>{words.join}</button>
          </>
        ) : code === "secrets" ? (
          <button type="button" disabled={sending} className="nc-btn nc-btn-primary" onClick={() => void press("fix")}>{words.fix}</button>
        ) : code === "gone" ? (
          <button type="button" disabled={sending} className="nc-btn nc-btn-primary" onClick={() => void press("new")}>{words.another}</button>
        ) : (
          <>
            {code === "signedOut" && <button type="button" disabled={sending} className="nc-btn" onClick={() => void uploads.signIn(locale)}>{words.signIn}</button>}
            <button type="button" disabled={sending || (isNew && name.trim() === "")} className="nc-btn nc-btn-primary" onClick={() => void press("up", isNew ? name : undefined)}>
              {sending ? words.sending : isNew ? words.upload : words.updateIt}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const List = ({ of }: { readonly of: readonly string[] }) => (
  <ul className="upload-list">{of.map((one, i) => <li key={i}>{one}</li>)}</ul>
);

/** Every file, for whoever wants to see them. */
function Whole({ card, words }: { readonly card: Upload; readonly words: Words }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" aria-expanded={shown} aria-controls={id} className="nc-link mt-1 text-[13px] fg-muted" onClick={() => setShown((s) => !s)}>{shown ? words.less : fill(words.all, { n: card.count })}</button>
      <div id={id} hidden={!shown}>
        {shown && (
          <>
            <List of={card.count > card.files.length ? [...card.files, fill(words.more, { n: card.count - card.files.length })] : card.files} />
            {card.left.length > 0 && (
              <>
                <p className="nc-need-sub">{words.stays}</p>
                <List of={[...card.left.map((l) => `${l.path} · ${words.left[l.why]}`), ...(card.left_count > card.left.length ? [fill(words.more, { n: card.left_count - card.left.length })] : [])]} />
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Errors({ errors, says, words, busy, onFix }: { readonly errors: readonly string[]; readonly says: string; readonly words: Words; readonly busy: boolean; readonly onFix: () => void }) {
  return (
    <div className="nc-need mt-2">
      <p className="nc-need-title">{says}</p>
      <List of={errors} />
      <div className="nc-need-actions">
        <button type="button" disabled={busy} className="nc-btn nc-btn-primary" onClick={onFix}>{words.fix}</button>
      </div>
    </div>
  );
}

/** The web's own card, which is who publishes: the same questions and the same press. */
function Publish({ card, words, onPublished }: { readonly card: Upload; readonly words: Words; readonly onPublished: (url: string) => void }) {
  const has = card.project!.subdomain;
  const [address, setAddress] = useState(card.suggested);
  const [over, setOver] = useState(false);
  const confirm = useMemo(() => ({ action: "publish" as const, subdominio: has ?? address, idiomas: [], republicar: has !== null }), [has, address]);
  return (
    <div className="mt-2 flex flex-col gap-2">
      {!has && !over && (
        <label className="block text-[13.5px] fg-muted">
          {words.address}
          <span className="upload-address">
            <input className="nc-input" value={address} maxLength={63} spellCheck={false} autoCapitalize="none" onChange={(e) => setAddress(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
            <span className="fg-faint">.{PUBLISHED_BASE_HOST}</span>
          </span>
        </label>
      )}
      {confirm.subdominio !== "" && <AgentConfirmCard projectId={card.project!.id} confirm={confirm} onPublished={(url) => { setOver(true); onPublished(url); }} onCancelled={() => setOver(true)} />}
    </div>
  );
}
