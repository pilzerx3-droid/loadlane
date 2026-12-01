"use client";

import { useActionState, useState } from "react";
import { Button, Card, CardHeader, CardTitle, NativeSelect } from "@loadlane/ui";
import { createPhoneCodeAction, type PhoneCodeState } from "../app/phone-actions";
import { Notice } from "./notices";

export interface TransportChoice {
  id: string;
  label: string;
}

/**
 * Development only (ADR 0031): a one-time code for the phone app. A dispatcher code signs the phone in
 * as the person using this page and opens the dashboard; a driver code opens the driver app for one
 * transport, without any sign-in.
 */
export function PhoneCode({
  transports,
  canCreateDriverCodes,
}: {
  transports: TransportChoice[];
  canCreateDriverCodes: boolean;
}) {
  const [state, action, pending] = useActionState(createPhoneCodeAction, {} as PhoneCodeState);
  const [role, setRole] = useState<"dispatcher" | "driver">("dispatcher");
  return (
    <Card className="space-y-4 p-5">
      <CardHeader>
        <CardTitle>Open Loadlane on your phone</CardTitle>
      </CardHeader>
      <p className="text-sm text-muted-foreground">
        Open the Loadlane app in Expo Go, tap &quot;Code&quot; and type the code. A code works once
        and for two minutes. This exists only for development on your own network.
      </p>
      <form action={action} className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-[13px] font-semibold">Who is it for?</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="role"
              value="dispatcher"
              checked={role === "dispatcher"}
              onChange={() => setRole("dispatcher")}
              className="mt-1"
            />
            <span>
              <span className="font-medium">Dispatcher</span>
              <br />
              <span className="text-muted-foreground">
                The phone signs in with your access and opens the dashboard.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="role"
              value="driver"
              checked={role === "driver"}
              onChange={() => setRole("driver")}
              disabled={!canCreateDriverCodes}
              className="mt-1"
            />
            <span>
              <span className="font-medium">Driver</span>
              <br />
              <span className="text-muted-foreground">
                The phone opens the driver app for one transport. It gets no access to the
                dashboard.
                {canCreateDriverCodes ? "" : " Your roles do not allow creating Driver Links."}
              </span>
            </span>
          </label>
        </fieldset>
        {role === "driver" ? (
          <div>
            <label htmlFor="phone-transport" className="mb-1 block text-[13px] font-semibold">
              Transport
            </label>
            {transports.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                There is no open transport yet. Create one first.
              </p>
            ) : (
              <NativeSelect id="phone-transport" name="transportId" required defaultValue="">
                <option value="" disabled>
                  Choose a transport…
                </option>
                {transports.map((transport) => (
                  <option key={transport.id} value={transport.id}>
                    {transport.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
        ) : null}
        {state.message ? <Notice>{state.message}</Notice> : null}
        {state.code ? (
          <div aria-live="polite">
            <p className="font-mono text-4xl font-semibold tracking-widest">{state.code}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {state.role === "driver"
                ? "Opens the driver app. The driver still sees the consent screen before any position is shared."
                : "Opens the dashboard as you."}{" "}
              Valid for {state.expiresInSeconds} seconds, one use.
            </p>
          </div>
        ) : null}
        <Button
          type="submit"
          variant="solid"
          disabled={pending || (role === "driver" && transports.length === 0)}
        >
          {pending ? "Creating…" : state.code ? "New code" : "Create a code"}
        </Button>
      </form>
    </Card>
  );
}
