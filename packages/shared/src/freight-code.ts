// How freight is moved (ADR 0025): the kind of equipment, the mode of transport and the short
// freight code that names both together with a country, for example ITUS02 = ISO tank
// container (IT) in the United States (US) by truck (02). This file is the only definition: the API validates against it,
// the database stores the values as text with a format check, and the web app decodes codes from it.
//
// The letters follow US trade terms (ISO tank, tanker, dry van, intermodal, air freight). The product
// owner first named TL for a tank container; in the US "TL" means truckload, so IT is the code and TL
// is still accepted when typed (it is rewritten to IT). 02 for road was given; the other digits and
// letters are proposed defaults, marked as such in the ADR.

export const EQUIPMENT_TYPES = [
  "tank_container",
  "tank_truck",
  "packaged_truck",
  "container",
  "air_cargo",
] as const;

export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

export const EQUIPMENT_LABELS: Record<EquipmentType, string> = {
  tank_container: "ISO tank container",
  tank_truck: "Tank truck (liquid or dry bulk)",
  packaged_truck: "Dry van or box truck (packaged goods)",
  container: "Intermodal container",
  air_cargo: "Air freight",
};

/** The two letters at the start of a freight code, from US trade terms. */
export const EQUIPMENT_CODES: Record<EquipmentType, string> = {
  tank_container: "IT",
  tank_truck: "TK",
  packaged_truck: "DV",
  container: "IC",
  air_cargo: "AF",
};

/** Older spellings that are still read and rewritten to the current code. */
const EQUIPMENT_ALIASES: Record<string, EquipmentType> = { TL: "tank_container" };

export const TRANSPORT_MODES = ["rail", "road", "combined", "air"] as const;

export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const TRANSPORT_MODE_LABELS: Record<TransportMode, string> = {
  rail: "Rail",
  road: "Truck (road)",
  combined: "Intermodal (truck and rail)",
  air: "Air",
};

/** The two digits at the end of a freight code. 02 (road) is given; the rest are proposed. */
export const MODE_CODES: Record<TransportMode, string> = {
  rail: "01",
  road: "02",
  combined: "03",
  air: "04",
};

/** Which modes each equipment can travel in. A tank truck is a road vehicle, for example. */
export const EQUIPMENT_MODES: Record<EquipmentType, readonly TransportMode[]> = {
  tank_container: ["road", "rail", "combined"],
  tank_truck: ["road"],
  packaged_truck: ["road", "combined"],
  container: ["road", "rail", "combined"],
  air_cargo: ["air"],
};

export function isEquipmentType(value: unknown): value is EquipmentType {
  return typeof value === "string" && (EQUIPMENT_TYPES as readonly string[]).includes(value);
}

export function isTransportMode(value: unknown): value is TransportMode {
  return typeof value === "string" && (TRANSPORT_MODES as readonly string[]).includes(value);
}

/** Two letters, two letters, two digits. Whether the middle part is a real country is not checked. */
export const FREIGHT_CODE_PATTERN = /^[A-Z]{2}[A-Z]{2}\d{2}$/;

export interface FreightCodeParts {
  equipment: EquipmentType;
  /** Two letters, upper case (ISO 3166-1 alpha-2 style). */
  country: string;
  mode: TransportMode;
}

export type FreightCodeResult = ({ ok: true } & FreightCodeParts) | { ok: false; reason: string };

/** Whether this equipment may travel in this mode. */
export function equipmentAllowsMode(equipment: EquipmentType, mode: TransportMode): boolean {
  return EQUIPMENT_MODES[equipment].includes(mode);
}

