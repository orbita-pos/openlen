// The places card as it may be painted or saved: cleaned, never trusted. Client-safe: the stream and the saved turn
// both read it through here.
import type { PlaceItem, PlacesMapCardData } from "./types";

/** Well over what one search returns. */
const MAX_PLACES = 20;

const text = (v: unknown, max = 300): string | undefined => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);
const number = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function webUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 2048) return undefined;
  try {
    const { protocol } = new URL(v);
    return protocol === "https:" || protocol === "http:" ? v : undefined;
  } catch {
    return undefined;
  }
}

function placeFrom(raw: unknown): PlaceItem | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const id = text(p.id);
  const name = text(p.name);
  const lat = number(p.lat);
  const lng = number(p.lng);
  const mapsUrl = webUrl(p.mapsUrl);
  if (!id || !name || lat === undefined || lng === undefined || !mapsUrl) return null;
  const rating = number(p.rating);
  const ratingCount = number(p.ratingCount);
  const category = text(p.category);
  const description = text(p.description, 1000);
  const address = text(p.address);
  const phone = text(p.phone);
  const website = webUrl(p.website);
  const openText = text(p.openText);
  const thumbnailUrl = webUrl(p.thumbnailUrl);
  return {
    id,
    name,
    lat,
    lng,
    mapsUrl,
    ...(rating !== undefined ? { rating } : {}),
    ...(ratingCount !== undefined ? { ratingCount } : {}),
    ...(category ? { category } : {}),
    ...(description ? { description } : {}),
    ...(address ? { address } : {}),
    ...(phone ? { phone } : {}),
    ...(website ? { website } : {}),
    ...(p.openState === "open" || p.openState === "closed" || p.openState === "unknown" ? { openState: p.openState } : {}),
    ...(openText ? { openText } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  };
}

/** The card, or null when there is nothing to paint. */
export function placesMapFrom(raw: unknown): PlacesMapCardData | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const query = text(r.query);
  if (!query) return null;
  const places: PlaceItem[] = [];
  for (const item of Array.isArray(r.places) ? r.places : []) {
    const place = placeFrom(item);
    if (place) places.push(place);
    if (places.length === MAX_PLACES) break;
  }
  const needsLocation = r.needsLocation === true;
  if (!needsLocation && places.length === 0) return null;
  const locationLabel = text(r.locationLabel);
  return { query, ...(locationLabel ? { locationLabel } : {}), places, ...(needsLocation ? { needsLocation: true } : {}) };
}
