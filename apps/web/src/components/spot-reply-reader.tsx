"use client";

import { useActionState } from "react";
import { Badge, Button, Card, CardHeader, CardTitle, Input, NativeSelect } from "@loadlane/ui";
import { enterBidAction } from "../app/spot-actions";
import { readReplyAction } from "../app/spot-reply-actions";
import type { ReplyState } from "../lib/spot-reply";
import { Notice } from "./notices";

/**
 * Paste a carrier's e-mail reply: AI reads out the carrier and the price, you check them and enter the
 * bid. Awarding the load is a separate decision and stays yours.
 */
export function SpotReplyReader({
  tenderId,
  carriers,
}: {
  tenderId: string;
  carriers: { id: string; name: string }[];
}) {
  const [state, action, reading] = useActionState(
    readReplyAction.bind(null, tenderId),
    {} as ReplyState,
  );
  const draft = state.draft;
  return (
    <Card className="space-y-3 p-5">
      <CardHeader>
        <CardTitle>Read a carrier's reply</CardTitle>
      </CardHeader>
      <p className="text-sm text-muted-foreground">
        Paste the e-mail a carrier sent. AI reads the price and who wrote it; you check it and enter
        the bid. Rates per mile and prices in other currencies are not turned into a bid. The text
        is sent to the AI service and not stored by Loadlane.
      </p>
      {state.message ? <Notice>{state.message}</Notice> : null}
      <form action={action} className="space-y-3">
        <label htmlFor="reply-text" className="sr-only">
          Carrier reply
        </label>
        <textarea
          id="reply-text"
          name="text"
          required
          minLength={5}
          maxLength={10000}
          rows={5}
          defaultValue={state.text ?? ""}
          placeholder="Hi, Blue Line can do this for $1,850 all in, truck ready Tuesday morning."
          className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
        />
        <Button type="submit" variant="outline" disabled={reading}>
          {reading ? "Reading…" : "Read the reply"}
        </Button>
      </form>

      {draft ? (
        <div className="space-y-3 rounded-control border border-border p-3" aria-live="polite">
          <div className="flex items-center gap-2">
            <Badge variant={draft.ready ? "positive" : "warning"}>
              {draft.ready
                ? "Ready to enter"
                : draft.declined
                  ? "Declined"
                  : "Needs your attention"}
            </Badge>
          </div>
          {draft.warnings.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
              {draft.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {!draft.declined ? (
            <form
              action={enterBidAction.bind(null, tenderId)}
              className="flex flex-wrap items-end gap-3"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold" htmlFor="read-carrier">
                  Carrier
                </label>
                <NativeSelect
                  id="read-carrier"
                  name="carrierId"
                  required
                  defaultValue={draft.carrierId ?? ""}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  {carriers.map((carrier) => (
                    <option key={carrier.id} value={carrier.id}>
                      {carrier.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold" htmlFor="read-price">
                  Price (USD, total)
                </label>
                <Input
                  id="read-price"
                  name="price"
                  required
                  inputMode="decimal"
                  defaultValue={
                    draft.priceCents === null ? "" : (draft.priceCents / 100).toFixed(2)
                  }
                />
              </div>
              <div className="min-w-48 flex-1">
                <label className="mb-1 block text-xs font-semibold" htmlFor="read-note">
                  Note
                </label>
                <Input id="read-note" name="note" defaultValue={draft.note ?? ""} maxLength={500} />
              </div>
              <Button type="submit" variant="solid">
                Enter this bid
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
