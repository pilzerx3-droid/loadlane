import { Copy, Pencil, Plus } from "lucide-react";
import { z } from "zod";
import { Button, Card, PageHeader } from "@loadlane/ui";
import { apiRequest } from "../lib/api-client";
import { getAuthDeps } from "../lib/deps";
import { documentListSchema } from "../lib/documents";
import { driverLinkListSchema } from "../lib/driver-links";
import { quoteDetailSchema } from "../lib/quotes";
import { trackingLinkListSchema } from "../lib/tracking-links";
import { parsePage } from "../lib/paging";
import { formatUsd, isoToLocalInput } from "@loadlane/shared";
import {
  locationOptionListSchema,
  optionListSchema,
  transportDetailSchema,
  transportListSchema,
  type TransportDetail,
} from "../lib/transport-api";
import {
  carrierByCustomer,
  copyOfTransport,
  emptyTransportForm,
  type TransportFormValues,
} from "../lib/transport-form";
import { requireOrganizationPage, type ActiveViewer } from "../lib/viewer";
import {
  callDetention,
  detentionEnabled,
  driverListSchema,
  transportStopsSchema,
} from "../lib/detention-api";
import { TransportDetentionCard } from "./transport-detention-card";
import { AppShell } from "./app-shell";
import { DocumentsCard } from "./documents-card";
import { DriverLinksCard } from "./driver-links-card";
import { EtaCard, etaSchema } from "./eta-card";
import { LastPositionCard } from "./last-position-card";
import { ForbiddenNotice, Notice } from "./notices";
import { OrderIntake } from "./order-intake";
import { TrackingLinksCard } from "./tracking-links-card";
import { TransportForm, type Option } from "./transport-form";
import { TransportImportForm } from "./transport-import-form";
import { TransportDetailView, TransportStatusBadge, TransportsList } from "./transport-views";

const PAGE_SIZE = 25;
// The selects of the form list up to this many records. Larger lists need a search field (later).
const OPTION_LIMIT = 100;

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function call<S extends z.ZodType>(viewer: ActiveViewer, path: string, schema: S) {
  return apiRequest({
    apiUrl: getAuthDeps().config.apiUrl,
    accessToken: viewer.accessToken,
    organizationId: viewer.active.id,
    path,
    schema,
  });
}

const PROBLEMS: Record<string, string> = {
  invalid_transition: "That status change is not possible from the current status.",
  carrier_required: "Choose a carrier (edit the transport) before assigning it.",
  forbidden: "You do not have permission to change this transport.",
  not_found: "This transport no longer exists.",
  unavailable: "The status could not be changed right now. Please try again in a moment.",
  document_missing: "Choose a file to upload.",
  document_unsupported: "Only PDF, JPEG, PNG, WebP and HEIC files can be uploaded.",
  document_too_large: "That file is larger than 10 MB.",
  document_storage_unavailable:
    "File storage is not set up on this server, so nothing can be uploaded yet.",
  document_forbidden: "You do not have permission to change documents.",
  document_not_found: "That document or transport no longer exists.",
  document_unavailable: "The document could not be saved right now. Please try again in a moment.",
  created_from_text:
    "Created from the pasted e-mail. Please check the details below before you go on.",
  driver_link_forbidden: "You do not have permission to change Driver Links.",
  driver_link_not_found: "That Driver Link no longer exists.",
  driver_link_unavailable: "The Driver Link could not be changed right now. Please try again.",
};

