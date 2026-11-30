// The ROI calculator on the Detention landing page. A plain estimate from the visitor's own numbers:
// it does not know their customers, their contracts or how much of it they could collect.

export const WEEKS_PER_YEAR = 52;
/** Placeholder list price in cents per truck and month (to be confirmed by the product owner). */
export const PRICE_PER_TRUCK_MONTH_CENTS = 3900;

export interface RoiInput {
  trucks: number;
  /** Hours of waiting beyond the free time, per truck and week. */
  detentionHoursPerWeek: number;
  /** US cents per hour. */
  hourlyRateCents: number;
  /** Percent of detention that is already collected today, 0 to 100. */
  collectedPercent: number;
}

export interface RoiResult {
  /** All detention a year at the entered numbers, in cents. */
  yearlyDetentionCents: number;
  /** The part that is not collected today. */
  leftOnTableCents: number;
  /** Placeholder subscription for a year. */
  yearlyPriceCents: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function calculateRoi(input: RoiInput): RoiResult {
  const trucks = Math.round(clamp(input.trucks, 0, 10_000));
  const hours = clamp(input.detentionHoursPerWeek, 0, 80);
  const rate = Math.round(clamp(input.hourlyRateCents, 0, 100_000));
  const collected = clamp(input.collectedPercent, 0, 100);
  const yearlyDetentionCents = Math.round(trucks * hours * rate * WEEKS_PER_YEAR);
  return {
    yearlyDetentionCents,
    leftOnTableCents: Math.round((yearlyDetentionCents * (100 - collected)) / 100),
    yearlyPriceCents: trucks * PRICE_PER_TRUCK_MONTH_CENTS * 12,
  };
}
