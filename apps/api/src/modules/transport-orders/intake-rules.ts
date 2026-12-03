// "Create from text" without an AI service (ADR 0027, addendum): plain rules read an order text and fill
// the same fields a language model would. Rules only find what the text states and what matches the
// organization's own records; a value they cannot find stays empty and is listed for a person. Dates
// without a year are filled in by rule (this year, or next year when that date is long past) and the
// draft says so, so a person checks them.

export interface KnownRecords {
  customers: string[];
  locations: { name: string; city: string; state: string }[];
}

export interface RuleStop {
  type: "pickup" | "delivery";
  placeName: string;
  addressLine: null;
  city: null;
  state: null;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  reference: null;
  notes: null;
}

export interface RuleAnswer {
  customerName: string | null;
  customerReference: string | null;
  purchaseOrder: string | null;
  weightLb: number | null;
  pieces: number | null;
  notes: null;
  equipment: null;
  transportMode: null;
  freightCode: null;
  stops: RuleStop[];
  /** Things the rules assumed; the draft shows them as warnings. */
  assumptions: string[];
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Where `name` appears in `text` as a whole phrase, ignoring case; -1 when it does not. */
function find(text: string, name: string): number {
  const trimmed = name.trim();
  if (trimmed.length < 3) return -1;
  const match = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`, "i").exec(
    text,
  );
  return match ? match.index : -1;
}

interface Clock {
  hour: number;
  minute: number;
}

function toClock(
  hour: string,
  minute: string | undefined,
  meridiem: string | undefined,
): Clock | null {
  let h = Number(hour);
  const m = minute ? Number(minute) : 0;
  const mer = meridiem?.toLowerCase().replace(/\./g, "");
  if (mer === "pm" && h < 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  if (h > 23 || m > 59) return null;
  return { hour: h, minute: m };
}

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?`;
const RANGE = new RegExp(
  String.raw`(?:between\s+|from\s+)?${TIME}\s*(?:-|–|to|and|until)\s*${TIME}`,
  "i",
);
const SINGLE = new RegExp(String.raw`(?:\bby\b|\bat\b|\bbefore\b|\baround\b)\s*${TIME}`, "i");

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** The first calendar date in `clause`, as { year, month, day, assumed }. */
function readDate(
  clause: string,
  today: Date,
): { year: number; month: number; day: number; assumed: boolean } | null {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(clause);
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day, assumed: false };
    }
  }
  const numeric = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(clause);
  const named = new RegExp(
    String.raw`\b(${MONTHS.map((m) => m.slice(0, 3)).join("|")})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b`,
    "i",
  ).exec(clause);
  let month: number;
  let day: number;
  let yearText: string | undefined;
  if (numeric && (!named || numeric.index < named.index)) {
    month = Number(numeric[1]);
    day = Number(numeric[2]);
    yearText = numeric[3];
  } else if (named) {
    month = MONTHS.findIndex((name) => name.startsWith((named[1] ?? "").toLowerCase())) + 1;
    day = Number(named[2]);
    yearText = named[3];
  } else {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (yearText) {
    const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
    return { year, month, day, assumed: false };
  }
  // No year: this year, or next year when that date is already more than 30 days behind us.
  let year = today.getUTCFullYear();
  const thisYear = Date.UTC(year, month - 1, day);
  if (thisYear < today.getTime() - 30 * 86_400_000) year += 1;
  return { year, month, day, assumed: true };
}

function readWindow(
  clause: string,
  today: Date,
): { start: string | null; end: string | null; assumedYear: boolean } {
  const date = readDate(clause, today);
  if (!date) return { start: null, end: null, assumedYear: false };
  const day = `${date.year}-${two(date.month)}-${two(date.day)}`;
  // The date's own digits must not be read as times.
  const timesOnly = clause
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ")
    .replace(
      new RegExp(
        String.raw`\b(?:${MONTHS.map((m) => m.slice(0, 3)).join("|")})[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b`,
        "gi",
      ),
      " ",
    );
  const range = RANGE.exec(timesOnly);
  if (range) {
    // "8 to 10 am": a missing meridiem on the first time follows the second.
    const endClock = toClock(range[4] ?? "", range[5], range[6]);
    const startClock = toClock(range[1] ?? "", range[2], range[3] ?? range[6]);
    if (startClock && endClock) {
      return {
        start: `${day}T${two(startClock.hour)}:${two(startClock.minute)}`,
        end: `${day}T${two(endClock.hour)}:${two(endClock.minute)}`,
        assumedYear: date.assumed,
      };
    }
  }
  const single = SINGLE.exec(timesOnly);
  const clock = single ? toClock(single[1] ?? "", single[2], single[3]) : null;
  if (clock) {
    const at = `${day}T${two(clock.hour)}:${two(clock.minute)}`;
    return { start: at, end: at, assumedYear: date.assumed };
  }
  return { start: null, end: null, assumedYear: date.assumed };
}