export async function TransportsListPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { viewer, allowed } = await requireOrganizationPage("transport:read");
  const params = await searchParams;
  const page = parsePage(params["page"]);
  const q = first(params["q"]).trim().slice(0, 100);
  const status = first(params["status"]);
  const equipment = first(params["equipment"]);
  const transportMode = first(params["transportMode"]);
  const canManage = viewer.active.permissions.includes("transport:manage");

  let content;
  if (!allowed) {
    content = <ForbiddenNotice />;
  } else {
    const query = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String((page - 1) * PAGE_SIZE),
    });
    if (q) query.set("q", q);
    if (status) query.set("status", status);
    if (equipment) query.set("equipment", equipment);
    if (transportMode) query.set("transportMode", transportMode);
    const result = await call(viewer, `/v1/transports?${query.toString()}`, transportListSchema);
    content = result.ok ? (
      <TransportsList
        items={result.data.items}
        total={result.data.page.total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q}
        status={status}
        equipment={equipment}
        transportMode={transportMode}
        canManage={canManage}
      />
    ) : result.status === 400 ? (
      <Notice>That filter is not valid. Clear the search and try again.</Notice>
    ) : result.status === 403 ? (
      <ForbiddenNotice />
    ) : (
      <Notice>The transports could not be loaded right now. Please try again in a moment.</Notice>
    );
  }

  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Transports"
        description={`Shipments of ${viewer.active.name}`}
        actions={
          allowed && canManage ? (
            <div className="flex gap-2">
              <Button asChild variant="outline">
                <a href="/transports/import">Import CSV</a>
              </Button>
              <Button asChild>
                <a href="/transports/new">
                  <Plus aria-hidden="true" /> New transport (paste an e-mail)
                </a>
              </Button>
            </div>
          ) : undefined
        }
      />
      {content}
    </AppShell>
  );
}

function valuesOf(transport: TransportDetail): TransportFormValues {
  return {
    customerId: transport.customer.id,
    carrierId: transport.carrier?.id ?? "",
    driverId: transport.driver?.id ?? "",
    quoteId: "",
    customerReference: transport.customerReference ?? "",
    purchaseOrder: transport.purchaseOrder ?? "",
    weightLb: transport.weightLb === null ? "" : String(transport.weightLb),
    pieces: transport.pieces === null ? "" : String(transport.pieces),
    notes: transport.notes ?? "",
    equipment: transport.equipment ?? "",
    transportMode: transport.transportMode ?? "",
    freightCode: transport.freightCode ?? "",
    stops: transport.stops.map((stop) => ({
      type: stop.type,
      locationId: stop.location.id,
      start: isoToLocalInput(stop.windowStart, stop.location.timezone),
      end: isoToLocalInput(stop.windowEnd, stop.location.timezone),
      reference: stop.reference ?? "",
    })),
  };
}

