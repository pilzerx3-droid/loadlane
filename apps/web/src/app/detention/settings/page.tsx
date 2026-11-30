import type { Metadata } from "next";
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
import { BILLING_INCREMENTS } from "@loadlane/shared";
import {
  addDriverAction,
  addVehicleAction,
  archiveDriverAction,
  pollTelematicsAction,
  saveTelematicsAction,
  deleteTermsAction,
  saveAutomationAction,
  saveFacilityAction,
  saveTermsAction,
} from "../../detention-actions";
import { AppShell } from "../../../components/app-shell";
import { ForbiddenNotice, Notice } from "../../../components/notices";
import {
  automationSchema,
  callDetention,
  customerOptionsSchema,
  detentionEnabled,
  driverListSchema,
  facilityListSchema,
  telematicsStatusSchema,
  termsListSchema,
  vehicleListSchema,
} from "../../../lib/detention-api";
import {
  ANCHOR_LABELS,
  LATE_RULE_LABELS,
  ROUNDING_LABELS,
  formatMinutes,
  formatUsd,
} from "../../../lib/detention-format";
import { problemText } from "../../../lib/detention-problems";
import { requireOrganizationPage } from "../../../lib/viewer";

export const metadata: Metadata = { title: "Detention settings" };
export const dynamic = "force-dynamic";

