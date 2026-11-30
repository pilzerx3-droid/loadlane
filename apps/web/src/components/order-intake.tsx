"use client";

import { useActionState } from "react";
import { Badge, Button, Card, CardHeader, CardTitle } from "@loadlane/ui";
import { formatInZone } from "@loadlane/shared";
import { createFromDraftAction, readOrderAction } from "../app/intake-actions";
import type { IntakeState } from "../lib/intake-draft";
import { Notice } from "./notices";

/**
 * Create a transport from pasted order text: AI reads the text, the page shows what it found next to
 * what is still missing, and a person presses Create. Nothing is saved before that.
 */
export function OrderIntake() {
  const [read, readAction, reading] = useActionState(readOrderAction, {} as IntakeState);
  const [created, createAction, creating] = useActionState(
    createFromDraftAction,
    {} as IntakeState,
  );
  const draft = read.draft;
  return (
    <div className="space-y-5">
      <Card className="space-y-3 p-5">
        <CardHeader>
          <CardTitle>1. Paste the order</CardTitle>
        </CardHeader>
        <p className="text-sm text-muted-foreground">
          Paste an order e-mail or text. AI reads it and fills in what it finds. It never guesses:
          what the text does not say stays empty. The text is sent to the AI service for reading and
          is not stored by Loadlane.
        </p>
        {read.message ? <Notice>{read.message}</Notice> : null}
        <form action={readAction} className="space-y-3">
          <label htmlFor="order-text" className="sr-only">
            Order text
          </label>
          <textarea
            id="order-text"
            name="text"
            required
            minLength={20}
            maxLength={20000}
            rows={9}
            defaultValue={read.text ?? ""}
            placeholder="Please pick up 20 pallets at Houston Plant on 12/03 between 8 and 10 am and deliver to Dallas Cross Dock on 12/04 by 2 pm. PO 4711."
            className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
          />
          <Button type="submit" variant="solid" disabled={reading}>
            {reading ? "Reading…" : "Read the order"}
          </Button>
        </form>
      </Card>

      {draft ? (
        <Card className="space-y-4 p-5" aria-live="polite">
          <CardHeader>
            <CardTitle>2. Check what was found</CardTitle>
            <Badge variant={draft.complete ? "positive" : "warning"}>
              {draft.complete ? "Complete" : "Needs your attention"}
            </Badge>
          </CardHeader>
          {draft.warnings.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
              {draft.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Row
              label="Customer"
              value={draft.customerName ?? draft.customerText}
              matched={!!draft.customerId}
            />
            <Row label="Customer reference" value={draft.customerReference} />
            <Row label="Purchase order" value={draft.purchaseOrder} />
            <Row label="Pieces" value={draft.pieces?.toString() ?? null} />
            <Row
              label="Weight"
              value={draft.weightLb ? `${draft.weightLb.toLocaleString("en-US")} lb` : null}
            />
            <Row
              label="Vehicle / code"
              value={[draft.equipment, draft.freightCode].filter(Boolean).join(" · ") || null}
            />
          </dl>
          <ol className="space-y-2">
            {draft.stops.map((stop, index) => (
              <li
                key={`${stop.type}-${index}`}
                className="rounded-control border border-border p-3 text-sm"
              >
                <p className="font-semibold">
                  {index + 1}. {stop.type === "pickup" ? "Pickup" : "Delivery"} ·{" "}
                  {stop.locationName ?? (stop.placeText || "no place named")}
                  {stop.locationId ? "" : " (not matched)"}
                </p>
                <p className="text-muted-foreground">
                  {stop.windowStart && stop.windowEnd && stop.locationId
                    ? `${formatInZone(stop.windowStart, stop.timezone ?? "UTC")} to ${formatInZone(stop.windowEnd, stop.timezone ?? "UTC")}`
                    : "Window not set"}
                </p>
              </li>
            ))}
          </ol>
          {created.message ? <Notice>{created.message}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            {draft.complete ? (
              <form action={createAction}>
                <input type="hidden" name="draft" value={JSON.stringify(draft)} />
                <Button type="submit" variant="solid" disabled={creating}>
                  {creating ? "Creating…" : "Create the transport"}
                </Button>
              </form>
            ) : null}
            <Button asChild variant="outline">
              <a href="/transports/new">Create by hand instead</a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            A person always makes the final decision: the transport is created only when you press
            the button.
          </p>
        </Card>
      ) : null}
    </div>
  );
}

function Row({
  label,
  value,
  matched,
}: {
  label: string;
  value: string | null;
  matched?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">
        {value ?? <span className="text-muted-foreground">not in the text</span>}
        {matched === false && value ? <span className="text-warning"> (not matched)</span> : null}
      </dd>
    </div>
  );
}
