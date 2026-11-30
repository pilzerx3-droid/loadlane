"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import { Card } from "@loadlane/ui";
import type { BoardItem } from "../lib/detention-api";

const COLORS = { waiting: "#d97706", expected: "#2563eb", departed: "#6b7280" } as const;

/** A circle of `radiusM` meters around a point, as a GeoJSON polygon with 48 corners. */
export function circlePolygon(latitude: number, longitude: number, radiusM: number) {
  const corners: [number, number][] = [];
  const metersPerDegreeLat = 111_320;
  const metersPerDegreeLng = 111_320 * Math.cos((latitude * Math.PI) / 180);
  for (let step = 0; step <= 48; step += 1) {
    const angle = (step / 48) * 2 * Math.PI;
    corners.push([
      longitude + (radiusM * Math.cos(angle)) / metersPerDegreeLng,
      latitude + (radiusM * Math.sin(angle)) / metersPerDegreeLat,
    ]);
  }
  return corners;
}

/**
 * The facilities of the live list on a map, with their geofence circles. A facility without
 * coordinates is not shown. Nothing is estimated: the circle is the one a person set.
 */
export function FacilityMap({ items, styleUrl }: { items: BoardItem[]; styleUrl: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const places = items.filter(
    (item) => item.facility.latitude !== null && item.facility.longitude !== null,
  );

  useEffect(() => {
    const target = container.current;
    if (!target || places.length === 0) return;
    let cancelled = false;
    let removeMap: (() => void) | undefined;
    void import("maplibre-gl")
      .then((maplibre) => {
        if (cancelled) return;
        maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
        const first = places[0];
        const map = new maplibre.Map({
          container: target,
          style: styleUrl,
          center: [first?.facility.longitude ?? -98, first?.facility.latitude ?? 39],
          zoom: 4,
          attributionControl: { compact: true },
        });
        map.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
        map.on("error", (event) => {
          if ((event as { error?: { status?: number } }).error?.status !== undefined)
            setFailed(true);
        });
        const bounds = new maplibre.LngLatBounds();
        const circles = {
          type: "FeatureCollection" as const,
          features: [] as {
            type: "Feature";
            properties: { phase: string };
            geometry: { type: "Polygon"; coordinates: [number, number][][] };
          }[],
        };
        for (const item of places) {
          const latitude = item.facility.latitude as number;
          const longitude = item.facility.longitude as number;
          const element = document.createElement("div");
          element.style.cssText = `width:16px;height:16px;border-radius:50%;background:${COLORS[item.phase]};border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35)`;
          element.setAttribute("role", "img");
          element.setAttribute("aria-label", `${item.facility.name}, ${item.reference}`);
          const body = document.createElement("div");
          const title = document.createElement("strong");
          title.textContent = `${item.reference} at ${item.facility.name}`;
          const link = document.createElement("a");
          link.href = `/detention/stops/${encodeURIComponent(item.stopId)}`;
          link.textContent = "Open stop";
          link.style.display = "block";
          link.style.textDecoration = "underline";
          body.append(title, link);
          new maplibre.Marker({ element })
            .setLngLat([longitude, latitude])
            .setPopup(new maplibre.Popup({ offset: 12 }).setDOMContent(body))
            .addTo(map);
          bounds.extend([longitude, latitude]);
          if (item.facility.geofenceRadiusM !== null) {
            circles.features.push({
              type: "Feature",
              properties: { phase: item.phase },
              geometry: {
                type: "Polygon",
                coordinates: [circlePolygon(latitude, longitude, item.facility.geofenceRadiusM)],
              },
            });
          }
        }
        map.fitBounds(bounds, { padding: 60, maxZoom: 13, duration: 0 });
        if (circles.features.length > 0) {
          map.on("load", () => {
            map.addSource("fences", { type: "geojson", data: circles });
            map.addLayer({
              id: "fences",
              type: "fill",
              source: "fences",
              paint: { "fill-color": "#2563eb", "fill-opacity": 0.12 },
            });
            map.addLayer({
              id: "fences-line",
              type: "line",
              source: "fences",
              paint: { "line-color": "#2563eb", "line-width": 1.5 },
            });
          });
        }
        removeMap = () => map.remove();
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      removeMap?.();
    };
    // The data is a server snapshot: a new snapshot remounts the component through its key.
  }, []);

  if (places.length === 0) {
    return (
      <Card className="p-5 text-sm text-muted-foreground">
        No facility of the stops above has coordinates yet. Open{" "}
        <a href="/locations" className="underline">
          Locations
        </a>
        , look up the address, then set a geofence radius under Detention settings.
      </Card>
    );
  }
  return (
    <div className="space-y-2">
      <div
        ref={container}
        role="application"
        aria-label="Map of facilities with waiting or expected trucks"
        className="h-[360px] w-full overflow-hidden rounded-card border border-border"
      />
      {failed ? (
        <p className="text-sm text-danger">
          The map background could not be loaded. The list above still shows every stop.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Amber: waiting. Blue: expected. Grey: left. The shaded circle is the geofence. Map data ©
        OpenStreetMap contributors.
      </p>
    </div>
  );
}
