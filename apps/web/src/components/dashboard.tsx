import { AlertTriangle, CheckCircle2, Truck } from "lucide-react";
import { z } from "zod";
import { TRANSPORT_STATUSES } from "@loadlane/shared";
import { Button, Card, CardDescription, CardHeader, CardTitle, EmptyState } from "@loadlane/ui";
import { createSampleShipmentAction } from "../app/sample-actions";
import { statusLabel } from "./transport-views";

export const summarySchema = z.object({
  total: z.number(),
  byStatus: z.record(z.string(), z.number()),
  active: z.number(),
  open: z.number(),
  withoutCarrier: z.number(),
  pickupsNext24Hours: z.number(),
  deliveredLast7Days: z.number(),
  withoutPosition: z.number(),
  withAlerts: z.number(),
  etaLate: z.number(),
});

export type Summary = z.infer<typeof summarySchema>;

/** Offers and quotes waiting for a decision. A field is undefined when the person may not see it. */
export interface CommercialCounts {
  openOffers?: number | undefined;
  offersWithBids?: number | undefined;
  offersPastDeadline?: number | undefined;
  quotesAwaitingAnswer?: number | undefined;
  quotesExpired?: number | undefined;
}

function Stat({
  label,
  value,
  href,
  hint,
}: {
  label: string;
  value: number;
  href?: string;
  hint?: string;
}) {
  const content = (
    <>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-3xl font-semibold tracking-tight">
        {value.toLocaleString("en-US")}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </>
  );
  return (
    <Card className="p-4">
      {href ? (
        <a href={href} className="block hover:underline">
          {content}
        </a>
      ) : (
        content
      )}
    </Card>
  );
}

interface AttentionItem {
  text: string;
  href: string;
  action: string;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The things a person should act on now, in plain words. Only items with a count above zero. */
export function attentionItems(summary: Summary, commercial?: CommercialCounts): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (summary.withAlerts > 0)
    items.push({
      text: `${plural(summary.withAlerts, "transport has", "transports have")} an alert`,
      href: "/alerts",
      action: "Review alerts",
    });
  if (summary.etaLate > 0)
    items.push({
      text: `${plural(summary.etaLate, "transport is", "transports are")} estimated to arrive late`,
      href: "/alerts",
      action: "See which",
    });
  if (summary.withoutCarrier > 0)
    items.push({
      text: `${plural(summary.withoutCarrier, "transport has", "transports have")} no carrier yet`,
      href: "/transports?status=created,planned",
      action: "Assign carriers",
    });
  if (summary.withoutPosition > 0)
    items.push({
      text: `${plural(summary.withoutPosition, "transport is", "transports are")} on the road without a shared position`,
      href: "/transports?status=loading,in_transit,at_destination,unloading",
      action: "Send a Driver Link",
    });
  if ((commercial?.offersPastDeadline ?? 0) > 0)
    items.push({
      text: `${plural(commercial?.offersPastDeadline ?? 0, "spot offer is", "spot offers are")} past the deadline`,
      href: "/spot",
      action: "Decide or cancel",
    });
  if ((commercial?.quotesExpired ?? 0) > 0)
    items.push({
      text: `${plural(commercial?.quotesExpired ?? 0, "quote has", "quotes have")} expired`,
      href: "/quotes",
      action: "Follow up",
    });
  return items;
}

/** Counts from stored transports. Nothing here is estimated or simulated. */
export function Dashboard({
  summary,
  canManage,
  commercial,
}: {
  summary: Summary;
  canManage: boolean;
  commercial?: CommercialCounts;
}) {
  if (summary.total === 0) {
    return (
      <EmptyState
        icon={<Truck aria-hidden="true" />}
        title="No transports yet"
        description={
          canManage
            ? "The quickest way to learn Loadlane: let it create one sample shipment and walk through it. You can archive the sample later."
            : "Nobody has created a transport yet."
        }
        action={
          canManage ? (
            <div className="flex flex-wrap justify-center gap-2">
              <form action={createSampleShipmentAction}>
                <Button type="submit">Create a sample shipment</Button>
              </form>
              <Button asChild variant="outline">
                <a href="/transports/new">New transport</a>
              </Button>
            </div>
          ) : undefined
        }
      />
    );
  }
  const attention = attentionItems(summary, commercial);
  const waiting: { label: string; value: number | undefined; href: string; hint?: string }[] = [
    {
      label: "Open spot offers",
      value: commercial?.openOffers,
      href: "/spot",
      hint: `${commercial?.offersWithBids ?? 0} with bids`,
    },
    {
      label: "Quotes awaiting an answer",
      value: commercial?.quotesAwaitingAnswer,
      href: "/quotes",
    },
  ];
  const visibleWaiting = waiting.filter((item) => item.value !== undefined);
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <CardHeader>
          <CardTitle>Needs your attention</CardTitle>
        </CardHeader>
        {attention.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 aria-hidden="true" className="size-4" /> Nothing needs attention right
            now.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {attention.map((item) => (
              <li key={item.text} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <AlertTriangle aria-hidden="true" className="size-4 text-muted-foreground" />
                  {item.text}
                </span>
                <a href={item.href} className="shrink-0 underline">
                  {item.action}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="On the road"
          value={summary.active}
          href="/transports?status=assigned,confirmed,loading,in_transit,at_destination,unloading"
          hint="Assigned until unloading"
        />
        <Stat
          label="Still to plan"
          value={summary.open}
          href="/transports?status=created,planned"
          hint="Created or planned"
        />
        <Stat
          label="Pickups in 24 hours"
          value={summary.pickupsNext24Hours}
          hint="Not on the road yet"
        />
        <Stat label="Delivered, last 7 days" value={summary.deliveredLast7Days} />
        {visibleWaiting.map((item) => (
          <Stat
            key={item.label}
            label={item.label}
            value={item.value ?? 0}
            href={item.href}
            {...(item.hint ? { hint: item.hint } : {})}
          />
        ))}
      </div>
      <Card className="p-5">
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            All transports by status ({summary.total} in total)
          </summary>
          <CardDescription className="mt-2">Click a status to open the list.</CardDescription>
          <ul className="mt-3 grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {TRANSPORT_STATUSES.map((status) => (
              <li key={status} className="flex justify-between gap-3">
                <a href={`/transports?status=${status}`} className="hover:underline">
                  {statusLabel(status)}
                </a>
                <span className="font-mono">{summary.byStatus[status] ?? 0}</span>
              </li>
            ))}
          </ul>
        </details>
      </Card>
      <p className="text-xs text-muted-foreground">
        Positions come only from drivers who agreed to share them. Arrival times come from a routing
        service and are shown as estimates. Nothing here is simulated.
      </p>
    </div>
  );
}
