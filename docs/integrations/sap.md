# Connecting SAP to Loadlane

Status: guide for pilots. No SAP system has been connected yet. Nothing here claims a working SAP connection.

## What exists today

Loadlane has its own integration API (ADR 0020). Any system that can send JSON over HTTPS can use it:

- `GET /v1/integration/lookups/{customers|carriers|locations}` lists the ids of master data (scope `lookup:read`).
- `POST /v1/integration/transports` creates a transport (scope `transport:write`). The call is safe to repeat: it carries an `externalId` (for SAP, the delivery or shipment number), and sending the same content again returns the same transport. The same `externalId` with different content answers `409 external_id_conflict`.
- Outgoing webhooks tell the other system about status changes of transports, quotes and spot offers (ADR 0022).
- A CSV import for transports exists in the web app (`/transports/import`).

Keys are created by an administrator on the Integrations page, shown once, and can be revoked at any time.

## What a SAP connection needs

Loadlane does not guess how a customer's SAP is set up (ADR 0009). SAP landscapes differ in version, enabled interfaces and authorizations. For a pilot the customer decides, with their SAP team:

1. **Which documents** become transports (for example outbound deliveries or shipments).
2. **Which interface** delivers them. Typical choices are an OData service, an IDoc, an RFC or BAPI call, or a file export; which one is available and approved is the customer's decision.
3. **Who calls Loadlane.** Either the customer's integration team or middleware calls `POST /v1/integration/transports`, or Loadlane builds a connector that reads the approved interface. The first is possible today; the second needs a test system.
4. **Mapping.** Which SAP fields fill customer, pickup and delivery places, appointment windows, weight and references. Places need a time zone, because Loadlane shows times in the time zone of each stop.
5. **Status back to SAP.** Via webhooks to their middleware. Writing into SAP is the customer's side.

## What we need from a pilot customer

- A named contact in the SAP team and a test (sandbox or quality) system.
- A technical user with read access to the agreed interface only.
- The agreed document type, a few real sample documents (anonymized is fine) and the field mapping.
- Their rules for retries, duplicates and corrections (a changed delivery after it was sent).

## What Loadlane will build once a test system exists

A connector module beside the integration API that reads the agreed interface, maps fields with a per-customer mapping, creates transports through the same idempotent path, and keeps a sync log with counts and errors. Until it has run against a real test system it must be described as "built, not verified against SAP".

## For a first demonstration without SAP

Say plainly that SAP is the customer's system and that the integration API and CSV import are what exist today. Do not present sample data as coming from SAP.