function options(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ problem?: string }>;
}) {
  const { problem } = await searchParams;
  const { viewer, allowed } = await requireOrganizationPage("detention:read");
  const canManage = viewer.active.permissions.includes("detention:manage");
  let content;
  if (!allowed) content = <ForbiddenNotice />;
  else if (!detentionEnabled(viewer))
    content = <Notice>Loadlane Detention is not switched on for this organization.</Notice>;
  else {
    const automation = await callDetention(viewer, "/v1/automation", automationSchema);
    const vehicles = await callDetention(viewer, "/v1/detention/vehicles", vehicleListSchema);
    const telematics = await callDetention(
      viewer,
      "/v1/detention/telematics",
      telematicsStatusSchema,
    );
    const [terms, drivers, facilities, customers] = await Promise.all([
      callDetention(viewer, "/v1/detention/terms", termsListSchema),
      callDetention(viewer, "/v1/detention/drivers", driverListSchema),
      callDetention(viewer, "/v1/detention/facilities", facilityListSchema),
      callDetention(viewer, "/v1/customers?limit=100", customerOptionsSchema),
    ]);
    if (!terms.ok || !drivers.ok || !facilities.ok || !customers.ok) {
      content = (
        <Notice>The settings could not be loaded right now. Please try again in a moment.</Notice>
      );
    } else {
      content = (
        <div className="space-y-6">
          <Card className="space-y-3 p-5">
            <CardHeader>
              <CardTitle>Automation</CardTitle>
            </CardHeader>
            <form action={saveAutomationAction} className="space-y-3">
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  name="autoDetentionClaims"
                  defaultChecked={automation.ok && automation.data.autoDetentionClaims}
                  disabled={!canManage}
                  className="mt-1"
                />
                <span>
                  <span className="font-semibold">Make a draft claim automatically</span>
                  <br />
                  <span className="text-muted-foreground">
                    When a truck has left a stop with billable waiting time, Loadlane creates the
                    claim as a draft, ready to review. It never sends a claim and never changes a
                    status by itself. Each automatic claim says so in its history.
                  </span>
                </span>
              </label>
              {canManage ? (
                <Button type="submit" variant="outline">
                  Save
                </Button>
              ) : null}
            </form>
          </Card>
          <Card className="space-y-4 p-5">
            <CardHeader>
              <CardTitle>Terms per customer</CardTitle>
            </CardHeader>
            <p className="text-sm text-muted-foreground">
              Without terms for a customer, 2 hours free and 75.00 USD per hour apply, in 15-minute
              steps rounded up. A row for one facility overrides the customer&apos;s row for that
              facility.
            </p>
            {terms.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No terms saved yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {terms.data.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2"
                  >
                    <span>
                      <span className="font-medium">{item.customerName}</span>
                      {item.locationName ? ` · ${item.locationName}` : " · all facilities"}
                      <span className="block text-xs text-muted-foreground">
                        {formatMinutes(item.freeTimeMinutes)} free ·{" "}
                        {formatUsd(item.hourlyRateCents)}/h · {item.billingIncrementMinutes} min
                        steps · {ROUNDING_LABELS[item.rounding]?.toLowerCase()} ·{" "}
                        {LATE_RULE_LABELS[item.lateArrivalRule]?.toLowerCase()} ·{" "}
                        {item.billingEmail ?? "no billing address"}
                      </span>
                    </span>
                    {canManage ? (
                      <form action={deleteTermsAction.bind(null, item.id)}>
                        <Button type="submit" variant="ghost" size="sm">
                          Remove
                        </Button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canManage ? (
              <form
                action={saveTermsAction}
                className="grid gap-4 border-t border-border pt-4 sm:grid-cols-3"
              >
                <div>
                  <Label htmlFor="customerId">Customer</Label>
                  <NativeSelect id="customerId" name="customerId" required defaultValue="">
                    <option value="" disabled>
                      Choose a customer
                    </option>
                    {customers.data.items.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="locationId">Facility</Label>
                  <NativeSelect id="locationId" name="locationId" defaultValue="">
                    <option value="">All facilities of this customer</option>
                    {facilities.data.items.map((facility) => (
                      <option key={facility.id} value={facility.id}>
                        {facility.name} ({facility.city}, {facility.state})
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="billingEmail">Billing e-mail</Label>
                  <Input
                    id="billingEmail"
                    name="billingEmail"
                    type="email"
                    placeholder="ap@customer.com"
                  />
                </div>
                <div>
                  <Label htmlFor="freeTimeHours">Free time (hours)</Label>
                  <Input
                    id="freeTimeHours"
                    name="freeTimeHours"
                    inputMode="decimal"
                    defaultValue="2"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="hourlyRate">Rate (USD per hour)</Label>
                  <Input
                    id="hourlyRate"
                    name="hourlyRate"
                    inputMode="decimal"
                    defaultValue="75"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="billingIncrementMinutes">Billing steps</Label>
                  <NativeSelect
                    id="billingIncrementMinutes"
                    name="billingIncrementMinutes"
                    defaultValue="15"
                  >
                    {BILLING_INCREMENTS.map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {minutes} minutes
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="rounding">Rounding</Label>
                  <NativeSelect id="rounding" name="rounding" defaultValue="up">
                    {options(ROUNDING_LABELS)}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="lateArrivalRule">If the truck arrives late</Label>
                  <NativeSelect
                    id="lateArrivalRule"
                    name="lateArrivalRule"
                    defaultValue="clock_from_arrival"
                  >
                    {options(LATE_RULE_LABELS)}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="appointmentAnchor">Appointment window counts from</Label>
                  <NativeSelect
                    id="appointmentAnchor"
                    name="appointmentAnchor"
                    defaultValue="window_start"
                  >
                    {options(ANCHOR_LABELS)}
                  </NativeSelect>
                </div>
                <div className="sm:col-span-3">
                  <Button type="submit">Save terms</Button>
                </div>
              </form>
            ) : null}
          </Card>

          <Card className="space-y-3 p-5">
            <CardHeader>
              <CardTitle>Facilities: geofence and free time</CardTitle>
            </CardHeader>
            <p className="text-sm text-muted-foreground">
              The geofence is a circle around the facility&apos;s coordinates. It needs coordinates
              first: open the location and look up the address. Without a circle the driver uses the
              buttons only.
            </p>
            {facilities.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No facilities yet.{" "}
                <a href="/locations/new" className="underline">
                  Add a location
                </a>
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {facilities.data.items.map((facility) => (
                  <li key={facility.id} className="py-3">
                    <form
                      action={saveFacilityAction.bind(null, facility.id)}
                      className="flex flex-wrap items-end gap-3"
                    >
                      <div className="min-w-48 flex-1">
                        <p className="text-sm font-medium">{facility.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {facility.city}, {facility.state}{" "}
                          {facility.hasCoordinates ? null : (
                            <Badge variant="warning">No coordinates</Badge>
                          )}
                        </p>
                      </div>
                      <div>
                        <Label htmlFor={`radius-${facility.id}`}>Circle radius (m)</Label>
                        <Input
                          id={`radius-${facility.id}`}
                          name="geofenceRadiusM"
                          inputMode="numeric"
                          className="w-28"
                          defaultValue={facility.geofenceRadiusM ?? ""}
                          placeholder="e.g. 250"
                          disabled={!canManage}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`free-${facility.id}`}>Free time (h)</Label>
                        <Input
                          id={`free-${facility.id}`}
                          name="freeTimeHours"
                          inputMode="decimal"
                          className="w-28"
                          defaultValue={
                            facility.detentionFreeTimeMinutes === null
                              ? ""
                              : facility.detentionFreeTimeMinutes / 60
                          }
                          placeholder="customer's"
                          disabled={!canManage}
                        />
                      </div>
                      {canManage ? (
                        <Button type="submit" variant="outline" size="sm">
                          Save
                        </Button>
                      ) : null}
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3 p-5">
            <CardHeader>
              <CardTitle>Trucks with their own unit (telematics)</CardTitle>
            </CardHeader>
            <p className="text-sm text-muted-foreground">
              Positions from a truck&apos;s own unit back up the times better than a phone. Register
              the truck here, create an API key with the permission &quot;Send truck positions&quot;
              under Integrations, and let your telematics system send positions to{" "}
              <code className="font-mono">/v1/integration/telemetry/positions</code>. Then choose
              the truck on the stop page of each transport. Nothing is shown that was not received.
            </p>
            <div className="rounded-control border border-border p-3 text-sm">
              <p className="font-semibold">Let Loadlane read your Samsara account</p>
              <p className="mt-1 text-muted-foreground">
                Loadlane then collects the positions of your registered trucks itself, so they back
                up the times without passing through your hands. Create an API token in Samsara with
                permission to read vehicle statistics. The token is stored encrypted and not shown
                again. Not yet tested against a live Samsara account.
              </p>
              {telematics.ok && telematics.data.connected ? (
                <p className="mt-2">
                  Connected ({telematics.data.region?.toUpperCase()}
                  {telematics.data.enabled ? "" : ", switched off"}).{" "}
                  {telematics.data.lastPolledAt
                    ? `Last read ${new Date(telematics.data.lastPolledAt).toLocaleString("en-US")}.`
                    : "Not read yet."}
                  {telematics.data.lastError ? (
                    <span className="font-semibold text-danger">
                      {" "}
                      Problem: {telematics.data.lastError}
                    </span>
                  ) : null}
                </p>
              ) : null}
              {canManage ? (
                <form action={saveTelematicsAction} className="mt-3 flex flex-wrap items-end gap-3">
                  <div>
                    <Label htmlFor="tele-region">Region of your account</Label>
                    <NativeSelect
                      id="tele-region"
                      name="region"
                      defaultValue={telematics.ok ? (telematics.data.region ?? "us") : "us"}
                    >
                      <option value="us">US</option>
                      <option value="eu">EU</option>
                      <option value="ca">Canada</option>
                    </NativeSelect>
                  </div>
                  <div>
                    <Label htmlFor="tele-token">
                      API token
                      {telematics.ok && telematics.data.connected ? " (leave empty to keep)" : ""}
                    </Label>
                    <Input
                      id="tele-token"
                      name="token"
                      type="password"
                      autoComplete="off"
                      minLength={10}
                      maxLength={500}
                      required={!(telematics.ok && telematics.data.connected)}
                    />
                  </div>
                  <label className="flex items-center gap-2 pb-2">
                    <input
                      type="checkbox"
                      name="enabled"
                      defaultChecked={
                        telematics.ok
                          ? telematics.data.connected
                            ? telematics.data.enabled
                            : true
                          : true
                      }
                    />
                    Read it
                  </label>
                  <Button type="submit" variant="outline">
                    Save
                  </Button>
                </form>
              ) : null}
              {canManage && telematics.ok && telematics.data.connected ? (
                <form action={pollTelematicsAction} className="mt-2">
                  <Button type="submit" variant="ghost" size="sm">
                    Check now
                  </Button>
                </form>
              ) : null}
            </div>
            {vehicles.ok && vehicles.data.items.length > 0 ? (
              <ul className="divide-y divide-border text-sm">
                {vehicles.data.items.map((vehicle) => (
                  <li key={vehicle.id} className="py-2">
                    <span className="font-medium">{vehicle.name}</span>{" "}
                    <span className="text-muted-foreground">
                      · {vehicle.provider} {vehicle.externalId} ·{" "}
                      {vehicle.positionCount === 0
                        ? "no positions received yet"
                        : `${vehicle.positionCount.toLocaleString("en-US")} positions, newest ${vehicle.lastPositionAt ? new Date(vehicle.lastPositionAt).toLocaleString("en-US") : ""}`}
                    </span>
                    {vehicle.archived ? <Badge className="ml-2">Archived</Badge> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No trucks registered yet.</p>
            )}
            {canManage ? (
              <form
                action={addVehicleAction}
                className="flex flex-wrap items-end gap-3 border-t border-border pt-4"
              >
                <div>
                  <Label htmlFor="vehicle-name">Name</Label>
                  <Input
                    id="vehicle-name"
                    name="name"
                    required
                    maxLength={80}
                    placeholder="Truck 114"
                  />
                </div>
                <div>
                  <Label htmlFor="vehicle-provider">Source system</Label>
                  <Input
                    id="vehicle-provider"
                    name="provider"
                    required
                    pattern="[a-z0-9][a-z0-9_\-]{0,39}"
                    maxLength={40}
                    placeholder="samsara"
                  />
                </div>
                <div>
                  <Label htmlFor="vehicle-external">Vehicle id there</Label>
                  <Input id="vehicle-external" name="externalId" required maxLength={120} />
                </div>
                <Button type="submit" variant="outline">
                  Add truck
                </Button>
              </form>
            ) : null}
          </Card>

          <Card className="space-y-3 p-5">
            <CardHeader>
              <CardTitle>Drivers</CardTitle>
            </CardHeader>
            {drivers.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No drivers yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {drivers.data.items.map((driver) => (
                  <li key={driver.id} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      {driver.name}
                      {driver.phone ? (
                        <span className="text-muted-foreground"> · {driver.phone}</span>
                      ) : null}
                      {driver.archived ? <Badge className="ml-2">Archived</Badge> : null}
                    </span>
                    {canManage ? (
                      <form action={archiveDriverAction.bind(null, driver.id, !driver.archived)}>
                        <Button type="submit" variant="ghost" size="sm">
                          {driver.archived ? "Restore" : "Archive"}
                        </Button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canManage ? (
              <form
                action={addDriverAction}
                className="flex flex-wrap items-end gap-3 border-t border-border pt-4"
              >
                <div>
                  <Label htmlFor="driver-name">Name</Label>
                  <Input id="driver-name" name="name" required maxLength={120} />
                </div>
                <div>
                  <Label htmlFor="driver-phone">Phone (optional)</Label>
                  <Input id="driver-phone" name="phone" type="tel" maxLength={40} />
                </div>
                <Button type="submit" variant="outline">
                  Add driver
                </Button>
              </form>
            ) : null}
          </Card>
        </div>
      );
    }
  }
  const message = problemText(problem);
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Detention settings"
        description="Terms, geofences and drivers"
        actions={
          <Button asChild variant="outline">
            <a href="/detention/board">Back to Detention</a>
          </Button>
        }
      />
      {message ? (
        <div className="mb-4">
          <Notice>{message}</Notice>
        </div>
      ) : null}
      {content}
    </AppShell>
  );
}
