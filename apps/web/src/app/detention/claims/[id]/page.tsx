import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, Button, Card, CardHeader, CardTitle, Input, Label, PageHeader } from "@loadlane/ui";
import { CLAIM_STATUS_LABELS } from "@loadlane/shared";
import { claimStatusAction, sendClaimAction } from "../../../detention-actions";
import { AppShell } from "../../../../components/app-shell";
import { ForbiddenNotice, Notice } from "../../../../components/notices";
import { callDetention, claimDetailSchema, detentionEnabled } from "../../../../lib/detention-api";
import {
  ANCHOR_LABELS,
  CLAIM_BADGES,
  LATE_RULE_LABELS,
  ROUNDING_LABELS,
  RULE_SOURCE_LABELS,
  SOURCE_LABELS,
  eventLabel,
  formatInZone,
  formatMinutes,
  formatUsd,
} from "../../../../lib/detention-format";
import { problemText } from "../../../../lib/detention-problems";
import { requireOrganizationPage } from "../../../../lib/viewer";

export const metadata: Metadata = { title: "Detention claim" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HISTORY_LABELS: Record<string, string> = {
  created: "Claim created",
  status_changed: "Status changed",
  pdf_generated: "PDF made",
  email_sent: "E-mailed",
  email_failed: "E-mail could not be sent",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

export default async function ClaimPage({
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
  const result = await callDetention(viewer, `/v1/detention/claims/${id}`, claimDetailSchema);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <AppShell viewer={viewer}>
        <Notice>This claim could not be loaded right now. Please try again in a moment.</Notice>
      </AppShell>
    );
  }
  const claim = result.data;
  const snap = claim.snapshot;
  const zone = snap.facility.timezone;
  const canManage = viewer.active.permissions.includes("detention:manage");
  const closed = claim.status === "paid" || claim.status === "written_off";
  const message = problemText(problem);

  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title={`Claim for ${claim.reference}`}
        description={`${claim.customerName} · ${claim.facilityName}`}
        actions={
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <a href={`/detention/stops/${claim.stopId}`}>Stop</a>
            </Button>
            <Button asChild>
              <a href={`/detention/claims/${claim.id}/pdf`} target="_blank" rel="noreferrer">
                Open PDF
              </a>
            </Button>
          </div>
        }
      />
      <div className="space-y-5">
        {message ? <Notice>{message}</Notice> : null}
        <Card className="p-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Fact label="Status">
              <Badge variant={CLAIM_BADGES[claim.status] ?? "neutral"}>
                {CLAIM_STATUS_LABELS[claim.status as keyof typeof CLAIM_STATUS_LABELS] ??
                  claim.status}
              </Badge>
            </Fact>
            <Fact label="Amount">
              <span className="font-mono text-lg font-semibold">
                {formatUsd(claim.amountCents)}
              </span>
            </Fact>
            <Fact label="Billable time">{formatMinutes(claim.billableMinutes)}</Fact>
            <Fact label="Rate">{formatUsd(claim.hourlyRateCents)} per hour</Fact>
            <Fact label="Arrived">
              {snap.result.arrivedAt ? formatInZone(snap.result.arrivedAt, zone) : "n/a"}
            </Fact>
            <Fact label="Clock started">
              {snap.result.clockStartAt ? formatInZone(snap.result.clockStartAt, zone) : "n/a"}
            </Fact>
            <Fact label="Departed">
              {snap.result.departedAt ? formatInZone(snap.result.departedAt, zone) : "n/a"}
            </Fact>
            <Fact label="Free time">{formatMinutes(snap.rules.freeTimeMinutes)}</Fact>
          </dl>
          <p className="mt-4 text-xs text-muted-foreground">
            Frozen on {formatInZone(claim.createdAt, zone)}:{" "}
            {RULE_SOURCE_LABELS[snap.rulesSource] ?? snap.rulesSource},{" "}
            {snap.rules.billingIncrementMinutes}-minute steps,{" "}
            {ROUNDING_LABELS[snap.rules.rounding]?.toLowerCase()},{" "}
            {LATE_RULE_LABELS[snap.rules.lateArrivalRule]?.toLowerCase()}, appointment counted from
            the {ANCHOR_LABELS[snap.rules.appointmentAnchor]?.toLowerCase()}. Later changes to the
            terms do not change this claim.
          </p>
        </Card>

        {canManage && !closed ? (
          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="space-y-3 p-5">
              <CardHeader>
                <CardTitle>
                  {claim.status === "draft" ? "Send to the customer" : "Send again"}
                </CardTitle>
              </CardHeader>
              <form action={sendClaimAction.bind(null, claim.id)} className="space-y-3">
                <div>
                  <Label htmlFor="recipient">To</Label>
                  <Input
                    id="recipient"
                    name="recipient"
                    type="email"
                    placeholder={snap.billingEmail ?? "billing@customer.com"}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {snap.billingEmail
                      ? "Leave empty to use the billing address of the customer."
                      : "The customer has no billing address on file: enter one."}
                  </p>
                </div>
                <Button type="submit">E-mail the claim with its PDF</Button>
              </form>
            </Card>
            <Card className="space-y-3 p-5">
              <CardHeader>
                <CardTitle>Change the status</CardTitle>
              </CardHeader>
              {claim.allowedStatuses.length === 0 ? (
                <p className="text-sm text-muted-foreground">No further change is possible.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {claim.allowedStatuses.map((next) => (
                    <form key={next} action={claimStatusAction.bind(null, claim.id)}>
                      <input type="hidden" name="status" value={next} />
                      <Button type="submit" variant="outline" size="sm">
                        Mark as{" "}
                        {CLAIM_STATUS_LABELS[
                          next as keyof typeof CLAIM_STATUS_LABELS
                        ]?.toLowerCase() ?? next}
                      </Button>
                    </form>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                A draft becomes “sent” when you e-mail it.
              </p>
            </Card>
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="p-5">
            <CardHeader>
              <CardTitle>Recorded times</CardTitle>
            </CardHeader>
            <ol className="space-y-2 text-sm">
              {snap.events.map((event, index) => (
                <li key={`${event.type}-${index}`}>
                  <span className="font-medium">{eventLabel(event.type)}</span>{" "}
                  {formatInZone(event.occurredAt, zone)}
                  <span className="block text-xs text-muted-foreground">
                    {SOURCE_LABELS[event.source] ?? event.source}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
          <Card className="p-5">
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <ol className="space-y-2 text-sm">
              {claim.history.map((entry, index) => (
                <li key={`${entry.kind}-${index}`}>
                  <span className="font-medium">{HISTORY_LABELS[entry.kind] ?? entry.kind}</span>
                  {entry.toStatus
                    ? ` → ${CLAIM_STATUS_LABELS[entry.toStatus as keyof typeof CLAIM_STATUS_LABELS] ?? entry.toStatus}`
                    : ""}
                  {entry.recipient ? ` · ${entry.recipient}` : ""}
                  <span className="block text-xs text-muted-foreground">
                    {formatInZone(entry.at, zone)}
                    {entry.by ? ` · ${entry.by}` : ""}
                    {entry.note ? ` · ${entry.note}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
