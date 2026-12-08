"use client";

// THE PAGES LEN LOOKED AT, with their logos (the 2027 chat): the overlapping
// stack on his work line, the rows under a search, the «N sources» of a turn
// and the pill of a link he cites. The logo comes from OUR server
// (`/api/site-logo`), so the reader's browser never tells another site what Len
// consulted; until it arrives, or if there is none, the site's initial.

import { createContext, useContext, useState } from "react";

import { siteHost, type WebSource } from "@/lib/agent/web/sources";
import type { AgentAction } from "../agent-action-card";

const NONE: readonly WebSource[] = [];

/** The sources of the turn being painted, for the links of Len's text. */
export const TurnSources = createContext<readonly WebSource[]>(NONE);

/** One address however it was written: no `#fragment`, no trailing slash. */
export function sameAddress(url: string): string {
  return url.replace(/#.*$/, "").replace(/\/$/, "");
}

/** Every page the turn looked at, once each, in order. */
export function sourcesOfActions(actions: readonly AgentAction[] | undefined): readonly WebSource[] {
  const seen = new Map<string, WebSource>();
  for (const a of actions ?? []) for (const s of a.sources ?? []) if (!seen.has(sameAddress(s.url))) seen.set(sameAddress(s.url), s);
  return seen.size > 0 ? [...seen.values()] : NONE;
}

/** Whether the turn looked at the page behind this link. */
export function useIsSource(href: string): boolean {
  const sources = useContext(TurnSources);
  return sources.some((s) => sameAddress(s.url) === sameAddress(href));
}

export function SiteLogo({ url, size = 18 }: { url: string; size?: number }) {
  const host = siteHost(url) ?? "";
  const [state, setState] = useState<{ host: string; status: "ready" | "none" } | null>(null);
  const status = state?.host === host ? state.status : "loading";
  let hue = 0;
  for (const c of host) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      aria-hidden
      data-site-logo={host}
      className="nc-logo"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.52), color: "#fff", background: `oklch(56% 0.11 ${hue})` }}
    >
      {host.charAt(0).toUpperCase()}
      {host && status !== "none" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/site-logo?host=${encodeURIComponent(host)}`}
          alt=""
          draggable={false}
          style={status === "ready" ? undefined : { opacity: 0 }}
          onLoad={() => setState({ host, status: "ready" })}
          onError={() => setState({ host, status: "none" })}
        />
      )}
    </span>
  );
}

/** The overlapping logos, one per site. */
export function LogoStack({ sources, max = 4, size = 18 }: { sources: readonly WebSource[]; max?: number; size?: number }) {
  const bySite = [...new Map(sources.map((s) => [siteHost(s.url) ?? s.url, s])).values()].slice(0, max);
  if (bySite.length === 0) return null;
  return (
    <span className="nc-logos" aria-hidden>
      {bySite.map((s) => (
        <SiteLogo key={siteHost(s.url) ?? s.url} url={s.url} size={size} />
      ))}
    </span>
  );
}

/** Logo, title and site, one row per page. */
export function SourceRows({ sources }: { sources: readonly WebSource[] }) {
  return (
    <div className="nc-soft p-1" data-sources="">
      {sources.map((s) => (
        <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="nc-source">
          <SiteLogo url={s.url} size={20} />
          <span className="min-w-0 flex-1 truncate">{s.title || siteHost(s.url)}</span>
          <span className="max-w-[40%] shrink-0 truncate text-[12.5px] fg-faint">{siteHost(s.url)}</span>
        </a>
      ))}
    </div>
  );
}