/** The form to create a transport (`id` undefined) or to change one. */
export async function TransportFormPage({
  id,
  quoteId,
  copyId,
}: {
  id?: string;
  quoteId?: string;
  /** Start a new transport as a copy of this one (places, customer, carrier and load; not references or times). */
  copyId?: string;
}) {
  const { viewer, allowed } = await requireOrganizationPage("transport:manage");
  const title = id === undefined ? "New transport" : "Edit transport";

  let content;
  if (!allowed) {
    content = <ForbiddenNotice />;
  } else {
    const [customers, carriers, locations, existing] = await Promise.all([
      call(viewer, `/v1/customers?limit=${OPTION_LIMIT}`, optionListSchema),
      call(viewer, `/v1/carriers?limit=${OPTION_LIMIT}`, optionListSchema),
      call(viewer, `/v1/locations?limit=${OPTION_LIMIT}`, locationOptionListSchema),
      id === undefined
        ? Promise.resolve(undefined)
        : call(viewer, `/v1/transports/${id}`, transportDetailSchema),
    ]);
    if (!customers.ok || !carriers.ok || !locations.ok) {
      content = (
        <Notice>
          The customers, carriers or locations could not be loaded. You may not have permission to
          read all of them, or the service is unavailable. Please try again in a moment.
        </Notice>
      );
    } else if (existing && !existing.ok) {
      content = <Notice>This transport does not exist or could not be loaded.</Notice>;
    } else if (existing?.ok && !existing.data.editable) {
      content = (
        <Notice>
          This transport is already on the road and can no longer be edited.{" "}
          <a href={`/transports/${existing.data.id}`} className="underline">
            Back to the transport
          </a>
        </Notice>
      );
    } else if (customers.data.items.length === 0 || locations.data.items.length === 0) {
      content = (
        <Notice>
          A transport needs a customer and locations.{" "}
          {customers.data.items.length === 0 ? (
            <a href="/customers/new" className="underline">
              Add a customer
            </a>
          ) : (
            <a href="/locations/new" className="underline">
              Add a location
            </a>
          )}{" "}
          first.
        </Notice>
      );
    } else {
      const options = (items: { id: string; name: string }[]): Option[] =>
        items.map((item) => ({ id: item.id, label: item.name }));
      // A transport made from an accepted quote starts with the customer and a reference to the quote.
      let initial = existing?.ok ? valuesOf(existing.data) : emptyTransportForm();
      if (id === undefined && quoteId && viewer.active.permissions.includes("quote:read")) {
        const quote = await call(
          viewer,
          `/v1/quotes/${encodeURIComponent(quoteId)}`,
          quoteDetailSchema,
        );
        if (quote.ok && quote.data.status === "accepted" && quote.data.transport === null) {
          initial = {
            ...initial,
            customerId: quote.data.customer.id,
            customerReference: quote.data.reference,
            notes: `From quote ${quote.data.reference} (${formatUsd(quote.data.priceCents)}) for ${quote.data.calculationName}`,
            quoteId: quote.data.id,
          };
        }
      }
      // A copy of an existing transport keeps who, what and where; times and references start fresh.
      let copiedFrom: string | undefined;
      if (id === undefined && quoteId === undefined && copyId) {
        const source = await call(
          viewer,
          `/v1/transports/${encodeURIComponent(copyId)}`,
          transportDetailSchema,
        );
        if (source.ok) {
          initial = copyOfTransport(valuesOf(source.data));
          copiedFrom = source.data.reference;
        }
      }
      // Offer the carrier used last for a customer (only when creating; never overrides a choice).
      const recent =
        id === undefined
          ? await call(viewer, "/v1/transports?limit=100", transportListSchema)
          : undefined;
      const carrierSuggestions = recent?.ok ? carrierByCustomer(recent.data.items) : {};
      // Drivers are part of Loadlane Detention: the field appears only when that module is on.
      const driverList =
        detentionEnabled(viewer) && viewer.active.permissions.includes("detention:read")
          ? await call(viewer, "/v1/detention/drivers", driverListSchema)
          : undefined;
      const drivers: Option[] = driverList?.ok
        ? driverList.data.items
            .filter((driver) => !driver.archived || driver.id === initial.driverId)
            .map((driver) => ({ id: driver.id, label: driver.name }))
        : [];
      content = (
        <>
          {copiedFrom ? (
            <div className="mb-5">
              <Notice>
                This is a copy of {copiedFrom}. Customer, carrier, places and load were copied.
                Reference numbers, the driver and the times were not: check the times below.
              </Notice>
            </div>
          ) : null}
          {id === undefined && quoteId === undefined && !copiedFrom ? (
            <>
              <OrderIntake
                customers={options(customers.data.items)}
                locations={locations.data.items.map((item) => ({
                  id: item.id,
                  label: `${item.name} (${item.city}, ${item.state})`,
                  timezone: item.timezone,
                }))}
              />
              <h2 id="manual" className="mt-10 mb-4 scroll-mt-6 text-xl font-semibold">
                Or fill in the form by hand
              </h2>
            </>
          ) : null}
          <TransportForm
            id={id ?? ""}
            values={initial}
            customers={options(customers.data.items)}
            carriers={options(carriers.data.items)}
            locations={locations.data.items.map((item) => ({
              id: item.id,
              label: `${item.name} (${item.city}, ${item.state})`,
              state: item.state,
            }))}
            carrierSuggestions={carrierSuggestions}
            drivers={drivers}
          />
        </>
      );
    }
  }

  return (
    <AppShell viewer={viewer}>
      <PageHeader title={title} />
      {content}
    </AppShell>
  );
}

