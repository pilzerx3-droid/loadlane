import {
  Badge,
  Card,
  CardHeader,
  CardTitle,
  ROW_LINK_CLASS,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loadlane/ui";
import type { BoardItem, Kpis } from "../lib/detention-api";
import {
  PHASE_LABELS,
  eventLabel,
  formatInZone,
  formatMinutes,
  formatUsd,
  percentOf,
} from "../lib/detention-format";

/** The headline figures of the period. Everything comes from stored events and claims. */
export function KpiTiles({ kpis }: { kpis: Kpis }) {
  const tiles = [
    {
      label: "Detention time",
      value: `${kpis.detentionHours.toFixed(1)} h`,
      hint: "billable, rounded",
    },
    { label: "Billable", value: formatUsd(kpis.billableCents), hint: "from finished stops" },
    { label: "Billed", value: formatUsd(kpis.billedCents), hint: "claims sent or later" },
    { label: "Paid", value: formatUsd(kpis.paidCents), hint: "claims marked paid" },
    { label: "Collection rate", value: percentOf(kpis.collectionRateBp), hint: "paid of billed" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((tile) => (
        <Card key={tile.label} className="p-4">
          <dt className="text-xs text-muted-foreground">{tile.label}</dt>
          <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums">{tile.value}</dd>
          <p className="mt-0.5 text-xs text-muted-foreground">{tile.hint}</p>
        </Card>
      ))}
    </dl>
  );
}

function freeTimeText(item: BoardItem): string {
  if (item.phase === "waiting" && item.freeTimeRemainingMinutes !== null) {
    return item.freeTimeRemainingMinutes >= 0
      ? `${formatMinutes(item.freeTimeRemainingMinutes)} free left`
      : `Detention +${formatMinutes(-item.freeTimeRemainingMinutes)}`;
  }
  return "";
}

/** Waiting, expected and just-left stops. A truck in detention is marked with words and color. */
export function BoardTable({ items, canOpen = true }: { items: BoardItem[]; canOpen?: boolean }) {
  if (items.length === 0) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        No stop is waiting, expected soon or just finished. A stop appears here when a driver taps
        Arrived, or about a day before its appointment.
      </Card>
    );
  }
  return (
    <Card className="p-2 sm:p-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Load</TableHead>
            <TableHead>Facility</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Waited</TableHead>
            <TableHead>Free time</TableHead>
            <TableHead className="text-right">Detention</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const inDetention =
              item.phase === "waiting" && (item.freeTimeRemainingMinutes ?? 1) < 0;
            return (
              <TableRow key={item.stopId} interactive={canOpen}>
                <TableCell className="font-medium">
                  <a
                    href={`/detention/stops/${item.stopId}`}
                    className={`font-mono ${ROW_LINK_CLASS}`}
                  >
                    {item.reference}
                  </a>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {item.stopType === "pickup" ? "Pickup" : "Delivery"}
                    {item.driverName ? ` · ${item.driverName}` : ""}
                  </span>
                </TableCell>
                <TableCell>
                  {item.facility.name}
                  <span className="block text-xs text-muted-foreground">
                    {item.facility.city}, {item.facility.state}
                  </span>
                </TableCell>
                <TableCell>{item.customer.name}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      inDetention ? "danger" : item.phase === "waiting" ? "warning" : "neutral"
                    }
                  >
                    {inDetention ? "In detention" : PHASE_LABELS[item.phase]}
                  </Badge>
                  <span className="block text-xs text-muted-foreground">
                    {item.phase === "expected"
                      ? `Appt ${formatInZone(item.appointmentStart, item.facility.timezone)}`
                      : item.lastEvent
                        ? `${eventLabel(item.lastEvent.type)} ${formatInZone(item.lastEvent.occurredAt, item.facility.timezone)}`
                        : ""}
                  </span>
                </TableCell>
                <TableCell className="tabular-nums">
                  {item.result.arrivedAt ? formatMinutes(item.result.waitedMinutes) : "n/a"}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {freeTimeText(item)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {item.result.amountCents > 0 ? formatUsd(item.result.amountCents) : "–"}
                  {item.phase === "waiting" && item.result.amountCents > 0 ? (
                    <span className="block text-xs font-sans text-muted-foreground">so far</span>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

/** Where trucks wait longest, and what each customer owes. */
export function KpiBreakdown({ kpis }: { kpis: Kpis }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-4">
        <CardHeader>
          <CardTitle>Longest waits by facility</CardTitle>
        </CardHeader>
        {kpis.topFacilities.length === 0 ? (
          <p className="text-sm text-muted-foreground">No finished stops in this period yet.</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {kpis.topFacilities.map((facility) => (
              <li key={facility.facilityId} className="flex items-baseline justify-between gap-3">
                <span>
                  {facility.name}
                  <span className="text-muted-foreground">
                    {" "}
                    · {facility.city}, {facility.state}
                  </span>
                </span>
                <span className="font-mono tabular-nums">
                  {formatMinutes(facility.averageWaitMinutes)} avg · {facility.stops} stop
                  {facility.stops === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card className="p-4">
        <CardHeader>
          <CardTitle>By customer</CardTitle>
        </CardHeader>
        {kpis.perCustomer.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to show yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {kpis.perCustomer.map((customer) => (
              <li key={customer.customerId} className="flex items-baseline justify-between gap-3">
                <span>{customer.name}</span>
                <span className="font-mono tabular-nums">
                  {formatUsd(customer.billableCents)} · paid {formatUsd(customer.paidCents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
