import { termForAmount, durationAfterAmount } from '../lib/loanTerm';
import { totalsOf, applyConfirmText, basisText, buildPenaltyExport } from '../lib/penaltyReview';

const bands = [{ maxAmount: 2000, months: 1 }, { maxAmount: 5000, months: 2 }, { maxAmount: 19999, months: 3 }, { maxAmount: null, months: 4 }];

describe('loan term prefill', () => {
  it.each([[2000, 1], [2001, 2], [5000, 2], [5001, 3], [19999, 3], [20000, 4]])('%s -> %s', (amount, months) => {
    expect(termForAmount(amount, bands)).toBe(months);
  });
  it('gives nothing without bands or an amount', () => {
    expect(termForAmount(3000, [])).toBeNull();
    expect(termForAmount('', bands)).toBeNull();
  });
  it('follows the amount while untouched, clears when the amount is emptied', () => {
    expect(durationAfterAmount({ amount: '3000', bands, current: '', touched: false })).toBe('2');
    expect(durationAfterAmount({ amount: '25000', bands, current: '2', touched: false })).toBe('4');
    expect(durationAfterAmount({ amount: '', bands, current: '4', touched: false })).toBe('');
  });
  it("never overwrites a value the officer typed", () => {
    expect(durationAfterAmount({ amount: '25000', bands, current: '6', touched: true })).toBe('6');
  });
  it('leaves the field alone when the group has no bands', () => {
    expect(durationAfterAmount({ amount: '3000', bands: [], current: '5', touched: false })).toBe('5');
  });
});

describe('penalty review totals with arrears interest', () => {
  const fine = { _id: 'a', username: 'Edna', kind: 'late_savings', basis: { due: 1000 }, proposedAmount: 200, decision: 'approved', finalAmount: 200 };
  const interest = (id, loanId, amount) => ({
    _id: id, username: 'Idah', kind: 'arrears_interest', loanId, installmentMonth: 4, proposedAmount: amount, decision: 'approved', finalAmount: amount,
    basis: { base: 47037.5, formulaInterest: 4703.75, scheduledInterest: 1250, principalTotal: 50000, interestToDate: 13087.5, paidTotal: 18500, olderUnpaidPenalties: 2450 },
  });
  const lines = [fine, interest('b', 'L1', 3453.75), interest('c', 'L2', 1625)];

  it('keeps penalties and interest apart', () => {
    expect(totalsOf(lines)).toMatchObject({ proposed: 200, final: 200, fines: 1, interestProposed: 5078.75, interestFinal: 5078.75, interestLoans: 2 });
  });
  it('the confirm text names both', () => {
    expect(applyConfirmText(lines)).toBe('Create 1 unpaid fine totalling K200 and add K5,078.75 interest to 2 loans? This cannot be undone.');
    expect(applyConfirmText([interest('b', 'L1', 100)])).toBe('Add K100 interest to 1 loan? This cannot be undone.');
    expect(applyConfirmText([fine])).toBe('Create 1 unpaid fine totalling K200? This cannot be undone.');
  });
  it('an interest line explains its figures and the export totals both', () => {
    expect(basisText(lines[1])).toMatch(/K47,037\.5.*K4,703\.75.*K1,250/);
    const { rows } = buildPenaltyExport({ lines });
    expect(rows.map(r => r.member)).toEqual(['Edna', 'Idah', 'Idah', 'Total penalties', 'Total interest added']);
  });
});
