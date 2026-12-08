"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";

import type { PlaceItem } from "@/lib/places/types";

// MapLibre finds its worker next to its own file, which a webpack bundle hides: without this the map stays blank.
// The folder is the installed version (places-map-worker.test.ts).
if (typeof window !== "undefined") maplibregl.setWorkerUrl(new URL("/maplibre-gl/6.20.0/maplibre-gl-worker.mjs", window.location.origin).href);

const DARK_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const LIGHT_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

function isDarkMode(): boolean {
  if (typeof document === "undefined") return true;
  return document.documentElement.classList.contains("dark");
}

function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === '"' ? "&quot;" : "&#39;"));
}

export interface PlacesMapCanvasProps {
  readonly places: readonly PlaceItem[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
}

export default function PlacesMapCanvas({ places, selectedId, onSelect }: PlacesMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement }>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || places.length === 0) return;

    const first = places[0]!;
    const map = new maplibregl.Map({
      container: el,
      style: isDarkMode() ? DARK_STYLE : LIGHT_STYLE,
      center: [first.lng, first.lat],
      zoom: 13,
      attributionControl: { compact: true },
    });
    mapRef.current = map;

    const bounds = new maplibregl.LngLatBounds();
    const mapMarkers = new Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement }>();

    for (const place of places) {
      bounds.extend([place.lng, place.lat]);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.placePin = place.id;
      btn.className =
        "group flex flex-col items-center focus:outline-none transition-transform duration-150 hover:scale-105";
      const pillLabel = place.rating !== undefined ? `★ ${place.rating.toFixed(1)}` : "•";
      const shortName = place.name.length > 22 ? `${place.name.slice(0, 21)}…` : place.name;
      btn.innerHTML = `<span class="inline-flex items-center gap-0.5 rounded-full bg-zinc-950/95 px-2 py-0.5 text-[11px] font-semibold text-white shadow-md ring-1 ring-white/20">${escapeHtml(pillLabel)}</span><span class="mt-0.5 max-w-[120px] truncate rounded bg-zinc-950/75 px-1 text-[10px] font-medium text-white shadow">${escapeHtml(shortName)}</span>`;
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current(place.id);
      });
      const marker = new maplibregl.Marker({ element: btn, anchor: "bottom" }).setLngLat([place.lng, place.lat]).addTo(map);
      mapMarkers.set(place.id, { marker, el: btn });
    }
    markersRef.current = mapMarkers;

    if (places.length > 1) {
      map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 0 });
    }

    return () => {
      for (const { marker } of mapMarkers.values()) marker.remove();
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [places]);

  useEffect(() => {
    const map = mapRef.current;
    for (const [id, { el }] of markersRef.current.entries()) {
      const active = id === selectedId;
      el.style.zIndex = active ? "20" : "1";
      const pill = el.firstElementChild as HTMLElement | null;
      if (pill) {
        pill.style.backgroundColor = active ? "var(--accent, #2563eb)" : "rgba(9, 9, 11, 0.95)";
        pill.style.transform = active ? "scale(1.1)" : "";
      }
    }
    if (map && selectedId) {
      const target = places.find((p) => p.id === selectedId);
      if (target) {
        map.easeTo({ center: [target.lng, target.lat], zoom: Math.max(map.getZoom(), 14), duration: 350 });
      }
    }
  }, [places, selectedId]);

  return <div ref={containerRef} className="h-[260px] w-full bg-zinc-900" data-places-map-canvas="" />;
}
