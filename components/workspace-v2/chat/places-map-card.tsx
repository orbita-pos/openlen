"use client";

// INLINE MAP AND PLACES CARD IN CHAT (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md, §4.5).
// Lazily loads MapLibre GL only when a turn actually renders places, keeping the chat bundle lightweight.
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import { ExternalLink, MapPin, Star } from "lucide-react";

import type { AgentAction } from "../agent-action-card";
import { setSessionUserLocation } from "@/lib/places/session-location";
import type { PlacesMapCardData } from "@/lib/places/types";

const PlacesMapCanvas = dynamic(() => import("./places-map-canvas"), {
  ssr: false,
  loading: () => <div className="h-[260px] w-full animate-pulse bg-[color:var(--nc-soft)]" />,
});

function LocationPromptBanner({
  onShared,
}: {
  readonly onShared?: () => void;
}) {
  const t = useTranslations("panelsChat");
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const share = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setDenied(true);
      return;
    }
    setBusy(true);
    setDenied(false);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSessionUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setBusy(false);
        setDismissed(true);
        onShared?.();
      },
      () => {
        setBusy(false);
        setDenied(true);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }, [onShared]);

  if (dismissed) return null;

  return (
    <div className="nc-need mt-2" data-places-location-banner="">
      <div>
        <div>
          <p className="nc-need-title">{t("placesMap.shareTitle")}</p>
          <p className="nc-need-sub">{t("placesMap.shareHint")}</p>
        </div>
        <div className="nc-need-actions">
          <button
            type="button"
            disabled={busy}
            onClick={share}
            className="nc-btn nc-btn-primary order-last"
          >
            {t("placesMap.shareLocation")}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="nc-btn"
          >
            {t("placesMap.notNow")}
          </button>
        </div>
      </div>
      {denied ? <p className="nc-state mt-3">{t("placesMap.locationDenied")}</p> : null}
    </div>
  );
}

function SinglePlacesMapCard({
  data,
  onRetryWithLocation,
}: {
  readonly data: PlacesMapCardData;
  readonly onRetryWithLocation?: () => void;
}) {
  const t = useTranslations("panelsChat");
  const [selectedId, setSelectedId] = useState<string | null>(data.places[0]?.id ?? null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    const card = cardRefs.current.get(id);
    card?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }, []);

  if (data.needsLocation) {
    return <LocationPromptBanner onShared={onRetryWithLocation} />;
  }
  if (data.places.length === 0) return null;

  return (
    <div className="mt-2" data-places-map-card="">
      <div className="overflow-hidden rounded-[18px]">
        <PlacesMapCanvas places={data.places} selectedId={selectedId} onSelect={handleSelect} />
      </div>
      <div className="mt-2 flex gap-1.5 overflow-x-auto p-0.5 pb-1.5 [scrollbar-width:thin]" data-places-carousel="">
        {data.places.map((p) => {
          const active = p.id === selectedId;
          const showThumb = Boolean(p.thumbnailUrl) && !brokenThumbs[p.id];
          return (
            <div
              key={p.id}
              ref={(node) => {
                if (node) cardRefs.current.set(p.id, node);
                else cardRefs.current.delete(p.id);
              }}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedId(p.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedId(p.id);
                }
              }}
              data-place-card={p.id}
              className={`flex w-[228px] shrink-0 cursor-pointer gap-2.5 rounded-[14px] p-2 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)] ${
                active ? "bg-[color:var(--nc-soft-2)]" : "hover:bg-[color:var(--nc-soft)]"
              }`}
            >
              {showThumb ? (
                <img
                  src={p.thumbnailUrl}
                  alt={p.name}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={() => setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))}
                  className="h-14 w-14 shrink-0 rounded-[11px] bg-[color:var(--nc-soft)] object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[11px] bg-[color:var(--nc-soft)] fg-muted">
                  <MapPin className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium fg">{p.name}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] fg-muted">
                  {p.rating !== undefined ? (
                    <span className="inline-flex items-center gap-0.5 font-medium fg">
                      <Star className="h-3 w-3 fill-current nc-warn" />
                      {p.rating.toFixed(1)}
                      {p.ratingCount ? <span className="fg-faint">({p.ratingCount})</span> : null}
                    </span>
                  ) : null}
                  {p.category ? <span className="truncate">{p.category}</span> : null}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  {p.openState === "open" ? (
                    <span className="text-[12.5px] nc-ok">{t("placesMap.open")}</span>
                  ) : p.openState === "closed" ? (
                    <span className="text-[12.5px] nc-bad">{t("placesMap.closed")}</span>
                  ) : p.address ? (
                    <span className="truncate text-[12.5px] fg-faint">{p.address}</span>
                  ) : (
                    <span />
                  )}
                  <a
                    href={p.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="nc-link inline-flex shrink-0 items-center gap-0.5 text-[12.5px] fg-muted"
                  >
                    {t("placesMap.openInMaps")}
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PlacesMapCards({
  actions,
  onRetryWithLocation,
}: {
  readonly actions: readonly AgentAction[] | undefined;
  readonly onRetryWithLocation?: () => void;
}) {
  const maps = (actions ?? []).map((a) => a.placesMap).filter((m): m is PlacesMapCardData => Boolean(m));
  if (maps.length === 0) return null;
  return (
    <>
      {maps.map((data, idx) => (
        <SinglePlacesMapCard key={`${data.query}-${idx}`} data={data} onRetryWithLocation={onRetryWithLocation} />
      ))}
    </>
  );
}
