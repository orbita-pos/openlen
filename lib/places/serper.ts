// SERPER MAPS PROVIDER (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md, §4.2).
// Queries `https://google.serper.dev/maps`, sanitizes every returned field (strict URL checks, bounded strings,
// finite coordinates), and caches normalized queries in an in-memory LRU cache for 6 hours.
import { PlacesLruCache, placesCacheKey } from "./cache";
import type { PlaceItem, PlacesProvider, PlacesSearchInput, PlacesSearchResult } from "./types";

const SERPER_MAPS_URL = "https://google.serper.dev/maps";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_LIMIT = 10;
const DEFAULT_LIMIT = 8;

export class PlacesSearchError extends Error {}

interface RawSerperPlace {
  readonly position?: unknown;
  readonly title?: unknown;
  readonly address?: unknown;
  readonly latitude?: unknown;
  readonly longitude?: unknown;
  readonly rating?: unknown;
  readonly ratingCount?: unknown;
  readonly type?: unknown;
  readonly types?: unknown;
  readonly description?: unknown;
  readonly website?: unknown;
  readonly phoneNumber?: unknown;
  readonly openingHours?: unknown;
  readonly openState?: unknown;
  readonly thumbnailUrl?: unknown;
  readonly cid?: unknown;
  readonly placeId?: unknown;
}

