# ADR 0025: Equipment, mode of transport and freight codes

Status: Accepted (code letters other than TL and the mode digit 02 are proposed defaults, see below)

## Context

Customers move freight in different ways: tank containers and tank trucks for loose liquid or powder goods, trucks for packaged goods, intermodal containers, combined road and rail transport, and air freight. Dispatchers also use short codes for a freight type, for example `TLDE02`: tank container (TL) in Germany (DE) by road (02). Loadlane is US-first, but the same organization may ship in other countries.

## Decision

1. **Three optional fields on a transport:** `equipment`, `transportMode` and `freightCode`. Stored as text on `transport` with CHECK constraints (no new enum type, so a value can be added with a small migration).
2. **Equipment:** `tank_container`, `tank_truck`, `packaged_truck`, `container`, `air_cargo`. **Mode:** `rail`, `road`, `combined` (road and rail), `air`. Each equipment lists the modes it may use (`EQUIPMENT_MODES`): a tank truck is road only, air cargo is air only.
3. **Freight code format:** two letters equipment, two letters country (ISO 3166-1 alpha-2 style, not checked against the full list), two digits mode. The code is the shorthand; equipment and mode are the structured values. A code fills equipment and mode. If either is also sent it must agree with the code, otherwise the API answers 400 with the field path. Without a code, equipment and mode stand alone.
4. **One definition:** `packages/shared/src/freight-code.ts` (parse, compose, describe, resolve). The API, the CSV import (column `freight_code`) and the web form use it.
5. **Where it shows:** transport form (typing a code fills the two selects; changing a select rebuilds the code with the same country), list column and filters (equipment, mode, search by code), detail page, API and webhooks payload fields, CSV import.

## Assumptions to confirm

Given by the product owner: `TL` = tank container, `02` = road. Proposed by us and open for confirmation: `TT` tank truck, `PT` truck for packaged goods, `CT` intermodal container or swap body, `AC` air cargo; `01` rail, `03` combined, `04` air. If the company already has a code list, it replaces these defaults in `freight-code.ts` (one place); stored codes then need a data check. Per-organization code lists are not built yet.

## Consequences

- Rail, combined and air are labels for now. Routing, ETA and tracking still assume road transport with a driver position; for rail and air they are not applicable and are not simulated.
- Tariffs and calculations do not yet depend on equipment or mode.
