import { useState } from "react";
import { useLocale } from "next-intl";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { creditsIn } from "@/components/workspace-v2/chat/turn-close";
import type { DesktopText } from "./text";
import { useContextOf, useLimits, useSpent, type Limits, type Usage } from "./usage";

type Words = DesktopText["own"]["usage"];
const DAY = 24 * 60;

/** How full this conversation is and, inside, how much of the plan is used. */
export function UsageMenu({ usage, chat, words, onCompact }: { readonly usage: Usage; readonly chat: string | null; readonly words: Words; readonly onCompact: () => void }) {
  const locale = useLocale();
  const context = useContextOf(usage, chat);
  const [limits, asking] = useLimits(usage);
  const spent = useSpent(usage, chat);
  const credits = limits?.credits;
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const full = context ? Math.min(100, Math.round((context.used / context.size) * 100)) : null;
  const short = (n: number) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const toggle = () => {
    if (!open) usage.look();
    setOpen(!open);
  };
  return (
    <div ref={refContenedor} className="relative" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={full === null ? words.title : `${words.title}: ${full} %`} title={words.title} className="below-btn usage-btn" onClick={toggle}>
        <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden>
          <circle cx={8} cy={8} r={6} className="usage-track" />
          {full !== null && <circle cx={8} cy={8} r={6} pathLength={100} strokeDasharray={`${full} 100`} transform="rotate(-90 8 8)" className="usage-ring" data-level={levelOf(full)} />}
        </svg>
      </button>
      {open && (
        <div role="dialog" aria-label={words.title} className="nc-pop model-pop usage-pop">
          <h3>{words.context}</h3>
          {context && full !== null ? (
            <>
              <Row name={words.used.replace("{n}", String(full))} end={`${short(context.used)} / ${short(context.size)}`} used={full} label={words.context} />
              {usage.compacts && <button type="button" className="usage-compact" onClick={() => { setOpen(false); onCompact(); }}>{words.compact}</button>}
            </>
          ) : <p>{words.later}</p>}
          {(credits || spent > 0) && (
            <section data-credits="">
              <h3>{words.credits}</h3>
              {credits && <Figure name={words.left} says={creditsIn(locale, credits.balance)} />}
              <Figure name={words.here} says={creditsIn(locale, spent)} />
            </section>
          )}
          {credits ? null : limits && limits.limits.length > 0 ? (
            <section>
              <h3>{words.plan}{limits.plan && ` · ${limits.plan.charAt(0).toUpperCase()}${limits.plan.slice(1)}`}</h3>
              <LimitRows limits={limits} words={words} />
            </section>
          ) : asking && <section><h3>{words.plan}</h3><p>{words.looking}</p></section>}
        </div>
      )}
    </div>
  );
}

const Figure = ({ name, says }: { readonly name: string; readonly says: string }) => (
  <div className="usage-row flex items-baseline gap-3"><span className="min-w-0 truncate">{name}</span><span className="ml-auto shrink-0 fg-muted">{says}</span></div>
);

/** Each limit of a plan. */
export function LimitRows({ limits, words }: { readonly limits: Limits; readonly words: Words }) {
  const locale = useLocale();
  return limits.limits.map((l) => {
    const name = l.of ? `${nameOf(l.minutes, words)} · ${l.of}` : nameOf(l.minutes, words);
    const used = Math.min(100, Math.max(0, Math.round(l.used)));
    const when = resetOf(l.resets, locale);
    return <Row key={name} name={name} end={`${used} %`} used={used} label={name} {...(when ? { note: words.resets.replace("{when}", when) } : {})} />;
  });
}

function Row({ name, end, note, used, label }: { readonly name: string; readonly end: string; readonly note?: string; readonly used: number; readonly label: string }) {
  return (
    <div className="usage-row">
      <div className="flex items-baseline gap-3"><span className="min-w-0 truncate">{name}</span><span className="ml-auto shrink-0 fg-muted">{end}</span></div>
      <div role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={100} className="usage-bar"><i style={{ width: `${used}%` }} data-level={levelOf(used)} /></div>
      {note && <p>{note}</p>}
    </div>
  );
}

const levelOf = (used: number) => (used >= 90 ? "high" : used >= 75 ? "near" : "ok");

function nameOf(minutes: number, words: Words) {
  if (minutes === 7 * DAY) return words.weekly;
  return minutes < 2 * DAY ? words.hours.replace("{n}", String(Math.round(minutes / 60))) : words.days.replace("{n}", String(Math.round(minutes / DAY)));
}

/** The hour if it is today's; otherwise the day too. */
export function resetOf(resets: Limits["limits"][number]["resets"], locale: string, now = new Date()): string | null {
  if (resets === null) return null;
  const at = new Date(typeof resets === "number" ? resets * 1000 : resets);
  if (Number.isNaN(at.getTime()) || at <= now) return null;
  const today = at.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", ...(today ? {} : { weekday: "short", day: "numeric" }) }).format(at);
}
