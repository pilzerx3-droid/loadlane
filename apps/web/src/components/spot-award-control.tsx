import { Button, Input } from "@loadlane/ui";
import { formatUsd } from "@loadlane/shared";
import { awardBidAction } from "../app/spot-actions";

/**
 * Awards one bid, in two steps so that a stray click cannot assign a carrier: "Award" opens a short
 * confirmation that names the carrier and the price. Plain HTML (details), so it works anywhere the
 * page is shown. The award is always a person's decision; nothing here picks a bid.
 */
export function AwardControl({
  tenderId,
  bidId,
  carrierName,
  priceCents,
}: {
  tenderId: string;
  bidId: string;
  carrierName: string;
  priceCents: number;
}) {
  return (
    <details className="group relative">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-control border border-foreground bg-foreground px-3 font-mono text-xs font-semibold text-background hover:opacity-90 [&::-webkit-details-marker]:hidden">
        Award
      </summary>
      <form
        action={awardBidAction.bind(null, tenderId)}
        className="absolute right-0 z-10 mt-2 w-72 space-y-3 rounded-card border border-border bg-card p-4 text-sm shadow-lg"
      >
        <input type="hidden" name="bidId" value={bidId} />
        <p className="font-semibold">
          Award to {carrierName} for {formatUsd(priceCents)}?
        </p>
        <p className="text-xs text-muted-foreground">
          The carrier is assigned to the transport and the other bids are rejected. This cannot be
          undone here.
        </p>
        <Input name="note" aria-label="Reason (optional)" placeholder="Reason (optional)" />
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" name="notifyCarriers" defaultChecked className="mt-0.5" />
          <span>
            E-mail every invited carrier the outcome (selected or not). No prices are mentioned.
          </span>
        </label>
        <Button type="submit" variant="solid" className="w-full">
          Confirm award
        </Button>
      </form>
    </details>
  );
}
