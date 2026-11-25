// Pure mapping between the settings object and the Group Rules drawer form.

const str = (v) => (v === null || v === undefined ? '' : String(v));
const num = (v) => (v === '' ? null : Number(v));

export function buildRulesPayload(f) {
  const payload = {
    policies: { forcedBorrowing: f.forcedBorrowing, savingsInterest: f.savingsInterest, arrearsInterest: f.arrearsInterest },
    thresholdRoundingStep: Number(f.thresholdRoundingStep),
    loanTermByAmount: f.bands.map(b => ({ maxAmount: b.maxAmount === '' ? null : Number(b.maxAmount), months: Number(b.months) })),
  };
  const p = f.penalty;
  payload.penaltyRules = { enabled: p.enabled };
  // Send the rule fields whenever any is filled in or the rules are being enabled.
  if (p.enabled || p.weekday !== '' || p.latePaymentFee !== '') {
    Object.assign(payload.penaltyRules, {
      ...(p.weekday !== '' && p.nth !== '' ? { meetingRule: { weekday: Number(p.weekday), nth: Number(p.nth) } } : {}),
      ...(p.deadlineDays !== '' && p.deadlineTime ? { paymentDeadline: { daysBeforeMeeting: Number(p.deadlineDays), time: p.deadlineTime } } : {}),
      ...(p.cutoffTime ? { nonPaymentCutoff: { time: p.cutoffTime } } : {}),
      ...(num(p.latePaymentFee) !== null ? { latePaymentFee: num(p.latePaymentFee) } : {}),
      ...(num(p.missedSavingsFine) !== null ? { missedSavingsFine: num(p.missedSavingsFine) } : {}),
      ...(num(p.missedInstalmentRate) !== null ? { missedInstalmentRate: num(p.missedInstalmentRate) } : {}),
      ...(num(p.endOfScheduleFine) !== null ? { endOfScheduleFine: num(p.endOfScheduleFine) } : {}),
    });
  }
  return payload;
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
