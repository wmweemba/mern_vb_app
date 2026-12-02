/** docs/plan_kamesha_phase_e.md: savings interest, loan term, arrears interest. Pure functions. */
const { savingsInterestFor, cycleLengthFor } = require('../utils/savingsInterest');
const { termForAmount } = require('../utils/loanTerm');
const { arrearsInterestLine, applyArrearsAddOn } = require('../utils/arrearsInterest');
const P = require('../utils/penaltyReview');
const { validateLoanTermByAmount } = require('../utils/groupRuleSettings');

const at = (s) => new Date(`${s}+02:00`);

describe('savings interest', () => {
  const tw = { savingsInterestRate: 10, cycleLengthMonths: 6, policies: { savingsInterest: 'time_weighted' } };
  const flat = { savingsInterestRate: 10, cycleLengthMonths: 6, policies: { savingsInterest: 'flat_once' } };

  it('weights by months left: July x5 down to December x0', () => {
    expect([1, 2, 3, 4, 5, 6].map(m => savingsInterestFor(1000, m, tw))).toEqual([500, 400, 300, 200, 100, 0]);
  });
  it('Katongo K5,000 in July earns K2,500; K8,000 spread over the cycle can earn K3,300', () => {
    expect(savingsInterestFor(5000, 1, tw)).toBe(2500);
    // An illustrative K8,000 split (not Idah's sheet): K5,000 in July, K1,000 each in Aug, Sep and Nov.
    const total = [[5000, 1], [1000, 2], [1000, 3], [1000, 5]].reduce((s, [a, m]) => s + savingsInterestFor(a, m, tw), 0);
    expect(total).toBe(3300);
  });
  it('flat_once and a missing policy keep amount x rate', () => {
    expect(savingsInterestFor(5000, 6, flat)).toBe(500);
    expect(savingsInterestFor(5000, 6, { savingsInterestRate: 10, cycleLengthMonths: 6 })).toBe(500);
  });
  it('reads the cycle length from a clean open cycle, else the setting', () => {
    expect(cycleLengthFor(tw, { startDate: at('2026-07-01T00:00:00'), endDate: at('2027-01-01T00:00:00') })).toBe(6);
    expect(cycleLengthFor(tw, { startDate: at('2026-07-01T00:00:00'), endDate: at('2026-12-31T00:00:00') })).toBe(6);
    expect(cycleLengthFor(tw, { startDate: at('2026-07-01T00:00:00'), endDate: at('2026-09-01T00:00:00') })).toBe(2);
    expect(cycleLengthFor(tw, { startDate: at('2026-07-01T00:00:00'), endDate: at('2026-09-16T00:00:00') })).toBe(6); // ambiguous: setting
    expect(cycleLengthFor(tw, null)).toBe(6);
  });
});

describe('loan term by amount', () => {
  const bands = [{ maxAmount: 2000, months: 1 }, { maxAmount: 5000, months: 2 }, { maxAmount: 19999, months: 3 }, { maxAmount: null, months: 4 }];
  const s = { loanTermByAmount: bands, defaultLoanDuration: 6 };
  it.each([[0, 1], [2000, 1], [2001, 2], [5000, 2], [5001, 3], [19999, 3], [20000, 4], [1000000, 4]])('%s -> %s month(s)', (amount, months) => {
    expect(termForAmount(amount, s)).toBe(months);
  });
  it('uses defaultLoanDuration with no bands, or when no band reaches the amount', () => {
    expect(termForAmount(3000, { loanTermByAmount: [], defaultLoanDuration: 6 })).toBe(6);
    expect(termForAmount(3000, { defaultLoanDuration: 6 })).toBe(6);
    expect(termForAmount(9000, { loanTermByAmount: [{ maxAmount: 5000, months: 2 }], defaultLoanDuration: 6 })).toBe(6);
  });
  it('validation rejects non-ascending bands and more than one open band', () => {
    expect(validateLoanTermByAmount(bands).error).toBeUndefined();
    expect(validateLoanTermByAmount([{ maxAmount: 5000, months: 2 }, { maxAmount: 2000, months: 1 }]).error).toMatch(/ascending/);
    expect(validateLoanTermByAmount([{ maxAmount: null, months: 4 }, { maxAmount: null, months: 5 }]).error).toBeTruthy();
    expect(validateLoanTermByAmount([{ maxAmount: null, months: 4 }, { maxAmount: 5000, months: 2 }]).error).toBeTruthy();
    expect(validateLoanTermByAmount([{ maxAmount: 2000, months: 1.5 }]).error).toBeTruthy();
  });
});

// A K50,000, 4-month reducing loan from July: instalment k falls due in calendar month July + k.
const inst = (month, interest, extra = {}) => ({ month, principal: 12500, interest, total: 12500 + interest, paidAmount: 0, paid: false, penalties: { lateInterest: 0 }, ...extra });
const mk = (insts) => ({ createdAt: at('2026-07-05T10:00:00'), interestRate: 10, installments: insts });
const meeting = (ymd) => P.monthIndex(at(`${ymd}T10:00:00`));
const AUG = meeting('2026-08-08'); const SEP = meeting('2026-09-12'); const OCT = meeting('2026-10-10'); const NOV = meeting('2026-11-14');
// Paid amount is spread over instalments in order.
function withPaid(insts, paid) {
  let left = paid;
  return insts.map((i) => { const p = Math.min(left, i.total); left -= p; return { ...i, paidAmount: p, paid: p >= i.total }; });
}
const sched = (i3 = 2500) => [inst(1, 5000), inst(2, 3750), inst(3, i3), inst(4, 1250)];

