// Pure mapping between the settings object and the Group Rules drawer form.

const str = (v) => (v === null || v === undefined ? '' : String(v));
const num = (v) => (v === '' ? null : Number(v));

// A pair must be entered together: both filled, or both blank (which clears it).
export function validateRulesForm(f) {
  const p = f.penalty;
  const half = (x, y) => (x === '') !== (y === '');
  if (half(p.weekday, p.nth)) return 'Meeting day: choose both the day and which one of the month, or clear both.';
  if (half(p.deadlineDays, p.deadlineTime)) return 'Payment deadline: enter both the days before and the time, or clear both.';
  return null;
}

// Always sends what is entered; a cleared field is sent as null so it is really
// cleared on the server (which still refuses to enable with anything missing).
export function buildRulesPayload(f) {
  const p = f.penalty;
  return {
    policies: { forcedBorrowing: f.forcedBorrowing, savingsInterest: f.savingsInterest, arrearsInterest: f.arrearsInterest },
    thresholdRoundingStep: Number(f.thresholdRoundingStep),
    loanTermByAmount: f.bands.map(b => ({ maxAmount: b.maxAmount === '' ? null : Number(b.maxAmount), months: Number(b.months) })),
    penaltyRules: {
      enabled: p.enabled,
      meetingRule: p.weekday === '' && p.nth === '' ? null : { weekday: Number(p.weekday), nth: Number(p.nth) },
      paymentDeadline: p.deadlineDays === '' && p.deadlineTime === '' ? null : { daysBeforeMeeting: Number(p.deadlineDays), time: p.deadlineTime },
      nonPaymentCutoff: p.cutoffTime ? { time: p.cutoffTime } : null,
      latePaymentFee: num(p.latePaymentFee),
      missedSavingsFine: num(p.missedSavingsFine),
      missedInstalmentRate: num(p.missedInstalmentRate),
      endOfScheduleFine: num(p.endOfScheduleFine),
    },
  };
}

export function formFromSettings(s) {
  const pr = s?.penaltyRules || {};
  return {
    forcedBorrowing: s?.policies?.forcedBorrowing || 'none',
    savingsInterest: s?.policies?.savingsInterest || 'flat_once',
    arrearsInterest: s?.policies?.arrearsInterest || 'schedule',
    thresholdRoundingStep: str(s?.thresholdRoundingStep ?? 1),
    bands: (s?.loanTermByAmount || []).map(b => ({ maxAmount: str(b.maxAmount), months: str(b.months) })),
    penalty: {
      enabled: !!pr.enabled,
      weekday: str(pr.meetingRule?.weekday), nth: str(pr.meetingRule?.nth),
      deadlineDays: str(pr.paymentDeadline?.daysBeforeMeeting), deadlineTime: pr.paymentDeadline?.time || '',
      cutoffTime: pr.nonPaymentCutoff?.time || '',
      latePaymentFee: str(pr.latePaymentFee), missedSavingsFine: str(pr.missedSavingsFine),
      missedInstalmentRate: str(pr.missedInstalmentRate), endOfScheduleFine: str(pr.endOfScheduleFine),
    },
  };
}
