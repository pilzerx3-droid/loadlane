# ADR 0027: Automation and AI

Status: Accepted (first step). Builds on ADR 0021 (outside services behind interfaces) and ADR 0026 (Detention).

## Goal

Less manual work means fewer mistakes. But an automatic wrong action is worse than a manual one, so
Loadlane automates in two layers with different rules.

## Rules

1. **Code before AI.** Whatever a fixed rule can do reliably (a calculation, a status that follows from
   recorded events, a draft that follows from data) is done by code, never by a model.
2. **A model only reads.** A language model turns unstructured text into structured fields. It never
   decides, sends, awards, prices or changes a status. Its answer is validated by a schema, every value is
   matched to the organization's own records by code, and a value the text does not contain stays empty and
   becomes a warning. A person reviews the draft and presses Create.
3. **Automatic actions are drafts and are visible.** They are off by default per organization
   (`automation_setting`, forced RLS, changed by `detention:manage`), they never send anything outside
   the company, and every one says so in the record's history and in the audit log (`automatic: true`).
4. **Outside services sit behind an interface** (`AiProvider`, like mail and maps). Without a key every call
   answers `503 ai_not_configured`; nothing is simulated. Tests use `MemoryAiProvider` (MOCK).
5. **Privacy.** Only the text a person pastes goes to the AI service. No driver positions, no
   documents, no customer lists. The text is not stored by Loadlane; the audit entry records only that a
   reading happened (length, stops, warnings). The key lives in `.env` (`ANTHROPIC_API_KEY`).

## What exists

- **Create from text** (`POST /v1/intake/transport`, `/transports/from-text`, needs `transport:manage`):
  order e-mail to a draft transport; customer and places are matched to saved ones, times are read in the
  place's own time zone, freight code and vehicle are checked with `resolveFreight`. A complete draft is
  created with the normal transport endpoint, so all existing validation applies. An incomplete draft says
  what is missing and offers the manual form.
- **Automatic draft detention claims** (`GET/PUT /v1/automation`, switch on the Detention settings page):
  a minute-by-minute run makes one draft claim for each stop the truck left with billable time. It never
  sends the claim and never touches a stop that already has one.

- **Read a carrier's reply** (`POST /v1/spot-tenders/:id/read-reply`, card on the offer page, needs
  `spot:manage`): the model extracts carrier, a price and its basis, and whether the carrier declined.
  Code matches the carrier only among those invited to this offer and accepts only a clear total in US
  dollars; rates per mile or hour, other currencies and unclear prices become warnings, never a bid. The
  page pre-fills the existing "Enter a bid" form, so a person checks and confirms the price. Awarding is
  untouched.

## Not verified

The Anthropic adapter was tested against a local stub of the documented Messages API only; it has not
been run against the live service. Reading quality on real order e-mails is unmeasured. The first real
run needs a key and a handful of real (anonymized) order texts, then the system prompt should be tuned.

## Candidates for the next steps (not built)

- Read order PDFs and attachments (needs file handling and a decision on what may leave the company).
- Suggest a freight code, a carrier or a price from history (suggestion only).
- Auto-assign the driver link and tracking link when a transport is assigned.
- Remind about claims waiting more than 30 days; mail them only after the owner's explicit rule.
- Delay and ETA predictions are routing, not AI: stay with the routing provider.
