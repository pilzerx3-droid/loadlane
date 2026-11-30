import { Badge, Card, CardHeader, CardTitle } from "@loadlane/ui";
import { STOP_EVENT_LABELS, type StopEventType } from "@loadlane/shared";
import type { BoardItem } from "../lib/detention-api";
import { formatInZone, formatMinutes, formatUsd } from "../lib/detention-format";

const PHASES = {
  expected: { label: "Expected", variant: "neutral" },
  waiting: { label: "Waiting at the facility", variant: "warning" },
  departed: { label: "Left", variant: "positive" },
} as const;

/**
 * Detention on the transport page: for each stop how long the truck waited and what that is worth, with a
 * link to the stop. Shown only for organizations that use Loadlane Detention.
 */
export function TransportDetentionCard({ stops }: { stops: BoardItem[] }) {
  return (
    <Card className="p-5" aria-label="Detention">
      <CardHeader>
        <CardTitle>Detention</CardTitle>
        <a href="/detention/board" className="text-sm underline">
          Open the Detention board
        </a>
      </CardHeader>
      {stops.length === 0 ? (
        <p className="text-sm text-muted-foreground">This transport has no stops yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {stops.map((stop) => {
            const phase = PHASES[stop.phase];
            const zone = stop.facility.timezone;
            return (
              <li
                key={stop.stopId}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    <a href={`/detention/stops/${stop.stopId}`} className="underline">
                      {stop.stopType === "pickup" ? "Pickup" : "Delivery"} · {stop.facility.name}
                    </a>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Appointment {formatInZone(stop.appointmentStart, zone)}
                    {stop.lastEvent
                      ? ` · ${STOP_EVENT_LABELS[stop.lastEvent.type as StopEventType] ?? stop.lastEvent.type} ${formatInZone(stop.lastEvent.occurredAt, zone)}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <Badge variant={phase.variant}>{phase.label}</Badge>
                  {stop.result.waitedMinutes > 0 ? (
                    <span className="tabular-nums">{formatMinutes(stop.result.waitedMinutes)}</span>
                  ) : null}
                  {stop.result.amountCents > 0 ? (
                    <span className="font-mono font-semibold tabular-nums">
                      {formatUsd(stop.result.amountCents)}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
