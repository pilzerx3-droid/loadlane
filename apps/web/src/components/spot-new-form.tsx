"use client";

import { useActionState, useState } from "react";
import { Button, Card, Input } from "@loadlane/ui";
import { createTenderAction, type CreateTenderState } from "../app/spot-actions";
import { Notice } from "./notices";
import { Wizard, type Requirement } from "./wizard";

const MAIL_LABELS = {
  sent: "E-mail sent",
  failed: "E-mail could not be sent: send this link yourself",
  skipped: "No contact e-mail stored: send this link yourself",
} as const;

export interface CarrierOption {
  id: string;
  name: string;
}

/** Offer one transport to chosen carriers. The links are shown once after creating. */
export function SpotNewForm({
  transportId,
  transportReference,
  carriers,
  defaultDeadline,
}: {
  transportId: string;
  transportReference: string;
  carriers: CarrierOption[];
  /** For a datetime-local field, in the organization's time zone. */
  defaultDeadline: string;
}) {
  const [state, action, pending] = useActionState(createTenderAction, {} as CreateTenderState);
  const [selected, setSelected] = useState<string[]>([]);
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [fresh, setFresh] = useState([
    { name: "", email: "" },
    { name: "", email: "" },
    { name: "", email: "" },
  ]);

  if (state.links && state.tenderId) {
    return (
      <div className="space-y-4" aria-live="polite">
        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold">
            Offer created. Send each carrier its own link now
          </h2>
          <p className="text-sm text-muted-foreground">
            The links are shown only once and cannot be looked up later.{" "}
            {state.mailRequested
              ? "Carriers marked as sent got their link by e-mail. Send the others yourself."
              : "Copy each link into your own e-mail or message."}
          </p>
          <ul className="space-y-3">
            {state.links.map((link) => (
              <li key={link.carrierId}>
                <p className="text-sm font-medium">
                  {link.carrierName}
                  {link.mail ? (
                    <span className="ml-2 font-normal text-muted-foreground">
                      {MAIL_LABELS[link.mail]}
                    </span>
                  ) : null}
                </p>
                <input
                  readOnly
                  value={link.url}
                  aria-label={`Link for ${link.carrierName}`}
                  onFocus={(event) => event.currentTarget.select()}
                  className="mt-1 w-full rounded-control border border-border bg-card px-3 py-2 font-mono text-xs"
                />
              </li>
            ))}
          </ul>
        </Card>
        <Button asChild variant="solid">
          <a href={`/spot/${state.tenderId}`}>Open the offer</a>
        </Button>
      </div>
    );
  }

  const hasFresh = fresh.some((row) => row.name.trim() !== "" || row.email.trim() !== "");
  const freshReady = fresh.some((row) => row.name.trim() !== "" && row.email.includes("@"));
  const requirements: Requirement[] = [
    { label: "at least one carrier", done: selected.length > 0 || freshReady },
    { label: "the bid deadline", done: deadline !== "" },
  ];

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="transportId" value={transportId} />
      {state.message ? <Notice>{state.message}</Notice> : null}
      <Wizard
        pending={pending}
        errorSignal={state}
        requirements={requirements}
        submitLabel="Create offer"
        pendingLabel="Creating…"
        cancelHref="/spot"
        steps={[
          {
            id: "carriers",
            title: "Carriers",
            hint: `Offering transport ${transportReference}. Choose who may bid. Nothing is awarded automatically.`,
            done: selected.length > 0 || freshReady,
            children: (
              <Card className="space-y-4 p-5">
                {carriers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No carriers yet.{" "}
                    <a href="/carriers/new" className="underline">
                      Add a carrier
                    </a>
                  </p>
                ) : (
                  <ul className="grid gap-1.5 sm:grid-cols-2">
                    {carriers.map((carrier) => (
                      <li key={carrier.id}>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="carrierId"
                            value={carrier.id}
                            checked={selected.includes(carrier.id)}
                            onChange={(event) =>
                              setSelected((current) =>
                                event.target.checked
                                  ? [...current, carrier.id]
                                  : current.filter((id) => id !== carrier.id),
                              )
                            }
                          />
                          {carrier.name}
                        </label>
                        <input
                          type="hidden"
                          name="carrierName"
                          value={`${carrier.id}|${carrier.name}`}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                <details
                  open={hasFresh || carriers.length === 0}
                  className="group rounded-control border border-dashed border-border"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                    <span>
                      <span className="font-display font-semibold">
                        Invite someone who is not saved yet
                      </span>
                      <span className="ml-2 text-sm text-muted-foreground">
                        Name and e-mail; saved as a carrier
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <div className="space-y-3 px-4 pb-4">
                    {fresh.map((row, index) => (
                      <div key={index} className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor={`new-carrier-name-${index}`}
                            className="mb-1 block text-[13px] font-semibold"
                          >
                            Carrier name
                          </label>
                          <Input
                            id={`new-carrier-name-${index}`}
                            name="newCarrierName"
                            autoComplete="off"
                            value={row.name}
                            onChange={(event) =>
                              setFresh((rows) =>
                                rows.map((r, i) =>
                                  i === index ? { ...r, name: event.target.value } : r,
                                ),
                              )
                            }
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`new-carrier-email-${index}`}
                            className="mb-1 block text-[13px] font-semibold"
                          >
                            E-mail for the link
                          </label>
                          <Input
                            id={`new-carrier-email-${index}`}
                            name="newCarrierEmail"
                            type="email"
                            autoComplete="off"
                            value={row.email}
                            onChange={(event) =>
                              setFresh((rows) =>
                                rows.map((r, i) =>
                                  i === index ? { ...r, email: event.target.value } : r,
                                ),
                              )
                            }
                          />
                        </div>
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">
                      Tick the e-mail option in the next step to send each new carrier its link
                      right away.
                    </p>
                  </div>
                </details>
              </Card>
            ),
          },
          {
            id: "terms",
            title: "Terms",
            hint: "When bids are due, and what you would like to pay.",
            done: deadline !== "",
            children: (
              <Card className="space-y-4 p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="spot-deadline" className="mb-1 block text-[13px] font-semibold">
                      Bids due by (your time zone)
                    </label>
                    <Input
                      id="spot-deadline"
                      name="responseDeadline"
                      type="datetime-local"
                      value={deadline}
                      onChange={(event) => setDeadline(event.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="spot-target" className="mb-1 block text-[13px] font-semibold">
                      Your target price (optional, never shown to carriers)
                    </label>
                    <Input
                      id="spot-target"
                      name="targetPrice"
                      inputMode="decimal"
                      placeholder="$ 0.00"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="sendEmail" />
                  E-mail each carrier its link (to the contact address stored on the carrier)
                </label>
                <div>
                  <label
                    htmlFor="spot-carrier-notes"
                    className="mb-1 block text-[13px] font-semibold"
                  >
                    Information for the carriers (optional, they see it)
                  </label>
                  <textarea
                    id="spot-carrier-notes"
                    name="carrierNotes"
                    rows={3}
                    maxLength={1000}
                    placeholder="For example: tarp needed, dock opens at 7 AM, no help with loading."
                    className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Carriers also see the vehicle type and freight code of the transport, the
                    cities, the time windows, the weight and the pieces. Never the customer or the
                    exact addresses.
                  </p>
                </div>
                <div>
                  <label htmlFor="spot-notes" className="mb-1 block text-[13px] font-semibold">
                    Internal notes (optional)
                  </label>
                  <textarea
                    id="spot-notes"
                    name="notes"
                    rows={2}
                    className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
              </Card>
            ),
          },
        ]}
      />
    </form>
  );
}
