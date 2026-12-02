// Savings interest per deposit (docs/plan_kamesha_phase_e.md section 1). Report-only: the
// stored `interestEarned` never touches the bank balance or a Transaction.
//
//   flat_once     interestEarned = amount x rate%                      (today's behaviour)
//   time_weighted interestEarned = amount x rate% x monthsLeft         (constitution 7.7)
//                 monthsLeft     = max(0, cycleLengthMonths - Saving.month)
//
// Which cycle length: the open Cycle's own start and end dates when they read cleanly as a
// whole number of months (within a quarter of a month, so 1 Jul to 31 Dec and 1 Jul to
// 1 Jan both read as 6); otherwise `settings.cycleLengthMonths`. The Cycle is what the group
// is actually running, and a cycle opened with one length keeps it if the setting changes
// later. An ambiguous or missing Cycle falls back to the setting.

const AVG_MONTH_MS = 30.436875 * 24 * 60 * 60 * 1000;

function cycleLengthFor(settings, cycle) {
  if (cycle?.startDate && cycle?.endDate) {
    const months = (new Date(cycle.endDate) - new Date(cycle.startDate)) / AVG_MONTH_MS;
    const whole = Math.round(months);
    if (whole >= 1 && whole <= 24 && Math.abs(months - whole) <= 0.25) return whole;
  }
  return Number(settings.cycleLengthMonths);
}

function savingsInterestFor(amount, month, settings, cycle = null) {
  const rate = Number(settings.savingsInterestRate) / 100;
  const mode = settings.policies?.savingsInterest || 'flat_once';
  if (mode !== 'time_weighted') return +(amount * rate).toFixed(2);
  const monthsLeft = Math.max(0, cycleLengthFor(settings, cycle) - Number(month));
  return +(amount * rate * monthsLeft).toFixed(2);
}

module.exports = { savingsInterestFor, cycleLengthFor };
