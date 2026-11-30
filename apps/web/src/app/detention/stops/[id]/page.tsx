import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Input,
  Label,
  NativeSelect,
  PageHeader,
} from "@loadlane/ui";
import { STOP_EVENT_TYPES } from "@loadlane/shared";
import {
  assignVehicleAction,
  createClaimAction,
  recordEventAction,
} from "../../../detention-actions";
import { AppShell } from "../../../../components/app-shell";
import { ForbiddenNotice, Notice } from "../../../../components/notices";
import {
  callDetention,
  detentionEnabled,
  stopDetailSchema,
  vehicleListSchema,
} from "../../../../lib/detention-api";
import {
  ANCHOR_LABELS,
  LATE_RULE_LABELS,
  ROUNDING_LABELS,
  EVIDENCE_BADGES,
  RULE_SOURCE_LABELS,
  SOURCE_LABELS,
  eventLabel,
  formatInZone,
  formatMinutes,
  formatUsd,
} from "../../../../lib/detention-format";
import { problemText } from "../../../../lib/detention-problems";
import { requireOrganizationPage } from "../../../../lib/viewer";

export const metadata: Metadata = { title: "Stop" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

export default async function StopPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ problem?: string }>;
}) {
  const { id } = await params;
  const { problem } = await searchParams;
  if (!UUID.test(id)) notFound();
  const { viewer, allowed } = await requireOrganizationPage("detention:read");
  if (!allowed) {
    return (
      <AppShell viewer={viewer}>
        <ForbiddenNotice />
      </AppShell>
    );
  }
  if (!detentionEnabled(viewer)) notFound();
  const result = await callDetention(viewer, `/v1/detention/stops/${id}`, stopDetailSchema);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <AppShell viewer={viewer}>
        <Notice>This stop could not be loaded right now. Please try again in a moment.</Notice>
      </AppShell>
    );
  }
  const stop = result.data;
  const vehicleList = await callDetention(viewer, "/v1/detention/vehicles", vehicleListSchema);
  const vehicles = vehicleList.ok ? vehicleList.data.items.filter((item) => !item.archived) : [];
  const zone = stop.facility.timezone;
  const r = stop.result;
  const canManage = viewer.active.permissions.includes("detention:manage");
  const canClaim =
    canManage && stop.claim === null && r.status === "completed" && r.billableMinutes > 0;
  const message = problemText(problem);

  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title={`${stop.reference} at ${stop.facility.name}`}
        description={`${stop.stopType === "pickup" ? "Pickup" : "Delivery"} for ${stop.customer.name} · ${stop.facility.city}, ${stop.facility.state}`}
        actions={
          <Button asChild variant="outline">
            <a href="/detention/board">Back to the list</a>
          </Button>
        }
      />
      <div className="space-y-5">
        {message ? <Notice>{message}</Notice> : null}

        <Card className="p-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <Fact label="Appointment">{formatInZone(stop.appointmentStart, zone)}</Fact>
            <Fact label="Arrived">{r.arrivedAt ? formatInZone(r.arrivedAt, zone) : "Not yet"}</Fact>
            <Fact label="Clock started">
              {r.clockStartAt ? formatInZone(r.clockStartAt, zone) : "n/a"}
              {r.earlyArrival ? (
                <span className="block text-xs text-muted-foreground">
                  Early: waits for the appointment
                </span>
              ) : null}
              {r.lateArrival ? (
                <span className="block text-xs text-muted-foreground">
                  After the appointment window
                </span>
              ) : null}
            </Fact>
            <Fact label="Free time ends">
              {r.freeTimeEndsAt ? formatInZone(r.freeTimeEndsAt, zone) : "n/a"}
            </Fact>
            <Fact label="Departed">
              {r.departedAt ? formatInZone(r.departedAt, zone) : "Still there"}
            </Fact>
            <Fact label="Time counted">{r.arrivedAt ? formatMinutes(r.waitedMinutes) : "n/a"}</Fact>
            <Fact label="Billable detention">{formatMinutes(r.billableMinutes)}</Fact>
            <Fact label="Amount">
              <span className="font-mono text-base font-semibold">{formatUsd(r.amountCents)}</span>
              {r.status === "in_progress" ? (
                <span className="block text-xs text-muted-foreground">so far</span>
              ) : null}
              {r.status === "forfeited" ? <Badge variant="warning">Forfeited</Badge> : null}
            </Fact>
          </dl>
          {r.issues.length > 0 ? (
            <div className="mt-4">
              <Notice>
                The recorded times do not fit together (a departure before the arrival). Correct
                them below.
              </Notice>
            </div>
          ) : null}
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="p-5">
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
            </CardHeader>
            {stop.events.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
            ) : (
              <ol className="space-y-3 text-sm">
                {stop.events.map((event, index) => (
                  <li key={`${event.type}-${event.recordedAt}-${index}`}>
                    <span className="font-medium">{eventLabel(event.type)}</span>{" "}
                    {formatInZone(event.occurredAt, zone)}
                    <span className="block text-xs text-muted-foreground">
                      {SOURCE_LABELS[event.source] ?? event.source}
                      {event.latitude !== null && event.longitude !== null
                        ? ` · ${event.latitude.toFixed(5)}, ${event.longitude.toFixed(5)}${event.accuracyM !== null ? ` (±${Math.round(event.accuracyM)} m)` : ""}`
                        : " · no position"}
                      {event.note ? ` · ${event.note}` : ""}
                    </span>
                    {stop.evidence[index] ? (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer">
                          <Badge variant={EVIDENCE_BADGES[stop.evidence[index].level]}>
                            Evidence: {stop.evidence[index].label}
                          </Badge>
                        </summary>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                          {stop.evidence[index].reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            <p
              className={`mt-3 text-xs ${stop.chain.status === "broken" ? "font-semibold text-danger" : "text-muted-foreground"}`}
            >
              {stop.chain.status === "intact"
                ? `Record seal intact: ${stop.chain.sealed} event(s), none changed after storing.`
                : stop.chain.status === "broken"
                  ? `Record seal BROKEN: ${stop.chain.problem ?? "stored events no longer match their seals"}. Do not rely on these times.`
                  : "These events are not sealed (stored before sealing existed)."}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              The first arrival and departure count, unless a dispatcher entered a correction: the
              newest correction counts.
            </p>
          </Card>

          <Card className="p-5">
            <CardHeader>
              <CardTitle>Truck unit (telematics)</CardTitle>
            </CardHeader>
            <p className="text-sm">
              {stop.vehicle ? (
                <>
                  Truck: <span className="font-medium">{stop.vehicle.name}</span>. Positions from
                  its own unit, sent by your telematics system, back up the times above.
                </>
              ) : (
                "No truck named for this transport. Name one to let its own unit back up the times."
              )}
            </p>
            {canManage && vehicles.length > 0 && !stop.claim ? (
              <form
                action={assignVehicleAction.bind(null, stop.transportId, stop.stopId)}
                className="mt-3 flex flex-wrap items-end gap-3"
              >
                <NativeSelect
                  name="vehicleId"
                  required
                  defaultValue={stop.vehicle?.id ?? ""}
                  aria-label="Truck"
                >
                  <option value="" disabled>
                    Choose a truck…
                  </option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </NativeSelect>
                <Button type="submit" variant="outline">
                  Save
                </Button>
              </form>
            ) : canManage && vehicles.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Register trucks under Detention settings first.
              </p>
            ) : null}
          </Card>

          <Card className="p-5">
            <CardHeader>
              <CardTitle>Terms used</CardTitle>
            </CardHeader>
            <dl className="grid grid-cols-2 gap-3">
              <Fact label="Source">{RULE_SOURCE_LABELS[stop.rulesSource] ?? stop.rulesSource}</Fact>
              <Fact label="Free time">{formatMinutes(stop.rules.freeTimeMinutes)}</Fact>
              <Fact label="Rate">{formatUsd(stop.rules.hourlyRateCents)} per hour</Fact>
              <Fact label="Billing steps">
                {stop.rules.billingIncrementMinutes} min · {ROUNDING_LABELS[stop.rules.rounding]}
              </Fact>
              <Fact label="Late arrival">{LATE_RULE_LABELS[stop.rules.lateArrivalRule]}</Fact>
              <Fact label="Appointment counted from">
                {ANCHOR_LABELS[stop.rules.appointmentAnchor]}
              </Fact>
              <Fact label="Billing address">{stop.billingEmail ?? "None set"}</Fact>
            </dl>
            <p className="mt-3 text-sm">
              <a href="/detention/settings" className="underline">
                Change terms
              </a>
            </p>
          </Card>
        </div>

        <Card className="space-y-3 p-5">
          <CardHeader>
            <CardTitle>Claim</CardTitle>
          </CardHeader>
          {stop.claim ? (
            <p className="text-sm">
              This stop has a claim ({formatUsd(stop.claim.amountCents)}, status {stop.claim.status}
              ).{" "}
              <a href={`/detention/claims/${stop.claim.id}`} className="underline">
                Open the claim
              </a>
            </p>
          ) : canClaim ? (
            <form action={createClaimAction.bind(null, stop.stopId)} className="space-y-2">
              <p className="text-sm text-muted-foreground">
                Freezes this calculation into a claim: the times, the terms and the amount no longer
                change.
              </p>
              <Button type="submit">Create claim for {formatUsd(r.amountCents)}</Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              A claim can be made once the truck has arrived and left and there is detention to
              bill.
            </p>
          )}
        </Card>

        {canManage && !stop.claim ? (
          <Card className="space-y-3 p-5">
            <CardHeader>
              <CardTitle>Record or correct a time</CardTitle>
            </CardHeader>
            <form
              action={recordEventAction.bind(null, stop.stopId)}
              className="grid gap-4 sm:grid-cols-4"
            >
              <input type="hidden" name="timeZone" value={zone} />
              <div>
                <Label htmlFor="type">Event</Label>
                <NativeSelect id="type" name="type" defaultValue="arrived">
                  {STOP_EVENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {eventLabel(type)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <Label htmlFor="occurredAt">Time ({zone})</Label>
                <Input id="occurredAt" name="occurredAt" type="datetime-local" required />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="note">Note (optional)</Label>
                <Input
                  id="note"
                  name="note"
                  maxLength={500}
                  placeholder="For example: gate log shows 9:42 AM"
                />
              </div>
              <div className="sm:col-span-4">
                <Button type="submit" variant="outline">
                  Save time
                </Button>
              </div>
            </form>
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
