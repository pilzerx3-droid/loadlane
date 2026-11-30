import type { Metadata } from "next";
import {
  Badge,
  Button,
  Card,
  NativeSelect,
  PageHeader,
  ROW_LINK_CLASS,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loadlane/ui";
import { CLAIM_STATUSES, CLAIM_STATUS_LABELS } from "@loadlane/shared";
import { AppShell } from "../../../components/app-shell";
import { ForbiddenNotice, Notice } from "../../../components/notices";
import { callDetention, claimListSchema, detentionEnabled } from "../../../lib/detention-api";
import {
  CLAIM_BADGES,
  claimWaiting,
  formatMinutes,
  formatUsd,
} from "../../../lib/detention-format";
import { requireOrganizationPage } from "../../../lib/viewer";

export const metadata: Metadata = { title: "Detention claims" };
export const dynamic = "force-dynamic";

export default async function ClaimsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const { viewer, allowed } = await requireOrganizationPage("detention:read");
  const filter = CLAIM_STATUSES.find((value) => value === status);
  const now = new Date();
  let content;
  if (!allowed) content = <ForbiddenNotice />;
  else if (!detentionEnabled(viewer))
    content = <Notice>Loadlane Detention is not switched on for this organization.</Notice>;
  else {
    const result = await callDetention(
      viewer,
      `/v1/detention/claims${filter ? `?status=${filter}` : ""}`,
      claimListSchema,
    );
    if (!result.ok) {
      content = (
        <Notice>The claims could not be loaded right now. Please try again in a moment.</Notice>
      );
    } else if (result.data.items.length === 0) {
      content = (
        <Card className="p-6 text-sm text-muted-foreground">
          {filter
            ? "No claim has this status."
            : "No claim yet. Open a finished stop on the Detention page and create one."}
        </Card>
      );
    } else {
      content = (
        <Card className="p-2 sm:p-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Load</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Facility</TableHead>
                <TableHead>Detention</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Waiting</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.data.items.map((claim) => (
                <TableRow key={claim.id} interactive>
                  <TableCell className="font-medium">
                    <a
                      href={`/detention/claims/${claim.id}`}
                      className={`font-mono ${ROW_LINK_CLASS}`}
                    >
                      {claim.reference}
                    </a>
                  </TableCell>
                  <TableCell>{claim.customerName}</TableCell>
                  <TableCell className="text-muted-foreground">{claim.facilityName}</TableCell>
                  <TableCell className="tabular-nums">
                    {formatMinutes(claim.billableMinutes)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={CLAIM_BADGES[claim.status] ?? "neutral"}>
                      {CLAIM_STATUS_LABELS[claim.status as keyof typeof CLAIM_STATUS_LABELS] ??
                        claim.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">
                    {(() => {
                      const waiting = claimWaiting(claim, now);
                      if (!waiting) return <span className="text-muted-foreground">—</span>;
                      return waiting.followUp ? (
                        <Badge variant="warning">{waiting.days} days, follow up</Badge>
                      ) : (
                        <span className="text-muted-foreground">{waiting.days} days</span>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatUsd(claim.amountCents)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      );
    }
  }
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Detention claims"
        description="What you have claimed from customers, and where each claim stands"
        actions={
          <div className="flex gap-2">
            {allowed && detentionEnabled(viewer) ? (
              <Button asChild variant="outline">
                <a href={`/detention/claims/export${filter ? `?status=${filter}` : ""}`}>
                  Export CSV
                </a>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <a href="/detention/board">Back to Detention</a>
            </Button>
          </div>
        }
      />
      <form method="get" className="mb-4 flex items-center gap-3">
        <label htmlFor="status" className="sr-only">
          Status
        </label>
        <NativeSelect id="status" name="status" defaultValue={filter ?? ""} className="w-auto">
          <option value="">All statuses</option>
          {CLAIM_STATUSES.map((value) => (
            <option key={value} value={value}>
              {CLAIM_STATUS_LABELS[value]}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>
      {content}
    </AppShell>
  );
}