/** Reads a freight code such as ITUS02. Upper and lower case and surrounding spaces are accepted. */
export function parseFreightCode(text: string): FreightCodeResult {
  const code = text.trim().toUpperCase();
  if (!FREIGHT_CODE_PATTERN.test(code)) {
    return {
      ok: false,
      reason:
        "A freight code has 2 letters for the equipment, 2 for the country and 2 digits for the mode, like ITUS02.",
    };
  }
  const equipmentCode = code.slice(0, 2);
  const modeCode = code.slice(4);
  const equipment =
    EQUIPMENT_TYPES.find((type) => EQUIPMENT_CODES[type] === equipmentCode) ??
    EQUIPMENT_ALIASES[equipmentCode];
  if (!equipment) return { ok: false, reason: `Unknown equipment code ${equipmentCode}.` };
  const mode = TRANSPORT_MODES.find((type) => MODE_CODES[type] === modeCode);
  if (!mode) return { ok: false, reason: `Unknown mode code ${modeCode}.` };
  if (!equipmentAllowsMode(equipment, mode)) {
    return {
      ok: false,
      reason: `${EQUIPMENT_LABELS[equipment]} cannot travel by ${TRANSPORT_MODE_LABELS[mode].toLowerCase()}.`,
    };
  }
  return { ok: true, equipment, country: code.slice(2, 4), mode };
}

/** Builds the code from its parts, or undefined when the country is not two letters. */
export function composeFreightCode(
  equipment: EquipmentType,
  country: string,
  mode: TransportMode,
): string | undefined {
  const upper = country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return undefined;
  return `${EQUIPMENT_CODES[equipment]}${upper}${MODE_CODES[mode]}`;
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return undefined;
  }
})();

/** "ISO tank container, Germany, truck (road)" for a valid code; undefined for an invalid one. */
export function describeFreightCode(text: string): string | undefined {
  const parsed = parseFreightCode(text);
  if (!parsed.ok) return undefined;
  let country = parsed.country;
  try {
    country = regionNames?.of(parsed.country) ?? parsed.country;
  } catch {
    // an unknown region code: show it as typed
  }
  return `${EQUIPMENT_LABELS[parsed.equipment]}, ${country}, ${TRANSPORT_MODE_LABELS[parsed.mode].toLowerCase()}`;
}

export interface FreightFields {
  equipment?: EquipmentType | null | undefined;
  transportMode?: TransportMode | null | undefined;
  freightCode?: string | null | undefined;
}

export type FreightResolution =
  | {
      ok: true;
      equipment: EquipmentType | null;
      transportMode: TransportMode | null;
      freightCode: string | null;
    }
  | { ok: false; errors: { path: string; message: string }[] };

/**
 * Brings the three fields together. A code fills equipment and mode; if those were also given they
 * must agree with the code. Without a code, equipment and mode stand alone but must fit together.
 */
export function resolveFreight(fields: FreightFields): FreightResolution {
  const errors: { path: string; message: string }[] = [];
  let equipment = fields.equipment ?? null;
  let transportMode = fields.transportMode ?? null;
  let freightCode: string | null = null;

  if (
    fields.freightCode !== undefined &&
    fields.freightCode !== null &&
    fields.freightCode.trim() !== ""
  ) {
    const parsed = parseFreightCode(fields.freightCode);
    if (!parsed.ok) {
      errors.push({ path: "freightCode", message: parsed.reason });
    } else {
      if (equipment !== null && equipment !== parsed.equipment)
        errors.push({ path: "equipment", message: "does not match the freight code" });
      if (transportMode !== null && transportMode !== parsed.mode)
        errors.push({ path: "transportMode", message: "does not match the freight code" });
      equipment = parsed.equipment;
      transportMode = parsed.mode;
      // Stored in the current spelling, whatever was typed.
      freightCode = composeFreightCode(parsed.equipment, parsed.country, parsed.mode) ?? null;
    }
  } else if (
    equipment !== null &&
    transportMode !== null &&
    !equipmentAllowsMode(equipment, transportMode)
  ) {
    errors.push({
      path: "transportMode",
      message: `${EQUIPMENT_LABELS[equipment]} cannot travel by ${TRANSPORT_MODE_LABELS[transportMode].toLowerCase()}`,
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, equipment, transportMode, freightCode };
}
