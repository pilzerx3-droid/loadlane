"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";

const COLORS = { fresh: "#16a34a", aging: "#d97706", stale: "#6b7280" } as const;

/**
 * One marker on a map: the last position the driver shared. The colour says how old it is (green
 * recent, amber not recent, grey outdated); the text next to the map always gives the time. Nothing is
 * drawn that was not reported: no route, no estimate.
 */
export function PublicPositionMap({
  latitude,
  longitude,
  freshness,
  label,
  styleUrl,
}: {
  latitude: number;
  longitude: number;
  freshness: keyof typeof COLORS;
  /** What the marker is, for people who cannot see the map. */
  label: string;
  styleUrl: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const target = container.current;
    if (!target) return;
    let cancelled = false;
    let removeMap: (() => void) | undefined;
    void import("maplibre-gl")
      .then((maplibre) => {
        if (cancelled) return;
        // Served from our own origin by scripts/copy-map-worker.mjs.
        maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
        const map = new maplibre.Map({
          container: target,
          style: styleUrl,
          center: [longitude, latitude],
          zoom: 10,
          attributionControl: { compact: true },
        });
        map.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
        map.on("error", (event) => {
          if ((event as { error?: { status?: number } }).error?.status !== undefined) {
            setFailed(true);
          }
        });
        const marker = document.createElement("div");
        marker.style.cssText = [
          "width:20px",
          "height:20px",
          "border-radius:50%",
          `background:${COLORS[freshness]}`,
          "border:3px solid #ffffff",
          "box-shadow:0 0 0 1px rgba(0,0,0,0.4)",
          freshness === "stale" ? "opacity:0.75" : "opacity:1",
        ].join(";");
        marker.setAttribute("role", "img");
        marker.setAttribute("aria-label", label);
        new maplibre.Marker({ element: marker }).setLngLat([longitude, latitude]).addTo(map);
        removeMap = () => map.remove();
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      removeMap?.();
    };
    // The position is a server snapshot of this page load.
  }, []);

  return (
    <div className="space-y-2">
      <div
        ref={container}
        role="application"
        aria-label={label}
        className="h-72 w-full overflow-hidden rounded-card border border-border"
      />
      {failed ? (
        <p className="text-sm text-danger">
          The map background could not be loaded. The position is given in words above.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">Map data © OpenStreetMap contributors.</p>
    </div>
  );
}
