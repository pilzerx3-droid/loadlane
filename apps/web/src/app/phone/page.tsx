import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@loadlane/ui";
import { TRANSPORT_STATUSES } from "@loadlane/shared";
import { AppShell } from "../../components/app-shell";
import {
  Notice,
  NotConfiguredScreen,
  ProblemScreen,
  SignedOutScreen,
} from "../../components/notices";
import { PhoneCode } from "../../components/phone-code";
import { apiRequest } from "../../lib/api-client";
import { getAuthDeps } from "../../lib/deps";
import { handoffEnabled } from "../../lib/phone-handoff";
import { transportListSchema } from "../../lib/transport-api";
import { getViewer } from "../../lib/viewer";

export const metadata: Metadata = { title: "Phone" };
export const dynamic = "force-dynamic";

// A Driver Link can be made for any transport that is not finished.
const OPEN_STATUSES = TRANSPORT_STATUSES.filter(
  (status) => status !== "cancelled" && status !== "completed",
);

export default async function PhonePage() {
  const result = await getViewer();
  if (result === "not_configured") return <NotConfiguredScreen />;
  if (result.kind === "signed_out") return <SignedOutScreen error={undefined} />;
  if (result.kind === "problem") return <ProblemScreen problem={result.problem} />;
  const { viewer } = result;
  if (!viewer.active) redirect("/onboarding");

  const enabled = handoffEnabled();
  const canCreateDriverCodes = viewer.active.permissions.includes("transport:manage");
  const transports =
    enabled && canCreateDriverCodes
      ? await apiRequest({
          apiUrl: getAuthDeps().config.apiUrl,
          accessToken: viewer.accessToken,
          organizationId: viewer.active.id,
          path: `/v1/transports?limit=50&status=${OPEN_STATUSES.join(",")}`,
          schema: transportListSchema,
        })
      : undefined;
  const choices = transports?.ok
    ? transports.data.items.map((item) => ({
        id: item.id,
        label: `${item.reference} · ${item.origin.city}, ${item.origin.state} to ${item.destination.city}, ${item.destination.state} · ${item.customer.name}`,
      }))
    : [];

  return (
    <AppShell viewer={{ ...viewer, active: viewer.active }}>
      <PageHeader title="Phone" description="Use Loadlane in Expo Go on your iPhone" />
      {enabled ? (
        <PhoneCode transports={choices} canCreateDriverCodes={canCreateDriverCodes} />
      ) : (
        <Notice>
          Phone sign-in is switched off. It is for development only: start the web app with{" "}
          <code className="font-mono">node scripts/web-lan.ts</code> to use it.
        </Notice>
      )}
    </AppShell>
  );
}
