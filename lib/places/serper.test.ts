import { describe, expect, it, vi } from "vitest";

import { PlacesLruCache } from "./cache";
import { placesEnabled } from "./enabled";
import { createSerperPlacesProvider, type FetchedPlace, PlacesSearchError, sanitizeSerperPlaces } from "./serper";

describe("placesEnabled", () => {
  it("is false without SERPER_API_KEY or when OPENLEN_PLACES=0", () => {
    expect(placesEnabled({})).toBe(false);
    expect(placesEnabled({ SERPER_API_KEY: "   " })).toBe(false);
    expect(placesEnabled({ SERPER_API_KEY: "sk-123", OPENLEN_PLACES: "0" })).toBe(false);
    expect(placesEnabled({ SERPER_API_KEY: "sk-123" })).toBe(true);
  });
});

describe("sanitizeSerperPlaces", () => {
  it("parses valid places, rejects unsafe URLs and invalid coordinates, and caps results", () => {
    const places = sanitizeSerperPlaces(
      {
        places: [
          {
            title: "  Panamá   Restaurants ",
            latitude: 23.2494,
            longitude: -106.4111,
            rating: 4.76,
            ratingCount: 1240,
            type: "Family restaurant",
            address: "Av. Camarón Sábalo 123, Mazatlán",
            phoneNumber: "+52 669 123 4567",
            website: "javascript:alert(1)",
            openState: "Open · Closes 10 PM",
            thumbnailUrl: "http://insecure.example/a.jpg",
            cid: "987654321",
          },
          {
            title: "Cervecería Tres Islas",
            latitude: 23.21,
            longitude: -106.42,
            rating: 4.8,
            ratingCount: 410,
            types: ["Brewpub"],
            website: "https://tresislas.mx",
            openState: "Closed · Opens 2 PM",
            thumbnailUrl: "https://lh5.googleusercontent.com/photo.jpg",
            placeId: "ChIJ_ValidPlaceId123",
          },
          {
            title: "Broken Coords",
            latitude: 999,
            longitude: -106,
          },
        ],
      },
      8,
    );

    expect(places).toHaveLength(2);
    expect(places[0]).toEqual({
      id: "987654321",
      name: "Panamá Restaurants",
      lat: 23.2494,
      lng: -106.4111,
      rating: 4.8,
      ratingCount: 1240,
      category: "Family restaurant",
      address: "Av. Camarón Sábalo 123, Mazatlán",
      phone: "+52 669 123 4567",
      openState: "open",
      openText: "Open · Closes 10 PM",
      mapsUrl: "https://www.google.com/maps?cid=987654321",
    });
    expect(places[1]).toMatchObject({
      id: "ChIJ_ValidPlaceId123",
      name: "Cervecería Tres Islas",
      category: "Brewpub",
      website: "https://tresislas.mx/",
      openState: "closed",
      thumbnailUrl: "https://lh5.googleusercontent.com/photo.jpg",
    });
    expect(places[1]!.mapsUrl).toContain("query_place_id=ChIJ_ValidPlaceId123");
  });

  it("derives openState from today's Serper openingHours entry and preserves description", () => {
    // 2026-12-02 21:00 UTC = 14:00 America/Mazatlan (UTC-7) -> inside 8 a.m.–10 p.m., outside 5 p.m.–11 p.m.
    const nowMs = Date.parse("2026-12-02T21:00:00Z");
    const places = sanitizeSerperPlaces(
      {
        places: [
          {
            title: "Tótem",
            latitude: 23.2,
            longitude: -106.42,
            description: "Terraza en la azotea con café y cenas.",
            openingHours: { miércoles: "8\u202fa.m.–10\u202fp.m.", jueves: "8\u202fa.m.–10\u202fp.m." },
            cid: "1",
          },
          {
            title: "Bar Nocturno",
            latitude: 23.21,
            longitude: -106.43,
            openingHours: { miércoles: "5\u202fp.m.–11\u202fp.m." },
            cid: "2",
          },
        ],
      },
      8,
      { nowMs, timeZone: "America/Mazatlan" },
    );
    expect(places[0]).toMatchObject({ openState: "open", description: "Terraza en la azotea con café y cenas." });
    expect(places[1]).toMatchObject({ openState: "closed" });
  });

  it("picks today's hours by weekday name, not by position, and says nothing when today is missing", () => {
    // Wednesday 14:00 in Mazatlán; Serper lists Monday first.
    const nowMs = Date.parse("2026-12-02T21:00:00Z");
    const [listed, missing] = sanitizeSerperPlaces(
      {
        places: [
          { title: "A", latitude: 1, longitude: 1, cid: "1", openingHours: { Monday: "Closed", Wednesday: "9 AM–6 PM" } },
          { title: "B", latitude: 1, longitude: 1, cid: "2", openingHours: { Monday: "9 AM–6 PM" } },
        ],
      },
      8,
      { nowMs, timeZone: "America/Mazatlan" },
    );
    expect(listed).toMatchObject({ openState: "open", openText: "9 AM–6 PM" });
    expect(missing!.openState).toBeUndefined();
  });

  it("does not judge 'now' without the place's time zone", () => {
    const places = sanitizeSerperPlaces(
      { places: [{ title: "Ramen", latitude: 35.66, longitude: 139.7, cid: "1", openingHours: { Wednesday: "11 AM–10 PM" } }] },
      8,
      { nowMs: Date.parse("2026-12-02T17:00:00Z") },
    );
    expect(places[0]!.openState).toBeUndefined();
  });
});

