/**
 * Pure pricing utility functions.
 * Extracted from reservationController.ts for testability and reuse.
 */

export type PricingRuleLike = {
  field_type_id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  discount_percentage: number;
};

/**
 * Returns the ISO day of the week (1 = Monday, 7 = Sunday) from a Date.
 * JavaScript's getUTCDay() returns 0 for Sunday, so we convert it.
 */
export function getIsoDayOfWeekFromDate(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Returns the UTC time as HH:MM:SS string from a Date.
 */
export function getUtcTimeHHMMSS(date: Date): string {
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}:${String(date.getUTCSeconds()).padStart(2, '0')}`;
}

/**
 * Rounds a monetary value to 2 decimal places using banker's rounding.
 */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Computes the final price from a base price by applying the first matching pricing rule.
 * A pricing rule matches when:
 * - Its `day_of_week` matches the ISO day of the start datetime
 * - The start time (HH:MM:SS) falls within [rule.start_time, rule.end_time)
 *
 * If no rule matches, the base price is returned unchanged.
 * The result is never negative (clamped to 0).
 */
export function computeFinalPriceFromBase(
  basePrice: number,
  startDatetime: Date,
  pricingRules: PricingRuleLike[],
): number {
  const isoDay = getIsoDayOfWeekFromDate(startDatetime);
  const hhmmss = getUtcTimeHHMMSS(startDatetime);

  const applicableRule = pricingRules.find(
    (rule) =>
      Number(rule.day_of_week) === isoDay &&
      hhmmss >= rule.start_time &&
      hhmmss < rule.end_time,
  );

  const discountPercentage = Number(applicableRule?.discount_percentage ?? 0);
  const discounted = basePrice * (100 - discountPercentage) / 100;
  return Math.max(0, roundMoney(discounted));
}
