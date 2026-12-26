import { useContext, useRef, useState } from "react";
import { ProposalCard } from "@/components/workspace-v2/chat/chat-proposal-card";
import { ENGINE_OF, EngineContext, FACES, NAMES } from "./engine";
import { useCards, type Card, type Choice, type Family, type Kind } from "./family";
import type { DesktopText } from "./text";

type Own = DesktopText["own"];
const STATES = { waiting: "proposed", opened: "opened", dismissed: "dismissed", expired: "expired" } as const;

/** Under an answer: the chats its agent proposed in it. Each spends somebody's plan, so it says whose. */
export function Proposals({ rowId, kind, family, own }: { readonly rowId: string; readonly kind: Kind; readonly family: Family; readonly own: Own }) {
  const cards = [...useCards(family).values()].filter((c) => c.run === rowId && c.from.of === kind).sort((a, b) => a.made - b.made);
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({});
  const [failed, setFailed] = useState<Readonly<Record<string, string | null>>>({});
  const [pressing, setPressing] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  const words = own.family;
  const choiceOf = (card: Card): Choice => choices[card.id] ?? { agent: card.agent, copy: false };
  const say = (code: string) => (words.why as Readonly<Record<string, string>>)[code] ?? words.why.unknown;
  const press = async (card: Card, open: boolean) => {
    if (busy.current.has(card.id)) return;
    const mark = (on: boolean) => { if (on) busy.current.add(card.id); else busy.current.delete(card.id); setPressing(new Set(busy.current)); };
    mark(true);
    setFailed((f) => ({ ...f, [card.id]: null }));
    try {
      await family.press(card.id, open, open ? choiceOf(card) : undefined);
    } catch (code) {
      setFailed((f) => ({ ...f, [card.id]: String(code) }));
    }
    mark(false);
  };
  const waiting = cards.filter((c) => c.state === "waiting");
  if (cards.length === 0) return null;
  return (
    <>
      {cards.map((card) => {
        const why = failed[card.id] ?? card.trouble;
        return <One key={card.id} card={card} choice={choiceOf(card)} own={own} pressing={pressing.has(card.id)} error={why && say(why)} onChoose={(choice) => setChoices((c) => ({ ...c, [card.id]: choice }))} onPress={(open) => void press(card, open)} />;
      })}
      {waiting.length > 1 && (
        <button type="button" data-open-all="" className="nc-btn nc-btn-sm mt-2 self-start" disabled={waiting.some((c) => pressing.has(c.id))} onClick={() => { for (const card of waiting) void press(card, true); }}>
          {words.all.replace("{n}", String(waiting.length))}
        </button>
      )}
    </>
  );
}

function One({ card, choice, own, onChoose, ...rest }: { readonly card: Card; readonly choice: Choice; readonly own: Own; readonly pressing: boolean; readonly error: string | null; readonly onChoose: (choice: Choice) => void; readonly onPress: (open: boolean) => void }) {
  const engines = useContext(EngineContext);
  const words = own.family;
  const { agent, copy } = choice;
  const child = card.child;
  const all = card.agents.includes(card.agent) ? card.agents : [card.agent, ...card.agents];
  return (
    <ProposalCard
      title={card.title}
      message={`${card.message}\n\n${card.background}`}
      state={STATES[card.state]}
      {...rest}
      {...(child && engines ? { onGo: () => engines.openChat(ENGINE_OF[child.of], child.id) } : {})}
    >
      <div className="card-agents" role="radiogroup" aria-label={words.who}>
        {all.map((kind) => {
          const engine = ENGINE_OF[kind];
          const Face = FACES[engine];
          return (
            <button key={kind} type="button" role="radio" aria-checked={kind === agent} data-card-agent={engine} disabled={rest.pressing} onClick={() => onChoose({ agent: kind, copy })}>
              <Face size={16} />
              <span>{NAMES[engine]}</span>
            </button>
          );
        })}
      </div>
      {card.git && (
        <label className="card-copy">
          <input type="checkbox" checked={copy} disabled={rest.pressing} onChange={(e) => onChoose({ agent, copy: e.target.checked })} />
          <span>{own.place.copy}</span>
        </label>
      )}
      {card.git && copy && <p className="nc-need-sub" data-card-copy="">{words.copy}</p>}
      <p className="nc-need-sub" data-card-spends="">{words.spends[ENGINE_OF[agent]]}{agent === card.from.of ? "" : ` ${words.reads[ENGINE_OF[agent]]}`} {words.after}</p>
    </ProposalCard>
  );
}
