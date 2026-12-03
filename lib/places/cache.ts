// SHORT-LIVED IN-MEMORY LRU CACHE FOR PLACE SEARCHES (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md, §4.2).
// Repeated queries for the same area within 6 hours return cached places at $0 and 0 credits.
import type { PlacesSearchInput } from "./types";

export const PLACES_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const PLACES_CACHE_MAX_ENTRIES = 500;

interface CacheEntry<T> {
  readonly places: readonly T[];
  readonly fetchedAt: number;
  readonly expiresAt: number;
}

export interface CacheHit<T> {
  readonly places: readonly T[];
  /** When the provider answered: what was "now" then (Google's own open/closed) is stale later. */
  readonly fetchedAt: number;
}

export function placesCacheKey(input: PlacesSearchInput): string {
  const q = input.query.trim().toLowerCase().replace(/\s+/g, " ");
  const loc = (input.location ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  // Round coordinates to 2 decimal places (~1.1 km) so nearby repeats hit cache while staying locally relevant.
  const coords = input.coords ? `${input.coords.lat.toFixed(2)},${input.coords.lng.toFixed(2)}` : "";
  const hl = (input.locale ?? "en").slice(0, 5).toLowerCase();
  return `${q}|${loc}|${coords}|${hl}`;
}

export class PlacesLruCache<T> {
  private readonly map = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly maxEntries = PLACES_CACHE_MAX_ENTRIES,
    private readonly ttlMs = PLACES_CACHE_TTL_MS,
  ) {}

  get(key: string, now = Date.now()): CacheHit<T> | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    // Refresh LRU order.
    this.map.delete(key);
    this.map.set(key, entry);
    return { places: entry.places, fetchedAt: entry.fetchedAt };
  }

  set(key: string, places: readonly T[], now = Date.now()): void {
    if (this.map.has(key)) this.map.delete(key);
    else if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { places, fetchedAt: now, expiresAt: now + this.ttlMs });
  }

  clear(): void {
    this.map.clear();
  }
}
