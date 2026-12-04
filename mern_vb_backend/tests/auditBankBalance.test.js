// balanceEffect is the audit's per-transaction rule. A cycle_reset carries the opening balance it posted;
// an ordinary reset is amount 0, so groups that never posted one do not move.
const { balanceEffect } = require('../scripts/auditBankBalance');

describe('auditBankBalance balanceEffect', () => {
  test('counts the amount of a cycle_reset (an opening balance)', () => {
    expect(balanceEffect('cycle_reset', 1234.5)).toBe(1234.5);
  });
  test('an ordinary cycle_reset (amount 0) changes nothing', () => {
    expect(balanceEffect('cycle_reset', 0)).toBe(0);
  });
  test('named-fund movements stay out of the main pool', () => {
    expect(balanceEffect('fund_credit', 500)).toBe(0);
    expect(balanceEffect('fund_debit', -500)).toBe(0);
  });
  test('loans and payouts reduce the balance, savings and loan payments add', () => {
    expect(balanceEffect('loan', 1000)).toBe(-1000);
    expect(balanceEffect('payout', 50)).toBe(-50);
    expect(balanceEffect('saving', 100)).toBe(100);
    expect(balanceEffect('loan_payment', 100)).toBe(100);
  });
});
