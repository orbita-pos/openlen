// The logo of a site the chat names as a source: the icon its home page declares, or /favicon.ico. Kept in memory for a
// day, a site without one too; whoever asks for a host being fetched waits for that same fetch.
import { fetchPublic, type Network } from "./fetch";
import { iconCandidates, imageType, type LogoType } from "./icon";

const DEADLINE_MS = 5_000;
/** The home page's share of the deadline: a slow one must leave time for /favicon.ico. */
const HOME_MS = 3_000;
const MAX_HTML = 256 * 1024;
const MAX_ICON = 100 * 1024;
const MAX_CANDIDATES = 3;

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_HOSTS = 500;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ACTIVE = 8;
const MAX_WAITING = 100;

export interface SiteLogo {
  readonly type: LogoType;
  readonly bytes: Buffer;
}

async function fetchLogo(host: string, net: Network): Promise<SiteLogo | null> {
  const signal = AbortSignal.timeout(DEADLINE_MS);
  const root = new URL(`https://${host}/`);
  const homeOpts = { accept: "text/html", maxBytes: MAX_HTML, over: "cut" as const, signal: AbortSignal.any([signal, AbortSignal.timeout(HOME_MS)]) };
  // The chat asks without `www.`, and some sites only answer with it.
  const www = host.startsWith("www.") ? null : new URL(`https://www.${host}/`);
  const home = (await fetchPublic(root, homeOpts, net)) ?? (www && (await fetchPublic(www, homeOpts, net)));
  const declared = home ? iconCandidates(home.body.toString("utf8"), home.url).slice(0, MAX_CANDIDATES) : [];
  const icons = [...declared, new URL("/favicon.ico", home?.url ?? root)];
  if (!home && www) icons.push(new URL("/favicon.ico", www));
  for (const url of icons) {
    const icon = await fetchPublic(url, { accept: "image/png,image/webp,image/x-icon,image/jpeg,image/gif", maxBytes: MAX_ICON, over: "refuse", signal }, net);
    const type = icon && imageType(icon.body);
    if (icon && type) return { type, bytes: icon.body };
  }
  return null;
}

export interface SiteLogos {
  /** What is already known of the host, or being fetched: undefined if it would take a new fetch. */
  known(host: string): Promise<SiteLogo | null> | undefined;
  /** The host's logo, null if it has none, "busy" if there are too many fetches waiting. */
  get(host: string): Promise<SiteLogo | null | "busy">;
}

export interface SiteLogosOptions extends Network {
  readonly now?: () => number;
  readonly maxActive?: number;
  readonly maxWaiting?: number;
  readonly maxHosts?: number;
  readonly maxBytes?: number;
}

export function createSiteLogos(o: SiteLogosOptions = {}): SiteLogos {
  const { now = Date.now, maxActive = MAX_ACTIVE, maxWaiting = MAX_WAITING, maxHosts = MAX_HOSTS, maxBytes = MAX_BYTES } = o;

  // Least recently used first: a Map keeps its insertion order.
  const cache = new Map<string, { logo: SiteLogo | null; until: number }>();
  let bytes = 0;
  const drop = (host: string) => {
    bytes -= cache.get(host)?.logo?.bytes.byteLength ?? 0;
    cache.delete(host);
  };
  const keep = (host: string, logo: SiteLogo | null) => {
    drop(host);
    cache.set(host, { logo, until: now() + TTL_MS });
    bytes += logo?.bytes.byteLength ?? 0;
    while (cache.size > maxHosts || bytes > maxBytes) drop(cache.keys().next().value!);
  };

  const inFlight = new Map<string, Promise<SiteLogo | null>>();
  const waiting: (() => void)[] = [];
  let active = 0;

  const run = async (host: string): Promise<SiteLogo | null> => {
    // A finished fetch hands its place straight to the next one waiting.
    if (active < maxActive) active++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      const logo = await fetchLogo(host, o).catch(() => null);
      keep(host, logo);
      return logo;
    } finally {
      inFlight.delete(host);
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };

  const known: SiteLogos["known"] = (host) => {
    const hit = cache.get(host);
    if (hit && hit.until > now()) {
      cache.delete(host);
      cache.set(host, hit);
      return Promise.resolve(hit.logo);
    }
    return inFlight.get(host);
  };

  return {
    known,
    get(host) {
      const already = known(host);
      if (already) return already;
      if (active >= maxActive && waiting.length >= maxWaiting) return Promise.resolve("busy");
      const p = run(host);
      inFlight.set(host, p);
      return p;
    },
  };
}

export const siteLogos = createSiteLogos();
