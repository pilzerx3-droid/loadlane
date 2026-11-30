import type { Metadata } from "next";
import { PageHeader, Button } from "@loadlane/ui";
import { AppShell } from "../../../components/app-shell";
import { AutoRefresh } from "../../../components/auto-refresh";
import { BoardTable, KpiBreakdown, KpiTiles } from "../../../components/detention-board";
import { FacilityMap } from "../../../components/facility-map";
import { ForbiddenNotice, Notice } from "../../../components/notices";
import {
  boardSchema,
  callDetention,
  detentionEnabled,
  kpiSchema,
} from "../../../lib/detention-api";
import { mapConfig } from "../../../lib/map-config";
import { requireOrganizationPage } from "../../../lib/viewer";

export const metadata: Metadata = { title: "Detention" };
export const dynamic = "force-dynamic";

export default async function DetentionBoardPage() {
  const { viewer, allowed } = await requireOrganizationPage("detention:read");
  let content;
  if (!allowed) content = <ForbiddenNotice />;
  else if (!detentionEnabled(viewer)) {
    content = (
      <Notice>
        Loadlane Detention is not switched on for this organization.{" "}
        <a href="/detention" className="underline">
          See what it does
        </a>
      </Notice>
    );
  } else {
    const [board, kpis] = await Promise.all([
      callDetention(viewer, "/v1/detention/board", boardSchema),
      callDetention(viewer, "/v1/detention/kpis", kpiSchema),
    ]);
    if (!board.ok || !kpis.ok) {
      content = (
        <Notice>Detention could not be loaded right now. Please try again in a moment.</Notice>
      );
    } else {
      content = (
        <div className="space-y-6">
          <AutoRefresh seconds={30} />
          <section aria-labelledby="kpi-heading" className="space-y-3">
            <h2 id="kpi-heading" className="text-base font-semibold tracking-tight">
              Last 30 days
            </h2>
            <KpiTiles kpis={kpis.data} />
          </section>
          <section aria-labelledby="live-heading" className="space-y-3">
            <h2 id="live-heading" className="text-base font-semibold tracking-tight">
              Live
            </h2>
            <BoardTable items={board.data.items} />
            <FacilityMap
              key={board.data.generatedAt}
              items={board.data.items}
              styleUrl={mapConfig(process.env).styleUrl}
            />
          </section>
          <KpiBreakdown kpis={kpis.data} />
        </div>
      );
    }
  }
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Detention"
        description="Waiting time at your stops, updated every 30 seconds"
        actions={
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <a href="/detention/claims">Claims</a>
            </Button>
            <Button asChild variant="outline">
              <a href="/detention/settings">Settings</a>
            </Button>
          </div>
        }
      />
      {content}
    </AppShell>
  );
}
