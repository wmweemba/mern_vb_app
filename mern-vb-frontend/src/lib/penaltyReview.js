// Pure helpers for the Penalty review page. Every figure comes from the server; nothing
// here works out a penalty.
import { formatK, round2 } from './memberCredit';

export const KIND_LABEL = {
  late_savings: 'Late savings',
  missed_savings: 'Savings not paid',
  late_instalment: 'Late instalment',
  missed_instalment: 'Instalment not paid',
  schedule_overrun: 'Loan past its schedule',
  arrears_interest: 'Interest on arrears',
};

export const isInterestLine = (line) => line.kind === 'arrears_interest';

export const DECISION_LABEL = { pending: 'Pending', approved: 'Approved', edited: 'Edited', waived: 'Waived' };

const timeFormat = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lusaka' };
export const arrivalText = (basis) => {
  if (basis.timeUnknown) return 'Time unknown';
  return basis.lastArrival ? new Date(basis.lastArrival).toLocaleString('en-GB', timeFormat) : 'Nothing received';
};

// "Due K1,000 · by deadline K0 · by 14:00 K1,000"
export const basisText = (line, cutoffTime = '') => {
  const b = line.basis || {};
  if (line.kind === 'arrears_interest') {
    return `Balance ${formatK(b.base)} × rate = ${formatK(b.formulaInterest)}, schedule ${formatK(b.scheduledInterest)}`;
  }
  if (line.kind === 'schedule_overrun') return `Loan total ${formatK(b.due)}, not fully repaid`;
  return `Due ${formatK(b.due)} · on time ${formatK(b.paidByDeadline)} · by ${cutoffTime || 'cutoff'} ${formatK(b.paidByCutoff)}`;
};

// The amount a line will become: nothing while pending or waived.
export const finalOf = (line) => (['approved', 'edited'].includes(line.decision) ? Number(line.finalAmount) || 0 : 0);

// Penalties (which become fines) and arrears-interest add-ons are totalled apart.
export function totalsOf(lines = []) {
  const fines = lines.filter(l => !isInterestLine(l));
  const interest = lines.filter(isInterestLine);
  return {
    proposed: round2(fines.reduce((s, l) => s + l.proposedAmount, 0)),
    final: round2(fines.reduce((s, l) => s + finalOf(l), 0)),
    pending: lines.filter(l => l.decision === 'pending').length,
    fines: fines.filter(l => finalOf(l) > 0).length,
    interestProposed: round2(interest.reduce((s, l) => s + l.proposedAmount, 0)),
    interestFinal: round2(interest.reduce((s, l) => s + finalOf(l), 0)),
    interestLoans: new Set(interest.filter(l => finalOf(l) > 0).map(l => String(l.loanId))).size,
  };
}

export const applyConfirmText = (lines) => {
  const t = totalsOf(lines);
  const parts = [];
  if (t.fines > 0 || t.interestLoans === 0) parts.push(`create ${t.fines} unpaid fine${t.fines === 1 ? '' : 's'} totalling ${formatK(t.final)}`);
  if (t.interestLoans > 0) parts.push(`add ${formatK(t.interestFinal)} interest to ${t.interestLoans} loan${t.interestLoans === 1 ? '' : 's'}`);
  const text = parts.join(' and ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}? This cannot be undone.`;
};

export const meetingLabel = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// The meeting's penalty list, in the shape of the accountants' sheet. Money cells are numbers.
export function buildPenaltyExport(review, cutoffTime = '') {
  const columns = [
    { key: 'no', label: 'No.' },
    { key: 'member', label: 'Member' },
    { key: 'penalty', label: 'Penalty' },
    { key: 'basis', label: 'Basis' },
    { key: 'arrival', label: 'Last payment arrived' },
    { key: 'proposed', label: 'Proposed', money: true },
    { key: 'decision', label: 'Decision' },
    { key: 'amount', label: 'Penalty charged', money: true },
    { key: 'reason', label: 'Reason' },
  ];
  const rows = review.lines.map((l, i) => ({
    no: i + 1, member: l.username, penalty: KIND_LABEL[l.kind], basis: basisText(l, cutoffTime), arrival: isInterestLine(l) ? '' : arrivalText(l.basis),
    proposed: l.proposedAmount, decision: DECISION_LABEL[l.decision], amount: finalOf(l), reason: l.reason || '',
  }));
  const t = totalsOf(review.lines);
  const withInterest = review.lines.some(isInterestLine);
  rows.push({ no: '', member: withInterest ? 'Total penalties' : 'Total', penalty: '', basis: '', arrival: '', proposed: t.proposed, decision: '', amount: t.final, reason: '' });
  if (withInterest) {
    rows.push({ no: '', member: 'Total interest added', penalty: '', basis: '', arrival: '', proposed: t.interestProposed, decision: '', amount: t.interestFinal, reason: '' });
  }
  return { columns, rows };
}
