import { TRANSPORT_STATUS_LABELS, formatWindow, isTransportStatus } from "@loadlane/shared";
import type { DriverJobView as Job } from "../lib/driver-api";

/** The job as the driver sees it: where to go and when. No customer, no prices. */
export function DriverJobView({ job }: { job: Job }) {
  const statusLabel = isTransportStatus(job.status)
    ? TRANSPORT_STATUS_LABELS[job.status]
    : job.status;
  const first = job.stops[0];
  const last = job.stops[job.stops.length - 1];
  return (
    <section aria-label="Your job" className="space-y-4">
      <div className="rounded-[1.75rem] border border-border bg-card p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Current order
            </p>
            <h1 className="font-mono text-2xl font-semibold">{job.reference}</h1>
          </div>
          <span className="rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-foreground">
            {statusLabel}
          </span>
        </div>
        {first && last ? (
          <div className="mt-4 flex items-center gap-2 text-sm" aria-hidden="true">
            <span className="size-3 rounded-full bg-accent" />
            <span className="h-0.5 flex-1 rounded-full bg-border" />
            {job.stops.slice(1, -1).map((stop) => (
              <span key={stop.sequence} className="contents">
                <span className="size-2.5 rounded-full bg-muted-foreground/60" />
                <span className="h-0.5 flex-1 rounded-full bg-border" />
              </span>
            ))}
            <span className="size-3 rounded-full border-2 border-accent" />
          </div>
        ) : null}
        {first && last ? (
          <div className="mt-2 flex justify-between gap-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">From</p>
              <p className="font-semibold">
                {first.location.city}, {first.location.state}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">To</p>
              <p className="font-semibold">
                {last.location.city}, {last.location.state}
              </p>
            </div>
          </div>
        ) : null}
      </div>
      <ol className="space-y-3">
        {job.stops.map((stop) => (
          <li
            key={stop.sequence}
            className="rounded-[1.5rem] border border-border bg-card p-4 text-sm shadow-sm"
          >
            <p className="font-semibold">
              {stop.sequence}. {stop.type === "pickup" ? "Pickup" : "Delivery"} ·{" "}
              {stop.location.name}
            </p>
            <p>
              {stop.location.addressLine1}
              {stop.location.addressLine2 ? `, ${stop.location.addressLine2}` : ""},{" "}
              {stop.location.city}, {stop.location.state} {stop.location.postalCode}
            </p>
            <p className="text-muted-foreground">
              {formatWindow(stop.windowStart, stop.windowEnd, stop.location.timezone)} (local time)
            </p>
            {stop.reference ? <p>Reference: {stop.reference}</p> : null}
            {stop.notes ? <p className="text-muted-foreground">{stop.notes}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
