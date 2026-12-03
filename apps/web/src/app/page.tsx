import { redirect } from "next/navigation";
import { Badge, Card, CardDescription, CardHeader, CardTitle, PageHeader } from "@loadlane/ui";
import { AppShell } from "../components/app-shell";
import { TourButton } from "../components/guided-tour";
import { Dashboard, summarySchema, type CommercialCounts } from "../components/dashboard";
import { quoteListSchema } from "../lib/quotes";
import { tenderDetailSchema, tenderListSchema } from "../lib/spot";
import { DashboardSpotCard } from "../components/dashboard-spot-card";
import { roleLabel } from "../components/members-table";
import { NotConfiguredScreen, Notice, ProblemScreen, SignedOutScreen } from "../components/notices";
import { DashboardDetentionCard } from "../components/dashboard-detention-card";
import { apiRequest, organizationDetailSchema } from "../lib/api-client";
import { boardSchema, callDetention, detentionEnabled, kpiSchema } from "../lib/detention-api";
import { getAuthDeps } from "../lib/deps";
import { getViewer } from "../lib/viewer";

// The page depends on the visitor's session cookie, so it is rendered for every request.
export const dynamic = "force-dynamic";

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { error, sample } = await searchParams;
  const result = await getViewer();

  if (result === "not_configured") return <NotConfiguredScreen />;
  if (result.kind === "signed_out") {
    return <SignedOutScreen error={typeof error === "string" ? error : undefined} />;
  }
  if (result.kind === "problem") return <ProblemScreen problem={result.problem} />;

  const { viewer } = result;
  if (!viewer.active) redirect("/onboarding");
  const canReadTransports = viewer.active.permissions.includes("transport:read");
  const summary = canReadTransports
    ? await apiRequest({
        apiUrl: getAuthDeps().config.apiUrl,
        accessToken: viewer.accessToken,
        organizationId: viewer.active.id,
        path: "/v1/transports/summary",
        schema: summarySchema,
      })
    : undefined;
  // Offers and quotes that wait for a decision, only for people who may see them.
  const apiBase = {
    apiUrl: getAuthDeps().config.apiUrl,
    accessToken: viewer.accessToken,
    organizationId: viewer.active.id,
  };
  const [openOffers, sentQuotes] = await Promise.all([
    viewer.active.permissions.includes("spot:read")
      ? apiRequest({
          ...apiBase,
          path: "/v1/spot-tenders?status=open&limit=100",
          schema: tenderListSchema,
        })
      : undefined,
    viewer.active.permissions.includes("quote:read")
      ? apiRequest({
          ...apiBase,
          path: "/v1/quotes?status=sent&limit=100",
          schema: quoteListSchema,
        })
      : undefined,
  ]);
  const commercial: CommercialCounts = {
    openOffers: openOffers?.ok ? openOffers.data.page.total : undefined,
    offersPastDeadline: openOffers?.ok
      ? openOffers.data.items.filter((item) => item.deadlinePassed).length
      : undefined,
    offersWithBids: openOffers?.ok
      ? openOffers.data.items.filter((item) => item.liveBids > 0).length
      : undefined,
    quotesAwaitingAnswer: sentQuotes?.ok
      ? sentQuotes.data.items.filter((item) => !item.expired).length
      : undefined,
    quotesExpired: sentQuotes?.ok
      ? sentQuotes.data.items.filter((item) => item.expired).length
      : undefined,
  };
  // Offers that have valid bids: their prices are shown on the overview so the dispatcher can decide.
  const biddable = openOffers?.ok
    ? openOffers.data.items.filter((item) => item.liveBids > 0).slice(0, 5)
    : [];
  const bidDetails = (
    await Promise.all(
      biddable.map((item) =>
        apiRequest({ ...apiBase, path: `/v1/spot-tenders/${item.id}`, schema: tenderDetailSchema }),
      ),
    )
  ).flatMap((entry) => (entry.ok ? [entry.data] : []));
  const organization =
    bidDetails.length > 0
      ? await apiRequest({ ...apiBase, path: "/v1/organization", schema: organizationDetailSchema })
      : undefined;
  const activeViewer = { ...viewer, active: viewer.active };
  const showDetention =
    detentionEnabled(activeViewer) && viewer.active.permissions.includes("detention:read");
  const [detentionBoard, detentionKpis] = showDetention
    ? await Promise.all([
        callDetention(activeViewer, "/v1/detention/board", boardSchema),
        callDetention(activeViewer, "/v1/detention/kpis", kpiSchema),
      ])
    : [undefined, undefined];
  const firstName = viewer.user.displayName.split(/\s+/)[0] ?? viewer.user.displayName;

  return (
    <AppShell viewer={{ ...viewer, active: viewer.active }}>
      <PageHeader
        title={`Welcome, ${firstName}`}
        description={viewer.active.name}
        actions={<TourButton />}
      />
      {sample === "not_empty" ? (
        <div className="mb-4">
          <Notice>
            Sample data is only created in an organization without customers. Yours already has
            some.
          </Notice>
        </div>
      ) : sample === "unavailable" || sample === "forbidden" ? (
        <div className="mb-4">
          <Notice>The sample shipment could not be created right now. Please try again.</Notice>
        </div>
      ) : null}
      {openOffers?.ok ? (
        <div className="mb-4">
          <DashboardSpotCard
            tenders={bidDetails}
            canManage={viewer.active.permissions.includes("spot:manage")}
            timeZone={organization?.ok ? organization.data.timezone : "UTC"}
          />
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div>
          {summary?.ok ? (
            <Dashboard
              summary={summary.data}
              commercial={commercial}
              canManage={viewer.active.permissions.includes("transport:manage")}
            />
          ) : summary ? (
            <Notice>
              The numbers could not be loaded right now. Please try again in a moment.
            </Notice>
          ) : (
            <Card className="p-5 text-sm text-muted-foreground">
              Your roles do not include transports. Ask an administrator if you need them.
            </Card>
          )}
        </div>
        <div className="space-y-4">
          {showDetention ? (
            <DashboardDetentionCard
              board={detentionBoard?.ok ? detentionBoard.data.items : undefined}
              kpis={detentionKpis?.ok ? detentionKpis.data : undefined}
            />
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>Your access</CardTitle>
            </CardHeader>
            <CardDescription className="mb-3">Your roles in {viewer.active.name}</CardDescription>
            {viewer.active.roles.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                You have no role yet. Ask an administrator to assign one.
              </p>
            ) : (
              <p className="flex flex-wrap gap-1.5">
                {viewer.active.roles.map((role) => (
                  <Badge key={role}>{roleLabel(role)}</Badge>
                ))}
              </p>
            )}
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
