import { describe, expect, it, vi } from "vitest";

import { buildFunctionDeclarations } from "@/lib/agent/catalog";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import { isConcurrencySafe } from "@/lib/agent/tool-concurrency";
import { parseUserLocation, PLACES_SEARCHES_PER_TURN, SEARCH_PLACES, toolSearchPlaces, type PlacesDeps } from "@/lib/agent/places-tool";
import type { AgentDeps, AgentSession } from "@/lib/agent/tools";
import { assistantTools } from "@/lib/assistants/agent";
import type { PlaceItem } from "./types";

const SAMPLE_PLACE: PlaceItem = {
  id: "123",
  name: "Café del Puerto",
  lat: 23.2494,
  lng: -106.4111,
  rating: 4.8,
  ratingCount: 320,
  category: "Coffee shop",
  address: "Centro, Mazatlán",
  openState: "open",
  openText: "Open · Closes 9 PM",
  mapsUrl: "https://www.google.com/maps?cid=123",
};

function makeSession(over: Partial<AgentSession> = {}): AgentSession {
  return {
    projectId: "p1",
    userId: "u1",
    uiLocale: "es",
    ...over,
  } as AgentSession;
}

function makeDeps(places: PlacesDeps): AgentDeps {
  return { places } as unknown as AgentDeps;
}

describe("search_places catalog, concurrency, and assistant inheritance", () => {
  it("is omitted when SERPER_API_KEY is missing or OPENLEN_PLACES=0, and present when enabled", () => {
    const withoutKey = buildFunctionDeclarations({}).map((d) => d.name);
    expect(withoutKey).not.toContain(SEARCH_PLACES);

    const switchedOff = buildFunctionDeclarations({ SERPER_API_KEY: "k", OPENLEN_PLACES: "0" }).map((d) => d.name);
    expect(switchedOff).not.toContain(SEARCH_PLACES);

    const enabled = buildFunctionDeclarations({ SERPER_API_KEY: "k" });
    expect(enabled.map((d) => d.name)).toContain(SEARCH_PLACES);

    // Every own Assistant inherits search_places automatically because it is read-only.
    expect(assistantTools(enabled).map((d) => d.name)).toContain(SEARCH_PLACES);
  });

  it("is concurrency-safe", () => {
    expect(isConcurrencySafe(SEARCH_PLACES, { query: "coffee" })).toBe(true);
  });
});

describe("parseUserLocation", () => {
  it("rounds valid coordinates to 3 decimals and rejects invalid input", () => {
    expect(parseUserLocation({ lat: 23.249456, lng: -106.411123 })).toEqual({ lat: 23.249, lng: -106.411 });
    expect(parseUserLocation({ lat: 95, lng: 0 })).toBeNull();
    expect(parseUserLocation({ lat: "23", lng: -106 })).toBeNull();
    expect(parseUserLocation(null)).toBeNull();
  });
});

describe("toolSearchPlaces", () => {
  it("asks to share location without calling provider or charging when near_user=true and no location exists", async () => {
    const search = vi.fn();
    const charge = vi.fn();
    const out = await toolSearchPlaces(makeSession(), makeDeps({ search, charge }), { query: "tacos", near_user: true });
    expect(search).not.toHaveBeenCalled();
    expect(charge).not.toHaveBeenCalled();
    expect(out.placesMap).toEqual({ query: "tacos", places: [], needsLocation: true });
    expect(out.response.ok).toBe(true);
    expect(out.response.needs_location).toBe(true);
  });

  it("uses session.userLocation when near_user=true, returns placesMap card, and charges 1 query only when uncached", async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce({ places: [SAMPLE_PLACE], cached: false })
      .mockResolvedValueOnce({ places: [SAMPLE_PLACE], cached: true });
    const charge = vi.fn(async () => {});
    const session = makeSession({ userLocation: { lat: 23.249, lng: -106.411 } });

    const first = await toolSearchPlaces(session, makeDeps({ search, charge }), { query: "coffee", near_user: true });
    expect(first.response.ok).toBe(true);
    expect(String(first.response[CLAVE_TOOL_RESULT])).toContain("Open now (Open · Closes 9 PM)");
    expect(first.placesMap).toEqual({ query: "coffee", places: [SAMPLE_PLACE] });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: "coffee", coords: { lat: 23.249, lng: -106.411 }, locale: "es" }), undefined);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(charge).toHaveBeenCalledWith("u1", 1);

    // Cache hit charges 0 credits.
    const second = await toolSearchPlaces(session, makeDeps({ search, charge }), { query: "coffee", near_user: true });
    expect(second.response.ok).toBe(true);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it("enforces the per-turn cap (6 searches)", async () => {
    const search = vi.fn(async () => ({ places: [SAMPLE_PLACE], cached: true }));
    const charge = vi.fn(async () => {});
    const session = makeSession();
    const deps = makeDeps({ search, charge });

    for (let i = 0; i < PLACES_SEARCHES_PER_TURN; i++) {
      const r = await toolSearchPlaces(session, deps, { query: `q${i}`, location: "Mazatlán" });
      expect(r.response.ok).toBe(true);
    }
    const over = await toolSearchPlaces(session, deps, { query: "one too many", location: "Mazatlán" });
    expect(over.response.ok).toBe(false);
    expect(String(over.response.error)).toContain("at most 6");
  });
});
