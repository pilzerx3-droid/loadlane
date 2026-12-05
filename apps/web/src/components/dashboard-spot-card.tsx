import { formatInZone, formatUsd } from "@loadlane/shared";
import { Badge, Card, CardDescription, CardHeader, CardTitle } from "@loadlane/ui";
import { recordText, type TenderDetail } from "../lib/spot";
import { AwardControl } from "./spot-award-control";

/**
 * The bids the dispatcher has to decide on, with every price, cheapest first. Only offers that are
 * open and have at least one valid bid are listed. The person picks; Loadlane never awards by itself.
 */
export function DashboardSpotCard({
  tenders,
  canManage,
  timeZone,
}: {
  tenders: TenderDetail[];
  canManage: boolean;
  timeZone: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bids to decide</CardTitle>
        <Badge variant={tenders.length > 0 ? "positive" : "neutral"}>{tenders.length}</Badge>
      </CardHeader>
      {tenders.length === 0 ? (
        <CardDescription>
          No offer has a bid yet. When a carrier answers, the prices appear here, cheapest first.
        </CardDescription>
      ) : (
        <ul className="space-y-5">
          {tenders.map((tender) => {
            const live = tender.bids
              .filter((bid) => bid.status === "submitted")
              .sort((a, b) => a.priceCents - b.priceCents);
            return (
              <li key={tender.id} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <a href={`/spot/${tender.id}`} className="font-semibold hover:underline">
                    {tender.transport.reference} · {tender.origin} → {tender.destination}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {live.length} of {tender.invited} answered · due{" "}
                    {formatInZone(tender.responseDeadline, timeZone)}
                    {tender.deadlinePassed ? " (passed)" : ""}
                  </span>
                </div>
                <ul className="divide-y divide-border rounded-control border border-border">
                  {live.map((bid, index) => (
                    <li
                      key={bid.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{bid.carrier.name}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {recordText(bid.carrierRecord)}
                        </span>
                        {bid.note ? (
                          <span className="block text-muted-foreground">{bid.note}</span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-3">
                        {index === 0 && live.length > 1 ? (
                          <Badge variant="positive">Lowest</Badge>
                        ) : null}
                        <span className="font-mono font-semibold">{formatUsd(bid.priceCents)}</span>
                        {canManage ? (
                          <AwardControl
                            tenderId={tender.id}
                            bidId={bid.id}
                            carrierName={bid.carrier.name}
                            priceCents={bid.priceCents}
                          />
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
                {tender.targetPriceCents !== null ? (
                  <p className="text-xs text-muted-foreground">
                    Your target price: {formatUsd(tender.targetPriceCents)} (carriers do not see it)
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        Carriers see only their own price. The record next to each carrier counts its deliveries for
        you so far; the cheapest bid is not always the best one. You decide: Loadlane never awards
        automatically.
      </p>
    </Card>
  );
}
