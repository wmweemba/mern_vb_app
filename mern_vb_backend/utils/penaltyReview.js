// Penalty review rules (docs/plan_kamesha_phase_c.md section 2). Pure functions: no
// database access. Every amount, time and rate comes from `penaltyRules` and the savings
// minimums in the group settings. All times are Africa/Lusaka wall-clock (UTC+2, no DST).

const LUSAKA_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const EPS = 0.005;

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Lusaka calendar day of an instant, as { y, m (0-11), d }.
function lusakaParts(date) {
  const s = new Date(new Date(date).getTime() + LUSAKA_MS);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth(), d: s.getUTCDate() };
}
const ymdOf = ({ y, m, d }) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lusakaYmd = (date) => ymdOf(lusakaParts(date));
// A running month number (year * 12 + month), to compare and subtract months.
const monthIndex = (date) => { const p = lusakaParts(date); return p.y * 12 + p.m; };

// The instant a Lusaka wall-clock time falls at. `ymd` is 'YYYY-MM-DD', `hhmm` is 'HH:mm'.
function lusakaInstant(ymd, hhmm = '00:00') {
  const [y, m, d] = ymd.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, mi) - LUSAKA_MS);
}

// The nth `weekday` (0 = Sunday) of a calendar month, as 'YYYY-MM-DD'; null if the month
// has no such occurrence (a fifth Saturday, say).
function meetingDayInMonth(rule, y, m) {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const day = 1 + ((rule.weekday - first + 7) % 7) + (rule.nth - 1) * 7;
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return day > daysInMonth ? null : ymdOf({ y, m, d: day });
}

// The date `days` before a 'YYYY-MM-DD' day, as 'YYYY-MM-DD'.
function shiftDay(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return ymdOf(lusakaParts(new Date(Date.UTC(y, m - 1, d) + days * DAY_MS - LUSAKA_MS)));
}

// The instants that decide each band. A payment is on time while it is before `onTimeUntil`
// (the end of the deadline minute, so 23:59:59 is on time and 00:00 is late), and counts
// as paid by the cutoff while it is before `cutoff` (14:00:00 itself is too late).
function meetingTimes(rules, meetingYmd) {
  const deadline = lusakaInstant(shiftDay(meetingYmd, -rules.paymentDeadline.daysBeforeMeeting), rules.paymentDeadline.time);
  return {
    deadline,
    onTimeUntil: new Date(deadline.getTime() + 60 * 1000),
    cutoff: lusakaInstant(meetingYmd, rules.nonPaymentCutoff.time),
  };
}

// When did this payment arrive? `receivedAt` when it was entered, else the fallback
// date. A fallback that lands on the meeting day itself carries no real time: the payment
// is treated as late (after the deadline, before the cutoff) and flagged for the officer.
function arrivalOf({ receivedAt, fallback }, meetingYmd, times) {
  if (receivedAt) return { at: new Date(receivedAt), unknown: false, onTime: new Date(receivedAt) < times.onTimeUntil, byCutoff: new Date(receivedAt) < times.cutoff };
  const at = new Date(fallback);
  if (lusakaYmd(at) === meetingYmd) return { at, unknown: true, onTime: false, byCutoff: true };
  return { at, unknown: false, onTime: at < times.onTimeUntil, byCutoff: at < times.cutoff };
}

// Totals one item's payments against the deadline and the cutoff.
// payments: [{ amount, receivedAt?, fallback }]
function judgePayments(payments, meetingYmd, times) {
  let byDeadline = 0; let byCutoff = 0; let paid = 0; let unknown = false; let last = null;
  for (const p of payments) {
    const a = arrivalOf(p, meetingYmd, times);
    paid += p.amount;
    if (a.onTime) byDeadline += p.amount;
    if (a.byCutoff) byCutoff += p.amount;
    if (a.unknown) unknown = true;
    if (!last || a.at > last) last = a.at;
  }
  return {
    paidByDeadline: round2(byDeadline), paidByCutoff: round2(byCutoff), paidTotal: round2(paid),
    lastArrival: last, timeUnknown: unknown,
  };
}

