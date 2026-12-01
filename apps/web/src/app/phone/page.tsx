import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@loadlane/ui";
import { AppShell } from "../../components/app-shell";
import {
  Notice,
  NotConfiguredScreen,
  ProblemScreen,
  SignedOutScreen,
} from "../../components/notices";
import { PhoneCode } from "../../components/phone-code";
import { handoffEnabled } from "../../lib/phone-handoff";
import { getViewer } from "../../lib/viewer";

export const metadata: Metadata = { title: "Phone" };
export const dynamic = "force-dynamic";

export default async function PhonePage() {
  const result = await getViewer();
  if (result === "not_configured") return <NotConfiguredScreen />;
  if (result.kind === "signed_out") return <SignedOutScreen error={undefined} />;
  if (result.kind === "problem") return <ProblemScreen problem={result.problem} />;
  const { viewer } = result;
  if (!viewer.active) redirect("/onboarding");
  return (
    <AppShell viewer={{ ...viewer, active: viewer.active }}>
      <PageHeader title="Phone" description="Use Loadlane in Expo Go on your iPhone" />
      {handoffEnabled() ? (
        <PhoneCode />
      ) : (
        <Notice>
          Phone sign-in is switched off. It is for development only: start the web app with{" "}
          <code className="font-mono">node scripts/web-lan.ts</code> to use it.
        </Notice>
      )}
    </AppShell>
  );
}