/** Reads an order text by rules. Pure: the same text and records always give the same answer. */
export function readOrderByRules(text: string, known: KnownRecords, today: Date): RuleAnswer {
  const assumptions: string[] = [];

  // Customer: the longest saved customer name that appears in the text.
  const customer =
    [...known.customers]
      .filter((name) => find(text, name) >= 0)
      .sort((a, b) => b.length - a.length)[0] ?? null;

  const purchaseOrder =
    /\b(?:P\.?O\.?|purchase\s+order)\s*(?:no\.?|number|#|:)?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i.exec(
      text,
    )?.[1] ?? null;
  const customerReference =
    /\b(?:our\s+)?(?:ref(?:erence)?|order|shipment|load)\s*(?:no\.?|number|#|:)\s*([A-Z0-9][A-Z0-9\-/]{2,})/i.exec(
      text,
    )?.[1] ?? null;

  const weight = /(\d[\d,]*(?:\.\d+)?)\s*(lbs?\.?|pounds?|kgs?\.?|kilograms?)\b/i.exec(text);
  let weightLb: number | null = null;
  if (weight) {
    const value = Number((weight[1] ?? "").replace(/,/g, ""));
    const metric = /^k/i.test(weight[2] ?? "");
    weightLb = Math.round(metric ? value * 2.20462 : value);
    if (!(weightLb > 0 && weightLb <= 1_000_000)) weightLb = null;
  }
  const piecesMatch =
    /(\d[\d,]*)\s*(pallets?|pcs\.?|pieces?|drums?|boxes|cartons?|crates?|totes?)\b/i.exec(text);
  const piecesValue = piecesMatch ? Number((piecesMatch[1] ?? "").replace(/,/g, "")) : null;
  const pieces =
    piecesValue !== null && Number.isInteger(piecesValue) && piecesValue > 0 ? piecesValue : null;

  // Stops: saved locations named in the text, in the order they appear.
  const mentions = known.locations
    .map((location) => ({ name: location.name, index: find(text, location.name) }))
    .filter((mention) => mention.index >= 0)
    .sort((a, b) => a.index - b.index)
    // A location whose name sits inside a longer matched name counts once.
    .filter(
      (mention, position, list) =>
        !list.some(
          (other, otherPosition) =>
            otherPosition !== position &&
            other.name.length > mention.name.length &&
            other.index <= mention.index &&
            other.index + other.name.length >= mention.index + mention.name.length,
        ),
    );

  const stops: RuleStop[] = mentions.map((mention, position) => {
    const clauseEnd = mentions[position + 1]?.index ?? text.length;
    const clause = text.slice(mention.index + mention.name.length, clauseEnd);
    const before = text.slice(Math.max(0, mention.index - 60), mention.index).toLowerCase();
    let type: "pickup" | "delivery" =
      position === 0 ? "pickup" : position === mentions.length - 1 ? "delivery" : "delivery";
    if (/(pick\s*-?\s*up|load(?:ing)?\b|collect|from\b|origin)[^.]*$/.test(before)) type = "pickup";
    if (/(deliver|drop|unload|consignee|destination|\bto\b)[^.]*$/.test(before)) type = "delivery";
    const window = readWindow(clause, today);
    if (window.assumedYear) {
      assumptions.push(
        `${mention.name}: the date has no year; this year (or the next one) was assumed. Check it.`,
      );
    }
    return {
      type,
      placeName: mention.name,
      addressLine: null,
      city: null,
      state: null,
      windowStartLocal: window.start,
      windowEndLocal: window.end,
      reference: null,
      notes: null,
    };
  });
  // The route starts with a pickup and ends with a delivery, whatever the wording suggested.
  if (stops[0]) stops[0].type = "pickup";
  const last = stops[stops.length - 1];
  if (last && stops.length > 1) last.type = "delivery";

  return {
    customerName: customer,
    customerReference,
    purchaseOrder,
    weightLb,
    pieces,
    notes: null,
    equipment: null,
    transportMode: null,
    freightCode: null,
    stops,
    assumptions,
  };
}
