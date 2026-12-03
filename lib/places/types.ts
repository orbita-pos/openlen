// SHARED TYPES FOR INLINE MAPS AND PLACES IN CHAT (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md).
// Pure types: imported by both server tools and client chat cards.

export interface UserLocation {
  readonly lat: number;
  readonly lng: number;
}

export interface PlaceItem {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lng: number;
  readonly rating?: number;
  readonly ratingCount?: number;
  readonly category?: string;
  readonly description?: string;
  readonly address?: string;
  readonly phone?: string;
  readonly website?: string;
  readonly openState?: "open" | "closed" | "unknown";
  readonly openText?: string;
  readonly thumbnailUrl?: string;
  readonly mapsUrl: string;
}

export interface PlacesMapCardData {
  readonly query: string;
  readonly locationLabel?: string;
  readonly places: readonly PlaceItem[];
  /** True when the model asked for places near the user and the session has no shared coordinates yet. */
  readonly needsLocation?: boolean;
}

export interface PlacesSearchInput {
  readonly query: string;
  readonly location?: string;
  readonly coords?: UserLocation;
  readonly limit?: number;
  readonly locale?: string;
  /** The PLACE's time zone, when known (the asker's, only for searches around their shared location). */
  readonly timeZone?: string;
}

export interface PlacesSearchResult {
  readonly places: readonly PlaceItem[];
  readonly cached: boolean;
}

export interface PlacesProvider {
  search(input: PlacesSearchInput, signal?: AbortSignal): Promise<PlacesSearchResult>;
}
