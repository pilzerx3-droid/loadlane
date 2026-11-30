import type { Metadata } from "next";
import { Button, PageHeader } from "@loadlane/ui";
import { AppShell } from "../../../components/app-shell";
import { ForbiddenNotice } from "../../../components/notices";
import { OrderIntake } from "../../../components/order-intake";
import { requireOrganizationPage } from "../../../lib/viewer";

export const metadata: Metadata = { title: "Create from text" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { viewer, allowed } = await requireOrganizationPage("transport:manage");
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Create a transport from text"
        description="Paste an order e-mail. AI reads it, you check it, one click creates the transport."
        actions={
          <Button asChild variant="outline">
            <a href="/transports">Back to transports</a>
          </Button>
        }
      />
      {allowed ? <OrderIntake /> : <ForbiddenNotice />}
    </AppShell>
  );
}
