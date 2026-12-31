// lib/agent/facts-card.ts — the facts to check as the publish card carries them. Apart from `facts-to-check.ts`, which
// finds them, so that the browser doesn't load the detectors.

export const FACT_KINDS = ["phone", "email", "account", "price", "claim", "review"] as const;

export interface FactToCheck {
  readonly kind: (typeof FACT_KINDS)[number];
  readonly text: string;
  /** The page's slug; null = the home page. */
  readonly page: string | null;
}

export interface FactsForCard {
  readonly list: readonly FactToCheck[];
  readonly more: number;
}

/** One line per kind: a menu's twelve prices are one thing to check, not twelve. */
export const factsByKind = (list: readonly FactToCheck[]) =>
  FACT_KINDS.map((kind) => ({ kind, text: list.filter((f) => f.kind === kind).map((f) => f.text).join(" · ") })).filter((line) => line.text);

/** What arrived, checked by its shape; undefined when there is nothing to show. */
export function factsForCard(v: unknown): FactsForCard | undefined {
  const { list, more } = (v && typeof v === "object" ? v : {}) as { list?: unknown; more?: unknown };
  if (!Array.isArray(list)) return undefined;
  const facts = list.flatMap((f): FactToCheck[] =>
    f && FACT_KINDS.includes(f.kind) && typeof f.text === "string" ? [{ kind: f.kind, text: f.text, page: typeof f.page === "string" ? f.page : null }] : [],
  );
  return facts.length > 0 ? { list: facts, more: typeof more === "number" && more > 0 ? more : 0 } : undefined;
}