describe('arrears interest, hand-checked against the workbook (plan 3.1)', () => {
  it('Idah, August meeting for September: base 40,000, interest 4,000, add-on 250', () => {
    const loan = mk(withPaid(sched(), 15000));
    expect(arrearsInterestLine(loan, AUG, 0)).toMatchObject({
      installmentMonth: 2, proposedAmount: 250, basis: { base: 40000, formulaInterest: 4000, scheduledInterest: 3750 },
    });
  });
  it('Idah, September meeting for October: base 40,875, interest 4,087.50, add-on 1,587.50', () => {
    const insts = withPaid([inst(1, 5000), inst(2, 4000, { penalties: { lateInterest: 250 } }), inst(3, 2500), inst(4, 1250)], 18500);
    expect(arrearsInterestLine(mk(insts), SEP, 375)).toMatchObject({
      installmentMonth: 3, proposedAmount: 1587.5, basis: { base: 40875, formulaInterest: 4087.5, scheduledInterest: 2500 },
    });
  });
  it('Idah, October meeting for November: base 47,037.50, interest 4,703.75, add-on 3,453.75', () => {
    const insts = withPaid([inst(1, 5000), inst(2, 4000, { penalties: { lateInterest: 250 } }), inst(3, 4087.5, { penalties: { lateInterest: 1587.5 } }), inst(4, 1250)], 18500);
    expect(arrearsInterestLine(mk(insts), OCT, 2450)).toMatchObject({
      installmentMonth: 4, proposedAmount: 3453.75, basis: { base: 47037.5, formulaInterest: 4703.75, scheduledInterest: 1250 },
    });
  });
  it('Patricia Ngandu, September meeting for October: base 41,250, interest 4,125, add-on 1,625', () => {
    const loan = mk(withPaid(sched(), 17500));
    expect(arrearsInterestLine(loan, SEP, 0)).toMatchObject({
      installmentMonth: 3, proposedAmount: 1625, basis: { base: 41250, formulaInterest: 4125, scheduledInterest: 2500 },
    });
  });
  it('Patricia Ngandu, October meeting for November: base 47,812.50, interest 4,781.25, add-on 3,531.25', () => {
    const insts = withPaid([inst(1, 5000), inst(2, 3750), inst(3, 4125, { penalties: { lateInterest: 1625 } }), inst(4, 1250)], 17500);
    expect(arrearsInterestLine(mk(insts), OCT, 2437.5)).toMatchObject({
      installmentMonth: 4, proposedAmount: 3531.25, basis: { base: 47812.5, formulaInterest: 4781.25, scheduledInterest: 1250 },
    });
  });
  it('Patricia Ngandu\'s interest totals K17,656.25', () => {
    expect(5000 + 3750 + 4125 + 4781.25).toBe(17656.25);
  });

  it('a loan paid on time gets no line', () => {
    expect(arrearsInterestLine(mk(withPaid(sched(), 17500 + 16250)), SEP, 0)).toBeNull(); // Aug and Sep paid in full
    expect(arrearsInterestLine(mk(withPaid(sched(), 17500)), AUG, 0)).toBeNull();
  });
  it('principal paid early drops the formula below the schedule: no line, never a reduction', () => {
    expect(arrearsInterestLine(mk(withPaid(sched(), 30000)), AUG, 0)).toBeNull();
  });
  it('a loan with no instalment due the month after the meeting gets no line (O-E1)', () => {
    expect(arrearsInterestLine(mk(withPaid(sched(), 0)), NOV, 0)).toBeNull();
  });
});

describe('applying an add-on', () => {
  it('moves interest, total and lateInterest together and reopens a paid instalment', () => {
    const i = { ...inst(4, 1250), paidAmount: 13750, paid: true };
    expect(applyArrearsAddOn(i, 3453.75)).toBe(true);
    expect(i).toMatchObject({ interest: 4703.75, total: 17203.75, paid: false, paidAmount: 13750, penalties: { lateInterest: 3453.75 } });
    expect(applyArrearsAddOn(i, 0)).toBe(false);
  });
});

describe('Phase C penalty base ignores the add-on', () => {
  const rules = {
    enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
    nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
  };
  const times = P.meetingTimes(rules, '2026-10-10');
  it("Patricia Ngandu's October penalty stays K2,250 after the K1,625 add-on", () => {
    const insts = withPaid([inst(1, 5000), inst(2, 3750), inst(3, 4125, { penalties: { lateInterest: 1625 } }), inst(4, 1250)], 17500);
    const lines = P.loanLines({ ...mk(insts), _id: 'L', fullyPaid: false }, '2026-10-10', OCT, times, rules, false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'missed_instalment', installmentMonth: 3, proposedAmount: 2250 });
    expect(lines[0].basis.due).toBe(15000);
  });
});
