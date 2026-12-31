// lib/agent/facts-to-check.ts — what a page about to be published says and nobody is known to have given.
//
// An invented phone does its harm once the page is public, and until 31/12 nothing looked at it then. `publish` puts
// this list on its card and in what Len reads. It never stops a publication: the owner may have given the fact in a
// photo or typed it by hand, which this can't see, so it is something to check and not something that is wrong.

import { datosInventados } from "@/lib/agent/datos-inventados";
import { enlacesInventados } from "@/lib/agent/enlaces-inventados";
import { FACT_KINDS, type FactToCheck } from "@/lib/agent/facts-card";
import { madeUpContacts } from "@/lib/agent/made-up-contacts";
import { sinOpIds } from "@/lib/agent/ficheros/sitio";

/** Enough to act on; past this the card would bury its own button. */
export const MAX_FACTS = 8;

const KIND = { precio: "price", cifra: "claim", reseña: "review" } as const;

export function factsToCheck(args: {
  readonly html: string;
  readonly pages?: Readonly<Record<string, { readonly html: string }>> | null;
  readonly sources: readonly (string | null | undefined)[];
}): FactToCheck[] {
  const found = new Map<string, FactToCheck>();
  const pages: [string | null, string][] = [[null, args.html], ...Object.entries(args.pages ?? {}).map(([slug, p]): [string, string] => [slug, p.html])];
  for (const [page, raw] of pages) {
    const look = { antes: "", despues: sinOpIds(raw ?? ""), fuentes: args.sources };
    const add = (kind: FactToCheck["kind"], text: string) => {
      const key = `${kind}|${text.toLowerCase()}`;
      if (!found.has(key)) found.set(key, { kind, text, page });
    };
    for (const c of madeUpContacts(look)) add(c.kind, c.text);
    for (const l of enlacesInventados(look)) add("account", `${l.red}: ${l.handle}`);
    for (const d of datosInventados(look)) add(KIND[d.tipo], d.texto);
  }
  // What sends a customer to a stranger goes first.
  return [...found.values()].sort((a, b) => FACT_KINDS.indexOf(a.kind) - FACT_KINDS.indexOf(b.kind));
}
