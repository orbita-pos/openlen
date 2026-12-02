import { describe, expect, it, vi } from "vitest";

import { PlacesLruCache } from "./cache";
import { placesEnabled } from "./enabled";
import { createSerperPlacesProvider, PlacesSearchError, sanitizeSerperPlaces } from "./serper";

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
      cache: new PlacesLruCache(10, 60_000),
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

  it("throws PlacesSearchError on HTTP failure", async () => {
    const provider = createSerperPlacesProvider({
      apiKey: "test-key",
      fetchImpl: (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch,
      cache: new PlacesLruCache(),
    });
    await expect(provider.search({ query: "tacos", location: "Mazatlán" })).rejects.toThrow(PlacesSearchError);
  });
});