interface RawSerperResponse {
  readonly places?: readonly RawSerperPlace[];
}

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function safeUrl(v: unknown, httpsOnly: boolean): string | undefined {
  if (typeof v !== "string") return undefined;
  const raw = v.trim();
  if (!raw || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (httpsOnly ? u.protocol !== "https:" : u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function parseTimeMinutes(raw: string): number | null {
  const s = raw.replace(/\u202f|\u00a0/g, " ").trim().toLowerCase();
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const mer = m[3]?.replace(/[\s.]/g, "");
  if (h > 24 || min > 59) return null;
  if (mer === "am") {
    if (h === 12) h = 0;
  } else if (mer === "pm") {
    if (h < 12) h += 12;
  }
  return h * 60 + min;
}

function nowMinutesInZone(nowMs: number, timeZone?: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(new Date(nowMs));
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
    const min = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    return h * 60 + min;
  } catch {
    const d = new Date(nowMs);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
}

type OpenResult = { openState?: "open" | "closed" | "unknown"; openText?: string };

/** Google's own "Open · Closes 10 PM" is computed in the place's time: right when fetched, stale later. */
export const LIVE_OPEN_STATE_FRESH_MS = 15 * 60 * 1000;

const WEEKDAY_LOCALES = ["en", "es", "pt", "fr", "de", "it", "nl", "ja", "ko", "zh"] as const;

function foldKey(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

/** Today's weekday names in `timeZone` (or the server's), in every locale the hours may be keyed in. */
function todayNames(nowMs: number, timeZone?: string): Set<string> {
  const names = new Set<string>();
  for (const locale of WEEKDAY_LOCALES) {
    try {
      names.add(foldKey(new Intl.DateTimeFormat(locale, { weekday: "long", ...(timeZone ? { timeZone } : {}) }).format(new Date(nowMs))));
    } catch {
      /* unknown zone: no names, so no guess */
    }
  }
  return names;
}

/** Today's entry of Serper's `openingHours`, picked by its weekday NAME (never by position). */
function todayHoursText(hours: Readonly<Record<string, string>>, nowMs: number, timeZone?: string): string | undefined {
  const names = todayNames(nowMs, timeZone);
  for (const [day, text] of Object.entries(hours)) if (names.has(foldKey(day))) return text;
  return undefined;
}

function judgeHoursText(text: string, nowMs: number, timeZone: string): OpenResult {
  const norm = text.replace(/\u202f|\u00a0/g, " ").toLowerCase();
  if (/\b(open 24 hours|abierto las 24 horas|24 hours|24 horas)\b/.test(norm)) {
    return { openState: "open", openText: text };
  }
  if (/\b(closed|cerrado|cerrada|fermé|geschlossen|chiuso)\b/.test(norm)) {
    return { openState: "closed", openText: text };
  }
  const nowMin = nowMinutesInZone(nowMs, timeZone);
  const ranges = norm.split(",").map((s) => s.trim()).filter(Boolean);
  let matchedAny = false;
  for (const range of ranges) {
    const parts = range.split(/[–—-]/).map((s) => s.trim());
    if (parts.length !== 2) continue;
    let startStr = parts[0]!;
    const endStr = parts[1]!;
    // Inherit am/pm if only the end specifies it (e.g. "9–5 pm").
    const endMer = /(a\.?\s*m\.?|p\.?\s*m\.?)$/.exec(endStr)?.[1];
    if (endMer && !/(a\.?\s*m\.?|p\.?\s*m\.?)$/.test(startStr)) startStr = `${startStr} ${endMer}`;
    const start = parseTimeMinutes(startStr);
    const end = parseTimeMinutes(endStr);
    if (start === null || end === null) continue;
    matchedAny = true;
    const isOpen = end > start ? nowMin >= start && nowMin < end : nowMin >= start || nowMin < end;
    if (isOpen) return { openState: "open", openText: text };
  }
  return { openState: matchedAny ? "closed" : "unknown", openText: text };
}

function judgeLiveText(text: string): OpenResult {
  const lower = text.toLowerCase();
  if (/\b(?:open|abierto|abierta|ouvert|geöffnet|aperto)\b/.test(lower) && !/\b(?:closed|cerrado|cerrada|fermé|geschlossen|chiuso)\b/.test(lower.slice(0, 12))) {
    return { openState: "open", openText: text };
  }
  if (/\b(?:closed|cerrado|cerrada|fermé|geschlossen|chiuso)\b/.test(lower)) {
    return { openState: "closed", openText: text };
  }
  return { openState: "unknown", openText: text };
}

/** A place as fetched, before "now" is applied: what the cache keeps. */
export interface FetchedPlace {
  readonly item: PlaceItem;
  readonly hours?: Readonly<Record<string, string>>;
  readonly liveText?: string;
}

export interface OpenStateContext {
  readonly nowMs: number;
  /** When the provider answered. */
  readonly fetchedAt: number;
  /**
   * The PLACE's time zone, when known. The asker's zone is only passed for searches around the asker's
   * own shared location; for "ramen in Shibuya" asked from Mazatlán it is absent and hours are only shown.
   */
  readonly timeZone?: string;
}

/** Applies "now" to a fetched place: Google's live text while fresh, else today's hours in the place's zone. */
export function withOpenState(place: FetchedPlace, ctx: OpenStateContext): PlaceItem {
  let open: OpenResult = {};
  if (place.liveText && ctx.nowMs - ctx.fetchedAt <= LIVE_OPEN_STATE_FRESH_MS) {
    open = judgeLiveText(place.liveText);
  } else if (place.hours && ctx.timeZone) {
    const today = todayHoursText(place.hours, ctx.nowMs, ctx.timeZone);
    if (today) open = judgeHoursText(today, ctx.nowMs, ctx.timeZone);
  }
  return {
    ...place.item,
    ...(open.openState ? { openState: open.openState } : {}),
    ...(open.openText ? { openText: open.openText } : {}),
  };
}

function cleanHours(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [day, text] of Object.entries(v as Record<string, unknown>)) {
    const d = cleanText(day, 20);
    const t = cleanText(text, 80);
    if (d && t && n < 7) {
      out[d] = t;
      n++;
    }
  }
  return n > 0 ? out : undefined;
}

function buildMapsUrl(name: string, lat: number, lng: number, cid?: string, placeId?: string): string {
  if (cid && /^\d+$/.test(cid)) return `https://www.google.com/maps?cid=${cid}`;
  const q = encodeURIComponent(`${name} ${lat.toFixed(6)},${lng.toFixed(6)}`);
  if (placeId && /^[A-Za-z0-9_-]{8,120}$/.test(placeId)) {
    return `https://www.google.com/maps/search/?api=1&query=${q}&query_place_id=${encodeURIComponent(placeId)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export function sanitizeSerperPlaces(
  resp: RawSerperResponse,
  limit = DEFAULT_LIMIT,
  opts: { readonly nowMs?: number; readonly timeZone?: string } = {},
): PlaceItem[] {
  const nowMs = opts.nowMs ?? Date.now();
  return fetchedSerperPlaces(resp, limit).map((p) => withOpenState(p, { nowMs, fetchedAt: nowMs, timeZone: opts.timeZone }));
}

function fetchedSerperPlaces(resp: RawSerperResponse, limit = DEFAULT_LIMIT): FetchedPlace[] {
  const cap = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
  const rawList = Array.isArray(resp.places) ? resp.places : [];
  const out: FetchedPlace[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawList.length && out.length < cap; i++) {
    const p = rawList[i];
    if (!p || typeof p !== "object") continue;
    const name = cleanText(p.title, 120);
    const lat = typeof p.latitude === "number" ? p.latitude : Number.NaN;
    const lng = typeof p.longitude === "number" ? p.longitude : Number.NaN;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const cid = typeof p.cid === "string" ? p.cid.trim() : undefined;
    const placeId = typeof p.placeId === "string" ? p.placeId.trim() : undefined;
    const id = placeId || cid || `p-${i}-${lat.toFixed(4)}-${lng.toFixed(4)}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const rating = typeof p.rating === "number" && Number.isFinite(p.rating) && p.rating >= 0 && p.rating <= 5 ? Math.round(p.rating * 10) / 10 : undefined;
    const ratingCount = typeof p.ratingCount === "number" && Number.isFinite(p.ratingCount) && p.ratingCount >= 0 ? Math.floor(p.ratingCount) : undefined;
    const category = cleanText(p.type, 60) ?? (Array.isArray(p.types) ? cleanText(p.types[0], 60) : undefined);
    const description = cleanText(p.description, 220);
    const address = cleanText(p.address, 180);
    const phone = cleanText(p.phoneNumber, 40);
    const website = safeUrl(p.website, false);
    const thumbnailUrl = safeUrl(p.thumbnailUrl, true);
    const hours = cleanHours(p.openingHours);
    const liveText = cleanText(p.openState, 80);

    const item: PlaceItem = {
      id,
      name,
      lat,
      lng,
      ...(rating !== undefined ? { rating } : {}),
      ...(ratingCount !== undefined ? { ratingCount } : {}),
      ...(category ? { category } : {}),
      ...(description ? { description } : {}),
      ...(address ? { address } : {}),
      ...(phone ? { phone } : {}),
      ...(website ? { website } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      mapsUrl: buildMapsUrl(name, lat, lng, cid, placeId),
    };
    out.push({ item, ...(hours ? { hours } : {}), ...(liveText ? { liveText } : {}) });
  }
  return out;
}

export interface SerperProviderOptions {
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
  readonly cache?: PlacesLruCache<FetchedPlace>;
  readonly now?: () => number;
}

const defaultCache = new PlacesLruCache<FetchedPlace>();

export function createSerperPlacesProvider(opts: SerperProviderOptions): PlacesProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const cache = opts.cache ?? defaultCache;
  const now = opts.now ?? (() => Date.now());

  return {
    async search(input: PlacesSearchInput, signal?: AbortSignal): Promise<PlacesSearchResult> {
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit ?? DEFAULT_LIMIT)));
      const key = placesCacheKey(input);
      const cached = cache.get(key, now());
      const at = now();
      if (cached) {
        const ctx = { nowMs: at, fetchedAt: cached.fetchedAt, timeZone: input.timeZone };
        return { places: cached.places.slice(0, limit).map((p) => withOpenState(p, ctx)), cached: true };
      }

      const q = input.location?.trim() ? `${input.query.trim()} ${input.location.trim()}` : input.query.trim();
      const body: Record<string, unknown> = { q };
      if (input.coords) body.ll = `@${input.coords.lat.toFixed(4)},${input.coords.lng.toFixed(4)},14z`;
      if (input.locale) body.hl = input.locale.slice(0, 5).toLowerCase();

      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

      let res: Response;
      try {
        res = await fetchImpl(SERPER_MAPS_URL, {
          method: "POST",
          redirect: "error",
          headers: {
            "x-api-key": opts.apiKey,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(body),
          signal: combined,
        });
      } catch (err) {
        if (signal?.aborted) throw new PlacesSearchError("the place search was cancelled");
        throw new PlacesSearchError(`the place search failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!res.ok) throw new PlacesSearchError(`the place search service answered HTTP ${res.status}`);

      let parsed: RawSerperResponse;
      try {
        parsed = (await res.json()) as RawSerperResponse;
      } catch {
        throw new PlacesSearchError("the place search service returned unreadable JSON");
      }

      const all = fetchedSerperPlaces(parsed, MAX_LIMIT);
      const fetchedAt = now();
      cache.set(key, all, fetchedAt);
      const ctx = { nowMs: fetchedAt, fetchedAt, timeZone: input.timeZone };
      return { places: all.slice(0, limit).map((p) => withOpenState(p, ctx)), cached: false };
    },
  };
}