export async function TransportDetailPage({ id, problem }: { id: string; problem: string }) {
  const { viewer, allowed } = await requireOrganizationPage("transport:read");
  const canManage = viewer.active.permissions.includes("transport:manage");

  if (!allowed) {
    return (
      <AppShell viewer={viewer}>
        <PageHeader title="Transport" />
        <ForbiddenNotice />
      </AppShell>
    );
  }
  const result = await call(viewer, `/v1/transports/${id}`, transportDetailSchema);
  if (!result.ok) {
    return (
      <AppShell viewer={viewer}>
        <PageHeader title="Transport" />
        <Notice>
          {result.status === 404 || result.status === 400
            ? "This transport does not exist."
            : "The transport could not be loaded right now. Please try again in a moment."}{" "}
          <a href="/transports" className="underline">
            Back to all transports
          </a>
        </Notice>
      </AppShell>
    );
  }
  const transport = result.data;
  const canReadDocuments = viewer.active.permissions.includes("document:read");
  const documents = canReadDocuments
    ? await call(viewer, `/v1/transports/${id}/documents`, documentListSchema)
    : undefined;
  const driverLinks = await call(viewer, `/v1/transports/${id}/driver-links`, driverLinkListSchema);
  const trackingLinks = await call(
    viewer,
    `/v1/transports/${id}/tracking-links`,
    trackingLinkListSchema,
  );
  const eta = await call(viewer, `/v1/transports/${id}/eta`, etaSchema);
  // The customer's contact address becomes the default recipient of the tracking link, so the link
  // goes out by e-mail as soon as it is created.
  const customerContact = viewer.active.permissions.includes("customer:read")
    ? await call(
        viewer,
        `/v1/customers/${encodeURIComponent(transport.customer.id)}`,
        z.looseObject({ contactEmail: z.string().nullable() }),
      )
    : undefined;
  const detentionStops =
    detentionEnabled(viewer) && viewer.active.permissions.includes("detention:read")
      ? await callDetention(viewer, `/v1/detention/transports/${id}`, transportStopsSchema)
      : undefined;
  const timeZone = transport.stops[0]?.location.timezone ?? "UTC";
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title={transport.reference}
        description={<TransportStatusBadge status={transport.status} />}
        actions={
          <div className="flex flex-wrap gap-2">
            {viewer.active.permissions.includes("spot:manage") &&
            (transport.status === "created" || transport.status === "planned") ? (
              <Button asChild variant="outline">
                <a href={`/spot/new?transport=${transport.id}`}>Offer to carriers</a>
              </Button>
            ) : null}
            {canManage ? (
              <Button asChild variant="outline">
                <a href={`/transports/new?copy=${transport.id}`}>
                  <Copy aria-hidden="true" /> Duplicate
                </a>
              </Button>
            ) : null}
            {canManage && transport.editable ? (
              <Button asChild variant="outline">
                <a href={`/transports/${transport.id}/edit`}>
                  <Pencil aria-hidden="true" /> Edit
                </a>
              </Button>
            ) : null}
          </div>
        }
      />
      {problem && PROBLEMS[problem] ? (
        <div className="mb-5">
          <Notice>{PROBLEMS[problem]}</Notice>
        </div>
      ) : null}
      <nav aria-label="On this page" className="mb-5 flex flex-wrap gap-2 text-sm">
        {[
          ["#files", "Files"],
          ["#details", "Details"],
          ["#stops", "Stops"],
          ["#links", "Links"],
          ["#history", "History"],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            className="rounded-full border border-border px-3 py-1 font-medium text-muted-foreground hover:border-muted-foreground hover:text-foreground"
          >
            {label}
          </a>
        ))}
      </nav>
      {documents?.ok ? (
        <div className="mb-5">
          <DocumentsCard
            transportId={transport.id}
            documents={documents.data.items}
            canManage={viewer.active.permissions.includes("document:manage")}
            timeZone={transport.stops[0]?.location.timezone ?? "UTC"}
          />
        </div>
      ) : documents ? (
        <div className="mb-5">
          <Notice>The documents could not be loaded right now.</Notice>
        </div>
      ) : null}
      <TransportDetailView transport={transport} canManage={canManage} />
      <div className="mt-5">
        <LastPositionCard position={transport.lastPosition} timeZone={timeZone} now={new Date()} />
      </div>
      {eta.ok ? (
        <div className="mt-5">
          <EtaCard
            eta={eta.data}
            windowEnd={transport.stops.at(-1)?.windowEnd ?? null}
            timeZone={timeZone}
            now={new Date()}
          />
        </div>
      ) : null}
      {detentionStops?.ok ? (
        <div className="mt-5">
          <TransportDetentionCard stops={detentionStops.data.items} />
        </div>
      ) : null}
      <details id="links" className="group mt-5 scroll-mt-6 rounded-card border border-border">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="font-display text-lg font-semibold tracking-tight">
              Links for drivers and customers
            </span>
            <span className="ml-2 text-sm text-muted-foreground">
              Create the driver link and the tracking link here
            </span>
          </span>
          <span
            aria-hidden="true"
            className="text-2xl leading-none text-muted-foreground transition-transform group-open:rotate-45"
          >
            +
          </span>
        </summary>
        <div className="px-5 pb-5">
          {driverLinks.ok ? (
            <div className="mt-5">
              <DriverLinksCard
                transportId={transport.id}
                links={driverLinks.data.items}
                canManage={canManage}
                timeZone={timeZone}
              />
            </div>
          ) : (
            <div className="mt-5">
              <Notice>The Driver Links could not be loaded right now.</Notice>
            </div>
          )}
          {trackingLinks.ok ? (
            <div className="mt-5">
              <TrackingLinksCard
                transportId={transport.id}
                links={trackingLinks.data.items}
                canManage={canManage}
                timeZone={timeZone}
                customerEmail={customerContact?.ok ? customerContact.data.contactEmail : null}
              />
            </div>
          ) : (
            <div className="mt-5">
              <Notice>The customer tracking links could not be loaded right now.</Notice>
            </div>
          )}
        </div>
      </details>
    </AppShell>
  );
}

