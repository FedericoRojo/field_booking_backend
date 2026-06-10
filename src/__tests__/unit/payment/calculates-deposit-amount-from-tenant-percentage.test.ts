import { calculateDepositAmount } from '../../../utils/depositUtils';

describe('Deposit amount calculation', () => {
  it('calculates deposit as a percentage of the final price', () => {
    // 50% deposit on a $10,000 reservation
    expect(calculateDepositAmount(10000, 50)).toBe(5000);
  });

  it('calculates deposit with a non-round percentage', () => {
    // 30% deposit on $15,000
    expect(calculateDepositAmount(15000, 30)).toBe(4500);
  });

  it('rounds to 2 decimal places correctly', () => {
    // 33% of $100 = $33.00, but 33% of $99.99 = $32.9967 → should round to $33.00
    expect(calculateDepositAmount(99.99, 33)).toBe(33);

    // 15% of $333.33 = $49.9995 → should round to $50.00
    expect(calculateDepositAmount(333.33, 15)).toBe(50);
  });

  it('returns 0 when deposit percentage is 0', () => {
    expect(calculateDepositAmount(10000, 0)).toBe(0);
  });

  it('returns the full price when deposit percentage is 100', () => {
    expect(calculateDepositAmount(10000, 100)).toBe(10000);
  });

  it('handles very small amounts without floating point errors', () => {
    // 10% of $0.01 = $0.001 → should round to $0.00
    expect(calculateDepositAmount(0.01, 10)).toBe(0);

    // 10% of $0.10 = $0.01
    expect(calculateDepositAmount(0.10, 10)).toBe(0.01);
  });
});
