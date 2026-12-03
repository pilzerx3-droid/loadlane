"use client";

import { useActionState } from "react";
import { Button, Input, Fold } from "@loadlane/ui";
import { saveAlertMailAction, type AlertMailState } from "../app/alert-mail-actions";
import type { AlertMailSettings } from "../lib/alert-mail";
import { Notice } from "./notices";

/** One address that gets a mail about new transport alerts. */
export function AlertMailView({ settings }: { settings: AlertMailSettings }) {
  const [state, action, pending] = useActionState(saveAlertMailAction, {} as AlertMailState);
  return (
    <Fold title="Alert e-mail">
      <p className="text-sm text-muted-foreground">
        Loadlane checks for new transport alerts every few minutes and sends one e-mail with all of
        them to this address, for example a dispatch inbox. Each alert condition is mailed once per
        transport. The mail names the transport and the customer, never prices.
      </p>
      {!settings.mailConfigured ? (
        <Notice>
          This server has no mail server set up yet, so nothing is sent. The setting is saved and
          starts working once mail is configured.
        </Notice>
      ) : null}
      <form action={action} className="space-y-3">
        {state.message ? <Notice>{state.message}</Notice> : null}
        {state.saved ? (
          <p className="text-sm text-success" aria-live="polite">
            Saved.
          </p>
        ) : null}
        <div>
          <label htmlFor="alert-recipient" className="mb-1 block text-[13px] font-semibold">
            Send alert e-mail to
          </label>
          <Input
            id="alert-recipient"
            name="recipient"
            type="email"
            defaultValue={settings.recipient ?? ""}
            placeholder="dispatch@example.com"
            autoComplete="off"
            required
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={settings.enabled} />
          Send alert e-mail
        </label>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </form>
    </Fold>
  );
}
