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

function parseOpenState(raw: RawSerperPlace): { openState?: "open" | "closed" | "unknown"; openText?: string } {
  const text = cleanText(raw.openState, 80);
  if (!text) return {};
  const lower = text.toLowerCase();
  if (/\b(?:open|abierto|abierta|ouvert|geöffnet|aperto)\b/.test(lower) && !/\b(?:closed|cerrado|cerrada|fermé|geschlossen|chiuso)\b/.test(lower.slice(0, 12))) {
    return { openState: "open", openText: text };
  }
  if (/\b(?:closed|cerrado|cerrada|fermé|geschlossen|chiuso)\b/.test(lower)) {
    return { openState: "closed", openText: text };
  }
  return { openState: "unknown", openText: text };
}

function buildMapsUrl(name: string, lat: number, lng: number, cid?: string, placeId?: string): string {
  if (cid && /^\d+$/.test(cid)) return `https://www.google.com/maps?cid=${cid}`;
  const q = encodeURIComponent(`${name} ${lat.toFixed(6)},${lng.toFixed(6)}`);
  if (placeId && /^[A-Za-z0-9_-]{8,120}$/.test(placeId)) {
    return `https://www.google.com/maps/search/?api=1&query=${q}&query_place_id=${encodeURIComponent(placeId)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export function sanitizeSerperPlaces(resp: RawSerperResponse, limit = DEFAULT_LIMIT): PlaceItem[] {
  const cap = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
  const rawList = Array.isArray(resp.places) ? resp.places : [];
  const out: PlaceItem[] = [];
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
    const address = cleanText(p.address, 180);
    const phone = cleanText(p.phoneNumber, 40);
    const website = safeUrl(p.website, false);
    const thumbnailUrl = safeUrl(p.thumbnailUrl, true);
    const { openState, openText } = parseOpenState(p);

    out.push({
      id,
      name,
      lat,
      lng,
      ...(rating !== undefined ? { rating } : {}),
      ...(ratingCount !== undefined ? { ratingCount } : {}),
      ...(category ? { category } : {}),
      ...(address ? { address } : {}),
      ...(phone ? { phone } : {}),
      ...(website ? { website } : {}),
      ...(openState ? { openState } : {}),
      ...(openText ? { openText } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      mapsUrl: buildMapsUrl(name, lat, lng, cid, placeId),
    });
  }
  return out;
}

export interface SerperProviderOptions {
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
  readonly cache?: PlacesLruCache;
  readonly now?: () => number;
}

const defaultCache = new PlacesLruCache();

export function createSerperPlacesProvider(opts: SerperProviderOptions): PlacesProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const cache = opts.cache ?? defaultCache;
  const now = opts.now ?? (() => Date.now());

  return {
    async search(input: PlacesSearchInput, signal?: AbortSignal): Promise<PlacesSearchResult> {
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit ?? DEFAULT_LIMIT)));
      const key = placesCacheKey(input);
      const cached = cache.get(key, now());
      if (cached) return { places: cached.slice(0, limit), cached: true };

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

      const all = sanitizeSerperPlaces(parsed, MAX_LIMIT);
      cache.set(key, all, now());
      return { places: all.slice(0, limit), cached: false };
    },
  };
}
