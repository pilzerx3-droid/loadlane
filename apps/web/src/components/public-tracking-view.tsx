import {
  FRESHNESS_LABELS,
  TRANSPORT_STATUS_LABELS,
  describeAge,
  formatInZone,
  formatWindow,
  isTransportStatus,
  positionAgeMs,
  positionFreshness,
} from "@loadlane/shared";
import { Download } from "lucide-react";
import { documentTypeLabel, formatBytes } from "../lib/documents";
import type { PublicTracking } from "../lib/tracking-links";
import { PublicPositionMap } from "./public-position-map";

function label(status: string): string {
  return isTransportStatus(status) ? TRANSPORT_STATUS_LABELS[status] : status;
}

/**
 * What a customer sees: status, planned windows and history, the files released to them and, only when
 * the sender switched it on for this link, the last position the driver shared with its time. No
 * prices, no carrier, no driver name.
 */
export function PublicTrackingView({
  tracking,
  token,
  mapStyleUrl,
  now = new Date(),
}: {
  tracking: PublicTracking;
  token: string;
  /** The map style for the position; without it the position is given in words only. */
  mapStyleUrl?: string | undefined;
  now?: Date;
}) {
  const zone = tracking.stops[0]?.timezone ?? "UTC";
  const position = tracking.position;
  const freshness = position ? positionFreshness(position.recordedAt, now) : undefined;
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">Shipment</p>
        <h1 className="text-2xl font-semibold">{tracking.reference}</h1>
        {tracking.customerReference ? (
          <p className="text-sm text-muted-foreground">
            Your reference: {tracking.customerReference}
          </p>
        ) : null}
        <p className="mt-2 inline-block rounded-control border border-border px-3 py-1 text-sm font-medium">
          {label(tracking.status)}
        </p>
      </div>

      {tracking.positionShared ? (
        <section aria-label="Position" className="space-y-3">
          <h2 className="text-lg font-semibold">Where is your shipment?</h2>
          {position && freshness ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded-control border border-border px-2 py-0.5 text-xs font-semibold">
                  {FRESHNESS_LABELS[freshness]}
                </span>
                <span>
                  Last position reported by the driver&apos;s phone at{" "}
                  {formatInZone(position.recordedAt, zone)} (
                  {describeAge(positionAgeMs(position.recordedAt, now))})
                </span>
              </p>
              {freshness === "stale" ? (
                <p className="text-sm text-muted-foreground">
                  This position is old. The driver may have closed the page or lost the connection,
                  so the truck is probably not where the marker is now.
                </p>
              ) : null}
              {mapStyleUrl ? (
                <PublicPositionMap
                  latitude={position.latitude}
                  longitude={position.longitude}
                  freshness={freshness}
                  label={`Last reported position of the shipment, ${FRESHNESS_LABELS[freshness]}`}
                  styleUrl={mapStyleUrl}
                />
              ) : null}
            </>
          ) : (
            <p className="rounded-control border border-border p-3 text-sm text-muted-foreground">
              No position yet. It appears here while the truck is on the road and the driver is
              sharing it.
            </p>
          )}
        </section>
      ) : null}

      {tracking.documents.length > 0 ? (
        <section
          aria-label="Documents"
          className="space-y-3 rounded-card border-2 border-accent/70 bg-accent/10 p-4"
        >
          <h2 className="text-lg font-semibold">Documents for you</h2>
          <ul className="space-y-2">
            {tracking.documents.map((file) => (
              <li key={file.id}>
                <a
                  href={`/t/${encodeURIComponent(token)}/documents/${file.id}`}
                  className="flex items-center gap-3 rounded-control border border-border bg-card p-3 text-sm hover:border-muted-foreground"
                >
                  <Download aria-hidden="true" className="size-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{file.filename}</span>
                    <span className="text-muted-foreground">
                      {documentTypeLabel(file.type)} · {formatBytes(file.sizeBytes)}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label="Stops" className="space-y-3">
        <h2 className="text-lg font-semibold">Planned stops</h2>
        <ol className="space-y-3">
          {tracking.stops.map((stop) => (
            <li key={stop.sequence} className="rounded-control border border-border p-3 text-sm">
              <p className="font-semibold">
                {stop.type === "pickup" ? "Pickup" : "Delivery"} · {stop.placeName}
              </p>
              <p>
                {stop.city}, {stop.state}
              </p>
              <p className="text-muted-foreground">
                {formatWindow(stop.windowStart, stop.windowEnd, stop.timezone)} (local time)
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="History" className="space-y-3">
        <h2 className="text-lg font-semibold">Status history</h2>
        <ul className="space-y-1.5 text-sm">
          {[...tracking.history].reverse().map((entry) => (
            <li key={`${entry.status}-${entry.occurredAt}`} className="flex justify-between gap-3">
              <span>{label(entry.status)}</span>
              <span className="text-muted-foreground">{formatInZone(entry.occurredAt, zone)}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-muted-foreground">
        {tracking.positionShared
          ? "The position comes from the driver’s phone while the driver is sharing it. It can be delayed or missing, and it is the last position reported, not a live view. Planned times and statuses are reported by the sender and the driver."
          : "This page shows planned times and reported statuses. Live vehicle positions are not shown."}
      </p>
    </div>
  );
}
