"use client";

import { useActionState, useMemo, useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { isoToLocalInput, localTimeToIso } from "@loadlane/shared";
import { Badge, Button, Card, Input, NativeSelect } from "@loadlane/ui";
import { createFromDraftAction, readAndCreateAction } from "../app/intake-actions";
import type { IntakeDraft, IntakeState } from "../lib/intake-draft";
import { Notice } from "./notices";

export interface IntakeOption {
  id: string;
  label: string;
  /** Locations only: the time zone the stop's window is entered in. */
  timezone?: string;
}

/**
 * Create a transport from a pasted customer e-mail. One button reads the text and, when it holds
 * everything, creates the transport and opens it. When something is missing, the page shows what was
 * found and lets you choose the customer and places and enter the times, then one more click creates
 * it. The text is read by AI, or by plain rules when no AI key is set up; it is never stored.
 */
export function OrderIntake({
  customers,
  locations,
}: {
  customers: IntakeOption[];
  locations: IntakeOption[];
}) {
  const [read, readAction, reading] = useActionState(readAndCreateAction, {} as IntakeState);
  return (
    <div className="space-y-5">
      <Card className="space-y-4 border-accent/60 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <ClipboardPaste aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Create a transport from the customer’s e-mail
            </h2>
            <p className="text-sm text-muted-foreground">
              Copy the e-mail, paste it here and press the button. If customer, places and times are
              in the text, the transport is created right away. If something is missing, you
              complete it first. Nothing is ever guessed.
            </p>
          </div>
        </div>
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
            rows={8}
            defaultValue={read.text ?? ""}
            placeholder="Please pick up 20 pallets at Houston Plant on 12/03/2026 between 8 and 10 am and deliver to Dallas Cross Dock on 12/04/2026 by 2 pm. PO 4711."
            className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" disabled={reading}>
              {reading ? "Reading…" : "Read e-mail and create transport"}
            </Button>
            <span className="text-xs text-muted-foreground">
              The text is read once and not stored by Loadlane.
            </span>
          </div>
        </form>
      </Card>

      {read.draft ? (
        <Review
          key={JSON.stringify(read.draft)}
          draft={read.draft}
          customers={customers}
          locations={locations}
        />
      ) : null}
    </div>
  );
}

interface StopEdit {
  type: "pickup" | "delivery";
  placeText: string;
  locationId: string;
  start: string;
  end: string;
  reference: string | null;
  notes: string | null;
}

function Review({
  draft,
  customers,
  locations,
}: {
  draft: IntakeDraft;
  customers: IntakeOption[];
  locations: IntakeOption[];
}) {
  const [created, createAction, creating] = useActionState(
    createFromDraftAction,
    {} as IntakeState,
  );
  const [customerId, setCustomerId] = useState(draft.customerId ?? "");
  const [stops, setStops] = useState<StopEdit[]>(() => {
    const start = draft.stops.map<StopEdit>((stop) => ({
      type: stop.type,
      placeText: stop.placeText,
      locationId: stop.locationId ?? "",
      start:
        stop.windowStart && stop.timezone ? isoToLocalInput(stop.windowStart, stop.timezone) : "",
      end: stop.windowEnd && stop.timezone ? isoToLocalInput(stop.windowEnd, stop.timezone) : "",
      reference: stop.reference,
      notes: stop.notes,
    }));
    // A transport has at least a pickup and a delivery.
    const empty = (type: "pickup" | "delivery"): StopEdit => ({
      type,
      placeText: "",
      locationId: "",
      start: "",
      end: "",
      reference: null,
      notes: null,
    });
    if (start.length === 0) return [empty("pickup"), empty("delivery")];
    if (start.length === 1)
      return [...start, empty(start[0]?.type === "pickup" ? "delivery" : "pickup")];
    return start;
  });

  const zoneOf = (locationId: string) =>
    locations.find((option) => option.id === locationId)?.timezone ?? null;
  const update = (index: number, change: Partial<StopEdit>) =>
    setStops((list) => list.map((stop, i) => (i === index ? { ...stop, ...change } : stop)));

  const final = useMemo(() => {
    const converted = stops.map((stop) => {
      const zone = zoneOf(stop.locationId);
      const windowStart = zone && stop.start ? (localTimeToIso(stop.start, zone) ?? null) : null;
      const windowEnd =
        zone && (stop.end || stop.start)
          ? (localTimeToIso(stop.end || stop.start, zone) ?? null)
          : null;
      return {
        type: stop.type,
        placeText: stop.placeText,
        locationId: stop.locationId || null,
        locationName: null,
        timezone: zone,
        windowStart,
        windowEnd,
        reference: stop.reference,
        notes: stop.notes,
      };
    });
    const ready =
      customerId !== "" &&
      converted.length >= 2 &&
      converted.every(
        (stop) =>
          stop.locationId &&
          stop.windowStart &&
          stop.windowEnd &&
          stop.windowEnd >= stop.windowStart,
      );
    return {
      ...draft,
      customerId: customerId || null,
      stops: converted,
      complete: ready,
      warnings: [],
    };
  }, [customerId, stops, draft, locations]);

  return (
    <Card className="space-y-4 p-5 sm:p-6" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-tight">Check and complete</h2>
        <Badge variant={final.complete ? "positive" : "warning"}>
          {final.complete ? "Ready to create" : "Needs your attention"}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {draft.source === "ai"
          ? "Read by the AI service."
          : "Read by plain rules (no AI key is set up). It finds saved customers, saved places, dates, times, weight, pieces and PO numbers."}
      </p>
      {draft.warnings.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
          {draft.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="intake-customer" className="mb-1 block text-[13px] font-semibold">
            Customer
          </label>
          <NativeSelect
            id="intake-customer"
            value={customerId}
            onChange={(event) => setCustomerId(event.target.value)}
          >
            <option value="">Choose a customer</option>
            {customers.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
          {draft.customerText && !draft.customerId ? (
            <p className="mt-1 text-xs text-muted-foreground">
              The text said: {draft.customerText}
            </p>
          ) : null}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Fact label="Customer reference" value={draft.customerReference} />
          <Fact label="Purchase order" value={draft.purchaseOrder} />
          <Fact label="Pieces" value={draft.pieces?.toString() ?? null} />
          <Fact
            label="Weight"
            value={draft.weightLb ? `${draft.weightLb.toLocaleString("en-US")} lb` : null}
          />
        </dl>
      </div>

      <ol className="space-y-3">
        {stops.map((stop, index) => (
          <li key={index} className="space-y-3 rounded-control border border-border p-4">
            <p className="font-display font-semibold">
              {index + 1}. {stop.type === "pickup" ? "Pickup" : "Delivery"}
              {stop.placeText ? (
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  The text said: {stop.placeText}
                </span>
              ) : null}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor={`intake-loc-${index}`}
                  className="mb-1 block text-[13px] font-semibold"
                >
                  Location
                </label>
                <NativeSelect
                  id={`intake-loc-${index}`}
                  value={stop.locationId}
                  onChange={(event) => update(index, { locationId: event.target.value })}
                >
                  <option value="">Choose a location</option>
                  {locations.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <label
                  htmlFor={`intake-start-${index}`}
                  className="mb-1 block text-[13px] font-semibold"
                >
                  Window starts
                </label>
                <Input
                  id={`intake-start-${index}`}
                  type="datetime-local"
                  value={stop.start}
                  onChange={(event) => {
                    const start = event.target.value;
                    update(index, {
                      start,
                      end: stop.end === "" || stop.end < start ? start : stop.end,
                    });
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={`intake-end-${index}`}
                  className="mb-1 block text-[13px] font-semibold"
                >
                  Window ends
                </label>
                <Input
                  id={`intake-end-${index}`}
                  type="datetime-local"
                  value={stop.end}
                  onChange={(event) => update(index, { end: event.target.value })}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Local time at the location.</p>
          </li>
        ))}
      </ol>

      {created.message ? <Notice>{created.message}</Notice> : null}
      <form action={createAction} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="draft" value={JSON.stringify(final)} />
        <Button type="submit" size="lg" disabled={!final.complete || creating}>
          {creating ? "Creating…" : "Create the transport"}
        </Button>
        <Button asChild variant="outline" size="lg">
          <a href="/transports/new#manual">Fill in the form by hand</a>
        </Button>
      </form>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-0.5 font-medium">
        {value ?? <span className="font-normal text-muted-foreground">not in the text</span>}
      </dd>
    </div>
  );
}
