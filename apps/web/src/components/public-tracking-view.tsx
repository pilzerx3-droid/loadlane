import {
  TRANSPORT_STATUS_LABELS,
  formatInZone,
  formatWindow,
  isTransportStatus,
} from "@loadlane/shared";
import { Download } from "lucide-react";
import { documentTypeLabel, formatBytes } from "../lib/documents";
import type { PublicTracking } from "../lib/tracking-links";

function label(status: string): string {
  return isTransportStatus(status) ? TRANSPORT_STATUS_LABELS[status] : status;
}

/** What a customer sees: status, planned windows and history. No prices, no carrier, no position. */
export function PublicTrackingView({
  tracking,
  token,
}: {
  tracking: PublicTracking;
  token: string;
}) {
  const zone = tracking.stops[0]?.timezone ?? "UTC";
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
        This page shows planned times and reported statuses. Live vehicle positions are not shown.
      </p>
    </div>
  );
}