// Savings or this month's instalment: on time (no line), late, or non-payment.
// Returns null for no line, else { band, ...basis }.
function bandFor(due, payments, meetingYmd, times) {
  if (!(due > EPS)) return null;
  const j = judgePayments(payments, meetingYmd, times);
  const basis = {
    due: round2(due), paidByDeadline: j.paidByDeadline, paidByCutoff: j.paidByCutoff,
    lastArrival: j.lastArrival, timeUnknown: j.timeUnknown,
  };
  if (j.paidByDeadline >= due - EPS) return null;
  return { band: j.paidByCutoff >= due - EPS ? 'late' : 'missed', ...basis };
}

function savingsLine(due, payments, meetingYmd, times, rules) {
  const r = bandFor(due, payments, meetingYmd, times);
  if (!r) return null;
  const { band, ...basis } = r;
  return {
    kind: band === 'late' ? 'late_savings' : 'missed_savings',
    basis,
    proposedAmount: round2(band === 'late' ? rules.latePaymentFee : rules.missedSavingsFine),
  };
}

function instalmentLine(due, payments, meetingYmd, times, rules) {
  const r = bandFor(due, payments, meetingYmd, times);
  if (!r) return null;
  const { band, ...basis } = r;
  if (band === 'late') return { kind: 'late_instalment', basis, proposedAmount: round2(rules.latePaymentFee) };
  const unpaid = round2(due - basis.paidByCutoff);
  return { kind: 'missed_instalment', basis, proposedAmount: round2((unpaid * rules.missedInstalmentRate) / 100) };
}

// The instalment payments of a loan's instalment, for judging. Rows written before
// `payments[]` existed fall back to the instalment's single paymentDate.
function instalmentPayments(inst) {
  if (inst.payments?.length) {
    return inst.payments.map(p => ({ amount: p.amount, receivedAt: p.receivedAt, fallback: p.recordedAt || inst.paymentDate }));
  }
  if (inst.paidAmount > EPS) return [{ amount: inst.paidAmount, fallback: inst.paymentDate }];
  return [];
}

// Everything a meeting asks of one scheduled loan: this month's instalment and, once its
// last instalment is overdue, the end-of-schedule fine. `alreadyCharged` is whether an
// applied review already charged the overrun for this loan.
function loanLines(loan, meetingYmd, meetingMonth, times, rules, alreadyCharged) {
  const lines = [];
  const loanMonth = monthIndex(loan.createdAt);
  const insts = loan.installments || [];
  const inst = insts.find(i => loanMonth + i.month === meetingMonth);
  if (inst) {
    // The penalty base is the printed schedule: an arrears-interest add-on (stored in
    // penalties.lateInterest) is not penalised again (plan Phase E 3.2).
    const printed = round2((inst.total || 0) - (inst.penalties?.lateInterest || 0));
    const l = instalmentLine(printed, instalmentPayments(inst), meetingYmd, times, rules);
    if (l) lines.push({ ...l, loanId: loan._id, installmentMonth: inst.month });
  }
  const last = insts.reduce((m, i) => (i.month > m ? i.month : m), 0);
  const unpaid = insts.some(i => !i.paid && round2((i.total || 0) - (i.paidAmount || 0)) > EPS);
  if (last > 0 && meetingMonth > loanMonth + last && !loan.fullyPaid && unpaid && !alreadyCharged) {
    lines.push({
      kind: 'schedule_overrun', loanId: loan._id, installmentMonth: last,
      basis: { due: round2(insts.reduce((s, i) => s + (i.total || 0), 0)), paidByDeadline: 0, paidByCutoff: 0, lastArrival: null, timeUnknown: false },
      proposedAmount: round2(rules.endOfScheduleFine),
    });
  }
  return lines;
}

const lineKey = (l) => [l.memberId, l.kind, l.loanId || '', l.installmentMonth ?? ''].map(String).join('|');

module.exports = {
  EPS, round2, lusakaParts, lusakaYmd, monthIndex, lusakaInstant, ymdOf, meetingDayInMonth, shiftDay,
  meetingTimes, arrivalOf, judgePayments, bandFor, savingsLine, instalmentLine, instalmentPayments, loanLines, lineKey,
};
