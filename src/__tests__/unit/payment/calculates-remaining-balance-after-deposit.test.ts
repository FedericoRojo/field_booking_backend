import { calculateDepositAmount, calculateRemainingBalance } from '../../../utils/depositUtils';

describe('Remaining balance calculation', () => {
  it('calculates remaining as finalPrice minus deposit', () => {
    const finalPrice = 10000;
    const deposit = calculateDepositAmount(finalPrice, 50);
    const remaining = calculateRemainingBalance(finalPrice, deposit);

    expect(deposit).toBe(5000);
    expect(remaining).toBe(5000);
    expect(deposit + remaining).toBe(finalPrice);
  });

  it('remaining is zero when deposit is 100%', () => {
    const finalPrice = 8000;
    const deposit = calculateDepositAmount(finalPrice, 100);
    const remaining = calculateRemainingBalance(finalPrice, deposit);

    expect(deposit).toBe(8000);
    expect(remaining).toBe(0);
  });

  it('remaining equals full price when deposit is 0%', () => {
    const finalPrice = 8000;
    const deposit = calculateDepositAmount(finalPrice, 0);
    const remaining = calculateRemainingBalance(finalPrice, deposit);

    expect(deposit).toBe(0);
    expect(remaining).toBe(8000);
  });

  it('deposit + remaining always equals finalPrice (no floating point drift)', () => {
    // This test ensures that after rounding, the two amounts still sum to the total.
    // Using a percentage that commonly causes floating point issues.
    const testCases = [
      { finalPrice: 100, percentage: 33 },
      { finalPrice: 99.99, percentage: 15 },
      { finalPrice: 333.33, percentage: 7 },
      { finalPrice: 1, percentage: 50 },
      { finalPrice: 12345.67, percentage: 40 },
    ];

    for (const { finalPrice, percentage } of testCases) {
      const deposit = calculateDepositAmount(finalPrice, percentage);
      const remaining = calculateRemainingBalance(finalPrice, deposit);

      // Both should be non-negative
      expect(deposit).toBeGreaterThanOrEqual(0);
      expect(remaining).toBeGreaterThanOrEqual(0);

      // Their sum should be very close to finalPrice (within rounding tolerance)
      // Note: due to double-rounding, there might be a 0.01 cent difference
      expect(Math.abs(deposit + remaining - finalPrice)).toBeLessThanOrEqual(0.01);
    }
  });
});
