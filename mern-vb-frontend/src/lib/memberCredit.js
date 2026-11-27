// Pure helpers for the member credit screens. The server enforces every rule; these
// only decide what to show.
export const CREDIT_ROLES = ['admin', 'treasurer', 'loan_officer'];
export const canUseCredit = (role) => CREDIT_ROLES.includes(role);

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const formatK = (v) => `K${Number(v || 0).toLocaleString()}`;

// Payload fragment: sent only when some credit is actually being used.
export function creditPayload(value) {
  const n = Number(value);
  return value !== '' && Number.isFinite(n) && n > 0 ? { creditAmount: n } : {};
}

// "K400 from credit + K600 received"
export function creditSplitText(total, credit) {
  const used = Number(credit) || 0;
  const received = Math.max(0, round2((Number(total) || 0) - used));
  return `${formatK(used)} from credit + ${formatK(received)} received`;
}

// Why credit cannot be used for this kind of record right now, or null.
export function creditBlockReason(kind, info) {
  if (!info) return null;
  if (kind !== 'fine' && info.unpaidFines > 0) return 'Clear this member\'s unpaid fines before using credit here.';
  if (kind === 'saving' && info.overdueInstalments > 0) return 'Pay this member\'s overdue loan instalments before saving from credit.';
  return null;
}

// Rows that can still be reversed: deposits and overpayments with no reversal row.
// Money kept in the bank for a loan is never reversed here: it is paid out, or the loan
// is deleted.
export function reversibleRowIds(history = []) {
  const reversed = new Set(history.filter(r => r.reversalOf).map(r => String(r.reversalOf)));
  return new Set(history
    .filter(r => ['deposit', 'overpayment'].includes(r.kind) && r.purpose !== RETAINED && !reversed.has(String(r._id)))
    .map(r => String(r._id)));
}

export const RETAINED = 'retained_loan';

export const creditRowLabel = (row) => {
  const label = CREDIT_KIND_LABELS[row.kind] || row.kind;
  return row.purpose === RETAINED ? `Kept for loan · ${row.kind === 'deposit' ? 'Kept in bank' : label}` : label;
};

// "K6,000 paid out, K4,000 kept", under the Add Loan form's "Keep in bank" field.
export function keptSplitText(amount, kept) {
  const k = Number(kept) || 0;
  return `${formatK(Math.max(0, round2((Number(amount) || 0) - k)))} paid out, ${formatK(k)} kept`;
}

// Default "From kept money": the principal still due on the next unpaid instalment
// (a part payment covers interest first), never more than what is kept.
export function defaultKeptUse(loan) {
  const next = loan?.installments?.find(i => !i.paid);
  if (!next) return 0;
  const principalPaid = Math.max(0, (next.paidAmount || 0) - next.interest);
  const principalDue = Math.max(0, round2(next.principal - principalPaid));
  return Math.min(principalDue, loan.retainedBalance || 0);
}

// "K2,000 from kept money + K400 received"
export function keptPaymentText(total, kept, credit = 0) {
  const k = Number(kept) || 0;
  const c = Number(credit) || 0;
  const received = Math.max(0, round2((Number(total) || 0) - k - c));
  return [`${formatK(k)} from kept money`, c > 0 ? `${formatK(c)} from credit` : '', `${formatK(received)} received`]
    .filter(Boolean).join(' + ');
}

export const CREDIT_KIND_LABELS = {
  overpayment: 'Overpayment',
  deposit: 'Deposit',
  applied_saving: 'Used for savings',
  applied_loan: 'Used for loan',
  applied_fine: 'Used for fine',
  refund: 'Paid out',
  reversal: 'Reversal',
};

// Message shown after reversing a loan payment, or '' when nothing needs saying.
export function reversalNotice(data = {}) {
  const parts = [];
  if (data.creditRestored > 0) parts.push(`${formatK(data.creditRestored)} of credit was returned to the member.`);
  if (data.retainedRestored > 0) parts.push(`${formatK(data.retainedRestored)} went back to the money kept in the bank for this loan.`);
  if (data.overpaymentKept > 0) parts.push(`An overpayment of ${formatK(data.overpaymentKept)} is still held as credit; reversing a payment does not undo it.`);
  if (data.linkedFines > 0) parts.push('A fine is linked to this payment; void it separately if needed.');
  return parts.length ? `Payment reversed. ${parts.join(' ')}` : '';
}
