// The pages of a `web_search` or `web_fetch` read back from what the tool told the model (lib/agent/web/herramientas.ts
// writes it): the turns saved before their cards carried `sources` still show the logos.
import type { StoredChatTurn } from "@/lib/projects/types";

import { sourcesFrom, type WebSource } from "./sources";

type Action = NonNullable<StoredChatTurn["actions"]>[number];

export interface WebResult {
  readonly name: string;
  readonly text: string;
}

export const isWebTool = (name: string): boolean => name === "web_search" || name === "web_fetch";

/** A card that looked at the web and says not what it saw. */
export const lacksSources = (a: Action): boolean => isWebTool(a.tool) && a.status === "done" && !a.sources?.length;

const LINK = /^- \[(.*?)(?<!\\)\]\((https?:[^)\s]+)\)/;

export function sourcesInResult({ name, text }: WebResult): readonly WebSource[] | undefined {
  if (name === "web_fetch") {
    const [, url, title] = /^Fetched (\S+)(?:\nTitle: (.*))?/.exec(text) ?? [];
    return url ? sourcesFrom([{ url, title }]) : undefined;
  }
  const list = /(?:^|\n)Sources:\n([\s\S]*?)(?:\n\n|$)/.exec(text)?.[1];
  if (!list) return undefined;
  return sourcesFrom(
    list.split("\n").flatMap((line) => {
      const m = LINK.exec(line);
      return m ? [{ url: m[2], title: m[1]!.replace(/\\([[\]])/g, "$1") }] : [];
    }),
  );
}

/** The cards with their pages: the nth finished call of a tool is its nth result. */
export function withSourcesFromResults(actions: readonly Action[], results: readonly WebResult[]): Action[] {
  const left = new Map<string, WebResult[]>();
  for (const r of results) left.set(r.name, [...(left.get(r.name) ?? []), r]);
  return actions.map((a) => {
    if (!isWebTool(a.tool) || a.status !== "done") return a;
    const result = left.get(a.tool)?.shift();
    const sources = result && lacksSources(a) ? sourcesInResult(result) : undefined;
    return sources ? { ...a, sources } : a;
  });
}