describe("createSerperPlacesProvider", () => {
  it("caches normalized queries in LRU cache and skips fetch on cache hit", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          places: [{ title: "Café Rico", latitude: 23.24, longitude: -106.41, rating: 4.6, cid: "111" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    let clock = 1_000_000;
    const provider = createSerperPlacesProvider({
      apiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
      cache: new PlacesLruCache<FetchedPlace>(10, 60_000),
      now: () => clock,
    });

    const first = await provider.search({ query: "cafes", location: "Mazatlán", locale: "es" });
    expect(first.cached).toBe(false);
    expect(first.places).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Same query with different casing / whitespace hits cache.
    const second = await provider.search({ query: "  CAFES ", location: "mazatlán", locale: "es" });
    expect(second.cached).toBe(true);
    expect(second.places).toEqual(first.places);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After TTL expires, fetches again.
    clock += 61_000;
    const third = await provider.search({ query: "cafes", location: "Mazatlán", locale: "es" });
    expect(third.cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("re-judges a cached place at read time: Google's live text goes stale, hours are applied to the new now", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          places: [
            { title: "Café", latitude: 23.24, longitude: -106.41, cid: "1", openState: "Open · Closes 3 PM", openingHours: { Wednesday: "8 AM–3 PM" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    // Wednesday 14:30 in Mazatlán.
    let clock = Date.parse("2026-12-02T21:30:00Z");
    const provider = createSerperPlacesProvider({
      apiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
      cache: new PlacesLruCache<FetchedPlace>(),
      now: () => clock,
    });
    const input = { query: "cafe", coords: { lat: 23.24, lng: -106.41 }, timeZone: "America/Mazatlan" };
    expect((await provider.search(input)).places[0]).toMatchObject({ openState: "open" });
    clock += 5.5 * 60 * 60 * 1000; // 20:00 the same day
    const later = await provider.search(input);
    expect(later.cached).toBe(true);
    expect(later.places[0]).toMatchObject({ openState: "closed", openText: "8 AM–3 PM" });
  });

  it("throws PlacesSearchError on HTTP failure", async () => {
    const provider = createSerperPlacesProvider({
      apiKey: "test-key",
      fetchImpl: (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch,
      cache: new PlacesLruCache<FetchedPlace>(),
    });
    await expect(provider.search({ query: "tacos", location: "Mazatlán" })).rejects.toThrow(PlacesSearchError);
  });
});
