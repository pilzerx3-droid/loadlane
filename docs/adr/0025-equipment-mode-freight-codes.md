# ADR 0025: Equipment, mode of transport and freight codes

Status: Accepted (letters adapted to the US market on 2026-11-30; digits other than 02 are proposed defaults, see below)

## Context

Customers move freight in different ways: tank containers and tank trucks for loose liquid or powder goods, trucks for packaged goods, intermodal containers, combined road and rail transport, and air freight. Dispatchers also use short codes for a freight type, for example `ITTX02`: ISO tank container (IT) in Texas (TX) by truck (02). Loadlane is US-first, but the same organization may ship in other countries.

## Decision

1. **Three optional fields on a transport:** `equipment`, `transportMode` and `freightCode`. Stored as text on `transport` with CHECK constraints (no new enum type, so a value can be added with a small migration).
2. **Equipment:** `tank_container`, `tank_truck`, `packaged_truck`, `container`, `air_cargo`. **Mode:** `rail`, `road`, `combined` (road and rail), `air`. Each equipment lists the modes it may use (`EQUIPMENT_MODES`): a tank truck is road only, air cargo is air only.
3. **Freight code format:** two letters equipment, two letters for a US state or DC (checked against the 51 postal codes), two digits mode. The code is the shorthand; equipment and mode are the structured values. A code fills equipment and mode. If either is also sent it must agree with the code, otherwise the API answers 400 with the field path. Without a code, equipment and mode stand alone.
4. **One definition:** `packages/shared/src/freight-code.ts` (parse, compose, describe, resolve). The API, the CSV import (column `freight_code`) and the web form use it.
5. **Where it shows:** transport form (typing a code fills the two selects; changing a select rebuilds the code with the same country), list column and filters (equipment, mode, search by code), detail page, API and webhooks payload fields, CSV import.

## US letters

The product owner first named `TL` for a tank container. In the US, TL means truckload (as in TL and LTL), so the letters now follow US trade terms: `IT` ISO tank container, `TK` tank truck (tanker), `DV` dry van or box truck for packaged goods, `IC` intermodal container, `AF` air freight. `TL` is still read when typed and stored as `IT`. Existing stored codes were rewritten by migration 0027. The labels are US terms too: "Truck (road)" and "Intermodal (truck and rail)".

## US states instead of countries

The middle part of the code is a US state or DC (`US_STATES` in `freight-code.ts`), usually the state of the first pickup; the form offers that state as a one-click suggestion. `US` for the whole country is not accepted. Other countries are not supported in the code for now, because country and state letters collide (DE is Delaware, CA is California, IN is Indiana); adding them needs a separator or a different scheme and a new decision. Migration 0028 replaced `US` in stored codes with the state of the first pickup (or cleared the code when none is known).

## Assumptions to confirm

Given by the product owner: `02` = road (and the idea of TL for tank container, see above). Proposed by us and open for confirmation: the letters `IT`, `TK`, `DV`, `IC`, `AF` and the digits `01` rail, `03` intermodal, `04` air. If the company already has a code list, it replaces these defaults in `freight-code.ts` (one place); stored codes then need a data check. Per-organization code lists are not built yet.

## Consequences

- Rail, combined and air are labels for now. Routing, ETA and tracking still assume road transport with a driver position; for rail and air they are not applicable and are not simulated.
- Tariffs and calculations do not yet depend on equipment or mode.