/** The page to check and import a CSV file of transports. */
export async function TransportImportPage() {
  const { viewer, allowed } = await requireOrganizationPage("transport:manage");
  return (
    <AppShell viewer={viewer}>
      <PageHeader
        title="Import transports"
        description="Create many transports from a CSV file"
        actions={
          <Button asChild variant="outline">
            <a href="/transport-import-template.csv" download>
              Download template
            </a>
          </Button>
        }
      />
      {allowed ? (
        <div className="space-y-5">
          <Card className="p-5 text-sm">
            <p>
              One row per transport with a pickup and a delivery. Customers, carriers and locations
              are matched by name against your active records; nothing is created for you. Required
              columns: <code>customer</code>, <code>pickup_location</code>,{" "}
              <code>pickup_start</code>, <code>pickup_end</code>, <code>delivery_location</code>,{" "}
              <code>delivery_start</code>, <code>delivery_end</code>. Optional:{" "}
              <code>customer_reference</code>, <code>purchase_order</code>, <code>weight_lb</code>,{" "}
              <code>pieces</code>, <code>carrier</code>, <code>notes</code>.
            </p>
            <p className="mt-2 text-muted-foreground">
              Times are local at each location, as <code>2026-12-01 14:30</code> or{" "}
              <code>12/01/2026 2:30 PM</code>. A customer reference that already exists for the same
              customer is reported as a duplicate. At most 200 rows at a time.
            </p>
          </Card>
          <TransportImportForm />
        </div>
      ) : (
        <ForbiddenNotice />
      )}
    </AppShell>
  );
}
