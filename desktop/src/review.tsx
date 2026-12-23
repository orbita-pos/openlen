import { useContext, useRef, useState, useSyncExternalStore } from "react";
import { CornerUpLeft, Eye, ScanSearch } from "lucide-react";
import type { LocalAfterProps } from "@/components/workspace-v2/chat/chat-host";
import { useToast } from "@/components/workspace-v2/toast";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import type { Board, LocalEngine } from "./board";
import { useChanges } from "./changes";
import { EngineContext, FACES, NAMES } from "./engine";
import { useReview, useWaits, type Reviews } from "./reviews";
import type { DesktopText } from "./text";

type Words = DesktopText["own"]["review"];

const NONE: ReturnType<Board["rows"]> = [];
const NO_BOARD = { listen: () => () => {}, rows: () => NONE } satisfies Pick<Board, "listen" | "rows">;

/** Who can review what the chat on screen changed, or null when there is nothing to review or nobody to do it. */
export function useReviewers() {
  const engines = useContext(EngineContext);
  const toast = useToast();
  const board = engines?.board ?? NO_BOARD;
  const rows = useSyncExternalStore(board.listen, board.rows);
  const files = useChanges(engines?.changes);
  if (!engines || engines.now === "len" || files.length === 0 || engines.prepared()) return null;
  const { now, all, open, review, reviewWords: words } = engines;
  const to = all.filter((e) => e !== now);
  if (to.length === 0) return null;
  const say = (code: unknown) => toast.error(words.failed, { description: (words.why as Readonly<Record<string, string>>)[String(code)] ?? words.why.unknown });
  return {
    to,
    words,
    busy: rows.some((r) => r.engine === now && r.id === open() && r.working),
    name: NAMES[now],
    go: (by: LocalEngine) => void review(by).catch(say),
  };
}
export type Reviewers = NonNullable<ReturnType<typeof useReviewers>>;

export function ReviewerRows({ reviewers, onDone }: { readonly reviewers: Reviewers; readonly onDone: () => void }) {
  return reviewers.to.map((engine) => { const Face = FACES[engine]; return (
    <button key={engine} type="button" role="menuitem" data-reviewer={engine} className="nc-pop-row engine-row" onClick={() => { onDone(); reviewers.go(engine); }}>
      <Face size={26} />
      <span className="font-medium fg">{NAMES[engine]}</span>
    </button>
  ); });
}

/** In «Changed files»: somebody else looks at them. */
export function ReviewButton() {
  const reviewers = useReviewers();
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  if (!reviewers) return null;
  const { words, busy, name } = reviewers;
  return (
    <div ref={refContenedor} className="relative px-4 pb-2" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="nc-btn nc-btn-sm review-btn" data-review="" aria-haspopup="menu" aria-expanded={open && !busy} disabled={busy} onClick={() => setOpen((o) => !o)}>
        <ScanSearch size={15} className="shrink-0" />{words.ask}
      </button>
      {busy && <p className="m-0 mt-1 text-[12.5px] fg-muted">{words.working.replace("{name}", name)}</p>}
      {open && !busy && <div role="menu" aria-label={words.ask} className="nc-pop review-pop"><ReviewerRows reviewers={reviewers} onDone={() => { setOpen(false); refDisparador.current?.focus(); }} /></div>}
    </div>
  );
}

/** Under the box of a review, where the others say how much they ask. */
export function ReadsOnly({ words }: { readonly words: Words }) {
  return <span className="below-btn" data-still="" data-reads="" title={words.readsSays}><Eye size={14} className="shrink-0" /><span className="truncate">{words.reads}</span></span>;
}

/** Until it is sent: who will read the changes. */
export function ReviewNote({ reviews, chat, by, words }: { readonly reviews: Reviews; readonly chat: string | null; readonly by: LocalEngine; readonly words: Words }) {
  if (!useWaits(reviews, chat)) return null;
  return (
    <div className="nc shrink-0 px-4 py-2" data-review-note="">
      <div className="mx-auto max-w-[760px] rounded-xl border bd bg-elev px-3.5 py-2 text-[14px] fg" role="status">{words.goes[by]}</div>
    </div>
  );
}

/** Under the last answer of a review: back to who made the changes. It writes in that box and sends nothing. */
export function GiveBack({ chat, answer, reviews, by, words }: LocalAfterProps & { readonly reviews: Reviews | undefined; readonly by: LocalEngine; readonly words: Words }) {
  const engines = useContext(EngineContext);
  const review = useReview(reviews, chat);
  const board = engines?.board ?? NO_BOARD;
  const rows = useSyncExternalStore(board.listen, board.rows);
  const given = useRef(false);
  const engine = review && engines?.engineOf(review.of);
  if (!review || !engines || !engine) return null;
  const row = rows.find((r) => r.engine === engine && r.id === review.id);
  if (!row) return <p className="review-back fg-muted" data-review-gone="">{words.gone}</p>;
  const back = () => {
    if (given.current) return;
    given.current = true;
    setTimeout(() => { given.current = false; }, 500);
    engines.giveBack(engine, review.id, `${words.intro.replace("{name}", NAMES[by])}\n\n${answer.trim().split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}`);
  };
  return (
    <div className="review-back">
      <button type="button" className="nc-btn nc-btn-sm review-btn" data-give-back="" disabled={row.working} onClick={back}><CornerUpLeft size={15} className="shrink-0" />{words.back.replace("{name}", NAMES[engine])}</button>
      {row.working && <span className="fg-muted">{words.working.replace("{name}", NAMES[engine])}</span>}
    </div>
  );
}
