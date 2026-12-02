/** docs/plan_kamesha_phase_c.md section 5: band logic, November cases. Pure functions. */
const P = require('../utils/penaltyReview');

const rules = {
  enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
  nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
};
const MEETING = '2026-11-14';
const times = P.meetingTimes(rules, MEETING);
const at = (s) => new Date(`${s}+02:00`);
const sav = (receivedAt, amount = 1000) => ({ amount, receivedAt: at(receivedAt), fallback: at('2026-11-20T00:00') });

describe('meeting date and times', () => {
  it('finds the 2nd Saturday and the deadline and cutoff in Lusaka time', () => {
    expect(P.meetingDayInMonth(rules.meetingRule, 2026, 10)).toBe(MEETING);
    expect(P.meetingDayInMonth({ weekday: 6, nth: 5 }, 2026, 10)).toBeNull();
    expect(times.deadline.toISOString()).toBe('2026-11-13T21:59:00.000Z');
    expect(times.cutoff.toISOString()).toBe('2026-11-14T12:00:00.000Z');
  });
});

describe('November cases', () => {
  it('Edna: savings K1,000 at 09:00 Saturday, instalment on time -> late_savings K200 only', () => {
    const s = P.savingsLine(1000, [sav('2026-11-14T09:00')], MEETING, times, rules);
    expect(s).toMatchObject({ kind: 'late_savings', proposedAmount: 200 });
    const i = P.instalmentLine(5000, [{ amount: 5000, receivedAt: at('2026-11-10T10:00'), fallback: at('2026-11-10') }], MEETING, times, rules);
    expect(i).toBeNull();
  });

  it('Katongo: instalment covered 5 Nov, Saturday arrears money counts for nothing', () => {
    const loan = {
      _id: 'L1', createdAt: at('2026-10-05T10:00'), fullyPaid: false,
      installments: [
        { month: 1, total: 5500, paidAmount: 5500, paid: true, payments: [{ amount: 5500, receivedAt: at('2026-11-05T10:00') }] },
        { month: 2, total: 5500, paidAmount: 0, paid: false, payments: [] },
      ],
    };
    // The arrears money was paid against the October instalment (none here), never this one.
    const lines = P.loanLines(loan, MEETING, 2026 * 12 + 10, times, rules, false);
    expect(lines).toEqual([]);
    expect(P.savingsLine(1000, [sav('2026-11-12T10:00')], MEETING, times, rules)).toBeNull();
  });

  it('Patricia Mwale: savings and K2,400 instalment both after 14:00 -> K500 + K360, edit to K200 + K360', () => {
    const s = P.savingsLine(1000, [sav('2026-11-14T15:00')], MEETING, times, rules);
    expect(s).toMatchObject({ kind: 'missed_savings', proposedAmount: 500 });
    const loan = {
      _id: 'L2', createdAt: at('2026-10-20T10:00'), fullyPaid: true,
      installments: [{ month: 1, total: 2400, paidAmount: 2400, paid: true, payments: [{ amount: 2400, creditAmount: 2000, receivedAt: at('2026-11-14T15:30') }] }],
    };
    const lines = P.loanLines(loan, MEETING, 2026 * 12 + 10, times, rules, false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'missed_instalment', proposedAmount: 360, installmentMonth: 1 });
    expect(lines[0].basis).toMatchObject({ due: 2400, paidByCutoff: 0 });
  });

  it('Idah: K4,000 on time of K14,666.67 -> 15% of K10,666.67 = K1,600', () => {
    const l = P.instalmentLine(14666.67, [{ amount: 4000, receivedAt: at('2026-11-12T10:00') }], MEETING, times, rules);
    expect(l).toMatchObject({ kind: 'missed_instalment', proposedAmount: 1600 });
  });
});

describe('boundaries', () => {
  it('23:59:59 Friday is on time; 00:00 Saturday is late', () => {
    expect(P.savingsLine(1000, [sav('2026-11-13T23:59:59')], MEETING, times, rules)).toBeNull();
    expect(P.savingsLine(1000, [sav('2026-11-14T00:00:00')], MEETING, times, rules).kind).toBe('late_savings');
  });
  it('13:59 is late; 14:00 is non-payment', () => {
    expect(P.savingsLine(1000, [sav('2026-11-14T13:59:59')], MEETING, times, rules).kind).toBe('late_savings');
    expect(P.savingsLine(1000, [sav('2026-11-14T14:00:00')], MEETING, times, rules).kind).toBe('missed_savings');
  });
  it('partial payment on time and the rest late is late; the rest after 14:00 is non-payment', () => {
    expect(P.savingsLine(1000, [sav('2026-11-12T10:00', 600), sav('2026-11-14T10:00', 400)], MEETING, times, rules).kind).toBe('late_savings');
    expect(P.savingsLine(1000, [sav('2026-11-12T10:00', 600), sav('2026-11-14T15:00', 400)], MEETING, times, rules).kind).toBe('missed_savings');
  });
  it('nothing paid is non-payment', () => {
    expect(P.savingsLine(1000, [], MEETING, times, rules)).toMatchObject({ kind: 'missed_savings', proposedAmount: 500 });
  });
  it('a minimum of 0 asks for nothing', () => {
    expect(P.savingsLine(0, [], MEETING, times, rules)).toBeNull();
  });
});

describe('time unknown', () => {
  it('a fallback date on the meeting day is proposed as late and flagged', () => {
    const l = P.savingsLine(1000, [{ amount: 1000, fallback: at('2026-11-14T00:00') }], MEETING, times, rules);
    expect(l).toMatchObject({ kind: 'late_savings', proposedAmount: 200 });
    expect(l.basis.timeUnknown).toBe(true);
  });
  it('a fallback date before the meeting day is real, and has no flag', () => {
    const l = P.savingsLine(1000, [{ amount: 1000, fallback: at('2026-11-10T00:00') }], MEETING, times, rules);
    expect(l).toBeNull();
  });
  it('a recorded receivedAt is never unknown, even on the meeting day', () => {
    expect(P.savingsLine(1000, [sav('2026-11-14T09:00')], MEETING, times, rules).basis.timeUnknown).toBe(false);
  });
});

describe('schedule overrun and revolving loans', () => {
  const loan = (extra = {}) => ({
    _id: 'L3', createdAt: at('2026-08-10T10:00'), fullyPaid: false,
    installments: [
      { month: 1, total: 1000, paidAmount: 1000, paid: true, payments: [{ amount: 1000, receivedAt: at('2026-09-10T10:00') }] },
      { month: 2, total: 1000, paidAmount: 0, paid: false, payments: [] },
    ], ...extra,
  });
  const nov = 2026 * 12 + 10;
  it('proposed once the last instalment is overdue and the loan is unpaid', () => {
    const lines = P.loanLines(loan(), MEETING, nov, times, rules, false);
    expect(lines.map(l => l.kind)).toEqual(['schedule_overrun']);
    expect(lines[0].proposedAmount).toBe(1000);
  });
  it('not proposed at the meeting its last instalment is due, nor when paid, nor once charged', () => {
    expect(P.loanLines(loan(), '2026-10-10', 2026 * 12 + 9, P.meetingTimes(rules, '2026-10-10'), rules, false).map(l => l.kind)).not.toContain('schedule_overrun');
    expect(P.loanLines(loan({ fullyPaid: true }), MEETING, nov, times, rules, false)).toEqual([]);
    expect(P.loanLines(loan(), MEETING, nov, times, rules, true)).toEqual([]);
  });
});
