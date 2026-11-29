# ADR 0024: SAP connection path

Status: Accepted

## Context

SAP S/4HANA is the most important integration case (masterprompt), but there is no SAP test system, and SAP landscapes differ per customer. A fake connector shown in a pitch would break the rule that no integration is claimed without a test (non-negotiable 7), and field names or interface choices cannot be guessed (non-negotiable 8).

## Decision

1. **Two stages.** Stage one, available now: a customer's integration team or middleware connects to Loadlane's own idempotent integration API (ADR 0020) and webhooks (ADR 0022); the guide is `docs/integrations/sap.md`. Stage two: a Loadlane-side SAP connector, built against a customer's approved interface once a test system exists.
2. **No simulated SAP.** No mock SAP source is shipped for demonstrations. Demo data, when added, is labeled as sample data and never as coming from SAP.
3. **The connector will not assume field names.** It will use a per-customer mapping and an interface chosen by the customer (OData, IDoc, RFC/BAPI or file).
4. **Pilot checklist** (contact, test system, technical user, sample documents, mapping, retry and duplicate rules) is part of the guide and of the sales process.

## Consequences

- The pitch can say: connected to any ERP through a documented API today, SAP connector with the first pilot customer.
- Stage two starts with a pilot, not before. No dead code for an interface nobody confirmed.
