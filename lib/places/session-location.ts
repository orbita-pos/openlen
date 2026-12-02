// IN-MEMORY SESSION LOCATION FOR `search_places` (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md).
// Never persisted to localStorage or Postgres; cleared on reload; coarsened to 3 decimals (~110 m).
import type { UserLocation } from "./types";

let current: UserLocation | null = null;

export function getSessionUserLocation(): UserLocation | null {
  return current;
}

export function setSessionUserLocation(loc: UserLocation | null): void {
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) {
    current = null;
    return;
  }
  current = {
    lat: Math.round(loc.lat * 1000) / 1000,
    lng: Math.round(loc.lng * 1000) / 1000,
  };
}
