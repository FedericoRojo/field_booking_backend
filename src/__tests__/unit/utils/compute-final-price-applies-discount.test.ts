import { computeFinalPriceFromBase, PricingRuleLike } from '../../../utils/pricingUtils';

describe('computeFinalPriceFromBase', () => {
  it('applies discount when a pricing rule matches the day and time', () => {
    // Monday at 14:00 UTC, base price 10000, 20% discount
    const startDatetime = new Date('2026-06-08T14:00:00Z'); // Monday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 1, // Monday
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 20,
      },
    ];

    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(8000);
  });

  it('returns base price when no pricing rule matches the time window', () => {
    // Monday at 10:00 UTC, but the rule is for 12:00-18:00
    const startDatetime = new Date('2026-06-08T10:00:00Z'); // Monday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 1,
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 20,
      },
    ];

    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(10000);
  });

  it('returns base price when no pricing rule matches the day', () => {
    // Tuesday at 14:00 UTC, but the rule is for Monday
    const startDatetime = new Date('2026-06-09T14:00:00Z'); // Tuesday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 1, // Monday
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 20,
      },
    ];

    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(10000);
  });

  it('never returns a negative price even with excessive discount', () => {
    const startDatetime = new Date('2026-06-08T14:00:00Z'); // Monday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 1,
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 150, // 150% discount — more than the price
      },
    ];

    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(0); // Clamped to 0, not -5000
  });

  it('returns base price when rules array is empty', () => {
    const startDatetime = new Date('2026-06-08T14:00:00Z');
    const result = computeFinalPriceFromBase(5000, startDatetime, []);
    expect(result).toBe(5000);
  });

  it('uses the first matching rule when multiple rules apply', () => {
    const startDatetime = new Date('2026-06-08T14:00:00Z'); // Monday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 1,
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 10,
      },
      {
        field_type_id: 1,
        day_of_week: 1,
        start_time: '13:00:00',
        end_time: '16:00:00',
        discount_percentage: 30,
      },
    ];

    // First rule matches → 10% discount
    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(9000);
  });

  it('handles Sunday correctly (JS day 0 → ISO day 7)', () => {
    const startDatetime = new Date('2026-06-07T14:00:00Z'); // Sunday
    const rules: PricingRuleLike[] = [
      {
        field_type_id: 1,
        day_of_week: 7, // Sunday in ISO
        start_time: '12:00:00',
        end_time: '18:00:00',
        discount_percentage: 25,
      },
    ];

    const result = computeFinalPriceFromBase(10000, startDatetime, rules);
    expect(result).toBe(7500);
  });
});
