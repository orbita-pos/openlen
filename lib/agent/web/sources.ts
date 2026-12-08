// The pages Len looked at with `web_search` or `web_fetch`, as the chat shows them: only for the screen and the saved
// card, never for the model. Client-safe: the stream, the saved turn and the chat all read it through here.

export interface WebSource {
  readonly url: string;
  readonly title: string;
}

/** As many as one search returns (`MAX_FUENTES`). */
export const MAX_SOURCES = 8;
const MAX_TITLE = 160;
const MAX_URL = 2048;

/** The host to show and to ask the logo for, without `www.`; null if it isn't a web address. */
export function siteHost(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function sourceFrom(v: unknown): WebSource | null {
  if (!v || typeof v !== "object") return null;
  const { url, title } = v as { url?: unknown; title?: unknown };
  if (typeof url !== "string") return null;
  const host = siteHost(url);
  if (!host) return null;
  const u = new URL(url);
  if (u.username || u.password || u.href.length > MAX_URL) return null;
  const clean = typeof title === "string" ? title.trim().slice(0, MAX_TITLE).trim() : "";
  return { url: u.href, title: clean || host };
}

/** The sources a card may carry; anything else is dropped. Undefined if none survive. */
export function sourcesFrom(value: unknown): readonly WebSource[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: WebSource[] = [];
  for (const v of value) {
    const s = sourceFrom(v);
    if (!s || seen.has(s.url)) continue;
    seen.add(s.url);
    out.push(s);
    if (out.length === MAX_SOURCES) break;
  }
  return out.length ? out : undefined;
}

const NONE: readonly WebSource[] = [];

/** One address however it was written: no `#fragment`, no trailing slash. */
export function sameAddress(url: string): string {
  return url.replace(/#.*$/, "").replace(/\/$/, "");
}

/** Every page the turn looked at, once each, in order. */
export function sourcesOfActions(actions: readonly { readonly sources?: readonly WebSource[] }[] | undefined): readonly WebSource[] {
  const seen = new Map<string, WebSource>();
  for (const a of actions ?? []) for (const s of a.sources ?? []) if (!seen.has(sameAddress(s.url))) seen.set(sameAddress(s.url), s);
  return seen.size > 0 ? [...seen.values()] : NONE;
}
