"use client";

import { useActionState } from "react";
import { Button, Card, CardHeader, CardTitle } from "@loadlane/ui";
import { createPhoneCodeAction, type PhoneCodeState } from "../app/phone-actions";
import { Notice } from "./notices";

/** Development only (ADR 0031): a one-time code that signs the phone app in as the person using this page. */
export function PhoneCode() {
  const [state, action, pending] = useActionState(
    () => createPhoneCodeAction(),
    {} as PhoneCodeState,
  );
  return (
    <Card className="space-y-4 p-5">
      <CardHeader>
        <CardTitle>Sign in on your phone</CardTitle>
      </CardHeader>
      <p className="text-sm text-muted-foreground">
        Open the Loadlane app in Expo Go, choose &quot;Sign in with code&quot; and type the code
        below. The code works once and for two minutes. The phone then has its own session with the
        same access as you, until your sign-in runs out. This exists only for development on your
        own network.
      </p>
      {state.message ? <Notice>{state.message}</Notice> : null}
      {state.code ? (
        <div aria-live="polite">
          <p className="font-mono text-4xl font-semibold tracking-widest">{state.code}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Valid for {state.expiresInSeconds} seconds, one use.
          </p>
        </div>
      ) : null}
      <form action={action}>
        <Button type="submit" variant="solid" disabled={pending}>
          {pending ? "Creating…" : state.code ? "New code" : "Create a code"}
        </Button>
      </form>
    </Card>
  );
}
